import test from 'node:test'
import assert from 'node:assert/strict'
import { SpatialGrid, BoardSpatialIndex } from '../src/board/viewport/spatialIndex.js'

const box = (x, y, w = 10, h = 10) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h })

test('grid returns objects whose bounds meet the query, across cells', () => {
  const g = new SpatialGrid(100)
  const a = {}, b = {}, wide = {}, unknown = {}
  g.set(a, box(10, 10))
  g.set(b, box(500, 500))
  g.set(wide, box(-50, 40, 400, 5))
  g.set(unknown, null)
  assert.deepEqual([...g.query(0, 0, 30, 30)].sort(), [a, unknown].sort())
  assert.ok(g.query(300, 40, 310, 50).has(wide))
  assert.ok(!g.query(300, 40, 310, 50).has(a))
  g.set(a, box(505, 505)) // moved
  assert.ok(!g.query(0, 0, 30, 30).has(a))
  assert.ok(g.query(500, 500, 520, 520).has(a))
  assert.equal(g.delete(b), true)
  assert.ok(!g.query(500, 500, 520, 520).has(b))
  assert.equal(g.query(-1e7, -1e7, 1e7, 1e7), null, 'huge queries ask for everything')
})

function fakeBoard(n) {
  const handlers = {}
  let feed = null
  const objects = Array.from({ length: n }, (_, k) => ({ id: k, x: (k % 40) * 50, y: Math.floor(k / 40) * 50, padding: 4 }))
  const canvas = {
    _objects: objects, targetFindTolerance: 0,
    getZoom: () => 1,
    on(name, fn) { handlers[name] = fn },
    off(name) { delete handlers[name] },
    searched: null,
    _searchPossibleTargets(list) { this.searched = list; return { subTargets: [] } },
  }
  objects.forEach((o) => { o.canvas = canvas })
  const index = new BoardSpatialIndex(canvas, {
    minObjects: 10, cellSize: 100,
    boundsOf: (o) => box(o.x, o.y),
    subscribe: (fn) => { feed = fn; return () => { feed = null } },
  }).install()
  return { canvas, objects, index, handlers, set: (o, k, v) => { o[k] = v; feed?.(o, k) } }
}

test('index follows set(), adds and removes, and filters Fabric target search in order', () => {
  const { canvas, objects, index, handlers, set } = fakeBoard(200)
  const near = index.near({ x: 5, y: 5 }, 2)
  assert.deepEqual([...near], [objects[0]])
  set(objects[0], 'x', 1000) // moved away via set()
  assert.ok(!index.near({ x: 5, y: 5 }, 2).has(objects[0]))
  const extra = { x: 0, y: 0, canvas }
  canvas._objects.push(extra)
  handlers['object:added']({ target: extra })
  assert.ok(index.near({ x: 5, y: 5 }, 2).has(extra))
  canvas._objects.splice(canvas._objects.indexOf(extra), 1)
  handlers['object:removed']({ target: extra })
  assert.ok(!index.near({ x: 5, y: 5 }, 2).has(extra))
  // Target search keeps stacking order and only near objects.
  canvas._searchPossibleTargets(canvas._objects, { x: 52, y: 2 }, [])
  assert.deepEqual(canvas.searched.map((o) => o.id), [1])
  canvas._searchPossibleTargets([objects[5]], { x: 52, y: 2 }, [])
  assert.deepEqual(canvas.searched, [objects[5]], 'nested searches untouched')
  // Lost track (object pushed without an event): rebuilt on the next query.
  const sneaky = { x: 5, y: 5, canvas }
  canvas._objects.push(sneaky)
  assert.ok(index.near({ x: 5, y: 5 }, 2).has(sneaky))
  index.dispose()
  canvas._searchPossibleTargets(canvas._objects, { x: 52, y: 2 }, [])
  assert.equal(canvas.searched, canvas._objects, 'restored on dispose')
})

test('small boards are not indexed', () => {
  const { index } = fakeBoard(5)
  assert.equal(index.near({ x: 5, y: 5 }, 2), null)
})

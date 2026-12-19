import test from 'node:test'
import assert from 'node:assert/strict'
import {
  objectSignature, sameSignature, sceneBounds, tileRange, visibleTiles, ObjectTracker, TiledBoardRenderer,
} from '../src/board/viewport/tiledRenderer.js'

function stroke(id, x, y, w = 40, h = 20, extra = {}) {
  return {
    id, left: x, top: y, width: w, height: h, scaleX: 1, scaleY: 1, angle: 0, strokeWidth: 2, stroke: '#000',
    path: [['M', 0, 0], ['L', w, h]], visible: true, opacity: 1, objectCaching: false,
    calcACoords() {
      return { tl: { x: this.left, y: this.top }, tr: { x: this.left + this.width * this.scaleX, y: this.top },
        br: { x: this.left + this.width * this.scaleX, y: this.top + this.height * this.scaleY }, bl: { x: this.left, y: this.top + this.height * this.scaleY } }
    },
    renders: 0,
    render() { this.renders++ },
    ...extra,
  }
}

test('signatures change with what is visible, including group children', () => {
  const a = stroke('a', 0, 0)
  const s1 = objectSignature(a)
  assert.ok(sameSignature(s1, objectSignature(a)))
  a.stroke = '#fff'
  assert.ok(!sameSignature(s1, objectSignature(a)))
  const child = stroke('c', 0, 0)
  const group = { ...stroke('g', 0, 0), getObjects: () => [child] }
  const g1 = objectSignature(group)
  child.opacity = 0.5
  assert.ok(!sameSignature(g1, objectSignature(group)))
  const pathed = stroke('p', 0, 0)
  const p1 = objectSignature(pathed)
  pathed.path.push(['L', 1, 1])
  assert.ok(!sameSignature(p1, objectSignature(pathed)), 'a longer point array counts as a change')
})

test('bounds are padded and map to the right tiles', () => {
  const b = sceneBounds(stroke('a', 100, 100, 50, 50))
  assert.ok(b.minX < 100 && b.maxX > 150)
  assert.deepEqual(tileRange({ minX: 0, minY: 0, maxX: 511, maxY: 600 }, 1, 512), { i0: 0, i1: 0, j0: 0, j1: 1 })
  assert.deepEqual(tileRange({ minX: -10, minY: 0, maxX: 10, maxY: 10 }, 2, 512), { i0: -1, i1: 0, j0: 0, j1: 0 })
  assert.deepEqual(visibleTiles(1600, 900, -300, 0, 512), { i0: 0, i1: 3, j0: 0, j1: 1 })
})

test('tracker reports added, changed, removed objects and order changes', () => {
  const t = new ObjectTracker()
  const a = stroke('a', 0, 0), b = stroke('b', 600, 0), c = stroke('c', 0, 600)
  assert.equal(t.sync([a, b]).changed.length, 2)
  assert.deepEqual(t.sync([a, b]), { all: false, changed: [], touched: [] })
  b.left = 700
  assert.equal(t.sync([a, b]).changed.length, 2, 'old and new bounds')
  assert.equal(t.sync([a, b, c]).changed.length, 1, 'appended stroke')
  assert.equal(t.sync([a, c]).changed.length, 1, 'removed stroke')
  assert.equal(t.sync([c, a]).all, true, 'reordered')
})

function fakeCanvas(objects) {
  const made = []
  const ctx2d = () => ({ setTransform() {}, clearRect() {}, drawImage() {}, save() {}, restore() {} })
  const container = { ...ctx2d(), canvas: { width: 1024, height: 512 }, m: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    getTransform() { return this.m }, draws: [], drawImage(img, x, y) { this.draws.push([img, x, y]) } }
  const canvas = {
    contextContainer: container, skipOffscreen: true, _objects: objects, active: [],
    getActiveObjects() { return this.active }, requestRenderAll() {},
    _renderObjects(ctx, list) { this.live = list },
  }
  objects.forEach((o) => { o.canvas = canvas })
  const createCanvas = () => { const el = { width: 0, height: 0, getContext: () => ctx2d() }; made.push(el); return el }
  return { canvas, container, made, createCanvas }
}

test('renderer draws static objects into tiles once and live objects every frame', () => {
  const objects = [stroke('a', 10, 10), stroke('b', 600, 10), stroke('c', 2000, 10)]
  const { canvas, container, createCanvas } = fakeCanvas(objects)
  const r = new TiledBoardRenderer(canvas, { minObjects: 1, createCanvas, now: () => 0 }).install()
  canvas._renderObjects(container, objects)
  assert.equal(container.draws.length, 2, 'two visible tiles')
  assert.deepEqual(canvas.live, [])
  assert.equal(objects[0].renders, 1)
  assert.equal(objects[1].renders, 1)
  assert.equal(objects[2].renders, 0, 'off-screen tile not painted')
  assert.equal(canvas.skipOffscreen, true, 'Fabric culling restored')
  // Nothing changed: tiles reused.
  canvas._renderObjects(container, objects)
  assert.equal(objects[0].renders, 1)
  // Selecting b draws it live and repaints only its tile.
  canvas.active = [objects[1]]
  canvas._renderObjects(container, objects)
  assert.deepEqual(canvas.live, [objects[1]])
  assert.equal(objects[0].renders, 1)
  assert.equal(objects[1].renders, 1)
  // Pan by one tile: the new column is painted, the rest reused.
  canvas.active = []
  container.m = { ...container.m, e: -1536 }
  canvas._renderObjects(container, objects)
  assert.equal(objects[2].renders, 1)
  r.uninstall()
  canvas._renderObjects(container, objects)
  assert.deepEqual(canvas.live, objects, 'uninstalled renders live again')
})

test('small boards, other contexts and rotated views render live', () => {
  const objects = [stroke('a', 10, 10)]
  const { canvas, container, createCanvas } = fakeCanvas(objects)
  new TiledBoardRenderer(canvas, { minObjects: 2, createCanvas }).install()
  canvas._renderObjects(container, objects)
  assert.deepEqual(canvas.live, objects)
  const other = { ...container, draws: [] }
  canvas._renderObjects(other, [...objects, ...objects])
  assert.equal(canvas.live.length, 2)
  container.m = { a: 1, b: 0.5, c: -0.5, d: 1, e: 0, f: 0 }
  canvas._renderObjects(container, [stroke('x', 0, 0), stroke('y', 0, 0)])
  assert.equal(canvas.live.length, 2)
})

test('while zooming, tiles of the settled zoom are stretched instead of repainted', () => {
  const objects = [stroke('a', 10, 10), stroke('b', 300, 200)]
  const { canvas, container, createCanvas } = fakeCanvas(objects)
  let t = 0
  const r = new TiledBoardRenderer(canvas, { minObjects: 1, createCanvas, now: () => t }).install()
  canvas._renderObjects(container, objects)
  const painted = r.stats.tilesRendered
  t = 10
  container.m = { ...container.m, a: 1.1, d: 1.1 }
  canvas._renderObjects(container, objects)
  assert.equal(r.stats.tilesRendered, painted, 'no new tiles during the zoom')
  t = 1000
  canvas._renderObjects(container, objects)
  assert.ok(r.stats.tilesRendered > painted, 'sharp tiles once the zoom settled')
  r.uninstall()
})

test('frames that only move the view skip the object comparison until something is set', () => {
  const objects = [stroke('a', 10, 10), stroke('b', 600, 10)]
  const { canvas, container, createCanvas } = fakeCanvas(objects)
  let sets = 0, t = 0
  let feed = null
  const r = new TiledBoardRenderer(canvas, {
    minObjects: 1, createCanvas, now: () => t, mutations: () => sets,
    subscribe: (fn) => { feed = fn; return () => { feed = null } },
  }).install()
  canvas._renderObjects(container, objects)
  assert.equal(r.stats.fullSyncs, 1)
  const pan = (e) => { container.m = { ...container.m, e }; canvas._renderObjects(container, objects) }
  pan(-10); pan(-20)
  assert.equal(r.stats.skippedSyncs, 2, 'panning alone does not walk the objects')
  assert.equal(r.stats.fullSyncs + r.stats.partialSyncs, 1)
  // A set() during a pan: only that object is compared, and its tile repainted.
  objects[0].stroke = '#f00'
  sets++; feed(objects[0], 'stroke')
  const before = objects[0].renders
  pan(-30)
  assert.equal(r.stats.partialSyncs, 1)
  assert.equal(objects[0].renders, before + 1)
  // A property assigned directly is caught by the next full comparison.
  objects[1].stroke = '#0f0'
  const b1 = objects[1].renders
  canvas._renderObjects(container, objects)
  assert.equal(objects[1].renders, b1, 'not seen by a partial comparison')
  t = 1000
  canvas._renderObjects(container, objects)
  assert.equal(r.stats.fullSyncs, 2)
  assert.equal(objects[1].renders, b1 + 1)
  // Restacking forces a full comparison.
  canvas._onStackOrderChanged()
  pan(-40)
  assert.equal(r.stats.fullSyncs, 3)
  // Selecting during a pan is never skipped.
  canvas.active = [objects[1]]
  pan(-50)
  assert.equal(r.stats.fullSyncs, 4)
  assert.deepEqual(canvas.live, [objects[1]])
  r.uninstall()
  assert.equal(Object.prototype.hasOwnProperty.call(canvas, '_onStackOrderChanged'), false)
})

test('with a worker, changed tiles keep their picture, draw changes live and swap in the fresh one', () => {
  const objects = [stroke('a', 10, 10), stroke('b', 600, 10)]
  const { canvas, container, createCanvas } = fakeCanvas(objects)
  let sets = 0, feed = null
  const posted = []
  const worker = { postMessage(m) { posted.push(m) }, terminate() {} }
  globalThis.ImageBitmap = class { close() { this.closed = true } }
  const r = new TiledBoardRenderer(canvas, {
    minObjects: 1, createCanvas, now: () => 0, mutations: () => sets, worker,
    subscribe: (fn) => { feed = fn; return () => {} },
    record: (o) => (o.id === 'img' ? null : ['list', o.id]),
  }).install()
  canvas._renderObjects(container, objects)
  const painted = objects[0].renders
  // Change a: the tile is not repainted here; a is drawn live; the worker is asked.
  objects[0].stroke = '#f00'; sets++; feed(objects[0], 'stroke')
  canvas._renderObjects(container, objects)
  assert.equal(objects[0].renders, painted)
  assert.deepEqual(canvas.live, [objects[0]])
  const upsert = posted.find((m) => m.type === 'upsert')
  assert.ok(upsert.items.some(([, list]) => list[1] === 'a'))
  const request = posted.find((m) => m.type === 'render' && m.version >= 0)
  assert.ok(request.ids.length >= 1)
  // The fresh picture arrives: swapped in, overlay gone.
  const bitmap = new globalThis.ImageBitmap()
  worker.onmessage({ data: { type: 'tile', key: request.key, version: request.version, bitmap } })
  assert.equal(r.tiles.get(request.key).canvas, bitmap)
  canvas._renderObjects(container, objects)
  assert.deepEqual(canvas.live, [])
  // Stale answers are dropped.
  const old = new globalThis.ImageBitmap()
  worker.onmessage({ data: { type: 'tile', key: request.key, version: request.version - 1, bitmap: old } })
  assert.equal(old.closed, true)
  // An object the worker can't draw: the tile is repainted here.
  const img = stroke('img', 20, 20, 40, 20, { canvas })
  objects.push(img); sets++; feed(img, 'canvas')
  canvas._renderObjects(container, objects)
  assert.equal(img.renders, 1)
  r.uninstall()
  delete globalThis.ImageBitmap
})

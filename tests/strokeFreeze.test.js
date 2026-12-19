import test from 'node:test'
import assert from 'node:assert/strict'
import { Path } from 'fabric'
import {
  packPath, unpackPath, freezeStroke, thawStroke, isFrozenStroke, strokePathData, strokePathIdentity,
  strokePathLength, pathAliasOf, StrokeFreezer,
} from '../src/board/objects/strokeFreeze.js'
import { readSemanticBoardObject } from '../src/board/objects/serialize.js'
import { isCuttableStroke } from '../src/board/interactions/strokeErasing.js'
import { objectSignature, sameSignature } from '../src/board/viewport/tiledRenderer.js'

const COMMANDS = [['M', 1.5, 2], ['Q', 10, 10.25, 20, 0], ['L', 30, 5], ['C', 1, 2, 3, 4, 5, 6], ['Z']]
const makeStroke = () => new Path(COMMANDS.map((c) => c.slice()), { stroke: '#123', fill: null, strokeWidth: 2 })

function recorder() {
  const calls = []
  const ctx = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) })
  return { ctx, calls }
}

test('packing round-trips M, L, Q, C, Z and rejects other commands', () => {
  const packed = packPath(COMMANDS)
  assert.equal(packed.nums.length, 5 + 2 + 4 + 2 + 6)
  assert.deepEqual(unpackPath(packed), COMMANDS)
  assert.equal(packPath([['M', 0, 0], ['A', 1, 1, 0, 0, 1, 2, 2]]), null)
  assert.equal(packPath([['M', 0, 'x']]), null)
  assert.equal(packPath([]), null)
})

test('a frozen stroke draws the same commands and unfreezes when its points are read', () => {
  const stroke = makeStroke()
  const before = recorder()
  stroke._renderPathCommands(before.ctx)
  assert.equal(freezeStroke(stroke), true)
  assert.equal(isFrozenStroke(stroke), true)
  assert.equal(freezeStroke(stroke), false, 'already frozen')
  assert.equal(strokePathLength(stroke), COMMANDS.length)
  const after = recorder()
  stroke._renderPathCommands(after.ctx)
  assert.deepEqual(after.calls, before.calls)
  // Reading .path (eraser, Texify, export) unfreezes.
  assert.deepEqual(stroke.path, COMMANDS)
  assert.equal(isFrozenStroke(stroke), false)
  assert.equal(Object.getOwnPropertyDescriptor(stroke, 'path').value, stroke.path)
  assert.equal(stroke._renderPathCommands, Path.prototype._renderPathCommands)
})

test('saving reads a frozen stroke without unfreezing it, and its cache key is stable', () => {
  const stroke = makeStroke()
  const plain = readSemanticBoardObject(makeStroke(), { includeId: false })
  freezeStroke(stroke)
  const identity = strokePathIdentity(stroke)
  const node = readSemanticBoardObject(stroke, { includeId: false })
  assert.deepEqual(node, plain)
  assert.equal(isFrozenStroke(stroke), true)
  assert.equal(pathAliasOf(node.path), identity)
  assert.equal(pathAliasOf(strokePathData(stroke)), identity)
  assert.notEqual(strokePathData(stroke), node.path, 'fresh copy each time')
})

test('frozen strokes stay cuttable and keep a stable tile signature without unfreezing', () => {
  const stroke = makeStroke()
  freezeStroke(stroke)
  assert.equal(isCuttableStroke(stroke), true)
  const s1 = objectSignature(stroke)
  assert.ok(sameSignature(s1, objectSignature(stroke)))
  assert.equal(isFrozenStroke(stroke), true)
  stroke.set('stroke', '#f00')
  assert.ok(!sameSignature(s1, objectSignature(stroke)))
  // Assigning points unfreezes and keeps the new points.
  stroke.path = [['M', 0, 0], ['L', 1, 1]]
  assert.equal(isFrozenStroke(stroke), false)
  assert.equal(stroke.path.length, 2)
})

test('selection handles are computed on demand while frozen and restored on thaw', () => {
  const stroke = makeStroke()
  stroke.canvas = { viewportTransform: [1, 0, 0, 1, 0, 0], getZoom: () => 1, getRetinaScaling: () => 1 }
  stroke.setCoords()
  const handles = Object.keys(stroke.oCoords)
  freezeStroke(stroke)
  assert.equal(Object.getOwnPropertyDescriptor(stroke, 'oCoords').get !== undefined, true)
  assert.deepEqual(Object.keys(stroke.oCoords), handles)
  stroke.setCoords() // Fabric assigns oCoords; ignored while frozen
  assert.equal(isFrozenStroke(stroke), true)
  thawStroke(stroke)
  assert.deepEqual(Object.keys(Object.getOwnPropertyDescriptor(stroke, 'oCoords').value), handles)
})

test('the freezer waits until strokes are cold, skips selected ones and works in batches', () => {
  let now = 0
  const timers = []
  const handlers = {}
  const strokes = Array.from({ length: 5 }, makeStroke)
  const canvas = {
    getObjects: () => strokes, getActiveObjects: () => [strokes[0]],
    on: (name, fn) => { handlers[name] = fn }, off: () => {},
  }
  const freezer = new StrokeFreezer(canvas, {
    isStroke: (o) => o instanceof Path, minObjects: 3, coldMs: 1000, batch: 2,
    now: () => now, schedule: (fn, ms) => { timers.push(ms); return fn }, cancel: () => {},
  }).install()
  handlers['object:added']({ target: strokes[1] })
  now = 500
  freezer.run()
  assert.equal(strokes.filter(isFrozenStroke).length, 2, 'batch of 2 (stroke 1 too recent, 0 selected)')
  freezer.run()
  assert.equal(strokes.filter(isFrozenStroke).length, 3)
  now = 2000
  freezer.run()
  assert.equal(isFrozenStroke(strokes[1]), true)
  assert.equal(isFrozenStroke(strokes[0]), false, 'selected stroke stays live')
  const small = new StrokeFreezer({ getObjects: () => [makeStroke()], on() {}, off() {} }, { minObjects: 3, schedule: () => 0, cancel() {} })
  assert.equal(small.run(), 0, 'small boards are left alone')
})

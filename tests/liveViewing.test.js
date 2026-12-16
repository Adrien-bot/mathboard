/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LIVE_FRAME_TYPES, buildLiveViewerUrl, decryptLiveFrame, encryptLiveFrame, generateLiveKey, readLiveLinkFromLocation,
} from '../src/live/liveCrypto.js'
import { applyBoardPatch, diffBoardDocuments, indexBoardDocument } from '../src/live/liveDiff.js'
import { LiveViewerSession } from '../src/live/LiveViewerSession.js'
import { LIVE_SESSION_STORAGE_KEY, LiveTutorSession } from '../src/live/LiveTutorSession.js'
import { visibleSceneRect } from '../src/live/useLiveSession.js'

const node = (id, x = 0) => ({ id, type: 'rect', left: x, top: 0, width: 10, height: 10 })
const doc = (objects, title = 'Lesson') => ({ format: 'mathboard-board', version: 1, title, objects })
const nodesOf = objects => ({ ids: objects.map(o => o.id), nodes: new Map(objects.map(o => [o.id, o])) })

test('frames round-trip, bind their header, and reject another key', async () => {
  const key = generateLiveKey()
  const frame = await encryptLiveFrame({ hello: 'world' }, key, { type: LIVE_FRAME_TYPES.PATCH, seq: 7 })
  assert.deepEqual(await decryptLiveFrame(frame, key), { type: 1, seq: 7, value: { hello: 'world' } })
  const tampered = frame.slice()
  tampered[4] = 8
  await assert.rejects(decryptLiveFrame(tampered, key))
  await assert.rejects(decryptLiveFrame(frame, generateLiveKey()))
})

test('live links keep the key in the fragment and reject malformed ones', () => {
  const key = generateLiveKey()
  const url = buildLiveViewerUrl({ id: 'A'.repeat(22), key }, { origin: 'https://example.test', pathname: '/' })
  assert.equal(url, `https://example.test/#live=${'A'.repeat(22)},${key}`)
  assert.deepEqual(readLiveLinkFromLocation(new URL(url)), { id: 'A'.repeat(22), key })
  assert.deepEqual(readLiveLinkFromLocation({ hash: '#live=abc,def' }), { invalid: true })
  assert.equal(readLiveLinkFromLocation({ hash: '#b=x' }), null)
  assert.equal(readLiveLinkFromLocation({ hash: '' }), null)
})

test('diff sends only changed nodes and omits order for removals and appends', () => {
  const before = indexBoardDocument(doc([node('a'), node('b'), node('c')]))
  const { patch } = diffBoardDocuments(before, doc([node('a'), node('c', 5), node('d')]))
  assert.deepEqual(patch, { upserts: [node('c', 5), node('d')], removes: ['b'] })
  assert.equal(diffBoardDocuments(before, doc([node('a'), node('b'), node('c')])).patch, null)
})

test('diff sends the full order when objects are restacked, and the title when renamed', () => {
  const before = indexBoardDocument(doc([node('a'), node('b')]))
  const { patch } = diffBoardDocuments(before, doc([node('b'), node('a')], 'New'))
  assert.deepEqual(patch, { upserts: [], removes: [], order: ['b', 'a'], title: 'New' })
})

test('diff refuses documents whose nodes lack unique ids', () => {
  const before = indexBoardDocument(doc([node('a')]))
  assert.equal(diffBoardDocuments(before, doc([node('a'), node('a')])).index, null)
  assert.equal(indexBoardDocument(doc([{ type: 'rect' }])), null)
})

test('applying a diff reproduces the next document', () => {
  const cases = [
    [[node('a'), node('b'), node('c')], [node('c'), node('x'), node('a', 9)]],
    [[node('a')], []],
    [[], [node('a'), node('b')]],
    [[node('a'), node('b'), node('c')], [node('b'), node('d'), node('c')]],
  ]
  for (const [from, to] of cases) {
    const { patch } = diffBoardDocuments(indexBoardDocument(doc(from)), doc(to))
    const next = applyBoardPatch(nodesOf(from), patch)
    assert.deepEqual(next.ids, to.map(o => o.id))
    assert.deepEqual(next.ids.map(id => next.nodes.get(id)), to)
  }
  assert.throws(() => applyBoardPatch(nodesOf([node('a')]), { upserts: [], removes: [], order: ['zz'] }))
})

test('visible scene rect follows the viewport transform', () => {
  const canvas = { viewportTransform: [2, 0, 0, 2, -100, 50], getWidth: () => 800, getHeight: () => 600 }
  assert.deepEqual(visibleSceneRect(canvas), { left: 50, top: -25, width: 400, height: 300 })
})

class FakeSocket {
  static last = null
  constructor(url) {
    this.url = url
    this.readyState = 1
    this.sent = []
    FakeSocket.last = this
  }
  send(data) { this.sent.push(data) }
  close() { this.readyState = 3 }
  receive(data) { this.onmessage?.({ data }) }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
async function settle(session) {
  for (let i = 0; i < 5; i += 1) {
    await session.queue
    await tick()
  }
}

function makeViewer(key, snapshots) {
  const events = []
  const session = new LiveViewerSession({
    link: { id: 'R'.repeat(22), key },
    origin: 'https://example.test',
    WebSocketImpl: FakeSocket,
    fetchImpl: async () => {
      const next = snapshots.shift()
      if (!next) return { ok: false, status: 404 }
      return { ok: true, status: 200, arrayBuffer: async () => next.buffer.slice(next.byteOffset, next.byteOffset + next.byteLength) }
    },
    onReset: async value => events.push(['reset', value.title]),
    onPatch: async value => events.push(['patch', value.title]),
    onView: value => events.push(['view', value.width]),
    setTimer: () => 0,
    clearTimer: () => {},
  })
  session.connect()
  return { session, events, socket: FakeSocket.last }
}

const bytes = frame => frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength)

test('viewer applies the snapshot, then buffered and live patches in order', async () => {
  const key = generateLiveKey()
  const snapshot = await encryptLiveFrame(doc([], 'S'), key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 4 })
  const { session, events, socket } = makeViewer(key, [snapshot])
  assert.equal(socket.url, `wss://example.test/api/live/${'R'.repeat(22)}/ws`)
  // Patches at or below the snapshot are already included and must be skipped.
  socket.receive(bytes(await encryptLiveFrame({ title: 'old' }, key, { type: 1, seq: 4 })))
  socket.receive(bytes(await encryptLiveFrame({ title: 'p5' }, key, { type: 1, seq: 5 })))
  socket.receive(JSON.stringify({ type: 'hello', snapshotSeq: 4, tutor: true }))
  await settle(session)
  socket.receive(bytes(await encryptLiveFrame({ title: 'p6' }, key, { type: 1, seq: 6 })))
  socket.receive(bytes(await encryptLiveFrame({ width: 640 }, key, { type: 2, seq: 1 })))
  await settle(session)
  assert.deepEqual(events, [['reset', 'S'], ['patch', 'p5'], ['patch', 'p6'], ['view', 640]])
  assert.equal(session.applied, 6)
  assert.equal(session.status.connection, 'live')
  assert.equal(session.status.tutor, true)
})

test('viewer resynchronises from the snapshot when a patch is missing', async () => {
  const key = generateLiveKey()
  const first = await encryptLiveFrame(doc([], 'S1'), key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 })
  const second = await encryptLiveFrame(doc([], 'S2'), key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 3 })
  const { session, events, socket } = makeViewer(key, [first, second])
  socket.receive(JSON.stringify({ type: 'hello', snapshotSeq: 1, tutor: true }))
  await settle(session)
  socket.receive(bytes(await encryptLiveFrame({ title: 'p3' }, key, { type: 1, seq: 3 })))
  await settle(session)
  assert.deepEqual(events, [['reset', 'S1'], ['reset', 'S2']])
  assert.equal(session.applied, 3)
})

test('viewer reports a damaged link instead of retrying forever', async () => {
  const snapshot = await encryptLiveFrame(doc([]), generateLiveKey(), { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 })
  const { session, socket } = makeViewer(generateLiveKey(), [snapshot])
  socket.receive(JSON.stringify({ type: 'hello', snapshotSeq: 1, tutor: true }))
  await settle(session)
  assert.equal(session.status.connection, 'error')
})

test('tutor session publishes a snapshot on connect, then small patches', async () => {
  let current = doc([node('a')])
  const requests = []
  const store = new Map()
  const tutor = new LiveTutorSession({
    getDocument: async () => current,
    origin: 'https://example.test',
    WebSocketImpl: FakeSocket,
    storage: { setItem: (k, v) => store.set(k, v), getItem: k => store.get(k) ?? null, removeItem: k => store.delete(k) },
    fetchImpl: async (url, init) => {
      requests.push([init.method, url, init.headers?.['X-Live-Seq']])
      if (init.method === 'POST') return { ok: true, status: 201, json: async () => ({ id: 'R'.repeat(22), token: 'T'.repeat(43) }) }
      return { ok: true, status: 200 }
    },
    setTimer: (fn) => { queueMicrotask(fn); return 1 },
    clearTimer: () => {},
  })
  await tutor.start()
  const socket = FakeSocket.last
  assert.ok(tutor.state.url.startsWith(`https://example.test/#live=${'R'.repeat(22)},`))
  assert.ok(JSON.parse(store.get(LIVE_SESSION_STORAGE_KEY)).token)
  socket.onopen()
  assert.deepEqual(JSON.parse(socket.sent[0]), { type: 'auth', token: 'T'.repeat(43) })
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: null, viewers: 2 }))
  await settle(tutor)
  assert.equal(tutor.state.status, 'live')
  assert.equal(tutor.state.viewers, 2)
  assert.deepEqual(requests[1], ['PUT', `https://example.test/api/live/${'R'.repeat(22)}/snapshot`, '1'])

  current = doc([node('a'), node('b')])
  tutor.documentChanged()
  await settle(tutor)
  const patchFrame = socket.sent.at(-1)
  const key = new URL(tutor.state.url).hash.split(',')[1]
  const decoded = await decryptLiveFrame(patchFrame, key)
  assert.equal(decoded.seq, 2)
  assert.deepEqual(decoded.value, { upserts: [node('b')], removes: [] })

  await tutor.stop()
  assert.deepEqual(requests.at(-1).slice(0, 2), ['DELETE', `https://example.test/api/live/${'R'.repeat(22)}`])
  assert.equal(store.has(LIVE_SESSION_STORAGE_KEY), false)
  assert.equal(tutor.state.status, 'idle')
})

import { buildStudentStroke, pointsToPath, studentStrokeToSpec } from '../src/live/liveStroke.js'

test('student strokes become smoothed paths and only pen strokes in palette colours pass', () => {
  const stroke = buildStudentStroke({ id: 'abcdefgh1234', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 5 }], color: '#d32f2f' })
  assert.deepEqual(stroke.path, [['M', 0, 0], ['Q', 10, 0, 15, 2.5], ['L', 20, 5]])
  const { spec, id } = studentStrokeToSpec(stroke)
  assert.equal(id, 'abcdefgh1234')
  assert.equal(spec.type, 'path')
  assert.equal(spec.stroke, '#d32f2f')
  assert.equal(spec.mathboardInkMode, 'fixed')
  assert.equal(studentStrokeToSpec({ ...stroke, color: null }).spec.mathboardInkMode, 'auto')
  assert.equal(buildStudentStroke({ id: 'abcdefgh1234', points: [{ x: 0, y: 0 }], color: '#123456' }).color, null)
  assert.equal(pointsToPath([]), null)

  const reject = value => assert.equal(studentStrokeToSpec(value), null)
  reject({ ...stroke, color: '#123456' })
  reject({ ...stroke, type: 'formula' })
  reject({ ...stroke, id: 'x' })
  reject({ ...stroke, path: [['L', 0, 0], ['L', 1, 1]] })
  reject({ ...stroke, path: [['M', 0, 0], ['C', 1, 1, 2, 2, 3, 3]] })
  reject({ ...stroke, path: [['M', 0, 0], ['L', Infinity, 1]] })
  reject({ ...stroke, path: [['M', 0, 0], ['L', 1e9, 1]] })
  reject({ ...stroke, path: Array.from({ length: 2001 }, (_, i) => i ? ['L', i, i] : ['M', 0, 0]) })
  reject(null)
})

test('tutor adds allowed student strokes and acknowledges them in the next patch', async () => {
  let current = doc([node('a')])
  const added = []
  const tutor = new LiveTutorSession({
    getDocument: async () => current,
    onStudentStroke: async spec => { added.push(spec); current = doc([node('a'), node('s')]) },
    origin: 'https://example.test',
    WebSocketImpl: FakeSocket,
    storage: null,
    fetchImpl: async (url, init) => init.method === 'POST'
      ? { ok: true, status: 201, json: async () => ({ id: 'R'.repeat(22), token: 'T'.repeat(43) }) }
      : { ok: true, status: 200 },
    setTimer: fn => { queueMicrotask(fn); return 1 },
    clearTimer: () => {},
  })
  await tutor.start()
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: null, viewers: 1 }))
  await settle(tutor)
  assert.deepEqual(JSON.parse(socket.sent[1]), { type: 'allow-draw', allowed: false })
  const key = new URL(tutor.state.url).hash.split(',')[1]
  const stroke = buildStudentStroke({ id: 'stroke123456', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], color: null })
  const frame = await encryptLiveFrame(stroke, key, { type: LIVE_FRAME_TYPES.STROKE, seq: 1 })

  // Ignored while drawing is off.
  socket.receive(bytes(frame))
  await tutor.strokeQueue
  assert.equal(added.length, 0)

  tutor.setAllowDrawing(true)
  assert.deepEqual(JSON.parse(socket.sent.at(-1)), { type: 'allow-draw', allowed: true })
  socket.receive(bytes(frame))
  await tutor.strokeQueue
  assert.equal(added.length, 1)
  tutor.documentChanged()
  await settle(tutor)
  const patch = await decryptLiveFrame(socket.sent.at(-1), key)
  assert.deepEqual(patch.value.acks, ['stroke123456'])
  assert.deepEqual(patch.value.upserts, [node('s')])
  await tutor.stop()
  assert.equal(tutor.state.allowDrawing, false)
})

test('viewer follows the tutor view again after the tutor reconnects and restarts its view count', async () => {
  const key = generateLiveKey()
  const snapshot = await encryptLiveFrame(doc([], 'S'), key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 })
  const { session, events, socket } = makeViewer(key, [snapshot])
  socket.receive(JSON.stringify({ type: 'hello', snapshotSeq: 1, tutor: true }))
  await settle(session)
  const view = (width, seq) => encryptLiveFrame({ width }, key, { type: LIVE_FRAME_TYPES.VIEW, seq })
  socket.receive(bytes(await view(800, 3000)))
  await settle(session)
  // An older frame from the same tutor tab is still ignored.
  socket.receive(bytes(await view(700, 2999)))
  await settle(session)
  // The tutor reloads: its new tab counts from 1.
  socket.receive(JSON.stringify({ type: 'tutor', connected: false }))
  socket.receive(JSON.stringify({ type: 'tutor', connected: true }))
  socket.receive(bytes(await view(500, 1)))
  socket.receive(bytes(await view(520, 2)))
  await settle(session)
  assert.deepEqual(events.filter(([kind]) => kind === 'view'), [['view', 800], ['view', 500], ['view', 520]])
})

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { LASER_FADE_MS, LaserOverlay, LaserTrail, laserAlpha } from '../src/board/laser/laserTrail.js'
import { isLaserShortcut, isPlainToolKey, SHORTCUT_HELP } from '../src/config/shortcuts.js'
import { LIVE_FRAME_TYPES, decryptLiveFrame, encryptLiveFrame, generateLiveKey } from '../src/live/liveCrypto.js'
import { LiveTutorSession } from '../src/live/LiveTutorSession.js'
import { LiveViewerSession, parseLaserPayload } from '../src/live/LiveViewerSession.js'
import { LIVE_FRAME_TYPES as WORKER_FRAME_TYPES } from '../worker/liveRoom.js'

const key = (k, extra = {}) => ({ key: k, code: `Key${k.toUpperCase()}`, ...extra })

test('Shift+P selects the laser; P (even upper case from Caps Lock) stays the pen', () => {
  assert.equal(isLaserShortcut(key('P', { shiftKey: true })), true)
  assert.equal(isPlainToolKey(key('P', { shiftKey: true })), null)
  // Caps Lock on, no Shift: the tablet button that sends P still selects the pen.
  assert.equal(isLaserShortcut(key('P')), false)
  assert.equal(isPlainToolKey(key('P')), 'pencil')
  assert.equal(isPlainToolKey(key('p')), 'pencil')
  // Other modifiers or key repeat are not the laser.
  assert.equal(isLaserShortcut(key('P', { shiftKey: true, ctrlKey: true })), false)
  assert.equal(isLaserShortcut(key('P', { shiftKey: true, altKey: true })), false)
  assert.equal(isLaserShortcut(key('P', { shiftKey: true, repeat: true })), false)
  assert.equal(isLaserShortcut(key('o', { shiftKey: true })), false)
  const tools = SHORTCUT_HELP.find(group => group.group === 'Tools').items
  assert.equal(tools.find(item => item.id === 'laser').keys, 'Shift+P, or hold Shift while drawing')
})

test('laser points fade out completely after five seconds', () => {
  assert.equal(LASER_FADE_MS, 5000)
  assert.equal(laserAlpha(0), 1)
  assert.ok(laserAlpha(2500) > 0 && laserAlpha(2500) < 1)
  assert.ok(laserAlpha(4000) < laserAlpha(1000))
  assert.equal(laserAlpha(5000), 0)
  assert.equal(laserAlpha(9000), 0)
})

test('the trail drops faded points and never joins separate strokes', () => {
  const trail = new LaserTrail()
  trail.add(0, 0, 0, true)
  trail.add(10, 0, 100)
  trail.add(20, 0, 200)
  trail.add(50, 50, 3000, true)
  assert.equal(trail.prune(4000), true)
  assert.equal(trail.points.length, 4)
  // After 5.15 s the first two points are gone; the oldest kept one starts a stroke.
  trail.prune(5150)
  assert.deepEqual(trail.points.map(p => [p.x, p.start]), [[20, true], [50, true]])
  assert.equal(trail.prune(8000), false)
  assert.equal(trail.isEmpty(), true)
})

function fakeContext() {
  const calls = []
  const ctx = new Proxy({}, {
    get: (target, prop) => (prop in target ? target[prop] : (...args) => calls.push([prop, ...args])),
    set: (target, prop, value) => { target[prop] = value; return true },
  })
  return { ctx, calls }
}

test('the overlay animates only while the trail is visible, then clears once', () => {
  const { ctx, calls } = fakeContext()
  const element = { width: 0, height: 0, style: {}, getContext: () => ctx }
  let now = 0
  const frames = []
  const overlay = new LaserOverlay({
    canvas: element,
    getTransform: () => [2, 0, 0, 2, 10, 20],
    getSize: () => ({ width: 300, height: 200 }),
    now: () => now,
    requestFrame: fn => { frames.push(fn); return frames.length },
    cancelFrame: () => {},
  })
  overlay.addPoint(0, 0, { start: true })
  overlay.addPoint(10, 10)
  assert.equal(frames.length, 1, 'one frame is scheduled for many points')
  frames.shift()()
  assert.equal(element.width, 300)
  // Scene (10, 10) at zoom 2 with offset (10, 20) is screen (30, 40).
  assert.ok(calls.some(([name, x, y]) => name === 'lineTo' && x === 30 && y === 40))
  assert.equal(frames.length, 1, 'keeps animating while visible')
  now = LASER_FADE_MS + 1
  calls.length = 0
  frames.shift()()
  assert.ok(calls.some(([name]) => name === 'clearRect'), 'last frame clears the faded trail')
  assert.equal(frames.length, 0, 'stops animating when nothing is left')
  overlay.refresh()
  assert.equal(frames.length, 0)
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

test('the tutor batches laser points into their own frame type, outside the board patches', async () => {
  assert.equal(LIVE_FRAME_TYPES.LASER, 5)
  assert.equal(WORKER_FRAME_TYPES.LASER, LIVE_FRAME_TYPES.LASER)
  const timers = []
  let now = 1000
  const tutor = new LiveTutorSession({
    getDocument: async () => ({ format: 'mathboard-board', version: 1, title: 'L', objects: [] }),
    origin: 'https://example.test',
    WebSocketImpl: FakeSocket,
    storage: { setItem() {}, getItem: () => null, removeItem() {} },
    fetchImpl: async (url, init) => (init.method === 'POST'
      ? { ok: true, status: 201, json: async () => ({ id: 'R'.repeat(22), token: 'T'.repeat(43) }) }
      : { ok: true, status: 200 }),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearTimer: () => {},
    now: () => now,
  })
  // Before the session is live nothing is buffered or sent.
  tutor.laserPoint({ x: 1, y: 1, start: true })
  assert.equal(tutor.laserPoints.length, 0)
  await tutor.start()
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: null, viewers: 1 }))
  // Run the snapshot timers so the session goes live.
  for (let i = 0; i < 10 && tutor.state.status !== 'live'; i += 1) {
    timers.splice(0).forEach(timer => timer.fn())
    await tick()
  }
  for (let i = 0; i < 10; i += 1) { await tutor.queue; await tick() }
  assert.equal(tutor.state.status, 'live')
  timers.splice(0)
  const sentBefore = socket.sent.length
  const seqBefore = tutor.seq

  tutor.laserPoint({ x: 10.04, y: 20, start: true })
  now += 20
  tutor.laserPoint({ x: 11, y: 21 })
  const flush = timers.find(timer => timer.ms === 50)
  assert.ok(flush, 'points are flushed after 50 ms')
  now += 30
  flush.fn()
  for (let i = 0; i < 5; i += 1) await tick()
  assert.equal(socket.sent.length, sentBefore + 1)
  const urlKey = new URL(tutor.state.url).hash.split(',')[1]
  const decoded = await decryptLiveFrame(socket.sent.at(-1), urlKey)
  assert.equal(decoded.type, LIVE_FRAME_TYPES.LASER)
  assert.deepEqual(decoded.value, { p: [10, 20, 50, 11, 21, 30], s: [0] })
  assert.equal(tutor.seq, seqBefore, 'laser frames never use the board patch sequence')
})

test('viewers receive laser points with their age and ignore malformed frames', async () => {
  const linkKey = generateLiveKey()
  const received = []
  const session = new LiveViewerSession({
    link: { id: 'R'.repeat(22), key: linkKey },
    origin: 'https://example.test',
    WebSocketImpl: FakeSocket,
    fetchImpl: async () => ({ ok: false, status: 404 }),
    onReset: async () => {},
    onPatch: async () => { throw new Error('a laser frame is not a patch') },
    onLaser: points => received.push(points),
    setTimer: () => 0,
    clearTimer: () => {},
  })
  session.connect()
  const socket = FakeSocket.last
  const send = async value => {
    const frame = await encryptLiveFrame(value, linkKey, { type: LIVE_FRAME_TYPES.LASER, seq: 1 })
    socket.receive(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength))
    for (let i = 0; i < 5; i += 1) await tick()
  }
  await send({ p: [1, 2, 40, 3, 4, 0], s: [0] })
  await send({ p: [1, 2] })
  await send({ p: [1, 'x', 3] })
  assert.deepEqual(received, [[{ x: 1, y: 2, age: 40, start: true }, { x: 3, y: 4, age: 0, start: false }]])
  assert.deepEqual(parseLaserPayload(null), [])
  assert.equal(parseLaserPayload({ p: new Array(3000).fill(1) }).length, 500)
  session.close()
})

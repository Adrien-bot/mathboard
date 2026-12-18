/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createTestHarness } from 'wrangler'
import { LIVE_FRAME_TYPES, encryptLiveFrame, decryptLiveFrame, generateLiveKey } from '../../src/live/liveCrypto.js'

let harness
let origin

before(async () => {
  harness = createTestHarness({
    root: process.cwd(),
    workers: [{ configPath: new URL('./wrangler.live.json', import.meta.url) }],
  })
  origin = (await harness.listen()).url.origin
})

after(async () => {
  await harness?.close()
})

const api = (path, init = {}) => fetch(origin + path, { ...init, headers: { Origin: origin, ...init.headers } })

async function createRoom() {
  const response = await api('/api/live', { method: 'POST' })
  assert.equal(response.status, 201)
  return response.json()
}

/** Opens a socket that records every message and lets tests await the next one. */
function openSocket(path) {
  const ws = new WebSocket(origin.replace(/^http/, 'ws') + path)
  ws.binaryType = 'arraybuffer'
  const messages = []
  const waiters = []
  ws.onmessage = event => {
    const value = typeof event.data === 'string' ? JSON.parse(event.data) : new Uint8Array(event.data)
    const waiter = waiters.shift()
    if (waiter) waiter(value)
    else messages.push(value)
  }
  const closed = new Promise(resolve => { ws.onclose = event => resolve(event.code) })
  const opened = new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  return {
    ws, opened, closed, messages,
    next: () => messages.length ? Promise.resolve(messages.shift())
      : new Promise(resolve => waiters.push(resolve)),
    async nextJson(type) {
      for (;;) {
        const message = await this.next()
        if (!(message instanceof Uint8Array) && message.type === type) return message
      }
    },
    async nextBinary() {
      for (;;) {
        const message = await this.next()
        if (message instanceof Uint8Array) return message
      }
    },
  }
}

async function openTutor(room) {
  const tutor = openSocket(`/api/live/${room.id}/ws?role=tutor`)
  await tutor.opened
  tutor.ws.send(JSON.stringify({ type: 'auth', token: room.token }))
  const ready = await tutor.nextJson('ready')
  return { tutor, ready }
}

const putSnapshot = (room, frame, seq, token = room.token) => api(`/api/live/${room.id}/snapshot`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Live-Seq': String(seq) },
  body: frame,
})

test('relay stores the encrypted snapshot, forwards patches and views, and counts viewers', async () => {
  const room = await createRoom()
  const key = generateLiveKey()
  const { tutor, ready } = await openTutor(room)
  assert.equal(ready.snapshotSeq, null)

  const document = { format: 'mathboard-board', version: 1, title: 'Lesson', objects: [] }
  const snapshot = await encryptLiveFrame(document, key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 })
  assert.equal((await putSnapshot(room, snapshot, 1)).status, 200)

  const viewer = openSocket(`/api/live/${room.id}/ws`)
  const hello = await viewer.nextJson('hello')
  assert.deepEqual(hello, { type: 'hello', snapshotSeq: 1, tutor: true, draw: false })
  assert.equal((await tutor.nextJson('viewers')).count, 1)

  const stored = await api(`/api/live/${room.id}/snapshot`)
  assert.equal(stored.headers.get('X-Live-Seq'), '1')
  const decoded = await decryptLiveFrame(new Uint8Array(await stored.arrayBuffer()), key)
  assert.deepEqual(decoded.value, document)

  const patch = await encryptLiveFrame({ upserts: [], removes: [], title: 'Renamed' }, key, { type: LIVE_FRAME_TYPES.PATCH, seq: 2 })
  tutor.ws.send(patch)
  const relayed = await viewer.nextBinary()
  assert.deepEqual((await decryptLiveFrame(relayed, key)).value.title, 'Renamed')

  const view = await encryptLiveFrame({ left: 0, top: 0, width: 800, height: 600 }, key, { type: LIVE_FRAME_TYPES.VIEW, seq: 1 })
  tutor.ws.send(view)
  assert.equal((await decryptLiveFrame(await viewer.nextBinary(), key)).value.width, 800)

  // Laser pointer frames are relayed to viewers but never stored for late joiners.
  const laser = await encryptLiveFrame({ p: [1, 2, 0], s: [0] }, key, { type: LIVE_FRAME_TYPES.LASER, seq: 1 })
  tutor.ws.send(laser)
  assert.deepEqual((await decryptLiveFrame(await viewer.nextBinary(), key)).value, { p: [1, 2, 0], s: [0] })

  // A late joiner receives pending patches and the latest view right after hello.
  const late = openSocket(`/api/live/${room.id}/ws`)
  assert.equal((await late.nextJson('hello')).snapshotSeq, 1)
  assert.equal((await decryptLiveFrame(await late.nextBinary(), key)).seq, 2)
  assert.equal((await decryptLiveFrame(await late.nextBinary(), key)).type, LIVE_FRAME_TYPES.VIEW)
  assert.equal((await tutor.nextJson('viewers')).count, 2)

  // A newer snapshot drops patches it already contains.
  assert.equal((await putSnapshot(room, await encryptLiveFrame(document, key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 2 }), 2)).status, 200)
  assert.equal((await viewer.nextJson('snapshot')).seq, 2)
  const third = openSocket(`/api/live/${room.id}/ws`)
  assert.equal((await third.nextJson('hello')).snapshotSeq, 2)
  assert.equal((await decryptLiveFrame(await third.nextBinary(), key)).type, LIVE_FRAME_TYPES.VIEW)

  late.ws.close()
  third.ws.close()
  viewer.ws.close()
  tutor.ws.close()
})

test('viewers are read-only and only the tutor token can publish or stop', async () => {
  const room = await createRoom()
  const other = await createRoom()
  const key = generateLiveKey()
  const frame = await encryptLiveFrame({}, key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 })
  assert.equal((await putSnapshot(room, frame, 1, other.token)).status, 401)
  assert.equal((await api(`/api/live/${room.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${other.token}` } })).status, 401)

  const intruder = openSocket(`/api/live/${room.id}/ws?role=tutor`)
  await intruder.opened
  intruder.ws.send(JSON.stringify({ type: 'auth', token: other.token }))
  assert.equal(await intruder.closed, 4003)

  const viewer = openSocket(`/api/live/${room.id}/ws`)
  await viewer.nextJson('hello')
  viewer.ws.send(new Uint8Array([1, 0, 0, 0, 1, 9, 9, 9]))
  assert.equal(await viewer.closed, 4003)
})

test('stop closes every socket and deletes the relayed board', async () => {
  const room = await createRoom()
  const key = generateLiveKey()
  const { tutor } = await openTutor(room)
  const frame = await encryptLiveFrame({ a: 1 }, key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 })
  assert.equal((await putSnapshot(room, frame, 1)).status, 200)
  const viewer = openSocket(`/api/live/${room.id}/ws`)
  await viewer.nextJson('hello')

  const stopped = await api(`/api/live/${room.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${room.token}` } })
  assert.equal(stopped.status, 200)
  assert.equal(await viewer.closed, 4001)
  assert.equal(await tutor.closed, 4001)
  assert.equal((await api(`/api/live/${room.id}/snapshot`)).status, 410)
})

test('rejects other origins and malformed ids', async () => {
  const response = await fetch(origin + '/api/live', { method: 'POST', headers: { Origin: 'https://evil.example' } })
  assert.equal(response.status, 403)
  assert.equal((await api('/api/live/short/snapshot')).status, 400)
})

test('student strokes reach the tutor only while drawing is allowed, rate-limited', async () => {
  const room = await createRoom()
  const key = generateLiveKey()
  const { tutor } = await openTutor(room)
  const viewer = openSocket(`/api/live/${room.id}/ws`)
  assert.equal((await viewer.nextJson('hello')).draw, false)
  await tutor.nextJson('viewers')
  const stroke = seq => encryptLiveFrame({ id: 'abcdefgh' + seq, path: [['M', 0, 0], ['L', 1, 1]], color: null },
    key, { type: LIVE_FRAME_TYPES.STROKE, seq })

  // Dropped (not closed) while drawing is off.
  viewer.ws.send(await stroke(1))
  tutor.ws.send(JSON.stringify({ type: 'allow-draw', allowed: true }))
  assert.equal((await viewer.nextJson('draw')).allowed, true)
  viewer.ws.send(await stroke(2))
  const forwarded = await tutor.nextBinary()
  assert.equal((await decryptLiveFrame(forwarded, key)).seq, 2)

  const late = openSocket(`/api/live/${room.id}/ws`)
  assert.equal((await late.nextJson('hello')).draw, true)

  for (let seq = 3; seq < 40; seq += 1) viewer.ws.send(await stroke(seq))
  viewer.ws.send('ping')
  await new Promise(resolve => setTimeout(resolve, 300))
  let received = 1
  for (;;) {
    const next = await Promise.race([tutor.next(), new Promise(resolve => setTimeout(() => resolve(null), 200))])
    if (!next) break
    if (next instanceof Uint8Array) received += 1
  }
  assert.equal(received, 20)

  // A viewer that sends anything other than a stroke is still closed.
  viewer.ws.send(await encryptLiveFrame({}, key, { type: LIVE_FRAME_TYPES.PATCH, seq: 1 }))
  assert.equal(await viewer.closed, 4003)
  late.ws.close()
  tutor.ws.close()
})

test('a resumed tutor learns the last held sequence and cannot reuse older ones', async () => {
  const room = await createRoom()
  const key = generateLiveKey()
  const first = await openTutor(room)
  const snapshot = seq => encryptLiveFrame({ objects: [] }, key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq })
  const patch = seq => encryptLiveFrame({ upserts: [], removes: [] }, key, { type: LIVE_FRAME_TYPES.PATCH, seq })
  assert.equal((await putSnapshot(room, await snapshot(1200), 1200)).status, 200)
  for (let seq = 1201; seq <= 1205; seq += 1) first.tutor.ws.send(await patch(seq))
  const viewer = openSocket(`/api/live/${room.id}/ws`)
  await viewer.nextJson('hello')
  // Wait until the relay has stored all five patches.
  for (let count = 0; count < 5;) if ((await viewer.next()) instanceof Uint8Array) count += 1

  const second = await openTutor(room)
  assert.equal(await first.tutor.closed, 4002)
  assert.equal(second.ready.snapshotSeq, 1200)
  assert.equal(second.ready.lastSeq, 1205)

  // A reused sequence is refused with the place to continue from.
  second.tutor.ws.send(await patch(1203))
  assert.deepEqual(await second.tutor.nextJson('stale-seq'), { type: 'stale-seq', lastSeq: 1205 })
  // A patch already inside the stored snapshot is dropped quietly.
  second.tutor.ws.send(await patch(1100))
  // An older snapshot is refused too.
  const stale = await putSnapshot(room, await snapshot(1204), 1204)
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).lastSeq, 1205)
  assert.equal((await putSnapshot(room, await snapshot(1206), 1206)).status, 200)
  assert.equal((await viewer.nextJson('snapshot')).seq, 1206)
  viewer.ws.close()
  second.tutor.ws.close()
})

test('replacing the tutor socket does not tell viewers the tutor went offline', async () => {
  const room = await createRoom()
  const key = generateLiveKey()
  const first = await openTutor(room)
  assert.equal((await putSnapshot(room, await encryptLiveFrame({}, key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq: 1 }), 1)).status, 200)
  const viewer = openSocket(`/api/live/${room.id}/ws`)
  assert.equal((await viewer.nextJson('hello')).tutor, true)
  const second = await openTutor(room)
  assert.equal(await first.tutor.closed, 4002)
  second.tutor.ws.send(JSON.stringify({ type: 'allow-draw', allowed: true }))
  const seen = []
  for (;;) {
    const message = await viewer.next()
    if (message instanceof Uint8Array) continue
    seen.push(message)
    if (message.type === 'draw') break
  }
  // Give a late close event from the old socket time to arrive.
  await new Promise(resolve => setTimeout(resolve, 500))
  seen.push(...viewer.messages.splice(0).filter(message => !(message instanceof Uint8Array)))
  assert.equal(seen.some(message => message.type === 'tutor' && message.connected === false), false)

  // Once the only tutor leaves, viewers are told.
  second.tutor.ws.close()
  assert.equal((await viewer.nextJson('tutor')).connected, false)
  viewer.ws.close()
})

test('unauthenticated tutor sockets are capped by closing the oldest', async () => {
  const room = await createRoom()
  const idle = []
  for (let index = 0; index < 5; index += 1) {
    const socket = openSocket(`/api/live/${room.id}/ws?role=tutor`)
    await socket.opened
    idle.push(socket)
  }
  // The fifth socket pushed out the oldest one, with the code that means "reconnect".
  assert.equal(await idle[0].closed, 4004)
  // A newly opened tutor is never refused and can authenticate.
  const { tutor, ready } = await openTutor(room)
  assert.equal(ready.type, 'ready')
  tutor.ws.close()
  idle.slice(1).forEach(socket => socket.ws.close())
})

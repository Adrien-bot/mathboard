/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { decryptLiveFrame } from '../src/live/liveCrypto.js'
import { LIVE_CLOSE_CODES, LIVE_SESSION_STORAGE_KEY, LIVE_STATUS, LiveTutorSession } from '../src/live/LiveTutorSession.js'

const ROOM = 'R'.repeat(22)
const TOKEN = 'T'.repeat(43)
const KEY = 'K'.repeat(43)
const node = id => ({ id, type: 'rect', left: 0, top: 0, width: 10, height: 10 })
const doc = objects => ({ format: 'mathboard-board', version: 1, title: 'Lesson', objects })

class FakeSocket {
  static all = []
  constructor(url) {
    this.url = url
    this.readyState = 1
    this.sent = []
    FakeSocket.all.push(this)
  }
  static get last() { return FakeSocket.all.at(-1) }
  send(data) { this.sent.push(data) }
  close() { this.readyState = 3 }
  receive(data) { this.onmessage?.({ data }) }
  drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }) }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
async function settle(session) {
  for (let i = 0; i < 6; i += 1) {
    await session.queue
    await tick()
  }
}

function memoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial))
  return { store, setItem: (k, v) => store.set(k, v), getItem: k => store.get(k) ?? null, removeItem: k => store.delete(k) }
}

function makeTutor({ respond = () => ({ ok: true, status: 200 }), storage = memoryStorage(), timers = 'auto' } = {}) {
  let current = doc([node('a')])
  const requests = []
  const scheduled = []
  const tutor = new LiveTutorSession({
    getDocument: async () => current,
    origin: 'https://example.test',
    WebSocketImpl: FakeSocket,
    storage,
    fetchImpl: async (url, init = {}) => {
      requests.push({ method: init.method || 'GET', url, seq: init.headers?.['X-Live-Seq'] })
      if (init.method === 'POST') return { ok: true, status: 201, json: async () => ({ id: ROOM, token: TOKEN }) }
      return respond(url, init)
    },
    setTimer: (fn, ms) => {
      if (timers === 'auto') queueMicrotask(fn)
      else scheduled.push({ fn, ms })
      return scheduled.length || 1
    },
    clearTimer: () => {},
  })
  return { tutor, requests, scheduled, storage, setDocument: next => { current = next } }
}

const savedSession = () => ({ id: ROOM, token: TOKEN, key: KEY })

test('a resumed tutor continues after the last sequence the relay holds', async () => {
  const { tutor, requests, setDocument } = makeTutor()
  tutor.resume(savedSession())
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 1200, lastSeq: 1230, viewers: 1 }))
  await settle(tutor)
  // The reset snapshot comes after every patch an earlier tab left on the relay.
  assert.equal(requests.find(r => r.method === 'PUT').seq, '1231')
  setDocument(doc([node('a'), node('b')]))
  tutor.documentChanged()
  await settle(tutor)
  assert.equal((await decryptLiveFrame(socket.sent.at(-1), KEY)).seq, 1232)
  await tutor.stop()
})

test('a stale-seq reply moves the tutor past the relay and republishes the board', async () => {
  const { tutor, requests } = makeTutor()
  tutor.resume(savedSession())
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 5, lastSeq: 5, viewers: 0 }))
  await settle(tutor)
  socket.receive(JSON.stringify({ type: 'stale-seq', lastSeq: 40 }))
  await settle(tutor)
  assert.equal(requests.filter(r => r.method === 'PUT').at(-1).seq, '41')
  await tutor.stop()
})

test('a 409 on snapshot upload retries after the sequence the relay reports', async () => {
  let conflicts = 1
  const { tutor, requests } = makeTutor({
    respond: (url, init) => init.method === 'PUT' && conflicts-- > 0
      ? { ok: false, status: 409, json: async () => ({ error: 'stale_seq', lastSeq: 70 }) }
      : { ok: true, status: 200 },
  })
  tutor.resume(savedSession())
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 3, lastSeq: 3, viewers: 0 }))
  await settle(tutor)
  const puts = requests.filter(r => r.method === 'PUT').map(r => r.seq)
  assert.deepEqual(puts.slice(0, 2), ['4', '71'])
  await tutor.stop()
})


test('a dropped connection to an ended room ends the session instead of retrying forever', async () => {
  const storage = memoryStorage({ [LIVE_SESSION_STORAGE_KEY]: JSON.stringify(savedSession()) })
  const { tutor, requests } = makeTutor({
    storage,
    respond: (url, init) => (init.method || 'GET') === 'GET' ? { ok: false, status: 410 } : { ok: true, status: 200 },
  })
  tutor.resume(savedSession())
  const sockets = FakeSocket.all.length
  FakeSocket.last.drop(1006)
  await settle(tutor)
  assert.ok(requests.some(r => r.method === 'GET' && r.url.endsWith(`/api/live/${ROOM}/snapshot`)))
  assert.equal(FakeSocket.all.length, sockets, 'no new socket for an ended room')
  assert.equal(tutor.state.status, 'ended')
  assert.equal(tutor.session, null)
  assert.equal(storage.store.has(LIVE_SESSION_STORAGE_KEY), false)
})

test('a dropped connection to a live room reconnects after the probe', async () => {
  const { tutor } = makeTutor({ respond: () => ({ ok: false, status: 404 }) })
  tutor.resume(savedSession())
  const sockets = FakeSocket.all.length
  FakeSocket.last.drop(1006)
  await settle(tutor)
  assert.equal(FakeSocket.all.length, sockets + 1)
  assert.equal(tutor.state.status, 'reconnecting')
  await tutor.stop()
})

test('a replaced tab forgets the session so it can start anew and a reload does not take it back', async () => {
  const storage = memoryStorage({ [LIVE_SESSION_STORAGE_KEY]: JSON.stringify(savedSession()) })
  const { tutor, requests } = makeTutor({ storage })
  tutor.resume(savedSession())
  FakeSocket.last.drop(LIVE_CLOSE_CODES.REPLACED)
  await settle(tutor)
  assert.equal(tutor.state.status, 'replaced')
  assert.equal(tutor.session, null)
  assert.equal(storage.store.has(LIVE_SESSION_STORAGE_KEY), false)
  assert.equal(requests.some(r => r.method === 'DELETE'), false, 'the other tab keeps the room')
  await tutor.start()
  assert.equal(tutor.state.status, 'connecting')
  assert.ok(tutor.session)
  await tutor.stop()
})

test('reattach reconnects a detached session and republishes the board', async () => {
  const { tutor, requests } = makeTutor()
  tutor.resume(savedSession())
  let socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 1, lastSeq: 1, viewers: 0 }))
  await settle(tutor)
  tutor.detach()
  assert.equal(tutor.ws, null)
  tutor.reattach()
  socket = FakeSocket.last
  assert.notEqual(socket.readyState, 3)
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 2, lastSeq: 2, viewers: 0 }))
  await settle(tutor)
  assert.equal(tutor.state.status, 'live')
  assert.equal(requests.filter(r => r.method === 'PUT').at(-1).seq, '3')
  await tutor.stop()
})

test('the session moves only through allowed phases; late events after Stop are ignored', async () => {
  const { tutor, requests } = makeTutor()
  const seen = []
  tutor.onState = state => seen.push(state.status)
  tutor.resume(savedSession())
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 0, lastSeq: 0, viewers: 0 }))
  await settle(tutor)
  await tutor.stop()
  assert.equal(tutor.state.status, LIVE_STATUS.IDLE)
  const puts = requests.filter(r => r.method === 'PUT').length
  // A message or close from the old socket cannot bring the session back.
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 0, lastSeq: 0, viewers: 3 }))
  socket.drop(1006)
  await settle(tutor)
  assert.equal(tutor.state.status, LIVE_STATUS.IDLE)
  assert.equal(requests.filter(r => r.method === 'PUT').length, puts)
  assert.equal(tutor.reattach(), undefined)
  assert.equal(tutor.state.status, LIVE_STATUS.IDLE, 'reattach only follows detach')
  assert.deepEqual(seen.filter((status, index) => status !== seen[index - 1]),
    [LIVE_STATUS.CONNECTING, LIVE_STATUS.LIVE, LIVE_STATUS.IDLE])
})

test('detach keeps the session for a reload but closes the socket', async () => {
  const storage = memoryStorage()
  const { tutor } = makeTutor({ storage })
  await tutor.start()
  const socket = FakeSocket.last
  tutor.detach()
  assert.equal(tutor.state.status, LIVE_STATUS.DETACHED)
  assert.equal(socket.readyState, 3)
  assert.ok(tutor.session)
  assert.ok(storage.store.has(LIVE_SESSION_STORAGE_KEY))
  // A close event for the detached socket does not schedule a reconnect.
  socket.drop(1006)
  assert.equal(tutor.state.status, LIVE_STATUS.DETACHED)
})

test('the wait between published changes grows with the cost of diffing the board', async () => {
  const { tutor, setDocument } = makeTutor()
  let clock = 0
  tutor.now = () => clock
  const slow = tutor.getDocument
  tutor.getDocument = async () => { clock += 200; return slow() }
  assert.equal(tutor.changeDebounceMs, 120)
  tutor.resume(savedSession())
  const socket = FakeSocket.last
  socket.onopen()
  socket.receive(JSON.stringify({ type: 'ready', snapshotSeq: 0, lastSeq: 0, viewers: 0 }))
  await settle(tutor)
  setDocument(doc([node('a'), node('b')]))
  tutor.documentChanged()
  await settle(tutor)
  assert.equal(tutor.changeDebounceMs, 600)
  tutor.getDocument = async () => { clock += 5000; return slow() }
  setDocument(doc([node('a'), node('b'), node('c')]))
  tutor.documentChanged()
  await settle(tutor)
  assert.equal(tutor.changeDebounceMs, 1000, 'capped')
  await tutor.stop()
})

test('a socket closed before it authenticated reconnects instead of ending the session', async () => {
  const storage = memoryStorage({ [LIVE_SESSION_STORAGE_KEY]: JSON.stringify(savedSession()) })
  const { tutor } = makeTutor({ storage, respond: () => ({ ok: false, status: 404 }) })
  tutor.resume(savedSession())
  const sockets = FakeSocket.all.length
  FakeSocket.last.drop(LIVE_CLOSE_CODES.RETRY)
  await settle(tutor)
  assert.equal(tutor.state.status, LIVE_STATUS.RECONNECTING)
  assert.ok(tutor.session)
  assert.ok(storage.store.has(LIVE_SESSION_STORAGE_KEY))
  assert.equal(FakeSocket.all.length, sockets + 1)
  await tutor.stop()
})

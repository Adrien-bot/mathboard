/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { decryptLiveFrame } from '../src/live/liveCrypto.js'
import { LIVE_CLOSE_CODES, LIVE_SESSION_STORAGE_KEY, LiveTutorSession } from '../src/live/LiveTutorSession.js'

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


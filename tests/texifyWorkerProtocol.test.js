/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { WorkerClient, serveWorkerRequests } from '../src/texify/workerProtocol.js'
import { TexoEngine } from '../src/texify/engines/TexoEngine.js'
import { TEXO_INPUT_SIZE } from '../src/texify/texoPreprocess.js'

/** A page/worker pair connected in memory, with the worker side served by `handlers`. */
function connectedWorker(handlers) {
  const page = { terminated: false, terminate() { this.terminated = true } }
  const scope = { postMessage: (data) => queueMicrotask(() => page.onmessage?.({ data })) }
  // structuredClone with a transfer list detaches transferred buffers, as a real worker does.
  page.postMessage = (data, transfer = []) => {
    const copy = structuredClone(data, { transfer })
    queueMicrotask(() => scope.onmessage({ data: copy }))
  }
  const postEvent = serveWorkerRequests(scope, handlers)
  return { page, postEvent }
}

test('requests resolve with the handler value and reject with its error message', async () => {
  const events = []
  const { page } = connectedWorker({
    double: ({ value }) => value * 2,
    fail: () => { throw new Error('nope') },
  })
  const client = new WorkerClient(() => page, { onEvent: (event) => events.push(event) })
  assert.equal(await client.request('double', { value: 21 }), 42)
  await assert.rejects(client.request('fail'), /nope/)
  await assert.rejects(client.request('missing'), /Unknown request: missing/)
})

test('events without an id reach onEvent; a crash rejects pending requests and restarts lazily', async () => {
  const events = []
  let created = 0
  let postEvent
  const client = new WorkerClient(() => {
    created += 1
    const pair = connectedWorker({ wait: () => new Promise(() => {}), ping: () => 'pong' })
    postEvent = pair.postEvent
    return pair.page
  }, { onEvent: (event) => events.push(event) })
  const pending = client.request('wait')
  postEvent('progress', { loaded: 1 })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(events, [{ event: 'progress', loaded: 1 }])
  client._worker.onerror({ message: 'boom' })
  await assert.rejects(pending, /boom/)
  assert.equal(await client.request('ping'), 'pong')
  assert.equal(created, 2)
})

test('an uncloneable payload rejects without leaving a pending request', async () => {
  const { page } = connectedWorker({})
  const client = new WorkerClient(() => page)
  await assert.rejects(client.request('send', { fn: () => {} }))
  assert.equal(client._pending.size, 0)
})

test('Texo forgets it was ready when its worker is restarted after a crash', async () => {
  const pairs = []
  const engine = new TexoEngine({ createWorker: () => { const pair = connectedWorker({ load: () => null }); pairs.push(pair); return pair.page } })
  await engine.preload()
  assert.equal(engine.ready, true)
  pairs[0].page.onerror({ message: 'crash' })
  const reload = engine.preload()
  assert.equal(engine.ready, false)
  await reload
  assert.equal(engine.ready, true)
})

test('Texo renders each ink once, sends a fresh copy per attempt and samples on Retry', async () => {
  let drawn = 0
  const createCanvas = (width, height) => ({
    getContext: () => ({
      fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {},
      getImageData: () => { drawn += 1; return { data: new Uint8ClampedArray(width * height * 4).fill(255) } },
    }),
  })
  const received = []
  const { page } = connectedWorker({ recognize: ({ pixels, sample }) => { received.push({ length: pixels.length, sample }); return 'x' } })
  const engine = new TexoEngine({ createWorker: () => page, createCanvas })
  const input = { strokes: [[{ x: 0, y: 0 }, { x: 10, y: 10 }]], bounds: { left: 0, top: 0, width: 10, height: 10 } }
  assert.equal(await engine.recognize(input, { attempt: 0 }), 'x')
  assert.equal(await engine.recognize(input, { attempt: 1 }), 'x')
  assert.equal(drawn, 1)
  assert.equal(engine.ready, true)
  assert.equal(engine.pixelsFor(input).length, TEXO_INPUT_SIZE * TEXO_INPUT_SIZE, 'cached pixels survive the transfer')
  assert.deepEqual(received, [
    { length: TEXO_INPUT_SIZE * TEXO_INPUT_SIZE, sample: false },
    { length: TEXO_INPUT_SIZE * TEXO_INPUT_SIZE, sample: true },
  ])
})

const fakeCanvas = (width, height) => ({
  getContext: () => ({
    fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {},
    getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) }),
  }),
})
const ink = () => ({ strokes: [[{ x: 0, y: 0 }, { x: 10, y: 10 }], [{ x: 5, y: 0 }]], bounds: { left: 0, top: 0, width: 10, height: 10 } })

test('Texo tags each ink so the worker can reuse its encoder output on Retry', async () => {
  const received = []
  const { page } = connectedWorker({ recognize: (request) => { received.push(request); return 'x' } })
  const engine = new TexoEngine({ createWorker: () => page, createCanvas: fakeCanvas, idleUnloadMs: 0 })
  const first = ink()
  await engine.recognize(first, { attempt: 0 })
  await engine.recognize(first, { attempt: 1 })
  await engine.recognize(ink(), { attempt: 0 })
  assert.equal(received[0].inkId, received[1].inkId)
  assert.notEqual(received[0].inkId, received[2].inkId)
  assert.equal(received[0].strokeCount, 2)
  assert.notEqual(received[0].callId, received[1].callId)
})

test('aborting a recognition sends cancel for that call only', async () => {
  const cancels = []
  let finish
  const { page } = connectedWorker({
    recognize: () => new Promise((resolve) => { finish = resolve }),
    cancel: ({ callId }) => { cancels.push(callId); finish(null) },
  })
  const engine = new TexoEngine({ createWorker: () => page, createCanvas: fakeCanvas, idleUnloadMs: 0 })
  const controller = new AbortController()
  const pending = engine.recognize(ink(), { signal: controller.signal })
  await new Promise((resolve) => setTimeout(resolve, 0))
  controller.abort()
  assert.equal(await pending, null)
  assert.deepEqual(cancels, [1])
})

test('the worker is released after the idle delay and restarts on the next use', async () => {
  let created = 0
  const pages = []
  const engine = new TexoEngine({
    createWorker: () => { created += 1; const { page } = connectedWorker({ load: () => null }); pages.push(page); return page },
    idleUnloadMs: 20,
  })
  await engine.preload()
  assert.equal(engine.ready, true)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(pages[0].terminated, true)
  await engine.preload()
  assert.equal(created, 2)
  engine.dispose()
})

test('Texo remembers the device the worker settled on, follows a fallback, and can re-check', async () => {
  let preference = 'auto'
  const seen = []
  let pair
  const engine = new TexoEngine({
    createWorker: () => {
      pair = connectedWorker({ load: ({ device }) => { seen.push(device); return { device: 'webgpu', probed: true } } })
      return pair.page
    },
    idleUnloadMs: 0,
    devicePreference: { get: () => preference, set: (device) => { preference = device } },
  })
  await engine.preload()
  assert.deepEqual(seen, ['auto'])
  assert.equal(preference, 'webgpu')
  assert.equal(engine.device, 'webgpu')
  pair.postEvent('device', { device: 'wasm', fallback: 'lost' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(preference, 'wasm')
  engine.recheckDevice()
  assert.equal(preference, 'auto')
  assert.equal(engine.ready, false)
  assert.equal(pair.page.terminated, true)
})

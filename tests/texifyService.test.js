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
import { TexifyService, TEXO_ATTEMPTS } from '../src/texify/TexifyService.js'
import { createTexifySettings } from '../src/texify/texifySettings.js'

function memoryStorage() {
  const items = new Map()
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)) }
}

function fakeEngine(id, outputs, { available = true, ready = true } = {}) {
  const calls = []
  return {
    id, available, ready, calls,
    preloads: 0,
    preload() { this.preloads += 1; this.ready = true; return Promise.resolve() },
    recognize: async (input, { attempt }) => {
      calls.push(attempt)
      const output = outputs[calls.length - 1]
      if (output instanceof Error) throw output
      return output ?? null
    },
  }
}

test('candidates are normalised, de-duplicated and validated before they are shown', async () => {
  const texo = fakeEngine('texo', ['x ^ { 2 }', 'x^{2}', '\\bad', 'y'])
  const service = new TexifyService({ engines: [texo], settings: createTexifySettings(memoryStorage()),
    validateLatex: (latex) => !latex.includes('bad') })
  const session = service.createSession({})
  assert.deepEqual(await session.next(), { latex: 'x^{2}', engineId: 'texo', attempt: 0 })
  assert.deepEqual(await session.next(), { latex: 'y', engineId: 'texo', attempt: 3 })
  assert.equal(await session.next(), null)
  assert.deepEqual(texo.calls, [0, 1, 2, 3])
})

test('the on-device engine comes first; MyScript is the last retry when keys exist', async () => {
  const texo = fakeEngine('texo', Array(TEXO_ATTEMPTS).fill('a'))
  const myscript = fakeEngine('myscript', ['b'])
  const service = new TexifyService({ engines: [texo, myscript], settings: createTexifySettings(memoryStorage()) })
  const session = service.createSession({})
  assert.equal((await session.next()).latex, 'a')
  assert.deepEqual(await session.next(), { latex: 'b', engineId: 'myscript', attempt: 0 })
})

test('choosing MyScript puts it first; without keys it is skipped', async () => {
  const settings = createTexifySettings(memoryStorage())
  settings.set({ engine: 'myscript' })
  const texo = fakeEngine('texo', ['a'])
  const myscript = fakeEngine('myscript', ['b'])
  const service = new TexifyService({ engines: [texo, myscript], settings })
  assert.equal((await service.createSession({}).next()).engineId, 'myscript')
  const noKeys = new TexifyService({ engines: [fakeEngine('texo', ['a']), fakeEngine('myscript', ['b'], { available: false })], settings })
  assert.equal((await noKeys.createSession({}).next()).engineId, 'texo')
})

test('a first-time model download is announced before recognition', async () => {
  const texo = fakeEngine('texo', ['a'], { ready: false })
  const service = new TexifyService({ engines: [texo], settings: createTexifySettings(memoryStorage()) })
  const loading = []
  await service.createSession({}).next({ onLoading: (engine) => loading.push(engine.id) })
  assert.deepEqual(loading, ['texo'])
  assert.equal(texo.preloads, 1)
})

test('a slow engine times out and the next step is tried', async () => {
  const slow = { id: 'texo', ready: true, available: true, recognize: () => new Promise(() => {}) }
  const service = new TexifyService({ engines: [slow], settings: createTexifySettings(memoryStorage()), deadlineMs: 10 })
  await assert.rejects(service.createSession({}).next(), (error) => error.code === 'texify_timeout')
})

test('a timed-out or cancelled attempt is told to stop its work', async () => {
  const signals = []
  const slow = { id: 'texo', ready: true, available: true, recognize: (_input, { signal }) => { signals.push(signal); return new Promise(() => {}) } }
  const service = new TexifyService({ engines: [slow], settings: createTexifySettings(memoryStorage()), deadlineMs: 10 })
  await assert.rejects(service.createSession({}).next())
  assert.ok(signals.length >= 1 && signals.every((signal) => signal.aborted))
  const controller = new AbortController()
  const session = new TexifyService({ engines: [slow], settings: createTexifySettings(memoryStorage()) }).createSession({})
  const pending = session.next({ signal: controller.signal })
  controller.abort()
  await assert.rejects(pending)
  assert.equal(signals.at(-1).aborted, true)
})

test('cancelling stops the session immediately', async () => {
  const slow = { id: 'texo', ready: true, available: true, recognize: () => new Promise(() => {}) }
  const service = new TexifyService({ engines: [slow], settings: createTexifySettings(memoryStorage()) })
  const controller = new AbortController()
  const pending = service.createSession({}).next({ signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, (error) => error.code === 'texify_cancelled')
})

test('settings survive bad storage and keep keys trimmed', () => {
  const storage = memoryStorage()
  storage.setItem('mathboard.texify', '{not json')
  const settings = createTexifySettings(storage)
  assert.equal(settings.get().engine, 'texo')
  settings.set({ myscriptApplicationKey: ' app ', myscriptHmacKey: ' hmac ' })
  assert.deepEqual(settings.myscriptKeys(), { applicationKey: 'app', hmacKey: 'hmac' })
})

test('download progress sums all model files and waits for their sizes', async () => {
  const { downloadFraction } = await import('../src/texify/reviewState.js')
  assert.equal(downloadFraction({}), null)
  assert.equal(downloadFraction({ a: { loaded: 10 } }), null)
  assert.equal(downloadFraction({ a: { loaded: 10, total: 40 }, b: { loaded: 30, total: 60 } }), 0.4)
  assert.equal(downloadFraction({ a: { loaded: 50, total: 40 } }), 1)
})

test('a model that fails to load is not retried for every attempt; MyScript is tried next', async () => {
  const texo = fakeEngine('texo', ['x'], { ready: false })
  texo.preload = function () { this.preloads += 1; return Promise.reject(new Error('download stalled')) }
  const myscript = fakeEngine('myscript', ['y'])
  const service = new TexifyService({ engines: [texo, myscript], settings: createTexifySettings(memoryStorage()) })
  const session = service.createSession({})
  assert.deepEqual(await session.next(), { latex: 'y', engineId: 'myscript', attempt: 0 })
  assert.equal(texo.preloads, 1)
  assert.equal(texo.calls.length, 0)
})

test('a model that fails to load reports its error once when there is no fallback', async () => {
  const texo = fakeEngine('texo', ['x'], { ready: false })
  texo.preload = function () { this.preloads += 1; return Promise.reject(new Error('download stalled')) }
  const service = new TexifyService({ engines: [texo], settings: createTexifySettings(memoryStorage()) })
  await assert.rejects(service.createSession({}).next(), /download stalled/)
  assert.equal(texo.preloads, 1)
})

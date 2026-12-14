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
import { createPatchingCache, disableCeilMode } from '../src/texify/texoModelPatch.js'

const encode = (text) => new TextEncoder().encode(text)
const attribute = (value) => Uint8Array.from([0x0a, 0x09, ...encode('ceil_mode'), 0x18, value, 0xa0, 0x01, 0x02])
const model = () => Uint8Array.from([1, 2, 3, ...attribute(1), 4, 5])

test('ceil_mode is switched off in place, and nothing else changes', () => {
  const bytes = model()
  assert.equal(disableCeilMode(bytes), 1)
  assert.deepEqual([...bytes], [1, 2, 3, ...attribute(0), 4, 5])
  assert.equal(disableCeilMode(bytes), 0, 'already patched')
  assert.equal(disableCeilMode(Uint8Array.from([0x0a, 0x09, ...encode('ceil_mode')])), 0, 'truncated attribute')
})

function memoryCache() {
  const entries = new Map()
  return {
    entries,
    match: async (key) => (entries.has(key) ? new Response(entries.get(key).slice()) : undefined),
    put: async (key, response) => { entries.set(key, new Uint8Array(await response.arrayBuffer())) },
  }
}

const ENCODER = 'https://example.test/m/resolve/rev/onnx/encoder_model.onnx'

test('the first download of a patched file is patched, and the cache keeps the original', async () => {
  const store = memoryCache()
  const progress = []
  let downloads = 0
  const cache = createPatchingCache({
    openCache: async () => store,
    fetchFile: async () => { downloads += 1; return new Response(model(), { headers: { 'content-length': String(model().length) } }) },
    onProgress: (event) => progress.push(event.loaded),
  })
  const first = new Uint8Array(await (await cache.match(ENCODER)).arrayBuffer())
  assert.deepEqual([...first], [1, 2, 3, ...attribute(0), 4, 5])
  assert.deepEqual([...store.entries.get(ENCODER)], [...model()], 'original bytes are cached')
  assert.equal(progress.at(-1), model().length)
  const second = new Uint8Array(await (await cache.match(ENCODER)).arrayBuffer())
  assert.deepEqual(second, first)
  assert.equal(downloads, 1, 'later loads come from the cache')
  await cache.put(ENCODER, new Response(model()))
  assert.deepEqual([...store.entries.get(ENCODER)], [...model()])
})

test('other files pass straight through to the browser cache', async () => {
  const store = memoryCache()
  const cache = createPatchingCache({ openCache: async () => store, fetchFile: async () => assert.fail('no download') })
  assert.equal(await cache.match('https://example.test/tokenizer.json'), undefined)
  await cache.put('https://example.test/tokenizer.json', new Response('{}'))
  assert.equal(await (await cache.match('https://example.test/tokenizer.json')).text(), '{}')
})

test('without a usable browser cache, patched files are still served', async () => {
  const cache = createPatchingCache({ openCache: async () => { throw new Error('blocked') }, fetchFile: async () => new Response(model()) })
  const bytes = new Uint8Array(await (await cache.match(ENCODER)).arrayBuffer())
  assert.equal(bytes[3 + 12], 0)
})

test('local-path lookups are not downloaded, so a page fallback is never read as a model', async () => {
  const store = memoryCache()
  const cache = createPatchingCache({ openCache: async () => store, fetchFile: async () => assert.fail('no download') })
  assert.equal(await cache.match('/models/m/onnx/encoder_model.onnx'), undefined)
  assert.equal(store.entries.size, 0)
})

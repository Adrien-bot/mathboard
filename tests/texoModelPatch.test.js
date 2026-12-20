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
import { createPatchingCache, disableCeilMode, fetchModelFile } from '../src/texify/texoModelPatch.js'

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

test('other files are downloaded once, stored unchanged, and served from the cache after', async () => {
  const store = memoryCache()
  let downloads = 0
  const cache = createPatchingCache({ openCache: async () => store, fetchFile: async () => { downloads += 1; return new Response('{}') } })
  const url = 'https://example.test/m/resolve/rev/tokenizer.json'
  assert.equal(await (await cache.match(url)).text(), '{}')
  assert.equal(await (await cache.match(url)).text(), '{}')
  assert.equal(downloads, 1)
  assert.equal(new TextDecoder().decode(store.entries.get(url)), '{}')
  await cache.put('https://example.test/other.json', new Response('[]'))
  assert.equal(new TextDecoder().decode(store.entries.get('https://example.test/other.json')), '[]')
})

test('HTTP errors are left to transformers.js, so optional files can be missing', async () => {
  const cache = createPatchingCache({ openCache: async () => memoryCache(), fetchFile: async () => new Response('no', { status: 404 }) })
  assert.equal(await cache.match('https://example.test/m/resolve/rev/generation_config.json'), undefined)
})

test('network failures and cut-off transfers are retried, then reported with the host', async () => {
  const progress = []
  let calls = 0
  const flaky = createPatchingCache({
    openCache: async () => memoryCache(), wait: async () => {},
    onProgress: (event) => progress.push(event.file),
    fetchFile: async () => {
      calls += 1
      if (calls === 1) throw new TypeError('NetworkError when attempting to fetch resource.')
      if (calls === 2) return new Response(model().slice(0, 4), { headers: { 'content-length': String(model().length) } })
      return new Response(model(), { headers: { 'content-length': String(model().length) } })
    },
  })
  const bytes = new Uint8Array(await (await flaky.match(ENCODER)).arrayBuffer())
  assert.equal(calls, 3)
  assert.deepEqual([...bytes], [1, 2, 3, ...attribute(0), 4, 5])
  assert.equal(progress.at(-1), 'onnx/encoder_model.onnx')

  const down = createPatchingCache({
    openCache: async () => memoryCache(), wait: async () => {},
    fetchFile: async () => { throw new TypeError('NetworkError when attempting to fetch resource.') },
  })
  await assert.rejects(down.match(ENCODER), /download the recognizer model from example\.test \(NetworkError/)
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

test('compressed responses whose decoded body is longer than Content-Length download in one go', async () => {
  const body = encode('{"tokenizer": "' + 'x'.repeat(5000) + '"}')
  const progress = []
  for (const headers of [
    { 'content-length': '900', 'content-encoding': 'gzip' },
    // A cross-origin response may hide Content-Encoding from the page.
    { 'content-length': '900' },
  ]) {
    let calls = 0
    const cache = createPatchingCache({
      openCache: async () => memoryCache(), wait: async () => {},
      onProgress: (event) => progress.push(event),
      fetchFile: async () => { calls += 1; return new Response(body, { headers }) },
    })
    const bytes = new Uint8Array(await (await cache.match('https://example.test/repo/resolve/main/tokenizer.json')).arrayBuffer())
    assert.equal(calls, 1, 'not retried')
    assert.deepEqual([...bytes], [...body])
  }
  assert.ok(progress.every(({ loaded, total }) => loaded <= total))
})

test('known model files must have their exact size; compressed unknown files are used but not cached', async () => {
  const rev = 'b2668efe5112082846fde4d446b9bfaab3989533'
  const known = `https://example.test/alephpi/FormulaNet/resolve/${rev}/tokenizer.json`
  // Cut off mid-file behind gzip: refused (and retried), never cached.
  const store = memoryCache()
  let calls = 0
  const cut = createPatchingCache({
    openCache: async () => store, wait: async () => {}, retries: 1,
    fetchFile: async () => { calls += 1; return new Response(encode('x'.repeat(5000)), { headers: { 'content-length': '900', 'content-encoding': 'gzip' } }) },
  })
  await assert.rejects(cut.match(known), /got 5000 of 17318 bytes/)
  assert.equal(calls, 2)
  assert.equal(store.entries.size, 0)

  // The full file is accepted and cached even though Content-Length is the compressed size.
  const full = createPatchingCache({
    openCache: async () => store, wait: async () => {},
    fetchFile: async () => new Response(encode('y'.repeat(17318)), { headers: { 'content-length': '900', 'content-encoding': 'br' } }),
  })
  assert.equal((await (await full.match(known)).arrayBuffer()).byteLength, 17318)
  assert.ok(store.entries.has(known))

  // A self-hosted file of unknown size sent compressed is served but not kept.
  const other = 'https://example.test/m/resolve/other-rev/tokenizer.json'
  const unknown = createPatchingCache({
    openCache: async () => store, wait: async () => {},
    fetchFile: async () => new Response(encode('z'.repeat(3000)), { headers: { 'content-length': '900', 'content-encoding': 'gzip' } }),
  })
  assert.equal((await (await unknown.match(other)).arrayBuffer()).byteLength, 3000)
  assert.equal(store.entries.has(other), false)
})

test('model files bundled with the desktop app are read from the app and never copied into the cache', async () => {
  const store = memoryCache()
  const urls = []
  const cache = createPatchingCache({
    openCache: async () => store,
    bundledOrigin: 'tauri://localhost',
    fetchFile: async (url) => { urls.push(url); return new Response('{"a":1}') },
  })
  const key = 'tauri://localhost/texify-model/alephpi/FormulaNet/resolve/rev/config.json'
  assert.equal(await (await cache.match(key)).text(), '{"a":1}')
  assert.deepEqual(urls, [key])
  assert.equal(await store.match(key), undefined)
  await cache.put(key, new Response('{"a":1}'))
  assert.equal(await store.match(key), undefined)
  assert.equal(await cache.match('/models/alephpi/FormulaNet/config.json'), undefined)
})

test('model files are fetched without a Referer (Hugging Face rejects *.workers.dev referers)', async () => {
  const calls = []
  const fake = (input, init) => { calls.push({ input, init }); return Promise.resolve('ok') }
  await fetchModelFile('https://huggingface.co/x/config.json', { headers: { Range: 'bytes=0-0' } }, fake)
  await fetchModelFile('https://huggingface.co/x/model.onnx', undefined, fake)
  assert.equal(calls[0].init.referrerPolicy, 'no-referrer')
  assert.deepEqual(calls[0].init.headers, { Range: 'bytes=0-0' })
  assert.equal(calls[1].init.referrerPolicy, 'no-referrer')
})

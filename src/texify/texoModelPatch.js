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

/**
 * Model-file fixes applied in the browser, so the published Texo files can be
 * used on WebGPU without hosting modified copies.
 *
 * The encoder's only MaxPool (2×2 kernel, stride 1, no padding) sets
 * ceil_mode=1, which the WebGPU backend rejects. With stride 1, ceil and floor
 * rounding give the same output size, so ceil_mode=0 computes exactly the same
 * result (verified on the CROHME test images).
 */

const encoder = new TextEncoder()
// AttributeProto { name: "ceil_mode" (field 1), i: 1 (field 3, varint) }, as serialized by ONNX.
const CEIL_MODE_ON = Uint8Array.from([0x0a, 0x09, ...encoder.encode('ceil_mode'), 0x18, 0x01])

function indexOf(bytes, pattern, from = 0) {
  outer: for (let index = from; index <= bytes.length - pattern.length; index += 1) {
    for (let offset = 0; offset < pattern.length; offset += 1) {
      if (bytes[index + offset] !== pattern[offset]) continue outer
    }
    return index
  }
  return -1
}

/** Turns ceil_mode off in place; returns how many attributes were changed. */
export function disableCeilMode(bytes) {
  let changed = 0
  for (let at = indexOf(bytes, CEIL_MODE_ON); at !== -1; at = indexOf(bytes, CEIL_MODE_ON, at + CEIL_MODE_ON.length)) {
    bytes[at + CEIL_MODE_ON.length - 1] = 0x00
    changed += 1
  }
  return changed
}

/** Files that need a fix, keyed by the end of their download URL. */
export const TEXO_MODEL_PATCHES = Object.freeze([
  { suffix: '/onnx/encoder_model.onnx', apply: disableCeilMode },
])

/**
 * Wraps a Cache API cache for transformers.js (`env.customCache`): patched
 * files are served from the wrapper, with the original bytes kept in the
 * underlying cache. Missing patched files are downloaded here, so the first
 * load is patched too; `onProgress` reports that download.
 */
export function createPatchingCache({ openCache, fetchFile = (url) => fetch(url), patches = TEXO_MODEL_PATCHES, onProgress = () => {} }) {
  let cachePromise = null
  const cache = () => (cachePromise ??= openCache().catch(() => null))
  const patchFor = (key) => patches.find(({ suffix }) => String(key).endsWith(suffix))
  // transformers.js also probes a local path first; only absolute URLs can be downloaded.
  const isRemote = (key) => /^https?:\/\//i.test(String(key))

  async function download(url) {
    const response = await fetchFile(url)
    if (!response.ok) return null
    const total = Number(response.headers.get('content-length')) || 0
    if (!response.body || !total) return new Uint8Array(await response.arrayBuffer())
    const bytes = new Uint8Array(total)
    const reader = response.body.getReader()
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes.set(value, loaded)
      loaded += value.length
      onProgress({ url, loaded, total })
    }
    return loaded === total ? bytes : bytes.subarray(0, loaded)
  }

  return {
    async match(key) {
      const store = await cache()
      const patch = patchFor(key)
      if (!patch) return store?.match(key)
      if (!isRemote(key)) return undefined
      const cached = await store?.match(key)
      let bytes = cached ? new Uint8Array(await cached.arrayBuffer()) : await download(String(key))
      if (!bytes) return undefined
      if (!cached) await store?.put(key, new Response(bytes.slice())).catch(() => {})
      patch.apply(bytes)
      return new Response(bytes, { headers: { 'content-length': String(bytes.length) } })
    },
    async put(key, response) {
      // Patched files were already stored, unpatched, by match().
      if (patchFor(key)) return
      const store = await cache()
      await store?.put(key, response)
    },
  }
}

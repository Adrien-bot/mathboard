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

/** The model revision the app is pinned to (huggingface.co/alephpi/FormulaNet). */
export const TEXO_MODEL_REVISION = 'b2668efe5112082846fde4d446b9bfaab3989533'

/**
 * Exact sizes of the files of the pinned revision (from the Hugging Face tree API).
 * A download is only accepted, and cached, when it has exactly this many bytes,
 * whatever Content-Length or Content-Encoding said.
 */
export const TEXO_MODEL_FILE_SIZES = Object.freeze(Object.fromEntries(Object.entries({
  'config.json': 5014,
  'generation_config.json': 213,
  'special_tokens_map.json': 552,
  'tokenizer.json': 17318,
  'tokenizer_config.json': 936,
  'onnx/config.json': 5065,
  'onnx/generation_config.json': 213,
  'onnx/special_tokens_map.json': 552,
  'onnx/tokenizer.json': 17318,
  'onnx/tokenizer_config.json': 936,
  'onnx/encoder_model.onnx': 54168561,
  'onnx/decoder_model.onnx': 25872372,
  'onnx/decoder_model_merged.onnx': 25946299,
  'onnx/decoder_with_past_model.onnx': 20337816,
}).map(([path, size]) => [`${TEXO_MODEL_REVISION}/${path}`, size])))

/** Files that need a fix, keyed by the end of their download URL. */
export const TEXO_MODEL_PATCHES = Object.freeze([
  { suffix: '/onnx/encoder_model.onnx', apply: disableCeilMode },
])

/**
 * fetch() for model files: sends no Referer. Hugging Face answers 404, without
 * CORS headers, to any request whose Referer is a *.workers.dev page (checked
 * 2026-12-20), which the browser reports as a network error. The default
 * referrer policy sends the page origin cross-origin, so it must be dropped.
 */
export function fetchModelFile(input, init = {}, fetchImpl = globalThis.fetch) {
  return fetchImpl(input, { ...init, referrerPolicy: 'no-referrer' })
}

/**
 * Wraps a Cache API cache for transformers.js (`env.customCache`) and becomes
 * the model-file loader: every remote file is served from here, downloaded with
 * retries when it is not cached yet, and stored unchanged. Files with a patch
 * are patched on the way out, so the cache always keeps the original bytes.
 * `onProgress` reports downloads by file path inside the model repository.
 */
export function createPatchingCache({
  openCache, fetchFile = (url) => fetchModelFile(url), patches = TEXO_MODEL_PATCHES, onProgress = () => {},
  expectedSizes = TEXO_MODEL_FILE_SIZES,
  bundledOrigin = globalThis.location?.origin,
  retries = 2, retryDelayMs = 1000, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  let cachePromise = null
  const cache = () => (cachePromise ??= openCache().catch(() => null))
  const patchFor = (key) => patches.find(({ suffix }) => String(key).endsWith(suffix))
  // transformers.js also probes a local path first; only absolute URLs can be downloaded.
  // Any scheme with a host counts: the desktop app serves bundled files from tauri://localhost.
  const isRemote = (key) => /^[a-z][a-z0-9+.-]*:\/\//i.test(String(key))
  // Files shipped with the app (fork desktop build) are read in place, never copied into the cache.
  const isBundled = (key) => {
    if (!bundledOrigin || bundledOrigin === 'null') return false
    // A prefix test: URL.origin is "null" for custom schemes such as tauri: in some engines.
    return String(key).startsWith(bundledOrigin + '/')
  }

  async function downloadOnce(url) {
    const response = await fetchFile(url)
    if (!response.ok) return { status: response.status }
    const expected = expectedSizes[modelFileKey(url)]
    // Known files must have exactly their size. Others are trusted unless the body
    // was compressed, where fetch() cannot tell a clean cut from the real end.
    const finish = (bytes, lengthChecked) => {
      if (expected !== undefined && bytes.length !== expected) {
        throw new Error(`got ${bytes.length} of ${expected} bytes`)
      }
      return { bytes, verified: expected !== undefined || lengthChecked }
    }
    // fetch() hands back decoded bytes, while Content-Length counts the bytes on the
    // wire: with gzip/br (declared, or hidden from a cross-origin page) the body is
    // longer. The header then only sizes the first buffer and the progress bar.
    const encoding = (response.headers.get('content-encoding') || 'identity').trim().toLowerCase()
    let compressed = encoding !== 'identity'
    const announced = Number(response.headers.get('content-length')) || 0
    if (!response.body || !announced) return finish(new Uint8Array(await response.arrayBuffer()), !compressed)
    let bytes = new Uint8Array(announced)
    const reader = response.body.getReader()
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (loaded + value.length > bytes.length) {
        compressed = true
        const grown = new Uint8Array(Math.max(bytes.length * 2, loaded + value.length))
        grown.set(bytes.subarray(0, loaded))
        bytes = grown
      }
      bytes.set(value, loaded)
      loaded += value.length
      onProgress({ file: modelFilePath(url), loaded, total: Math.max(announced, loaded) })
    }
    if (!compressed && loaded !== announced) throw new Error('download ended early')
    return finish(loaded === bytes.length ? bytes : bytes.slice(0, loaded), !compressed)
  }

  /** Network failures and cut-off transfers are retried; HTTP errors are answered at once. */
  async function download(url) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await downloadOnce(url)
      } catch (error) {
        if (attempt >= retries) throw downloadError(url, error)
        await wait(retryDelayMs * (attempt + 1))
      }
    }
  }

  return {
    async match(key) {
      if (!isRemote(key)) return undefined
      const store = await cache()
      const patch = patchFor(key)
      const cached = await store?.match(key)
      if (cached && !patch) return cached
      let bytes
      if (cached) {
        bytes = new Uint8Array(await cached.arrayBuffer())
      } else {
        const result = await download(String(key))
        // Let transformers.js report HTTP errors (a missing optional file is normal).
        if (!result.bytes) return undefined
        bytes = result.bytes
        // A file whose length could not be checked is used once but not kept.
        if (result.verified && !isBundled(key)) await store?.put(key, new Response(bytes.slice(), { headers: { 'content-length': String(bytes.length) } })).catch(() => {})
      }
      patch?.apply(bytes)
      return new Response(bytes, { headers: { 'content-length': String(bytes.length) } })
    },
    async put(key, response) {
      // Files downloaded by match() are already stored, unpatched.
      if (isRemote(key) && (isBundled(key) || patchFor(key) || await (await cache())?.match(key))) return
      const store = await cache()
      await store?.put(key, response)
    },
  }
}

/** "<revision>/onnx/encoder_model.onnx" from ".../resolve/<revision>/onnx/encoder_model.onnx". */
export function modelFileKey(url) {
  const path = new URL(url).pathname
  const at = path.indexOf('/resolve/')
  return at === -1 ? path.split('/').pop() : path.slice(at + '/resolve/'.length)
}

/** "onnx/encoder_model.onnx" from ".../resolve/<revision>/onnx/encoder_model.onnx". */
export function modelFilePath(url) {
  const path = new URL(url).pathname
  const at = path.indexOf('/resolve/')
  return at === -1 ? path.split('/').pop() : path.slice(at + '/resolve/'.length).split('/').slice(1).join('/')
}

function downloadError(url, cause) {
  const host = new URL(url).host
  const reason = String(cause?.message || cause || 'network error')
  const error = new Error(`Couldn't download the recognizer model from ${host} (${reason}). `
    + `Check the connection, or whether a browser extension or network filter blocks ${host} or its download host *.hf.co.`)
  error.cause = cause
  return error
}

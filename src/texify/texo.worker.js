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
 * Texo LaTeX recognizer in a module worker. transformers.js and the ONNX
 * Runtime WebAssembly files load only here, on the first Texify use.
 */

import { env, VisionEncoderDecoderModel, PreTrainedTokenizer, Tensor, cat } from '@huggingface/transformers'
import ortWasmUrl from '@texify-ort/ort-wasm-simd-threaded.jsep.wasm?url'
import ortFactoryUrl from '@texify-ort/ort-wasm-simd-threaded.jsep.mjs?url'
import { TEXO_INPUT_SIZE } from './texoPreprocess.js'

env.allowLocalModels = false
env.backends.onnx.wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortFactoryUrl }
// Pages without cross-origin isolation cannot share memory between threads.
env.backends.onnx.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, globalThis.navigator?.hardwareConcurrency || 1) : 1

let loading = null
let model = null
let tokenizer = null

function load(config) {
  if (!loading) {
    env.remoteHost = config.remoteHost
    env.remotePathTemplate = config.remotePathTemplate
    const progress_callback = (event) => {
      if (event.status === 'progress') {
        self.postMessage({ type: 'progress', file: event.file, loaded: event.loaded, total: event.total })
      }
    }
    loading = Promise.all([
      VisionEncoderDecoderModel.from_pretrained(config.model, {
        revision: config.revision, dtype: 'fp32', device: 'wasm', progress_callback,
      }),
      PreTrainedTokenizer.from_pretrained(config.model, { revision: config.revision }),
    ]).then(([loadedModel, loadedTokenizer]) => {
      model = loadedModel
      tokenizer = loadedTokenizer
    }, (error) => {
      loading = null
      throw error
    })
  }
  return loading
}

async function recognize({ pixels, sample }) {
  const size = TEXO_INPUT_SIZE
  const channel = new Tensor('float32', pixels, [1, 1, size, size])
  const inputs = cat([channel, channel, channel], 1)
  const options = sample
    ? { do_sample: true, temperature: 0.6, top_k: 5 }
    : {}
  const output = await model.generate({ inputs, max_new_tokens: 300, ...options })
  return tokenizer.batch_decode(output, { skip_special_tokens: true })[0] ?? ''
}

self.onmessage = async ({ data }) => {
  const { id, type } = data
  try {
    if (type === 'load') {
      await load(data.config)
      self.postMessage({ type: 'ready', id })
      return
    }
    if (type === 'recognize') {
      await load(data.config)
      const text = await recognize(data)
      self.postMessage({ type: 'result', id, text })
    }
  } catch (error) {
    self.postMessage({ type: 'error', id, message: String(error?.message || error) })
  }
}

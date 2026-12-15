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

import {
  env, VisionEncoderDecoderModel, PreTrainedTokenizer, Tensor, cat,
  StoppingCriteria, InterruptableStoppingCriteria,
} from '@huggingface/transformers'
import ortWasmUrl from '@texify-ort/ort-wasm-simd-threaded.jsep.wasm?url'
import ortFactoryUrl from '@texify-ort/ort-wasm-simd-threaded.jsep.mjs?url'
import { TEXO_INPUT_SIZE } from './texoPreprocess.js'
import { serveWorkerRequests } from './workerProtocol.js'
import { endsInRunawayRepetition, maxTokensForInk } from './texoDecoding.js'
import { createPatchingCache } from './texoModelPatch.js'

env.allowLocalModels = false
env.backends.onnx.wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortFactoryUrl }
// Pages without cross-origin isolation cannot share memory between threads.
env.backends.onnx.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, globalThis.navigator?.hardwareConcurrency || 1) : 1

// Model files are downloaded (with retries), cached and patched by this wrapper (see texoModelPatch.js).
env.useBrowserCache = false
env.useCustomCache = true
env.customCache = createPatchingCache({
  openCache: () => caches.open('transformers-cache'),
  onProgress: ({ file, loaded, total }) => postEvent('progress', { file, loaded, total }),
})

/** Where each model file runs. The decoder's many tiny steps stay on the CPU, where they are cheapest. */
const DEVICE_MAPS = Object.freeze({
  wasm: 'wasm',
  webgpu: { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
})

let loading = null
let model = null
let tokenizer = null
let device = 'wasm'

async function loadModel(config, target) {
  const progress_callback = (event) => {
    if (event.status === 'progress') {
      postEvent('progress', { file: event.file, loaded: event.loaded, total: event.total })
    }
  }
  const loaded = await VisionEncoderDecoderModel.from_pretrained(config.model, {
    revision: config.revision, dtype: 'fp32', device: DEVICE_MAPS[target], progress_callback,
  })
  // transformers.js 3.x drops `encoder_outputs` for vision encoder-decoders unless it is a forward parameter.
  if (!loaded.forward_params.includes('encoder_outputs')) {
    loaded.forward_params = [...loaded.forward_params, 'encoder_outputs']
  }
  return loaded
}

const SOFTWARE_ADAPTER = /swiftshader|llvmpipe|lavapipe|software|microsoft basic render/i

/** 'hardware', 'software' (a CPU emulating a GPU), or false when WebGPU is missing. */
async function webGpuAdapter() {
  try {
    const adapter = await globalThis.navigator?.gpu?.requestAdapter()
    if (!adapter) return false
    const info = adapter.info || {}
    const name = [info.vendor, info.architecture, info.device, info.description].join(' ')
    return adapter.isFallbackAdapter || info.isFallbackAdapter || SOFTWARE_ADAPTER.test(name) ? 'software' : 'hardware'
  } catch {
    return false
  }
}

/**
 * Fastest of a few encoder runs on a blank page; the first run also compiles GPU
 * shaders. Gives up (Infinity) as soon as one run takes longer than `giveUpAfterMs`,
 * so a slow GPU costs one run rather than several.
 */
async function timeEncoder(candidate, runs, { giveUpAfterMs = Infinity } = {}) {
  const size = TEXO_INPUT_SIZE
  const blank = new Tensor('float32', new Float32Array(3 * size * size), [1, 3, size, size])
  let best = Infinity
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now()
    await candidate._prepare_encoder_decoder_kwargs_for_generation({
      inputs_tensor: blank, model_inputs: { pixel_values: blank }, model_input_name: 'pixel_values',
      generation_config: candidate.generation_config,
    })
    const elapsed = performance.now() - started
    if (elapsed > giveUpAfterMs) return Infinity
    if (run > 0 || runs === 1) best = Math.min(best, elapsed)
  }
  return best
}

/**
 * Loads the model on `preferred` ('wasm' | 'webgpu' | 'auto'). 'auto' times the
 * image encoder on both and keeps the faster one; any WebGPU failure falls back
 * to the CPU. Resolves with the device in use and, after a probe, the timings.
 */
function load(config, preferred = 'wasm') {
  if (!loading) {
    env.remoteHost = config.remoteHost
    env.remotePathTemplate = config.remotePathTemplate
    loading = (async () => {
      const [loadedTokenizer, gpu] = await Promise.all([
        PreTrainedTokenizer.from_pretrained(config.model, { revision: config.revision }),
        preferred === 'wasm' ? false : webGpuAdapter(),
      ])
      tokenizer = loadedTokenizer
      const result = { device: 'wasm', probed: false }
      if (gpu && preferred === 'webgpu') {
        try {
          model = await loadModel(config, 'webgpu')
          await timeEncoder(model, 1)
          device = result.device = 'webgpu'
          return result
        } catch (error) {
          await model?.dispose().catch(() => {})
          model = null
          result.fallback = String(error?.message || error)
        }
      }
      model = await loadModel(config, 'wasm')
      device = 'wasm'
      // 'auto' never picks a software adapter: it is always slower than the CPU path.
      if (gpu === 'hardware' && preferred === 'auto') {
        result.probed = true
        result.wasmMs = Math.round(await timeEncoder(model, 2))
        try {
          const candidate = await loadModel(config, 'webgpu')
          // The first run compiles shaders; allow for that, but not for a GPU that is plainly slow.
          const webgpuMs = await timeEncoder(candidate, 3, { giveUpAfterMs: Math.max(5000, 20 * result.wasmMs) })
          result.webgpuMs = Number.isFinite(webgpuMs) ? Math.round(webgpuMs) : null
          // Keep WebGPU only when it is clearly faster: it costs a second runtime.
          if (webgpuMs < result.wasmMs * 0.8) {
            await model.dispose().catch(() => {})
            model = candidate
            device = result.device = 'webgpu'
          } else {
            await candidate.dispose().catch(() => {})
          }
        } catch (error) {
          result.fallback = String(error?.message || error)
        }
      }
      return result
    })().catch((error) => {
      loading = null
      // Say which step failed; download errors already name their host.
      const message = String(error?.message || error)
      if (/^Couldn't download/.test(message)) throw error
      throw new Error(`Loading the on-device recognizer failed: ${message}`, { cause: error })
    })
  }
  return loading
}

/** After a WebGPU failure mid-session: reload on the CPU and tell the page. */
async function fallBackToWasm(config, error) {
  await model?.dispose().catch(() => {})
  model = null
  loading = null
  encoded = { inkId: null, inputs: null, outputs: null }
  await load(config, 'wasm')
  postEvent('device', { device: 'wasm', fallback: String(error?.message || error) })
}

/** Stops a sequence that keeps repeating itself instead of reaching its end token. */
class RunawayRepetitionCriteria extends StoppingCriteria {
  _call(inputIds) {
    return inputIds.map((tokens) => endsInRunawayRepetition(tokens))
  }
}

// Cancel stops decoding between two tokens; the request then resolves with null.
// Each call has its own switch, so a late cancel can never stop the next call.
const interruptions = new Map()
const cancelledEarly = new Set()
const runaway = new RunawayRepetitionCriteria()

// The image encoder is about 75% of the work: Retry on the same ink reuses its output.
let encoded = { inkId: null, inputs: null, outputs: null }

async function encode(inkId, pixels) {
  if (inkId !== null && encoded.inkId === inkId) return encoded
  const size = TEXO_INPUT_SIZE
  const channel = new Tensor('float32', pixels, [1, 1, size, size])
  const inputs = cat([channel, channel, channel], 1)
  const { encoder_outputs: outputs } = await model._prepare_encoder_decoder_kwargs_for_generation({
    inputs_tensor: inputs, model_inputs: { pixel_values: inputs }, model_input_name: 'pixel_values',
    generation_config: model.generation_config,
  })
  encoded = { inkId, inputs, outputs }
  return encoded
}

async function recognize({ callId, inkId = null, pixels, sample, strokeCount }) {
  const interruption = new InterruptableStoppingCriteria()
  if (cancelledEarly.delete(callId)) return null
  interruptions.set(callId, interruption)
  try {
    return await decode({ interruption, inkId, pixels, sample, strokeCount })
  } finally {
    interruptions.delete(callId)
  }
}

async function decode({ interruption, inkId, pixels, sample, strokeCount }) {
  const { inputs, outputs } = await encode(inkId, pixels)
  if (interruption.interrupted) return null
  const options = sample ? { do_sample: true, temperature: 0.6, top_k: 5 } : {}
  const output = await model.generate({
    // With encoder_outputs given, generate skips the encoder and only decodes.
    inputs,
    encoder_outputs: outputs,
    max_new_tokens: maxTokensForInk(strokeCount),
    stopping_criteria: [interruption, runaway],
    ...options,
  })
  if (interruption.interrupted) return null
  return tokenizer.batch_decode(output, { skip_special_tokens: true })[0] ?? ''
}

const postEvent = serveWorkerRequests(self, {
  load: ({ config, device: preferred }) => load(config, preferred),
  recognize: async (request) => {
    await load(request.config, request.device)
    try {
      return await recognize(request)
    } catch (error) {
      if (device !== 'webgpu') throw error
      await fallBackToWasm(request.config, error)
      return recognize(request)
    }
  },
  cancel: ({ callId }) => {
    const interruption = interruptions.get(callId)
    if (interruption) interruption.interrupt()
    else cancelledEarly.add(callId)
  },
})

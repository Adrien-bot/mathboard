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
        postEvent('progress', { file: event.file, loaded: event.loaded, total: event.total })
      }
    }
    loading = Promise.all([
      VisionEncoderDecoderModel.from_pretrained(config.model, {
        revision: config.revision, dtype: 'fp32', device: 'wasm', progress_callback,
      }),
      PreTrainedTokenizer.from_pretrained(config.model, { revision: config.revision }),
    ]).then(([loadedModel, loadedTokenizer]) => {
      // transformers.js 3.x drops `encoder_outputs` for vision encoder-decoders unless it is a forward parameter.
      if (!loadedModel.forward_params.includes('encoder_outputs')) {
        loadedModel.forward_params = [...loadedModel.forward_params, 'encoder_outputs']
      }
      model = loadedModel
      tokenizer = loadedTokenizer
    }, (error) => {
      loading = null
      throw error
    })
  }
  return loading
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
  load: async ({ config }) => { await load(config) },
  recognize: async (request) => {
    await load(request.config)
    return recognize(request)
  },
  cancel: ({ callId }) => {
    const interruption = interruptions.get(callId)
    if (interruption) interruption.interrupt()
    else cancelledEarly.add(callId)
  },
})

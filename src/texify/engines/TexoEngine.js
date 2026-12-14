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

import { prepareTexoInput } from '../texoPreprocess.js'
import { createRasterCanvas, rasterizeStrokes } from '../rasterizeStrokes.js'
import { WorkerClient } from '../workerProtocol.js'
import { TEXIFY_ENGINE_IDS, TEXIFY_ENGINE_LABELS } from '../texifySettings.js'

/**
 * Model files come from Hugging Face at a pinned revision by default (AGPL-3.0,
 * huggingface.co/alephpi/FormulaNet). Set VITE_TEXIFY_MODEL_HOST to self-host:
 * files are read from `${host}alephpi/FormulaNet/resolve/<revision>/…`.
 */
export const TEXO_MODEL_CONFIG = Object.freeze({
  model: 'alephpi/FormulaNet',
  revision: 'b2668efe5112082846fde4d446b9bfaab3989533',
  remoteHost: import.meta.env?.VITE_TEXIFY_MODEL_HOST || 'https://huggingface.co/',
  remotePathTemplate: '{model}/resolve/{revision}/',
})

export const TEXO_DOWNLOAD_BYTES = 80_000_000

function defaultCreateWorker() {
  return new Worker(new URL('../texo.worker.js', import.meta.url), { type: 'module' })
}

/** In-browser recognizer: free, offline after the first download, nothing leaves the device. */
export class TexoEngine {
  constructor({ createWorker = defaultCreateWorker, config = TEXO_MODEL_CONFIG, createCanvas = createRasterCanvas } = {}) {
    this.id = TEXIFY_ENGINE_IDS.TEXO
    this.label = TEXIFY_ENGINE_LABELS[this.id]
    this._config = config
    this._createCanvas = createCanvas
    this._ready = false
    this._progress = new Set()
    // Retries reuse the pixels of the same ink.
    this._pixels = new WeakMap()
    this._worker = new WorkerClient(createWorker, {
      // A new worker (first use or after a crash) has no model until it loads one.
      onStart: () => { this._ready = false },
      onEvent: (message) => {
        if (message.event === 'progress') this._progress.forEach((listener) => listener(message))
      },
    })
  }

  get ready() { return this._ready }

  onProgress(listener) {
    this._progress.add(listener)
    return () => this._progress.delete(listener)
  }

  async _request(type, payload = {}, transfer = []) {
    const value = await this._worker.request(type, { ...payload, config: { ...this._config } }, transfer)
    this._ready = true
    return value
  }

  /** Starts the one-off model download without recognizing anything. */
  async preload() {
    await this._request('load')
  }

  /** Model input for some ink: rendered at the benchmarked scale, then Texo-normalized. */
  pixelsFor(input) {
    let pixels = this._pixels.get(input)
    if (!pixels) {
      pixels = prepareTexoInput(rasterizeStrokes(input.strokes, input.bounds, this._createCanvas))
      this._pixels.set(input, pixels)
    }
    return pixels
  }

  async recognize(input, { attempt = 0 } = {}) {
    // The copy is transferred to the worker; the cached pixels stay here for Retry.
    const pixels = this.pixelsFor(input).slice()
    const text = await this._request('recognize', { pixels, sample: attempt > 0 }, [pixels.buffer])
    return text ?? null
  }

  dispose() {
    this._worker.dispose('Recognizer stopped.')
  }
}

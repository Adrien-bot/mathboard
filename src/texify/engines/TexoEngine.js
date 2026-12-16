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
import { TEXO_MODEL_REVISION } from '../texoModelPatch.js'
import { TEXIFY_ENGINE_IDS, TEXIFY_ENGINE_LABELS, TEXO_DEVICES } from '../texifySettings.js'

/**
 * Model files come from Hugging Face at a pinned revision by default (AGPL-3.0,
 * huggingface.co/alephpi/FormulaNet). Set VITE_TEXIFY_MODEL_HOST to self-host:
 * files are read from `${host}alephpi/FormulaNet/resolve/<revision>/…`.
 */
/**
 * A host starting with "/" is a folder of this app (the fork desktop build ships
 * the model in /texify-model/): it becomes an absolute URL so the Worker can fetch it.
 */
export function resolveModelHost(host, origin = globalThis.location?.origin) {
  if (!host) return 'https://huggingface.co/'
  if (host.startsWith('/') && origin && origin !== 'null') return origin + host
  return host
}

/** True when the model files ship with the app (no download on first use). */
export const TEXO_MODEL_BUNDLED = Boolean(import.meta.env?.VITE_TEXIFY_MODEL_HOST?.startsWith('/'))

export const TEXO_MODEL_CONFIG = Object.freeze({
  model: 'alephpi/FormulaNet',
  revision: TEXO_MODEL_REVISION,
  remoteHost: resolveModelHost(import.meta.env?.VITE_TEXIFY_MODEL_HOST),
  remotePathTemplate: '{model}/resolve/{revision}/',
})

export const TEXO_DOWNLOAD_BYTES = 80_000_000
/** The worker and its model (a few hundred MB of memory) are released after this long unused. */
export const TEXO_IDLE_UNLOAD_MS = 10 * 60_000

function defaultCreateWorker() {
  return new Worker(new URL('../texo.worker.js', import.meta.url), { type: 'module' })
}

/** In-browser recognizer: free, offline after the first download, nothing leaves the device. */
export class TexoEngine {
  constructor({
    createWorker = defaultCreateWorker,
    config = TEXO_MODEL_CONFIG,
    createCanvas = createRasterCanvas,
    idleUnloadMs = TEXO_IDLE_UNLOAD_MS,
    devicePreference = { get: () => TEXO_DEVICES.WASM, set: () => {} },
  } = {}) {
    this.id = TEXIFY_ENGINE_IDS.TEXO
    this.label = TEXIFY_ENGINE_LABELS[this.id]
    this._config = config
    this._createCanvas = createCanvas
    this._ready = false
    this._progress = new Set()
    this._idleUnloadMs = idleUnloadMs
    this._devicePreference = devicePreference
    this._device = null
    this._idleTimer = null
    this._active = 0
    // Retries reuse the pixels of the same ink; the worker also keys its encoder cache on inkId.
    this._pixels = new WeakMap()
    this._inkIds = new WeakMap()
    this._nextInkId = 1
    this._nextCallId = 1
    this._worker = new WorkerClient(createWorker, {
      // A new worker (first use or after a crash) has no model until it loads one.
      onStart: () => { this._ready = false },
      onEvent: (message) => {
        if (message.event === 'progress') this._progress.forEach((listener) => listener(message))
        // WebGPU failed during use: the worker now runs on the CPU, and so will later sessions.
        if (message.event === 'device') this._chooseDevice(message.device)
      },
    })
  }

  get ready() { return this._ready }

  /** 'wasm' or 'webgpu' once the model is loaded, otherwise null. */
  get device() { return this._ready ? this._device : null }

  _chooseDevice(device) {
    this._device = device
    this._devicePreference.set(device)
  }

  /** Forgets the remembered device: the next use times both again. */
  recheckDevice() {
    this._devicePreference.set(TEXO_DEVICES.AUTO)
    this.dispose()
  }

  onProgress(listener) {
    this._progress.add(listener)
    return () => this._progress.delete(listener)
  }

  async _request(type, payload = {}, transfer = []) {
    clearTimeout(this._idleTimer)
    this._active += 1
    try {
      const device = this._devicePreference.get()
      const value = await this._worker.request(type, { ...payload, device, config: { ...this._config } }, transfer)
      this._ready = true
      return value
    } finally {
      this._active -= 1
      this._scheduleUnload()
    }
  }

  _scheduleUnload() {
    clearTimeout(this._idleTimer)
    if (this._active || !(this._idleUnloadMs > 0)) return
    // Reopening Texify later reloads the model from the browser cache in about a second.
    this._idleTimer = setTimeout(() => {
      if (!this._active) this._worker.dispose('Recognizer unloaded while idle.')
    }, this._idleUnloadMs)
    // Never keep a Node test process alive for this timer.
    this._idleTimer?.unref?.()
  }

  _inkId(input) {
    let id = this._inkIds.get(input)
    if (!id) {
      id = this._nextInkId++
      this._inkIds.set(input, id)
    }
    return id
  }

  /** Starts the one-off model download without recognizing anything. */
  async preload() {
    const result = await this._request('load')
    if (result?.device) this._chooseDevice(result.device)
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

  async recognize(input, { attempt = 0, signal } = {}) {
    // The copy is transferred to the worker; the cached pixels stay here for Retry.
    const pixels = this.pixelsFor(input).slice()
    // Cancel or a timeout stops decoding in the worker, so a later Retry never competes with it.
    const callId = this._nextCallId++
    const cancel = () => { if (this._worker.started) this._worker.request('cancel', { callId }).catch(() => {}) }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const text = await this._request('recognize', {
        callId,
        inkId: this._inkId(input), pixels, sample: attempt > 0, strokeCount: input.strokes.length,
      }, [pixels.buffer])
      return text ?? null
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }

  dispose() {
    clearTimeout(this._idleTimer)
    this._ready = false
    this._worker.dispose('Recognizer stopped.')
  }
}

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
  constructor({ createWorker = defaultCreateWorker, config = TEXO_MODEL_CONFIG } = {}) {
    this.id = 'texo'
    this.label = 'On-device (Texo)'
    this._createWorker = createWorker
    this._config = config
    this._worker = null
    this._pending = new Map()
    this._nextId = 1
    this._ready = false
    this._progress = new Set()
  }

  get ready() { return this._ready }

  onProgress(listener) {
    this._progress.add(listener)
    return () => this._progress.delete(listener)
  }

  _ensureWorker() {
    if (this._worker) return this._worker
    const worker = this._createWorker()
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        this._progress.forEach((listener) => listener(data))
        return
      }
      const pending = this._pending.get(data.id)
      if (!pending) return
      this._pending.delete(data.id)
      if (data.type === 'error') pending.reject(new Error(data.message))
      else {
        this._ready = true
        pending.resolve(data.text ?? null)
      }
    }
    worker.onerror = (event) => {
      const error = new Error(event?.message || 'Recognizer worker failed.')
      this._pending.forEach(({ reject }) => reject(error))
      this._pending.clear()
      this._worker?.terminate()
      this._worker = null
    }
    this._worker = worker
    return worker
  }

  _request(message, transfer = []) {
    const worker = this._ensureWorker()
    const id = this._nextId++
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject })
      worker.postMessage({ ...message, id, config: { ...this._config } }, transfer)
    })
  }

  /** Starts the one-off model download without recognizing anything. */
  preload() {
    return this._request({ type: 'load' })
  }

  async recognize({ image }, { attempt = 0 } = {}) {
    const pixels = prepareTexoInput(image)
    return this._request({ type: 'recognize', pixels, sample: attempt > 0 }, [pixels.buffer])
  }

  dispose() {
    this._worker?.terminate()
    this._worker = null
    this._pending.forEach(({ reject }) => reject(new Error('Recognizer stopped.')))
    this._pending.clear()
  }
}

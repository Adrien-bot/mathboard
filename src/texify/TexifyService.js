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

import { normalizeRecognizedLatex } from './normalizeRecognizedLatex.js'
import { TEXIFY_ENGINE_IDS } from './texifySettings.js'

export const TEXIFY_DEADLINE_MS = 10_000
export const TEXO_ATTEMPTS = 4

export class TexifyTimeoutError extends Error {
  constructor() {
    super('Recognition took longer than 10 seconds.')
    this.code = 'texify_timeout'
  }
}

function withDeadline(promise, ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TexifyTimeoutError()), ms)
    const abort = () => { clearTimeout(timer); reject(Object.assign(new Error('Cancelled.'), { code: 'texify_cancelled' })) }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    })
  })
}

/**
 * Picks engines, runs one recognition attempt at a time and filters the output.
 * Retry walks the plan: more on-device samples, then the other engine.
 */
export class TexifyService {
  constructor({ engines, settings, validateLatex = () => true, deadlineMs = TEXIFY_DEADLINE_MS }) {
    this._engines = new Map(engines.map((engine) => [engine.id, engine]))
    this._settings = settings
    this._validate = validateLatex
    this._deadlineMs = deadlineMs
  }

  get settings() { return this._settings }

  engine(id) { return this._engines.get(id) ?? null }

  plan() {
    const texo = this.engine(TEXIFY_ENGINE_IDS.TEXO)
    const myscript = this.engine(TEXIFY_ENGINE_IDS.MYSCRIPT)
    const texoSteps = texo ? Array.from({ length: TEXO_ATTEMPTS }, (_, attempt) => ({ engine: texo, attempt })) : []
    const myscriptSteps = myscript?.available ? [{ engine: myscript, attempt: 0 }] : []
    const preferred = this._settings?.get().engine
    return preferred === TEXIFY_ENGINE_IDS.MYSCRIPT && myscriptSteps.length
      ? [...myscriptSteps, ...texoSteps]
      : [...texoSteps, ...myscriptSteps]
  }

  /** Warms the on-device model in the background (first Texify use). */
  preload() {
    const texo = this.engine(TEXIFY_ENGINE_IDS.TEXO)
    if (!texo || texo.ready) return Promise.resolve()
    return texo.preload().catch(() => {})
  }

  createSession(input) {
    const steps = this.plan()
    const seen = new Set()
    let cursor = 0
    return {
      input,
      get remaining() { return steps.length - cursor },
      /**
       * Resolves the next new, renderable candidate, or null when the plan is
       * exhausted. `onLoading(engine)` fires before a first-time model download.
       */
      next: async ({ signal, onLoading } = {}) => {
        let lastError = null
        while (cursor < steps.length) {
          const { engine, attempt } = steps[cursor]
          cursor += 1
          try {
            if (!engine.ready && typeof engine.preload === 'function') {
              onLoading?.(engine)
              await withDeadline(engine.preload(), 10 * 60_000, signal)
            }
            const raw = await withDeadline(engine.recognize(input, { attempt, signal }), this._deadlineMs, signal)
            const latex = normalizeRecognizedLatex(raw)
            if (!latex || seen.has(latex) || !(await this._validate(latex))) continue
            seen.add(latex)
            return { latex, engineId: engine.id, attempt }
          } catch (error) {
            if (error?.code === 'texify_cancelled') throw error
            lastError = error
          }
        }
        if (lastError && !seen.size) throw lastError
        return null
      },
    }
  }

  dispose() {
    this._engines.forEach((engine) => engine.dispose?.())
  }
}

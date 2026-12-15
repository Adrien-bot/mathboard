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
import { isTexifyCancellation, withDeadline } from './errors.js'

export const TEXIFY_DEADLINE_MS = 10_000
export const TEXIFY_PRELOAD_DEADLINE_MS = 10 * 60_000
export const TEXO_ATTEMPTS = 4

/**
 * Ink handed to every engine. Engines derive their own input from it
 * (Texo renders pixels, MyScript sends the strokes).
 * @typedef {object} TexifyInput
 * @property {Array<Array<{x: number, y: number}>>} strokes Scene-space polylines, in drawing order.
 * @property {{left: number, top: number, width: number, height: number}} bounds Scene-space box of the strokes.
 */

/**
 * What TexifyService expects from a recognizer.
 * @typedef {object} TexifyEngine
 * @property {string} id One of TEXIFY_ENGINE_IDS.
 * @property {string} label Human-readable name.
 * @property {boolean} ready False until a first-use download has finished.
 * @property {boolean} [available] False when the engine cannot run (e.g. no keys).
 * @property {() => Promise<void>} [preload] One-off download; called before the first recognize.
 * @property {(input: TexifyInput, options: {attempt: number, signal?: AbortSignal}) => Promise<string|null>} recognize
 *   Raw LaTeX for one attempt; attempt 0 is the engine's best guess, later attempts may differ.
 * @property {(listener: Function) => Function} [onProgress] Download progress subscription.
 * @property {() => void} [dispose]
 */

/**
 * Picks engines, runs one recognition attempt at a time and filters the output.
 * Retry walks the plan: more on-device samples, then the other engine.
 */
export class TexifyService {
  /** @param {{engines: TexifyEngine[], settings?: object, validateLatex?: (latex: string) => boolean|Promise<boolean>, deadlineMs?: number}} options */
  constructor({ engines, settings, validateLatex = () => true, deadlineMs = TEXIFY_DEADLINE_MS }) {
    this._engines = new Map(engines.map((engine) => [engine.id, engine]))
    this._settings = settings
    this._validate = validateLatex
    this._deadlineMs = deadlineMs
  }

  get settings() { return this._settings }

  engine(id) { return this._engines.get(id) ?? null }

  /** Model download progress from any engine: `{ file, loaded, total }`. Returns an unsubscribe function. */
  onProgress(listener) {
    const unsubscribers = [...this._engines.values()].map((engine) => engine.onProgress?.(listener))
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.())
  }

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

  /** Times the on-device recognizer on CPU and GPU again at its next use. */
  recheckDevice() {
    this.engine(TEXIFY_ENGINE_IDS.TEXO)?.recheckDevice?.()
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
    // An engine whose model could not load is skipped for the rest of the session,
    // so the next step falls back to the other engine instead of waiting again.
    const unavailable = new Set()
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
          if (unavailable.has(engine)) continue
          try {
            if (!engine.ready && typeof engine.preload === 'function') {
              onLoading?.(engine)
              try {
                await withDeadline(engine.preload(), TEXIFY_PRELOAD_DEADLINE_MS, signal, 'Loading the recognizer took too long.')
              } catch (error) {
                if (!isTexifyCancellation(error)) unavailable.add(engine)
                throw error
              }
            }
            // Each attempt gets its own signal: a timeout stops that attempt's work in the engine too.
            const attemptController = new AbortController()
            const stopAttempt = () => attemptController.abort()
            signal?.addEventListener('abort', stopAttempt, { once: true })
            let raw
            try {
              raw = await withDeadline(engine.recognize(input, { attempt, signal: attemptController.signal }), this._deadlineMs, signal)
            } catch (error) {
              stopAttempt()
              throw error
            } finally {
              signal?.removeEventListener('abort', stopAttempt)
            }
            const latex = normalizeRecognizedLatex(raw)
            if (!latex || seen.has(latex) || !(await this._validate(latex))) continue
            seen.add(latex)
            return { latex, engineId: engine.id, attempt }
          } catch (error) {
            if (isTexifyCancellation(error)) throw error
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

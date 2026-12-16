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
 * Retry walks the plan: the current engine's remaining attempts, then the next engine.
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

  /**
   * Engines in the order they are tried, each with how many attempts it gets.
   * Retrying walks one engine's attempts; falling back moves to the next engine.
   * @returns {Array<{engine: TexifyEngine, attempts: number}>}
   */
  plan() {
    const texo = this.engine(TEXIFY_ENGINE_IDS.TEXO)
    const myscript = this.engine(TEXIFY_ENGINE_IDS.MYSCRIPT)
    const onDevice = texo ? [{ engine: texo, attempts: TEXO_ATTEMPTS }] : []
    const cloud = myscript?.available ? [{ engine: myscript, attempts: 1 }] : []
    const preferred = this._settings?.get().engine
    return preferred === TEXIFY_ENGINE_IDS.MYSCRIPT && cloud.length ? [...cloud, ...onDevice] : [...onDevice, ...cloud]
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
    const plan = this.plan()
    const seen = new Set()
    let engineIndex = 0
    let attempt = 0
    const remaining = () => plan.slice(engineIndex).reduce((sum, step) => sum + step.attempts, 0) - attempt
    const nextEngine = () => { engineIndex += 1; attempt = 0 }
    return {
      input,
      get remaining() { return remaining() },
      /**
       * Resolves the next new, renderable candidate, or null when the plan is
       * exhausted. `onLoading(engine)` fires before a first-time model download.
       */
      next: async ({ signal, onLoading } = {}) => {
        let lastError = null
        while (engineIndex < plan.length) {
          const { engine, attempts } = plan[engineIndex]
          if (attempt >= attempts) {
            nextEngine()
            continue
          }
          if (!engine.ready && typeof engine.preload === 'function') {
            onLoading?.(engine)
            try {
              await withDeadline(engine.preload(), TEXIFY_PRELOAD_DEADLINE_MS, signal, 'Loading the recognizer took too long.')
            } catch (error) {
              if (isTexifyCancellation(error)) throw error
              // A model that cannot load is not retried: fall back to the next engine.
              lastError = error
              nextEngine()
              continue
            }
          }
          const current = attempt
          attempt += 1
          try {
            const latex = await this._attempt(engine, input, current, signal)
            if (!latex || seen.has(latex) || !(await this._validate(latex))) continue
            seen.add(latex)
            return { latex, engineId: engine.id, attempt: current }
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

  /** One recognition with its own deadline; a timeout stops that attempt's work in the engine too. */
  async _attempt(engine, input, attempt, signal) {
    const attemptController = new AbortController()
    const stopAttempt = () => attemptController.abort()
    signal?.addEventListener('abort', stopAttempt, { once: true })
    try {
      return normalizeRecognizedLatex(
        await withDeadline(engine.recognize(input, { attempt, signal: attemptController.signal }), this._deadlineMs, signal))
    } catch (error) {
      stopAttempt()
      throw error
    } finally {
      signal?.removeEventListener('abort', stopAttempt)
    }
  }

  dispose() {
    this._engines.forEach((engine) => engine.dispose?.())
  }
}

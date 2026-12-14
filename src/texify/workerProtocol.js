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
 * A small request/response protocol over a Web Worker, shared by the page
 * (WorkerClient) and the worker (serveWorkerRequests).
 *
 *   page → worker   { id, type, ...payload }
 *   worker → page   { id, ok: true, value } | { id, ok: false, message }
 *   worker → page   { event, ...data }       (no id: progress and other notices)
 */

export class WorkerClient {
  /**
   * @param {() => Worker} createWorker Called lazily on the first request and after a crash.
   * @param {{ onEvent?: (message: object) => void, onStart?: () => void }} [options]
   *   onStart runs whenever a worker is (re)created, e.g. to forget state lost in a crash.
   */
  constructor(createWorker, { onEvent = () => {}, onStart = () => {} } = {}) {
    this._createWorker = createWorker
    this._onEvent = onEvent
    this._onStart = onStart
    this._worker = null
    this._pending = new Map()
    this._nextId = 1
  }

  get started() { return Boolean(this._worker) }

  _ensureWorker() {
    if (this._worker) return this._worker
    const worker = this._createWorker()
    this._onStart()
    worker.onmessage = ({ data }) => {
      if (data?.id === undefined) {
        this._onEvent(data)
        return
      }
      const pending = this._pending.get(data.id)
      if (!pending) return
      this._pending.delete(data.id)
      if (data.ok) pending.resolve(data.value)
      else pending.reject(new Error(data.message || 'Worker request failed.'))
    }
    worker.onerror = (event) => this._fail(new Error(event?.message || 'Worker failed.'))
    this._worker = worker
    return worker
  }

  _fail(error) {
    this._pending.forEach(({ reject }) => reject(error))
    this._pending.clear()
    this._worker?.terminate()
    this._worker = null
  }

  /** Sends one request; `transfer` lists buffers to move instead of copy. */
  request(type, payload = {}, transfer = []) {
    const worker = this._ensureWorker()
    const id = this._nextId++
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject })
      try {
        worker.postMessage({ ...payload, id, type }, transfer)
      } catch (error) {
        // An uncloneable payload never reaches the worker.
        this._pending.delete(id)
        reject(error)
      }
    })
  }

  dispose(reason = 'Worker stopped.') {
    this._fail(new Error(reason))
  }
}

/**
 * Worker side: dispatches each request to `handlers[type]` and posts its
 * result or error back. Returns `postEvent` for progress notices.
 * @param {DedicatedWorkerGlobalScope} scope
 * @param {Record<string, (payload: object) => unknown>} handlers
 */
export function serveWorkerRequests(scope, handlers) {
  scope.onmessage = async ({ data }) => {
    const { id, type } = data
    try {
      const handler = handlers[type]
      if (!handler) throw new Error(`Unknown request: ${type}`)
      scope.postMessage({ id, ok: true, value: await handler(data) })
    } catch (error) {
      scope.postMessage({ id, ok: false, message: String(error?.message || error) })
    }
  }
  return (event, data = {}) => scope.postMessage({ ...data, event })
}

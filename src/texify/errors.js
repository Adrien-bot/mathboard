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

/** Error codes shared by the Texify service, its engines and the review UI. */
export const TEXIFY_ERROR_CODES = Object.freeze({
  TIMEOUT: 'texify_timeout',
  CANCELLED: 'texify_cancelled',
})

export class TexifyError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'TexifyError'
    this.code = code
  }
}

export const isTexifyCancellation = (error) => error?.code === TEXIFY_ERROR_CODES.CANCELLED

/**
 * Settles with `promise`, or rejects with a timeout after `ms` or a
 * cancellation as soon as `signal` aborts, whichever comes first.
 */
export function withDeadline(promise, ms, signal, timeoutMessage = 'Recognition took too long.') {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new TexifyError(TEXIFY_ERROR_CODES.CANCELLED, 'Cancelled.'))
    if (signal?.aborted) return cancel()
    const timer = setTimeout(() => reject(new TexifyError(TEXIFY_ERROR_CODES.TIMEOUT, timeoutMessage)), ms)
    const abort = () => { clearTimeout(timer); cancel() }
    signal?.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    })
  })
}

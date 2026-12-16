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

import { TEXIFY_ENGINE_IDS, TEXIFY_ENGINE_LABELS } from '../texifySettings.js'
import { forkWorkerAvailable, siteApiUrl } from '../../platform/siteOrigin.js'

/**
 * MyScript Cloud math recognizer, using the person's own free developer keys.
 * Keys stay in this browser's localStorage; they never enter board files or links.
 * Strokes are sent to cloud.myscript.com only when this engine is chosen.
 */

export const MYSCRIPT_BATCH_URL = 'https://cloud.myscript.com/api/v4.0/iink/batch'
/** This site's relay (worker/myscriptRelay.js), which signs with keys kept in Worker secrets. */
export const MYSCRIPT_RELAY_URL = '/api/myscript/batch'
export const MYSCRIPT_RELAY_STATUS_URL = '/api/myscript/status'
const SAMPLE_INTERVAL_MS = 8

let siteKeysCheck = null
/** Whether this site's Worker holds MyScript keys (fork relay). Asked once per page. */
export function hasSiteMyScriptKeys(fetchImpl = (...args) => globalThis.fetch(...args)) {
  siteKeysCheck ??= Promise.resolve()
    // A desktop build without the fork's Worker has no relay to ask.
    .then(() => (forkWorkerAvailable()
      ? fetchImpl(siteApiUrl(MYSCRIPT_RELAY_STATUS_URL), { credentials: 'omit', cache: 'no-store' })
      : { ok: false }))
    .then((response) => (response.ok ? response.json() : null))
    .then((status) => status?.configured === true)
    .catch(() => false)
  return siteKeysCheck
}

/** A fetch that fails before any answer (offline, blocked host) gets a message that names where it went. */
async function reach(fetchImpl, url, init, where) {
  try {
    return await fetchImpl(url, init)
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new Error(`Couldn't reach ${where} (${error?.message || 'network error'}).`, { cause: error })
  }
}
const STROKE_GAP_MS = 120

export async function signMyScriptBody(body, applicationKey, hmacKey, subtle = globalThis.crypto?.subtle) {
  const encoder = new TextEncoder()
  const key = await subtle.importKey('raw', encoder.encode(applicationKey + hmacKey),
    { name: 'HMAC', hash: { name: 'SHA-512' } }, false, ['sign'])
  const signature = new Uint8Array(await subtle.sign('HMAC', key, encoder.encode(body)))
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Builds the batch request. Fabric pen paths carry no timing, so points get
 * synthetic, increasing timestamps in drawing (z-) order.
 */
export function buildMyScriptRequest(strokes, bounds) {
  let time = 0
  const wire = strokes.map((points) => {
    const stroke = { pointerType: 'PEN', x: [], y: [], t: [] }
    for (const { x, y } of points) {
      stroke.x.push(Math.round((x - bounds.left) * 100) / 100)
      stroke.y.push(Math.round((y - bounds.top) * 100) / 100)
      stroke.t.push(time)
      time += SAMPLE_INTERVAL_MS
    }
    time += STROKE_GAP_MS
    return stroke
  })
  return {
    configuration: {
      lang: 'en_US',
      math: { mimeTypes: ['application/x-latex'], solver: { enable: false } },
      export: { jiix: { strokes: false } },
    },
    xDPI: 96,
    yDPI: 96,
    contentType: 'Math',
    width: Math.ceil(bounds.width) + 1,
    height: Math.ceil(bounds.height) + 1,
    strokeGroups: [{ strokes: wire }],
  }
}

export class MyScriptEngine {
  constructor({ getKeys, fetchImpl = (...args) => globalThis.fetch(...args), subtle } = {}) {
    this.id = TEXIFY_ENGINE_IDS.MYSCRIPT
    this.label = TEXIFY_ENGINE_LABELS[this.id]
    this._getKeys = getKeys
    this._fetch = fetchImpl
    this._subtle = subtle
  }

  get ready() { return this.available }

  get available() {
    const keys = this._getKeys?.()
    return Boolean(keys?.relayPassphrase || (keys?.applicationKey && keys?.hmacKey))
  }

  async recognize({ strokes, bounds }, { signal } = {}) {
    const keys = this._getKeys?.()
    const body = JSON.stringify(buildMyScriptRequest(strokes, bounds))
    if (keys?.relayPassphrase) return this._recognizeThroughRelay(body, keys.relayPassphrase, signal)
    if (!keys?.applicationKey || !keys?.hmacKey) throw new Error('Add your MyScript keys first.')
    const hmac = await signMyScriptBody(body, keys.applicationKey, keys.hmacKey, this._subtle)
    const response = await reach(this._fetch, MYSCRIPT_BATCH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json,application/x-latex',
        'Content-Type': 'application/json',
        applicationKey: keys.applicationKey,
        hmac,
      },
      body,
      credentials: 'omit',
      signal,
    }, 'MyScript (cloud.myscript.com)')
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      if (response.status === 401 || response.status === 403) throw new Error('MyScript rejected the keys.')
      if (response.status === 429 || /quota/i.test(detail)) throw new Error('MyScript monthly quota reached.')
      throw new Error(`MyScript request failed (${response.status}).`)
    }
    return response.text()
  }

  async _recognizeThroughRelay(body, passphrase, signal) {
    const response = await reach(this._fetch, siteApiUrl(MYSCRIPT_RELAY_URL), {
      method: 'POST',
      headers: {
        Accept: 'application/json,application/x-latex',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${passphrase}`,
      },
      body,
      credentials: 'omit',
      signal,
    }, "this site's MyScript relay")
    if (!response.ok) {
      const { error } = await response.clone().json().catch(() => ({}))
      if (error === 'wrong_passphrase') throw new Error('The site passphrase was not accepted.')
      if (error === 'not_configured') throw new Error('This site has no MyScript keys set up.')
      if (error === 'keys_rejected') throw new Error('MyScript rejected the keys stored on this site.')
      const detail = await response.text().catch(() => '')
      if (response.status === 429 || /quota/i.test(detail)) throw new Error('MyScript monthly quota reached.')
      throw new Error(`MyScript request failed (${response.status}).`)
    }
    return response.text()
  }

  dispose() {}
}

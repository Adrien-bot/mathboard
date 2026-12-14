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

import { idbRequest, idbTransactionDone } from '../storage/local/indexedDb.js'

/**
 * Texify corrections kept on this device only, to improve recognition later.
 * One record per accepted Texify formula, keyed by its board object id: the
 * original strokes, the recognizer's LaTeX and the latest LaTeX the user
 * settled on. Later edits overwrite `latex`, so only the final version stays.
 * Nothing here is uploaded; the user exports it explicitly.
 */

export const TEXIFY_CORRECTIONS_DB_NAME = 'mathboard-texify'
export const TEXIFY_CORRECTIONS_STORE = 'corrections'
export const TEXIFY_CORRECTIONS_LIMIT = 1000
export const TEXIFY_CORRECTIONS_FORMAT = 'mathboard-texify-corrections'

const roundPoint = ({ x, y }) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]

function openCorrectionsDb(indexedDB) {
  if (!indexedDB) return Promise.reject(new Error('IndexedDB is not available.'))
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(TEXIFY_CORRECTIONS_DB_NAME, 1)
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'))
    request.onsuccess = () => resolve(request.result)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(TEXIFY_CORRECTIONS_STORE, { keyPath: 'formulaId' })
      store.createIndex('createdAt', 'createdAt', { unique: false })
    }
  })
}

/**
 * @param {{ indexedDB?: IDBFactory, now?: () => Date, limit?: number }} [options]
 */
export function createTexifyCorrectionStore({
  indexedDB = globalThis.indexedDB,
  now = () => new Date(),
  limit = TEXIFY_CORRECTIONS_LIMIT,
} = {}) {
  let dbPromise = null
  const db = () => {
    dbPromise ??= openCorrectionsDb(indexedDB).catch((error) => { dbPromise = null; throw error })
    return dbPromise
  }
  const run = async (mode, work) => {
    const transaction = (await db()).transaction(TEXIFY_CORRECTIONS_STORE, mode)
    const result = await work(transaction.objectStore(TEXIFY_CORRECTIONS_STORE))
    await idbTransactionDone(transaction)
    return result
  }
  const all = () => run('readonly', (store) => idbRequest(store.getAll()))

  const prune = () => run('readwrite', async (store) => {
    const records = await idbRequest(store.getAll())
    if (records.length <= limit) return
    // Drop the oldest unedited records first; corrections are the valuable ones.
    const order = records.sort((a, b) => (a.edited - b.edited) || a.createdAt.localeCompare(b.createdAt))
    for (const record of order.slice(0, records.length - limit)) store.delete(record.formulaId)
  })

  return {
    /** Remembers an accepted Texify formula so that a later edit can be paired with its ink. */
    async recordAccepted({ formulaId, strokes, recognizedLatex, latex, engineId }) {
      if (typeof formulaId !== 'string' || !formulaId || !Array.isArray(strokes) || !strokes.length) return false
      if (typeof latex !== 'string' || !latex) return false
      const at = now().toISOString()
      const recognized = typeof recognizedLatex === 'string' && recognizedLatex ? recognizedLatex : latex
      await run('readwrite', (store) => idbRequest(store.put({
        formulaId,
        engine: typeof engineId === 'string' ? engineId : null,
        recognizedLatex: recognized,
        latex,
        edited: latex !== recognized,
        strokes: strokes.map((points) => points.map(roundPoint)),
        createdAt: at,
        updatedAt: at,
      })))
      await prune()
      return true
    },

    /** Stores the user's newest LaTeX for a Texify formula; other formulas are ignored. */
    async recordEdit(formulaId, latex) {
      if (typeof formulaId !== 'string' || typeof latex !== 'string' || !latex) return false
      return run('readwrite', async (store) => {
        const record = await idbRequest(store.get(formulaId))
        if (!record || record.latex === latex) return false
        await idbRequest(store.put({
          ...record, latex, edited: latex !== record.recognizedLatex, updatedAt: now().toISOString(),
        }))
        return true
      })
    },

    async countEdited() {
      return (await all()).filter((record) => record.edited).length
    },

    /** Edited samples only: strokes in board units, the recognizer's guess and the final LaTeX. */
    async exportEdited() {
      const samples = (await all())
        .filter((record) => record.edited)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(({ engine, recognizedLatex, latex, strokes, createdAt, updatedAt }) => ({
          engine, recognizedLatex, latex, strokes, createdAt, updatedAt,
        }))
      return { format: TEXIFY_CORRECTIONS_FORMAT, version: 1, exportedAt: now().toISOString(), samples }
    },

    async clear() {
      await run('readwrite', (store) => idbRequest(store.clear()))
    },
  }
}

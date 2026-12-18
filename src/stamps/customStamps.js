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
 * Custom stamps (fork issue #33): selections the user saved under a name.
 * The library belongs to the app, not to a board: it lives in localStorage
 * (also on desktop, where the WebView keeps it in the app data folder), so
 * every board sees the same stamps. Each entry holds the same portable stamp
 * string as a share link (ADR 0003), so formulas keep their LaTeX.
 */

import { decodeStampString } from './decode.js'

export const CUSTOM_STAMP_STORAGE_KEY = 'mathboard.customStamps.v1'
export const CUSTOM_STAMP_PREFIX = 'custom:'
export const CUSTOM_STAMP_NAME_MAX = 60

export function isCustomStampId(id) {
  return typeof id === 'string' && id.startsWith(CUSTOM_STAMP_PREFIX)
}

function cleanName(name) {
  const text = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : ''
  if (!text) throw new Error('Give the stamp a name.')
  return text.slice(0, CUSTOM_STAMP_NAME_MAX)
}

function newId() {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${CUSTOM_STAMP_PREFIX}${random}`
}

function validShortcut(value) {
  if (!value || typeof value !== 'object' || typeof value.code !== 'string' || !value.code) return null
  return { code: value.code, ctrl: Boolean(value.ctrl), alt: Boolean(value.alt), shift: Boolean(value.shift) }
}

function validEntry(value) {
  if (!value || typeof value !== 'object') return null
  if (!isCustomStampId(value.id) || typeof value.encoded !== 'string' || !value.encoded) return null
  let label
  try { label = cleanName(value.label) } catch { return null }
  return { id: value.id, label, encoded: value.encoded, shortcut: validShortcut(value.shortcut), createdAt: Number(value.createdAt) || 0 }
}

function defaultStorage() {
  try { return globalThis.localStorage ?? null } catch { return null }
}

export class CustomStampLibrary {
  /**
   * @param {{ storage?: Storage|null, items?: object[] }} [options]
   *   `items` may be a reactive array: the library mutates it in place.
   */
  constructor({ storage = defaultStorage(), items = [] } = {}) {
    this._storage = storage
    this.items = items
    this.reload()
  }

  /** Read the library again (another tab or window may have changed it). */
  reload() {
    let parsed = []
    try {
      const raw = this._storage?.getItem(CUSTOM_STAMP_STORAGE_KEY)
      const data = raw ? JSON.parse(raw) : null
      if (Array.isArray(data?.stamps)) parsed = data.stamps.map(validEntry).filter(Boolean)
    } catch {
      parsed = []
    }
    this.items.splice(0, this.items.length, ...parsed)
    return this.items
  }

  list() {
    return this.items
  }

  get(id) {
    return this.items.find((entry) => entry.id === id) ?? null
  }

  /** Save a selection encoded with encodeObjectsAsStamp(). Returns the new entry. */
  add(name, encoded) {
    decodeStampString(encoded) // refuses empty, corrupt or oversized stamps
    const entry = { id: newId(), label: cleanName(name), encoded, shortcut: null, createdAt: Date.now() }
    this._commit([...this.items, entry])
    return entry
  }

  rename(id, name) {
    const label = cleanName(name)
    this._commit(this.items.map((entry) => (entry.id === id ? { ...entry, label } : entry)))
  }

  remove(id) {
    this._commit(this.items.filter((entry) => entry.id !== id))
  }

  /** `shortcut` null removes it. Conflicts are checked by the caller (stampShortcuts.js). */
  setShortcut(id, shortcut) {
    const next = validShortcut(shortcut)
    this._commit(this.items.map((entry) => (entry.id === id ? { ...entry, shortcut: next } : entry)))
  }

  _commit(next) {
    if (this._storage) {
      try {
        this._storage.setItem(CUSTOM_STAMP_STORAGE_KEY, JSON.stringify({ version: 1, stamps: next }))
      } catch (cause) {
        throw new Error('Not enough browser storage to save the stamp. Delete a stamp you no longer use.', { cause })
      }
    }
    this.items.splice(0, this.items.length, ...next)
  }
}

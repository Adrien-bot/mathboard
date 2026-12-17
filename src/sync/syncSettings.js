/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: what this device remembers about board sync, in localStorage.
// The passphrase itself is never stored, only the keys derived from it
// (src/sync/syncCrypto.js). Boards themselves are already in this browser's
// storage unencrypted, so keeping the key next to them adds no exposure.
// In the desktop app the keys go to the system keyring (src/platform/desktopSecrets.js).

import { appStorage } from '../platform/desktopSecrets.js'

export const SYNC_SETTINGS_KEY = 'mathboard.sync.v1.settings'
export const SYNC_STATE_KEY = 'mathboard.sync.v1.boards'
export const SHARE_HISTORY_KEY = 'mathboard.shares.v1'
const MAX_SHARE_HISTORY = 500

function read(storage, key, fallback) {
  try {
    const raw = storage?.getItem?.(key)
    if (!raw) return fallback
    const value = JSON.parse(raw)
    return value && typeof value === 'object' ? value : fallback
  } catch {
    return fallback
  }
}

function write(storage, key, value) {
  try { storage?.setItem?.(key, JSON.stringify(value)); return true }
  catch { return false }
}

/** Returns { encryptionKey, accessToken, accessHash, enabledAt } or null. */
export function readSyncSettings(storage = appStorage()) {
  const settings = read(storage, SYNC_SETTINGS_KEY, null)
  if (!settings || typeof settings.encryptionKey !== 'string' || typeof settings.accessToken !== 'string') return null
  return settings
}

export function writeSyncSettings(settings, storage = appStorage()) {
  return write(storage, SYNC_SETTINGS_KEY, settings)
}

/** Forgets the passphrase keys and the sync bookkeeping; local boards stay. */
export function clearSyncSettings(storage = appStorage()) {
  try {
    storage?.removeItem?.(SYNC_SETTINGS_KEY)
    storage?.removeItem?.(SYNC_STATE_KEY)
  } catch { /* best effort */ }
}

/**
 * Per board: { etag, revision } — the server version this device last saw and
 * the local revision that matched it. A different local revision means the
 * board changed here since the last sync.
 */
export function readSyncState(storage = appStorage()) {
  return read(storage, SYNC_STATE_KEY, {})
}

export function writeSyncState(state, storage = appStorage()) {
  return write(storage, SYNC_STATE_KEY, state)
}

/** Share links made on this device, so the storage manager can show their board titles. */
export function readShareHistory(storage = appStorage()) {
  return read(storage, SHARE_HISTORY_KEY, {})
}

export function rememberShareLink({ id, title, createdAt = new Date().toISOString() }, storage = appStorage()) {
  if (typeof id !== 'string' || !id) return
  const history = readShareHistory(storage)
  history[id] = { title: typeof title === 'string' ? title.slice(0, 120) : '', createdAt }
  const ids = Object.keys(history)
  if (ids.length > MAX_SHARE_HISTORY) {
    ids.sort((a, b) => String(history[a].createdAt).localeCompare(String(history[b].createdAt)))
    for (const old of ids.slice(0, ids.length - MAX_SHARE_HISTORY)) delete history[old]
  }
  write(storage, SHARE_HISTORY_KEY, history)
}

export function forgetShareLink(id, storage = appStorage()) {
  const history = readShareHistory(storage)
  if (!(id in history)) return
  delete history[id]
  write(storage, SHARE_HISTORY_KEY, history)
}

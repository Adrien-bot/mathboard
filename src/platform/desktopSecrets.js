/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: in the desktop app, secrets live in the system keyring (GNOME
// Keyring / Secret Service, macOS Keychain, Windows Credential Manager)
// instead of the WebView's localStorage. Settings code keeps using a
// Storage-like object (appStorage()); the secret fields of a few keys are
// split off and kept in memory, then written to the keyring as one entry
// (src-tauri/src/fork_desktop.rs). The website, and a desktop without a
// keyring, keep everything in localStorage as before.

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
import { isDesktopRuntime } from './runtime.js'

/** Which fields of which localStorage keys are secrets. */
export const SECRET_FIELDS = Object.freeze({
  // src/texify/texifySettings.js
  'mathboard.texify': Object.freeze(['myscriptApplicationKey', 'myscriptHmacKey', 'myscriptRelayPassphrase']),
  // src/sync/syncSettings.js (accessHash is shown to the user and stays readable)
  'mathboard.sync.v1.settings': Object.freeze(['encryptionKey', 'accessToken']),
})

let activeStorage = null

/** The Storage the settings modules use: the keyring-backed one once prepared, else localStorage. */
export function appStorage() {
  return activeStorage || globalThis.localStorage
}

function parseObject(text) {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function split(key, value) {
  const hidden = {}
  const rest = { ...value }
  for (const field of SECRET_FIELDS[key]) {
    if (field in rest) {
      hidden[field] = rest[field]
      delete rest[field]
    }
  }
  return { hidden, rest }
}

/**
 * A Storage whose secret fields are kept in `secrets` (an object per key) and
 * handed to `persist(secrets)` after each change instead of `base`.
 */
export function createSecretStorage({ base, secrets, persist }) {
  const changed = () => { void persist(secrets) }
  return {
    getItem(key) {
      const raw = base.getItem(key)
      const hidden = SECRET_FIELDS[key] && secrets[key]
      if (!hidden) return raw
      const value = raw == null ? {} : parseObject(raw)
      return value ? JSON.stringify({ ...value, ...hidden }) : raw
    },
    setItem(key, text) {
      const value = SECRET_FIELDS[key] && parseObject(text)
      if (!value) return base.setItem(key, text)
      const { hidden, rest } = split(key, value)
      base.setItem(key, JSON.stringify(rest))
      if (Object.keys(hidden).length) secrets[key] = hidden
      else delete secrets[key]
      changed()
    },
    removeItem(key) {
      base.removeItem(key)
      if (SECRET_FIELDS[key] && key in secrets) {
        delete secrets[key]
        changed()
      }
    },
  }
}

/**
 * Desktop only, before the app mounts: loads the secrets from the keyring and
 * moves any still in localStorage (older versions kept them there) into it.
 * Without a keyring nothing changes and localStorage keeps working.
 */
export async function prepareDesktopSecrets({
  invoke = tauriInvoke, base = globalThis.localStorage, desktop = isDesktopRuntime(),
} = {}) {
  if (!desktop || !base) return false
  let secrets
  try {
    const stored = await invoke('desktop_secrets_load')
    secrets = (stored && parseObject(stored)) || {}
  } catch (error) {
    console.warn('System keyring unavailable; keys stay in app storage:', error)
    return false
  }
  const store = (value) => invoke('desktop_secrets_store', { value: Object.keys(value).length ? JSON.stringify(value) : null })

  // Move secrets older versions kept in localStorage.
  const moved = []
  for (const key of Object.keys(SECRET_FIELDS)) {
    const value = parseObject(base.getItem(key))
    if (!value) continue
    const { hidden, rest } = split(key, value)
    if (!Object.keys(hidden).length) continue
    secrets[key] = { ...secrets[key], ...hidden }
    moved.push([key, rest])
  }
  if (moved.length) {
    try { await store(secrets) }
    catch (error) {
      console.warn('Could not move keys to the system keyring:', error)
      return false
    }
    for (const [key, rest] of moved) base.setItem(key, JSON.stringify(rest))
  }

  let writing = Promise.resolve()
  let fellBack = false
  const persist = (value) => {
    const snapshot = JSON.parse(JSON.stringify(value))
    writing = writing.then(() => store(snapshot)).catch((error) => {
      // Keep the keys rather than lose them: back to localStorage for this session.
      console.warn('System keyring write failed; keeping keys in app storage:', error)
      if (fellBack) return
      fellBack = true
      for (const [key, hidden] of Object.entries(snapshot)) {
        base.setItem(key, JSON.stringify({ ...(parseObject(base.getItem(key)) || {}), ...hidden }))
      }
      activeStorage = null
    })
    return writing
  }
  activeStorage = createSecretStorage({ base, secrets, persist })
  return true
}

/** Tests only. */
export function resetDesktopSecretsForTests() {
  activeStorage = null
}

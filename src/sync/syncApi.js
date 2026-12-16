/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: HTTP client for the Worker's sync and storage routes (worker/boardSync.js).

import { siteApiUrl } from '../platform/siteOrigin.js'

/** Fetches that still go out while a page closes may carry at most 64 KiB in total. */
export const KEEPALIVE_MAX_BYTES = 60 * 1024

export class SyncApiError extends Error {
  constructor(code, status, details = {}) {
    super(syncErrorMessage(code))
    this.name = 'SyncApiError'
    this.code = code
    this.status = status
    Object.assign(this, details)
  }
}

export function syncErrorMessage(code) {
  switch (code) {
    case 'wrong_passphrase': return 'The cloud did not accept this sync passphrase. Check the access code in Cloudflare.'
    case 'not_configured': return 'Sync is not set up on the site yet. Add the access code as the SYNC_ACCESS_HASH secret in Cloudflare.'
    case 'storage_full': return 'Cloud storage is full. Delete old boards or share links to free space.'
    case 'too_large': return 'This board is too large to sync.'
    case 'rate_limited': return 'Too many sync requests. Sync will try again shortly.'
    case 'offline': return 'You are offline. Boards will sync when the connection is back.'
    case 'conflict': return 'This board changed on another device.'
    default: return 'Sync failed. It will try again shortly.'
  }
}

export function createSyncApi({ getAccessToken, fetchImpl = (...args) => globalThis.fetch(...args), apiUrl = siteApiUrl } = {}) {
  async function call(path, { method = 'GET', body, keepalive = false, raw = false } = {}) {
    const headers = { Authorization: `Bearer ${getAccessToken()}` }
    if (body) headers['Content-Type'] = 'application/octet-stream'
    let response
    try {
      response = await fetchImpl(apiUrl(path), { method, headers, body, keepalive, cache: 'no-store' })
    } catch {
      throw new SyncApiError('offline', 0)
    }
    if (raw && response.ok) return response
    let data = null
    try { data = await response.json() } catch { /* not JSON */ }
    if (!response.ok) throw new SyncApiError(data?.error || 'unavailable', response.status, data || {})
    return data
  }

  return {
    async status() {
      try {
        const response = await fetchImpl(apiUrl('/api/sync/status'), { cache: 'no-store' })
        if (!response.ok) return { configured: false }
        return await response.json()
      } catch {
        return { configured: false, offline: true }
      }
    },
    async listBoards() {
      return (await call('/api/sync/boards')).boards || []
    },
    async getBoard(id) {
      const response = await call(`/api/sync/boards/${encodeURIComponent(id)}`, { raw: true })
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        etag: response.headers.get('X-Sync-Etag'),
        deleted: response.headers.get('X-Sync-Deleted') === '1',
      }
    },
    /** Uploads a board; ifMatch is the version this device last saw, or null to create. */
    async putBoard(id, bytes, { ifMatch = null, keepalive = false } = {}) {
      const query = ifMatch ? `ifMatch=${encodeURIComponent(ifMatch)}` : 'create=1'
      return call(`/api/sync/boards/${encodeURIComponent(id)}?${query}`, {
        method: 'PUT', body: bytes, keepalive: keepalive && bytes.byteLength <= KEEPALIVE_MAX_BYTES,
      })
    },
    async deleteBoard(id, { ifMatch = null } = {}) {
      const query = ifMatch ? `?ifMatch=${encodeURIComponent(ifMatch)}` : ''
      return call(`/api/sync/boards/${encodeURIComponent(id)}${query}`, { method: 'DELETE' })
    },
    async storage() {
      return call('/api/storage')
    },
    async deleteShare(id) {
      return call(`/api/storage/shares/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
  }
}

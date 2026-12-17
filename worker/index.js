/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// This Worker handles opaque encrypted snapshots only. It never receives decryption keys.
import { MAX_CIPHERTEXT_BYTES, SHARE_ID_PATTERN, storeShareCiphertext } from './shareStorage.js'
import { handleLiveRequest } from './liveRoom.js'
import { MYSCRIPT_RELAY_PATH, MYSCRIPT_RELAY_STATUS_PATH, handleMyScriptRelay, handleMyScriptRelayStatus } from './myscriptRelay.js'
import { withDesktopCors } from './desktopCors.js'
import { releaseShareBytes, reserveShareBytes, shareQuotaLimits } from './shareQuota.js'
import { handleSyncRequest, isSyncPath } from './boardSync.js'
import { DESKTOP_UPDATE_FEED_PATH, handleDesktopUpdateFeed } from './desktopUpdates.js'
export { LiveRoom } from './liveRoom.js'
export { ShareQuota } from './shareQuota.js'
const KEY_PREFIX = 'boards/'
const PERMANENT_KEY_PREFIX = 'permanent/'
const ID_PATTERN = SHARE_ID_PATTERN
const STATIC_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...STATIC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers },
})

const allowedOrigin = (origin, requestUrl) => origin === requestUrl.origin
  || ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'].includes(origin)

const cors = (origin, requestUrl) => allowedOrigin(origin, requestUrl)
  ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' }
  : {}

// Only fixed reason codes reach Workers Logs, never board content or link secrets.
function logShareFailure(operation, reason) {
  console.error(JSON.stringify({ event: 'board_share_failure', operation, reason }))
}

async function readBounded(body, limit) {
  if (!body) return null
  const reader = body.getReader()
  const chunks = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function handleShareRequest(request, env) {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  const corsHeaders = cors(origin, url)
  if (request.method === 'OPTIONS') {
    if (!allowedOrigin(origin, url)) return json({ error: 'forbidden' }, 403)
    return new Response(null, { status: 204, headers: {
      ...STATIC_HEADERS, ...corsHeaders,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    } })
  }
  if (!env.BOARD_SHARES || !env.SHARE_RATE_LIMITER) {
    logShareFailure('request', 'missing_bindings')
    return json({ error: 'unavailable' }, 503, corsHeaders)
  }
  if (request.method === 'POST' && url.pathname === '/api/shares') {
    // Limit costly uploads, not share openings: many students may share one IP.
    const sourceIp = request.headers.get('CF-Connecting-IP') || 'unknown'
    const { success } = await env.SHARE_RATE_LIMITER.limit({ key: sourceIp })
    if (!success) return json({ error: 'rate_limited' }, 429, corsHeaders)
    if (!allowedOrigin(origin, url)) return json({ error: 'forbidden' }, 403, corsHeaders)
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/octet-stream') {
      return json({ error: 'invalid_content_type' }, 415, corsHeaders)
    }
    const declaredLength = Number(request.headers.get('Content-Length'))
    if (declaredLength > MAX_CIPHERTEXT_BYTES) return json({ error: 'too_large' }, 413, corsHeaders)
    const ciphertext = await readBounded(request.body, MAX_CIPHERTEXT_BYTES)
    if (!ciphertext) return json({ error: 'too_large' }, 413, corsHeaders)
    if (ciphertext.byteLength < 29) return json({ error: 'invalid_payload' }, 400, corsHeaders)

    // Fork-only storage cap (worker/shareQuota.js), active when SHARE_QUOTA is bound.
    const limits = shareQuotaLimits(env)
    let quota = null
    if (limits) {
      try { quota = await reserveShareBytes(env, ciphertext.byteLength, limits) }
      catch {
        logShareFailure('upload', 'storage_quota_failed')
        return json({ error: 'unavailable' }, 503, corsHeaders)
      }
      if (!quota.ok) {
        logShareFailure('upload', 'storage_full')
        return json({ error: 'storage_full', usedBytes: quota.usedBytes, limitBytes: quota.limitBytes }, 507, corsHeaders)
      }
    }

    let share
    try {
      share = await storeShareCiphertext(env.BOARD_SHARES, ciphertext)
    } catch {
      logShareFailure('upload', 'storage_write_failed')
      if (quota) await releaseShareBytes(env, ciphertext.byteLength).catch(() => {})
      return json({ error: 'unavailable' }, 503, corsHeaders)
    }
    if (quota?.warn) share.storageWarning = { usedBytes: quota.usedBytes, limitBytes: quota.limitBytes }
    return json(share, 201, corsHeaders)
  }

  if (request.method === 'GET' && url.pathname.startsWith('/api/shares/')) {
    const id = url.pathname.slice('/api/shares/'.length)
    if (!ID_PATTERN.test(id)) return json({ error: 'invalid_id' }, 400, corsHeaders)
    let stored
    let expired = false
    try {
      stored = await env.BOARD_SHARES.get(KEY_PREFIX + id)
      if (stored) {
        const expiresAt = Number(stored.customMetadata?.expiresAt)
        expired = !Number.isFinite(expiresAt) || Date.now() >= expiresAt
      }
      // Only manually promoted ciphertext can live outside the 90-day lifecycle prefix.
      if (!stored || expired) {
        const permanent = await env.BOARD_SHARES.get(PERMANENT_KEY_PREFIX + id)
        if (permanent) {
          stored = permanent
          expired = false
        }
      }
    } catch {
      logShareFailure('download', 'storage_read_failed')
      return json({ error: 'unavailable' }, 503, corsHeaders)
    }
    if (!stored) return json({ error: 'not_found' }, 404, corsHeaders)
    if (expired) return json({ error: 'expired' }, 410, corsHeaders)
    const provenance = stored.customMetadata?.shareSource === 'mcp'
      ? { 'X-MathBoard-Share-Source': 'mcp',
        ...(allowedOrigin(origin, url) ? { 'Access-Control-Expose-Headers': 'X-MathBoard-Share-Source' } : {}) }
      : {}
    return new Response(stored.body, { status: 200, headers: {
      ...STATIC_HEADERS, ...corsHeaders, ...provenance, 'Content-Type': 'application/octet-stream',
    } })
  }
  return json({ error: 'not_found' }, 404, corsHeaders)
}

export default {
  async fetch(request, env) {
    const pathname = new URL(request.url).pathname
    if (pathname === '/api/shares' || pathname.startsWith('/api/shares/')) {
      try { return await handleShareRequest(request, env) }
      catch {
        logShareFailure(request.method === 'POST' ? 'upload' : 'download', 'unexpected_error')
        return json({ error: 'unavailable' }, 503)
      }
    }
    if (pathname === '/api/live' || pathname.startsWith('/api/live/')) {
      return withDesktopCors(request, async () => {
        try { return await handleLiveRequest(request, env, { allowedOrigin }) }
        catch {
          console.error(JSON.stringify({ event: 'live_view_failure', reason: 'unexpected_error' }))
          return json({ error: 'unavailable' }, 503)
        }
      })
    }
    if (isSyncPath(pathname)) {
      return withDesktopCors(request, async () => {
        try { return await handleSyncRequest(request, env, { allowedOrigin }) }
        catch {
          console.error(JSON.stringify({ event: 'board_sync_failure', reason: 'unexpected_error' }))
          return json({ error: 'unavailable' }, 503)
        }
      })
    }
    if (pathname === MYSCRIPT_RELAY_STATUS_PATH) return withDesktopCors(request, () => handleMyScriptRelayStatus(request, env))
    if (pathname === MYSCRIPT_RELAY_PATH) {
      return withDesktopCors(request, async () => {
        try { return await handleMyScriptRelay(request, env, { allowedOrigin }) }
        catch {
          console.error(JSON.stringify({ event: 'myscript_relay_failure', reason: 'unexpected_error' }))
          return json({ error: 'unavailable' }, 503)
        }
      })
    }
    // Fork: in-app update feed of the desktop app (called from Rust, so no CORS).
    if (pathname === DESKTOP_UPDATE_FEED_PATH) return handleDesktopUpdateFeed(request, env)
    return env.ASSETS.fetch(request)
  },
}

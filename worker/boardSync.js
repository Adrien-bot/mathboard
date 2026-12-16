/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: private board sync between the site and the desktop app, and a
// cloud storage manager for the owner.
//
// Each synced board is one opaque blob in the BOARD_SHARES bucket under
// `sync/<boardId>`. Devices encrypt boards with a key made from the owner's
// sync passphrase before upload (src/sync/syncCrypto.js); this Worker never
// sees the passphrase, the key or any board content.
//
// Access: the owner stores SYNC_ACCESS_HASH as a Worker secret. It is the
// SHA-256 (hex) of the access token that devices derive from the passphrase;
// the app shows it in its Sync settings. A request must carry the token as
// `Authorization: Bearer <token>`.
//
// Writes are conditional on the object's ETag (R2 `onlyIf`), so a device can
// only replace the version it last saw; otherwise it gets 409 and merges.
// A deleted board is kept as an empty tombstone object so other devices learn
// that it was deleted instead of uploading it again.

import { releaseShareBytes, reserveShareBytes, shareQuotaLimits } from './shareQuota.js'

export const SYNC_PREFIX = 'sync/'
export const SYNC_MAX_BLOB_BYTES = 4 * 1024 * 1024
export const SYNC_BOARD_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/
const ACCESS_HASH_PATTERN = /^[0-9a-f]{64}$/
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const ETAG_PATTERN = /^[A-Za-z0-9-]{1,128}$/
const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const LIST_PAGE = 1000
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

/** Prefixes as the storage manager groups them. */
const STORAGE_GROUPS = Object.freeze([
  ['sync/', 'sync'],
  ['boards/', 'shares'],
  ['permanent/', 'permanent'],
  ['mcp-boards/', 'mcp'],
])

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers },
})

export const syncConfigured = env => ACCESS_HASH_PATTERN.test(String(env.SYNC_ACCESS_HASH || '').trim().toLowerCase())
  && Boolean(env.BOARD_SHARES)

function hex(bytes) {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/** True when the bearer token hashes to SYNC_ACCESS_HASH; compares in constant time. */
export async function hasSyncAccess(request, env) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!TOKEN_PATTERN.test(token)) return false
  const given = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  const expected = String(env.SYNC_ACCESS_HASH).trim().toLowerCase()
  let difference = given.length ^ expected.length
  for (let index = 0; index < given.length; index += 1) difference |= given.charCodeAt(index) ^ expected.charCodeAt(index)
  return difference === 0
}

async function readBody(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) return null
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array(0)
  const chunks = []
  let total = 0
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
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function listAll(bucket, prefix, include) {
  const objects = []
  let cursor
  do {
    const page = await bucket.list({ prefix, limit: LIST_PAGE, cursor, ...(include ? { include } : {}) })
    objects.push(...page.objects)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return objects
}

const isTombstone = object => object?.customMetadata?.tombstone === '1'

function describeSyncObject(object) {
  return {
    id: object.key.slice(SYNC_PREFIX.length),
    etag: object.etag,
    size: object.size,
    uploadedAt: object.uploaded?.toISOString?.() ?? null,
    deleted: isTombstone(object),
  }
}

/** Changes the quota total by the size difference of an overwrite. */
async function reserveDelta(env, delta) {
  const limits = shareQuotaLimits(env)
  if (!limits || delta <= 0) return { ok: true, reserved: 0 }
  const quota = await reserveShareBytes(env, delta, limits)
  return { ...quota, reserved: quota.ok ? delta : 0 }
}

async function releaseBytes(env, bytes) {
  if (bytes > 0 && shareQuotaLimits(env)) await releaseShareBytes(env, bytes).catch(() => {})
}

/** The cap as configured in Worker vars, shown even where the quota Durable Object is not bound. */
function storageLimits(env) {
  const limit = Number(env.SHARE_STORAGE_LIMIT_BYTES)
  if (!Number.isFinite(limit) || limit <= 0) return { limitBytes: null, warnBytes: null }
  const warn = Number(env.SHARE_STORAGE_WARN_BYTES)
  return { limitBytes: limit, warnBytes: Number.isFinite(warn) && warn > 0 && warn < limit ? warn : limit }
}

async function putBoard(request, env, id, url) {
  const ifMatch = url.searchParams.get('ifMatch')
  const create = url.searchParams.get('create') === '1'
  if (create === Boolean(ifMatch)) return json({ error: 'precondition_required' }, 428)
  if (ifMatch && !ETAG_PATTERN.test(ifMatch)) return json({ error: 'invalid_etag' }, 400)
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/octet-stream') {
    return json({ error: 'invalid_content_type' }, 415)
  }
  const bytes = await readBody(request, SYNC_MAX_BLOB_BYTES)
  if (!bytes) return json({ error: 'too_large', limitBytes: SYNC_MAX_BLOB_BYTES }, 413)
  if (bytes.byteLength < 29) return json({ error: 'invalid_payload' }, 400)

  const key = SYNC_PREFIX + id
  const current = await env.BOARD_SHARES.head(key)
  if (create ? current : current?.etag !== ifMatch) {
    return json({ error: 'conflict', current: current ? describeSyncObject(current) : null }, 409)
  }
  const oldSize = current?.size || 0
  const quota = await reserveDelta(env, bytes.byteLength - oldSize)
  if (!quota.ok) {
    return json({ error: 'storage_full', usedBytes: quota.usedBytes, limitBytes: quota.limitBytes }, 507)
  }
  let stored
  try {
    stored = await env.BOARD_SHARES.put(key, bytes, {
      onlyIf: create ? { etagDoesNotMatch: '*' } : { etagMatches: ifMatch },
      httpMetadata: { contentType: 'application/octet-stream' },
    })
  } catch (error) {
    await releaseBytes(env, quota.reserved)
    throw error
  }
  if (!stored) {
    await releaseBytes(env, quota.reserved)
    return json({ error: 'conflict', current: null }, 409)
  }
  await releaseBytes(env, oldSize - bytes.byteLength)
  return json({ board: describeSyncObject(stored),
    ...(quota.warn ? { storageWarning: { usedBytes: quota.usedBytes, limitBytes: quota.limitBytes } } : {}) }, 200)
}

/** Replaces a board with an empty tombstone so every device deletes its copy. */
async function deleteBoard(env, id, url) {
  const ifMatch = url.searchParams.get('ifMatch')
  if (ifMatch && !ETAG_PATTERN.test(ifMatch)) return json({ error: 'invalid_etag' }, 400)
  const key = SYNC_PREFIX + id
  const current = await env.BOARD_SHARES.head(key)
  if (ifMatch ? current?.etag !== ifMatch : !current) {
    return json({ error: current ? 'conflict' : 'not_found', current: current ? describeSyncObject(current) : null },
      current ? 409 : 404)
  }
  if (isTombstone(current)) return json({ board: describeSyncObject(current) })
  const stored = await env.BOARD_SHARES.put(key, new Uint8Array(0), {
    onlyIf: { etagMatches: current.etag },
    customMetadata: { tombstone: '1' },
  })
  if (!stored) return json({ error: 'conflict', current: null }, 409)
  await releaseBytes(env, current.size)
  return json({ board: describeSyncObject(stored) })
}

async function storageOverview(env) {
  const objects = await listAll(env.BOARD_SHARES, undefined, ['customMetadata'])
  const totals = { sync: 0, shares: 0, permanent: 0, mcp: 0, other: 0 }
  const shares = []
  const boards = []
  let usedBytes = 0
  for (const object of objects) {
    usedBytes += object.size
    const group = STORAGE_GROUPS.find(([prefix]) => object.key.startsWith(prefix))?.[1] || 'other'
    totals[group] += object.size
    if (group === 'sync') boards.push(describeSyncObject(object))
    if (group === 'shares') {
      const expiresAt = Number(object.customMetadata?.expiresAt)
      shares.push({
        id: object.key.slice('boards/'.length),
        size: object.size,
        uploadedAt: object.uploaded?.toISOString?.() ?? null,
        expiresAt: Number.isFinite(expiresAt) ? new Date(expiresAt).toISOString() : null,
        source: object.customMetadata?.shareSource === 'mcp' ? 'mcp' : 'app',
      })
    }
  }
  return { usedBytes, ...storageLimits(env), totals, boards, shares }
}

async function deleteShare(env, id) {
  const key = 'boards/' + id
  const current = await env.BOARD_SHARES.head(key)
  if (!current) return json({ error: 'not_found' }, 404)
  await env.BOARD_SHARES.delete(key)
  await releaseBytes(env, current.size)
  return json({ deleted: true, id, size: current.size })
}

export function isSyncPath(pathname) {
  return pathname === '/api/sync' || pathname.startsWith('/api/sync/')
    || pathname === '/api/storage' || pathname.startsWith('/api/storage/')
}

export async function handleSyncRequest(request, env, { allowedOrigin }) {
  const url = new URL(request.url)
  const { pathname } = url
  const method = request.method

  if (pathname === '/api/sync/status') {
    if (method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
    return json({ configured: syncConfigured(env) })
  }
  if (!allowedOrigin(request.headers.get('Origin'), url)) return json({ error: 'forbidden' }, 403)
  if (!syncConfigured(env)) return json({ error: 'not_configured' }, 503)
  // Every request counts, so passphrase guesses are no faster than real use.
  if (env.SYNC_RATE_LIMITER) {
    const { success } = await env.SYNC_RATE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })
    if (!success) return json({ error: 'rate_limited' }, 429)
  }
  if (!(await hasSyncAccess(request, env))) return json({ error: 'wrong_passphrase' }, 401)

  if (pathname === '/api/sync/boards') {
    if (method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
    const objects = await listAll(env.BOARD_SHARES, SYNC_PREFIX, ['customMetadata'])
    return json({ boards: objects.map(describeSyncObject) })
  }
  if (pathname.startsWith('/api/sync/boards/')) {
    const id = pathname.slice('/api/sync/boards/'.length)
    if (!SYNC_BOARD_ID_PATTERN.test(id)) return json({ error: 'invalid_id' }, 400)
    if (method === 'GET') {
      const stored = await env.BOARD_SHARES.get(SYNC_PREFIX + id)
      if (!stored) return json({ error: 'not_found' }, 404)
      return new Response(stored.body, { status: 200, headers: {
        ...HEADERS, 'Content-Type': 'application/octet-stream',
        'X-Sync-Etag': stored.etag, 'X-Sync-Deleted': isTombstone(stored) ? '1' : '0',
      } })
    }
    if (method === 'PUT') return putBoard(request, env, id, url)
    if (method === 'DELETE') return deleteBoard(env, id, url)
    return json({ error: 'method_not_allowed' }, 405)
  }
  if (pathname === '/api/storage') {
    if (method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
    return json(await storageOverview(env))
  }
  if (pathname.startsWith('/api/storage/shares/')) {
    const id = pathname.slice('/api/storage/shares/'.length)
    if (!SHARE_ID_PATTERN.test(id)) return json({ error: 'invalid_id' }, 400)
    if (method !== 'DELETE') return json({ error: 'method_not_allowed' }, 405)
    return deleteShare(env, id)
  }
  return json({ error: 'not_found' }, 404)
}

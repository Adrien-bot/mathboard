/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/* global WebSocketPair */
// Live viewing relay. One Durable Object per session relays opaque, end-to-end
// encrypted frames from the tutor to read-only viewers. It never receives the
// decryption key (it lives in the link's #fragment) and cannot read the board.

export const LIVE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
export const LIVE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
export const LIVE_FRAME_HEADER_BYTES = 5
export const LIVE_FRAME_TYPES = Object.freeze({ PATCH: 1, VIEW: 2, SNAPSHOT: 3, STROKE: 4, LASER: 5 })
export const LIVE_MAX_FRAME_BYTES = 1024 * 1024
export const LIVE_MAX_SNAPSHOT_BYTES = 3 * 1024 * 1024
export const LIVE_MAX_PENDING_PATCHES = 400
export const LIVE_MAX_VIEW_BYTES = 1024
// Laser pointer frames: relayed to viewers as they come, never stored.
export const LIVE_MAX_LASER_BYTES = 16 * 1024
export const LIVE_MAX_VIEWERS = 60
// Student pen strokes: only while the tutor allows drawing, size- and rate-limited per student.
export const LIVE_MAX_STROKE_BYTES = 64 * 1024
export const LIVE_STROKE_RATE = Object.freeze({ count: 20, windowMs: 10 * 1000 })
export const LIVE_IDLE_TTL_MS = 12 * 60 * 60 * 1000
// Tutor sockets must authenticate quickly; unauthenticated ones are few and short-lived.
export const LIVE_MAX_PENDING_TUTORS = 4
export const LIVE_AUTH_TIMEOUT_MS = 10 * 1000
// RETRY: the socket was closed before it authenticated (too slow, or pushed out
// by newer ones); the session is fine and the tutor should reconnect.
export const LIVE_CLOSE_CODES = Object.freeze({ ENDED: 4001, REPLACED: 4002, REJECTED: 4003, RETRY: 4004 })

const SNAPSHOT_CHUNK_BYTES = 512 * 1024
const STATIC_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...STATIC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers },
})

function toBase64url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0))
}

export function newLiveSecret(bytes = 32) {
  return toBase64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function hashLiveToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return toBase64url(new Uint8Array(digest))
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

/** Reads the plaintext frame header: one type byte and a big-endian uint32 sequence. */
export function readFrameHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < LIVE_FRAME_HEADER_BYTES) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { type: bytes[0], seq: view.getUint32(1) }
}

function bearerToken(request) {
  const value = request.headers.get('Authorization') || ''
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(value)
  return match ? match[1] : null
}

const patchKey = seq => 'p:' + String(seq).padStart(10, '0')

function asBytes(message) {
  if (message instanceof Uint8Array) return message
  if (message instanceof ArrayBuffer) return new Uint8Array(message)
  return null
}

export class LiveRoom {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }

  async _meta() {
    return (await this.ctx.storage.get('meta')) || null
  }

  _sockets(role) {
    return this.ctx.getWebSockets().filter(ws => {
      const attachment = ws.deserializeAttachment() || {}
      return role ? attachment.role === role : true
    })
  }

  _tutor() {
    return this._sockets('tutor')[0] || null
  }

  _send(ws, message) {
    try { ws.send(message) } catch { /* the socket is closing */ }
  }

  _broadcastViewers(message) {
    for (const ws of this._sockets('viewer')) this._send(ws, message)
  }

  _announceViewerCount(excluding = null) {
    const count = this._sockets('viewer').filter(ws => ws !== excluding).length
    const tutor = this._tutor()
    if (tutor) this._send(tutor, JSON.stringify({ type: 'viewers', count }))
  }

  /** Highest sequence the relay holds: the snapshot's or the newest pending patch's. */
  async _lastSeq(meta) {
    const newest = await this.ctx.storage.list({ prefix: 'p:', reverse: true, limit: 1 })
    const pendingSeq = newest.size ? Number([...newest.keys()][0].slice(2)) : 0
    return Math.max(meta?.snapshotSeq ?? 0, pendingSeq)
  }

  async _authorize(token) {
    const meta = await this._meta()
    if (!meta || !token) return false
    return timingSafeEqual(await hashLiveToken(token), meta.tokenHash)
  }

  async fetch(request) {
    const url = new URL(request.url)
    const action = url.pathname.split('/').pop()
    if (action === 'init' && request.method === 'POST') return this._init(request)
    if (action === 'ws' && request.method === 'GET') return this._connect(request, url)
    if (action === 'snapshot' && request.method === 'PUT') return this._putSnapshot(request)
    if (action === 'snapshot' && request.method === 'GET') return this._getSnapshot()
    if (action === 'stop' && request.method === 'POST') return this._stop(request)
    return json({ error: 'not_found' }, 404)
  }

  async _init(request) {
    const { tokenHash } = await request.json()
    if (await this._meta()) return json({ error: 'exists' }, 409)
    await this.ctx.storage.put('meta', { tokenHash, snapshotSeq: null, snapshotChunks: 0, createdAt: Date.now() })
    await this.ctx.storage.setAlarm(Date.now() + LIVE_IDLE_TTL_MS)
    return json({ ok: true }, 201)
  }

  async _connect(request, url) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'upgrade_required' }, 426)
    const meta = await this._meta()
    if (!meta) return json({ error: 'not_found' }, 404)
    const role = url.searchParams.get('role') === 'tutor' ? 'pending' : 'viewer'
    if (role === 'viewer' && this._sockets('viewer').length >= LIVE_MAX_VIEWERS) return json({ error: 'full' }, 429)
    // Make room by closing the oldest unauthenticated sockets rather than refusing,
    // so idle connections from a viewer link cannot lock the real tutor out.
    if (role === 'pending') this._dropStalePending({ keep: LIVE_MAX_PENDING_TUTORS - 1 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(role === 'pending' ? { role, since: Date.now() } : { role })
    if (role === 'viewer') {
      const tutor = this._tutor()
      this._send(server, JSON.stringify({ type: 'hello', snapshotSeq: meta.snapshotSeq, tutor: Boolean(tutor),
        draw: Boolean(tutor?.deserializeAttachment()?.draw) }))
      const pending = await this.ctx.storage.list({ prefix: 'p:' })
      for (const bytes of pending.values()) this._send(server, bytes)
      const view = this._tutor()?.deserializeAttachment()?.view
      if (view) this._send(server, fromBase64url(view))
      this._announceViewerCount()
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Closes tutor sockets that never authenticated in time, and the oldest beyond `keep`. */
  _dropStalePending({ keep, now = Date.now() }) {
    const pending = this._sockets('pending')
      .map(ws => ({ ws, since: ws.deserializeAttachment()?.since || 0 }))
      .sort((a, b) => b.since - a.since)
    pending.forEach(({ ws, since }, index) => {
      if (index < keep && now - since < LIVE_AUTH_TIMEOUT_MS) return
      ws.serializeAttachment({ role: 'rejected' })
      try { ws.close(LIVE_CLOSE_CODES.RETRY, 'auth_timeout') } catch { /* already closing */ }
    })
  }

  async webSocketMessage(ws, message) {
    const attachment = ws.deserializeAttachment() || {}
    if (attachment.role === 'pending') {
      if (Date.now() - (attachment.since || 0) >= LIVE_AUTH_TIMEOUT_MS) {
        ws.close(LIVE_CLOSE_CODES.RETRY, 'auth_timeout')
        return
      }
      let token = null
      try {
        const parsed = typeof message === 'string' ? JSON.parse(message) : null
        if (parsed?.type === 'auth' && LIVE_TOKEN_PATTERN.test(parsed.token || '')) token = parsed.token
      } catch { /* invalid auth frame */ }
      if (!await this._authorize(token)) {
        ws.close(LIVE_CLOSE_CODES.REJECTED, 'unauthorized')
        return
      }
      for (const other of this._sockets('tutor')) {
        // Re-tag first: its close event arrives later and must not report the tutor offline.
        other.serializeAttachment({ role: 'replaced' })
        try { other.close(LIVE_CLOSE_CODES.REPLACED, 'replaced') } catch { /* already closing */ }
      }
      ws.serializeAttachment({ role: 'tutor', draw: false })
      const meta = await this._meta()
      // lastSeq lets a resumed tutor continue after every frame the relay still
      // holds, instead of reusing sequence numbers an earlier tab already sent.
      this._send(ws, JSON.stringify({ type: 'ready', snapshotSeq: meta?.snapshotSeq ?? null,
        lastSeq: await this._lastSeq(meta), viewers: this._sockets('viewer').length }))
      this._broadcastViewers(JSON.stringify({ type: 'tutor', connected: true }))
      return
    }
    if (attachment.role === 'replaced' || attachment.role === 'rejected') return
    if (attachment.role !== 'tutor') {
      if (message === 'ping') return
      this._studentStroke(ws, attachment, message)
      return
    }
    if (typeof message === 'string') {
      let control
      try { control = JSON.parse(message) } catch { return }
      if (control?.type === 'allow-draw') {
        const draw = control.allowed === true
        ws.serializeAttachment({ ...attachment, draw })
        this._broadcastViewers(JSON.stringify({ type: 'draw', allowed: draw }))
      }
      return
    }
    const bytes = asBytes(message)
    const header = readFrameHeader(bytes)
    if (!header || bytes.byteLength > LIVE_MAX_FRAME_BYTES) {
      this._send(ws, JSON.stringify({ type: 'error', error: 'invalid_frame' }))
      return
    }
    if (header.type === LIVE_FRAME_TYPES.VIEW) {
      if (bytes.byteLength > LIVE_MAX_VIEW_BYTES) return
      // Kept on the socket, not in storage: views change often and need no durability.
      ws.serializeAttachment({ ...attachment, view: toBase64url(bytes) })
      this._broadcastViewers(bytes)
      return
    }
    if (header.type === LIVE_FRAME_TYPES.LASER) {
      if (bytes.byteLength <= LIVE_MAX_LASER_BYTES) this._broadcastViewers(bytes)
      return
    }
    if (header.type !== LIVE_FRAME_TYPES.PATCH) {
      this._send(ws, JSON.stringify({ type: 'error', error: 'invalid_frame' }))
      return
    }
    const meta = await this._meta()
    // Already contained in the stored snapshot (a patch that raced a compaction): drop it.
    if (header.seq <= (meta?.snapshotSeq ?? 0)) return
    const lastSeq = await this._lastSeq(meta)
    if (header.seq <= lastSeq) {
      // Sequence numbers only move forward; tell the tutor where to continue.
      this._send(ws, JSON.stringify({ type: 'stale-seq', lastSeq }))
      return
    }
    const pending = await this.ctx.storage.list({ prefix: 'p:', limit: LIVE_MAX_PENDING_PATCHES + 1 })
    if (pending.size >= LIVE_MAX_PENDING_PATCHES) {
      this._send(ws, JSON.stringify({ type: 'need-snapshot', seq: header.seq }))
      return
    }
    await this.ctx.storage.put(patchKey(header.seq), bytes)
    this._broadcastViewers(bytes)
  }

  /** Forward one student stroke to the tutor, or close a socket that breaks the protocol. */
  _studentStroke(ws, attachment, message) {
    const bytes = asBytes(message)
    const header = readFrameHeader(bytes)
    if (!header || header.type !== LIVE_FRAME_TYPES.STROKE || bytes.byteLength > LIVE_MAX_STROKE_BYTES) {
      ws.close(LIVE_CLOSE_CODES.REJECTED, 'read_only')
      return
    }
    const tutor = this._tutor()
    // Drawing may have just been switched off: drop quietly instead of closing.
    if (!tutor || !tutor.deserializeAttachment()?.draw) return
    const now = Date.now()
    const windowStart = attachment.windowStart && now - attachment.windowStart < LIVE_STROKE_RATE.windowMs
      ? attachment.windowStart : now
    const count = windowStart === attachment.windowStart ? (attachment.count || 0) + 1 : 1
    ws.serializeAttachment({ ...attachment, windowStart, count })
    if (count > LIVE_STROKE_RATE.count) return
    this._send(tutor, bytes)
  }

  async webSocketClose(ws) {
    const attachment = ws.deserializeAttachment() || {}
    if (attachment.role === 'tutor' && !this._sockets('tutor').some(other => other !== ws)) {
      this._broadcastViewers(JSON.stringify({ type: 'tutor', connected: false }))
    }
    if (attachment.role === 'viewer') this._announceViewerCount(ws)
  }

  async webSocketError(ws) {
    return this.webSocketClose(ws)
  }

  async _putSnapshot(request) {
    if (!await this._authorize(bearerToken(request))) return json({ error: 'unauthorized' }, 401)
    const seq = Number(request.headers.get('X-Live-Seq'))
    if (!Number.isInteger(seq) || seq < 0 || seq > 0xffffffff) return json({ error: 'invalid_seq' }, 400)
    const bytes = new Uint8Array(await request.arrayBuffer())
    const header = readFrameHeader(bytes)
    if (!header || header.type !== LIVE_FRAME_TYPES.SNAPSHOT || header.seq !== seq) {
      return json({ error: 'invalid_payload' }, 400)
    }
    if (bytes.byteLength > LIVE_MAX_SNAPSHOT_BYTES) return json({ error: 'too_large' }, 413)
    const meta = await this._meta()
    const lastSeq = await this._lastSeq(meta)
    if (seq < lastSeq) return json({ error: 'stale_seq', lastSeq }, 409)
    const chunks = {}
    let count = 0
    for (let offset = 0; offset < bytes.byteLength; offset += SNAPSHOT_CHUNK_BYTES) {
      chunks['s:' + count] = bytes.slice(offset, offset + SNAPSHOT_CHUNK_BYTES)
      count += 1
    }
    const stale = []
    for (let index = count; index < (meta.snapshotChunks || 0); index += 1) stale.push('s:' + index)
    const pending = await this.ctx.storage.list({ prefix: 'p:' })
    for (const key of pending.keys()) {
      if (Number(key.slice(2)) <= seq) stale.push(key)
    }
    await this.ctx.storage.transaction(async txn => {
      await txn.put({ ...chunks, meta: { ...meta, snapshotSeq: seq, snapshotChunks: count } })
      for (let index = 0; index < stale.length; index += 128) await txn.delete(stale.slice(index, index + 128))
    })
    await this.ctx.storage.setAlarm(Date.now() + LIVE_IDLE_TTL_MS)
    this._broadcastViewers(JSON.stringify({ type: 'snapshot', seq }))
    return json({ ok: true, seq })
  }

  async _getSnapshot() {
    const meta = await this._meta()
    if (!meta) return json({ error: 'ended' }, 410)
    if (meta.snapshotSeq === null) return json({ error: 'not_ready' }, 404)
    const keys = Array.from({ length: meta.snapshotChunks }, (_, index) => 's:' + index)
    const stored = await this.ctx.storage.get(keys)
    const parts = keys.map(key => stored.get(key))
    if (parts.some(part => !part)) return json({ error: 'not_ready' }, 404)
    const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
      bytes.set(part, offset)
      offset += part.byteLength
    }
    return new Response(bytes, { status: 200, headers: {
      ...STATIC_HEADERS, 'Content-Type': 'application/octet-stream', 'X-Live-Seq': String(meta.snapshotSeq),
    } })
  }

  async _end() {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.close(LIVE_CLOSE_CODES.ENDED, 'ended') } catch { /* already closed */ }
    }
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  async _stop(request) {
    if (!await this._authorize(bearerToken(request))) return json({ error: 'unauthorized' }, 401)
    await this._end()
    return json({ ok: true })
  }

  async alarm() {
    await this._end()
  }
}

/** Public HTTP surface: /api/live (create), /api/live/:id/{ws,snapshot}, DELETE /api/live/:id. */
export async function handleLiveRequest(request, env, { allowedOrigin, corsHeaders = {} }) {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  if (!env.LIVE_ROOMS) return json({ error: 'unavailable' }, 503, corsHeaders)
  const parts = url.pathname.split('/').filter(Boolean) // ['api', 'live', id?, action?]

  if (parts.length === 2 && request.method === 'POST') {
    if (!allowedOrigin(origin, url)) return json({ error: 'forbidden' }, 403, corsHeaders)
    const limiter = env.LIVE_RATE_LIMITER || env.SHARE_RATE_LIMITER
    if (limiter) {
      const { success } = await limiter.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })
      if (!success) return json({ error: 'rate_limited' }, 429, corsHeaders)
    }
    const id = newLiveSecret(16)
    const token = newLiveSecret(32)
    const stub = env.LIVE_ROOMS.get(env.LIVE_ROOMS.idFromName(id))
    const response = await stub.fetch('https://live-room/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokenHash: await hashLiveToken(token) }),
    })
    if (response.status !== 201) return json({ error: 'unavailable' }, 503, corsHeaders)
    return json({ id, token }, 201, corsHeaders)
  }

  const id = parts[2]
  if (!id || !LIVE_ID_PATTERN.test(id)) return json({ error: 'invalid_id' }, 400, corsHeaders)
  const stub = env.LIVE_ROOMS.get(env.LIVE_ROOMS.idFromName(id))
  const action = parts[3]

  if (parts.length === 3 && request.method === 'DELETE') {
    if (!allowedOrigin(origin, url)) return json({ error: 'forbidden' }, 403, corsHeaders)
    const response = await stub.fetch('https://live-room/stop', {
      method: 'POST', headers: { Authorization: request.headers.get('Authorization') || '' },
    })
    return new Response(response.body, { status: response.status, headers: { ...Object.fromEntries(response.headers), ...corsHeaders } })
  }
  if (parts.length === 4 && action === 'ws' && request.method === 'GET') {
    if (origin && !allowedOrigin(origin, url)) return json({ error: 'forbidden' }, 403)
    return stub.fetch(new Request('https://live-room/ws' + url.search, request))
  }
  if (parts.length === 4 && action === 'snapshot' && (request.method === 'GET' || request.method === 'PUT')) {
    if (request.method === 'PUT') {
      if (!allowedOrigin(origin, url)) return json({ error: 'forbidden' }, 403, corsHeaders)
      const declared = Number(request.headers.get('Content-Length'))
      if (declared > LIVE_MAX_SNAPSHOT_BYTES) return json({ error: 'too_large' }, 413, corsHeaders)
    }
    const response = await stub.fetch(new Request('https://live-room/snapshot', request))
    return new Response(response.body, { status: response.status, headers: { ...Object.fromEntries(response.headers), ...corsHeaders } })
  }
  return json({ error: 'not_found' }, 404, corsHeaders)
}

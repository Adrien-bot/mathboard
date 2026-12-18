/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { LIVE_FRAME_TYPES, decryptLiveFrame, encryptLiveFrame, readLiveFrameHeader } from './liveCrypto.js'
import { LIVE_CLOSE_CODES } from './LiveTutorSession.js'

const API_PATH = '/api/live'
const PING_INTERVAL_MS = 30 * 1000

/**
 * Receives a live board: snapshot on (re)connect, then contiguous patches.
 * A gap in the patch sequence or a newer snapshot triggers a resync.
 * Handlers run one at a time, in order.
 */
const MAX_LASER_POINTS = 500

/**
 * Validates a laser frame from the tutor: { p: [x, y, ageMs, ...], s: [start indexes] }.
 * Returns [{ x, y, age, start }] and drops anything malformed.
 */
export function parseLaserPayload(value) {
  if (!value || !Array.isArray(value.p) || value.p.length % 3 !== 0) return []
  const starts = new Set(Array.isArray(value.s) ? value.s.filter(Number.isInteger) : [])
  const points = []
  for (let i = 0; i < value.p.length && points.length < MAX_LASER_POINTS; i += 3) {
    const [x, y, age] = value.p.slice(i, i + 3)
    if (![x, y, age].every(Number.isFinite)) return []
    points.push({ x, y, age: Math.max(0, age), start: starts.has(i / 3) })
  }
  return points
}

export class LiveViewerSession {
  constructor({
    link,
    onReset,
    onPatch,
    onView = () => {},
    onLaser = () => {},
    onStatus = () => {},
    origin = globalThis.location?.origin,
    fetchImpl = (...args) => globalThis.fetch(...args),
    WebSocketImpl = globalThis.WebSocket,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = id => clearTimeout(id),
  }) {
    Object.assign(this, { link, onReset, onPatch, onView, onLaser, onStatus, origin, fetchImpl, WebSocketImpl, setTimer, clearTimer })
    this.applied = null
    this.syncing = false
    this.buffer = []
    this.queue = Promise.resolve()
    this.ws = null
    this.status = { connection: 'connecting', tutor: false, error: '', draw: false }
    this.strokeSeq = 0
    this.reconnectDelay = 1000
    this.viewSeq = 0
    this.viewEpoch = 0
    this.closed = false
    this.timers = {}
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch }
    this.onStatus(this.status)
  }

  _enqueue(task) {
    this.queue = this.queue.then(task).catch(error => {
      console.error('Live board update failed', error)
      this._resync()
    })
    return this.queue
  }

  connect() {
    if (this.closed) return
    const wsOrigin = this.origin.replace(/^http/, 'ws')
    const ws = new this.WebSocketImpl(`${wsOrigin}${API_PATH}/${this.link.id}/ws`)
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    this.syncing = true
    this.buffer = []
    ws.onmessage = event => this._onMessage(event.data)
    ws.onopen = () => {
      this.reconnectDelay = 1000
      this.clearTimer(this.timers.ping)
      const ping = () => {
        if (this.ws === ws && ws.readyState === 1) ws.send('ping')
        this.timers.ping = this.setTimer(ping, PING_INTERVAL_MS)
      }
      this.timers.ping = this.setTimer(ping, PING_INTERVAL_MS)
    }
    ws.onclose = event => {
      if (this.ws !== ws) return
      this.ws = null
      this.clearTimer(this.timers.ping)
      if (this.closed) return
      if (event.code === LIVE_CLOSE_CODES.ENDED) return this._ended()
      this._setStatus({ connection: 'reconnecting', draw: false })
      this.timers.reconnect = this.setTimer(() => this._probeThenConnect(), this.reconnectDelay)
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 15000)
    }
  }

  async _probeThenConnect() {
    // A WebSocket refused with 404 looks like a network error; ask over HTTP.
    const response = await this.fetchImpl(`${this.origin}${API_PATH}/${this.link.id}/snapshot`, { cache: 'no-store' })
      .catch(() => null)
    if (response?.status === 410) return this._ended()
    this.connect()
  }

  _ended() {
    this.closed = true
    this._setStatus({ connection: 'ended', tutor: false })
  }

  _onMessage(data) {
    if (typeof data === 'string') {
      let message
      try { message = JSON.parse(data) } catch { return }
      if (message.type === 'hello') {
        this._resetViews()
        this._setStatus({ tutor: Boolean(message.tutor), draw: Boolean(message.draw) })
        this._enqueue(() => this._loadSnapshot())
      } else if (message.type === 'tutor') {
        // A tutor tab that (re)connects counts its view frames from 1 again.
        if (message.connected) this._resetViews()
        this._setStatus({ tutor: Boolean(message.connected), ...(message.connected ? {} : { draw: false }) })
      } else if (message.type === 'draw') {
        this._setStatus({ draw: Boolean(message.allowed) })
      } else if (message.type === 'snapshot') {
        if (!this.syncing && (this.applied === null || message.seq > this.applied)) this._resync()
      }
      return
    }
    const frame = new Uint8Array(data)
    const header = readLiveFrameHeader(frame)
    if (!header) return
    if (header.type === LIVE_FRAME_TYPES.VIEW) {
      void this._applyView(frame, header.seq)
      return
    }
    if (header.type === LIVE_FRAME_TYPES.LASER) {
      void this._applyLaser(frame)
      return
    }
    if (header.type !== LIVE_FRAME_TYPES.PATCH) return
    if (this.syncing) {
      this.buffer.push({ seq: header.seq, frame })
      return
    }
    this._enqueue(() => this._applyPatchFrame(header.seq, frame))
  }

  _resetViews() {
    this.viewSeq = 0
    this.viewEpoch += 1
  }

  async _applyView(frame, seq) {
    const epoch = this.viewEpoch
    try {
      const { value } = await decryptLiveFrame(frame, this.link.key)
      if (epoch !== this.viewEpoch || seq < this.viewSeq) return
      this.viewSeq = seq
      this.onView(value)
    } catch {
      // Ignore views that cannot be decrypted.
    }
  }

  /** Laser pointer points from the tutor: shown, never stored. */
  async _applyLaser(frame) {
    let value
    try {
      ({ value } = await decryptLiveFrame(frame, this.link.key))
    } catch {
      return
    }
    const points = parseLaserPayload(value)
    if (points.length) this.onLaser(points)
  }

  async _applyPatchFrame(seq, frame) {
    if (this.syncing || this.applied === null || seq <= this.applied) return
    if (seq !== this.applied + 1) {
      this._resync()
      return
    }
    const { value } = await decryptLiveFrame(frame, this.link.key)
    await this.onPatch(value)
    this.applied = seq
  }

  _resync() {
    if (this.syncing || this.closed) return
    this.syncing = true
    this.buffer = []
    this._enqueue(() => this._loadSnapshot())
  }

  async _loadSnapshot() {
    this.syncing = true
    let response
    try {
      response = await this.fetchImpl(`${this.origin}${API_PATH}/${this.link.id}/snapshot`, { cache: 'no-store' })
    } catch {
      response = null
    }
    if (response?.status === 410) return this._ended()
    if (response?.status === 404) {
      // Not published yet: the next "snapshot" message from the relay triggers a reload.
      this.syncing = false
      this.applied = null
      this._setStatus({ connection: 'waiting' })
      return
    }
    if (!response?.ok) {
      this.syncing = false
      this.timers.resync = this.setTimer(() => this._resync(), 2000)
      return
    }
    const frame = new Uint8Array(await response.arrayBuffer())
    let decoded
    try {
      decoded = await decryptLiveFrame(frame, this.link.key)
    } catch {
      this.syncing = false
      this.closed = true
      this._setStatus({ connection: 'error', error: 'This live link is damaged or incomplete. Ask your tutor for the link again.' })
      return
    }
    if (decoded.type !== LIVE_FRAME_TYPES.SNAPSHOT) throw new Error('Unexpected live frame')
    await this.onReset(decoded.value)
    this.applied = decoded.seq
    const buffered = this.buffer.filter(entry => entry.seq > decoded.seq).sort((a, b) => a.seq - b.seq)
    this.buffer = []
    this.syncing = false
    this._setStatus({ connection: 'live', error: '' })
    for (const entry of buffered) await this._applyPatchFrame(entry.seq, entry.frame)
  }

  /** Send one finished pen stroke to the tutor. Returns false if it could not be sent. */
  async sendStroke(stroke) {
    const ws = this.ws
    if (!ws || ws.readyState !== 1 || !this.status.draw) return false
    this.strokeSeq += 1
    const frame = await encryptLiveFrame(stroke, this.link.key, { type: LIVE_FRAME_TYPES.STROKE, seq: this.strokeSeq })
    if (this.ws !== ws || ws.readyState !== 1) return false
    ws.send(frame)
    return true
  }

  close() {
    this.closed = true
    Object.values(this.timers).forEach(id => this.clearTimer(id))
    try { this.ws?.close(1000, 'closed') } catch { /* already closed */ }
    this.ws = null
  }
}

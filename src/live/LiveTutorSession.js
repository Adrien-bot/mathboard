/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { LIVE_FRAME_TYPES, buildLiveViewerUrl, encryptLiveFrame, generateLiveKey } from './liveCrypto.js'
import { decryptLiveFrame } from './liveCrypto.js'
import { diffBoardDocuments, indexBoardDocument } from './liveDiff.js'
import { studentStrokeToSpec } from './liveStroke.js'

export const LIVE_SESSION_STORAGE_KEY = 'mathboard.liveSession'
// RETRY: the socket was closed before it authenticated (too slow, or pushed out
// by newer ones); the session is fine and the tutor should reconnect.
export const LIVE_CLOSE_CODES = Object.freeze({ ENDED: 4001, REPLACED: 4002, REJECTED: 4003, RETRY: 4004 })
const API_PATH = '/api/live'
const CHANGE_DEBOUNCE_MS = 120
// Serialising and diffing the board runs on the main thread (~30 ms per 300 long
// strokes measured in Node). The wait between flushes grows with that cost so a
// large board never spends more than about a quarter of the time publishing.
const MAX_CHANGE_DEBOUNCE_MS = 1000
const DEBOUNCE_PER_FLUSH_COST = 3
const UNSTABLE_RETRY_MS = 250
const VIEW_INTERVAL_MS = 200
const COMPACT_AFTER_PATCHES = 50
const COMPACT_IDLE_MS = 60 * 1000
const MAX_PATCH_FRAME_BYTES = 256 * 1024
// Laser pointer points are batched so students see the trail with little delay
// without one relay message per pointer event.
const LASER_FLUSH_MS = 50
const MAX_LASER_POINTS_PER_FRAME = 200

/**
 * Session phases. Every change goes through _go(), which refuses transitions
 * that make no sense (e.g. a late socket event after Stop) and runs the cleanup
 * that belongs to the phase being entered.
 */
export const LIVE_STATUS = Object.freeze({
  IDLE: 'idle',
  STARTING: 'starting',
  CONNECTING: 'connecting',
  LIVE: 'live',
  RECONNECTING: 'reconnecting',
  DETACHED: 'detached',
  REPLACED: 'replaced',
  ENDED: 'ended',
})
const S = LIVE_STATUS
const ACTIVE = new Set([S.STARTING, S.CONNECTING, S.LIVE, S.RECONNECTING])
const CONNECTED = [S.LIVE, S.RECONNECTING, S.REPLACED, S.ENDED, S.IDLE, S.DETACHED]
/** A session that is connected or trying to be (what the UI shows as "Live"). */
export const isLiveActive = status => status === S.CONNECTING || status === S.LIVE || status === S.RECONNECTING

const TRANSITIONS = Object.freeze({
  [S.IDLE]: [S.STARTING, S.CONNECTING],
  [S.STARTING]: [S.IDLE, S.CONNECTING],
  [S.CONNECTING]: CONNECTED,
  [S.LIVE]: CONNECTED,
  [S.RECONNECTING]: CONNECTED,
  [S.DETACHED]: [S.CONNECTING, S.IDLE, S.ENDED],
  [S.REPLACED]: [S.STARTING, S.CONNECTING, S.IDLE],
  [S.ENDED]: [S.STARTING, S.CONNECTING, S.IDLE],
})

export class LiveSessionError extends Error {
  constructor(message) {
    super(message)
    this.name = 'LiveSessionError'
  }
}

function viewRectEqual(a, b) {
  return Boolean(a && b) && ['left', 'top', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) < 0.5)
}

/**
 * Publishes the tutor's board to a live-viewing relay. Rendering and board
 * access are injected so this class stays testable without a browser canvas.
 */
export class LiveTutorSession {
  constructor({
    getDocument,
    getViewRect = () => null,
    onStudentStroke = async () => {},
    onState = () => {},
    origin = globalThis.location?.origin,
    pathname = '/',
    fetchImpl = (...args) => globalThis.fetch(...args),
    WebSocketImpl = globalThis.WebSocket,
    storage = globalThis.sessionStorage,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = id => clearTimeout(id),
    now = () => Date.now(),
  }) {
    Object.assign(this, { getDocument, getViewRect, onStudentStroke, onState, origin, pathname, fetchImpl, WebSocketImpl,
      storage, setTimer, clearTimer, now })
    this.state = { status: 'idle', viewers: 0, url: '', error: '', allowDrawing: false }
    this.acks = []
    this.strokeQueue = Promise.resolve()
    this.session = null
    this.seq = 0
    this.viewSeq = 0
    this.index = null
    this.patchesSinceSnapshot = 0
    this.ws = null
    this.timers = {}
    this.queue = Promise.resolve()
    this.reconnectDelay = 1000
    this.lastView = null
    this.lastViewAt = 0
    this.changeDebounceMs = CHANGE_DEBOUNCE_MS
    this.laserSeq = 0
    this.laserPoints = []
  }

  /** True when no connection should be (re)opened: before start, after stop, end, replace or detach. */
  get stopped() {
    return !ACTIVE.has(this.state.status)
  }

  /**
   * Enter a phase. Leaving the session (idle, ended, replaced) forgets it in this tab;
   * detaching only closes the socket. Returns false for a transition that is not allowed.
   */
  _go(status, patch = {}) {
    const from = this.state.status
    if (status !== from && !TRANSITIONS[from].includes(status)) return false
    if (status === S.IDLE || status === S.ENDED || status === S.REPLACED) this._teardown()
    else if (status === S.DETACHED) this._disconnect('detached')
    this._setState({ ...patch, status })
    return true
  }

  _setState(patch) {
    this.state = { ...this.state, ...patch }
    this.onState(this.state)
  }

  _clear(name) {
    if (this.timers[name]) this.clearTimer(this.timers[name])
    this.timers[name] = null
  }

  _schedule(name, ms, fn) {
    this._clear(name)
    this.timers[name] = this.setTimer(() => {
      this.timers[name] = null
      fn()
    }, ms)
  }

  _enqueue(task) {
    this.queue = this.queue.then(task).catch(error => {
      console.error('Live session update failed', error)
    })
    return this.queue
  }

  _save() {
    try { this.storage?.setItem(LIVE_SESSION_STORAGE_KEY, JSON.stringify(this.session)) } catch { /* private mode */ }
  }

  static readSaved(storage = globalThis.sessionStorage) {
    try {
      const saved = JSON.parse(storage?.getItem(LIVE_SESSION_STORAGE_KEY) || 'null')
      return saved && typeof saved.id === 'string' && typeof saved.key === 'string' && typeof saved.token === 'string'
        ? saved : null
    } catch {
      return null
    }
  }

  async start() {
    if (this.session) return this.state
    this._go(S.STARTING, { error: '' })
    let response
    try {
      response = await this.fetchImpl(this.origin + API_PATH, { method: 'POST' })
    } catch {
      this._go(S.IDLE, { error: 'Could not connect. Check your internet connection and try again.' })
      throw new LiveSessionError(this.state.error)
    }
    if (!response.ok) {
      const error = response.status === 429
        ? 'Too many live sessions started. Please try again in a minute.'
        : 'Live viewing is not available on this server.'
      this._go(S.IDLE, { error })
      throw new LiveSessionError(error)
    }
    const { id, token } = await response.json()
    this.session = { id, token, key: generateLiveKey() }
    this._save()
    this._begin()
    return this.state
  }

  resume(saved) {
    this.session = saved
    // The relay reports the last sequence it holds in 'ready'; continue from there.
    this.seq = 0
    this._begin()
  }

  _begin() {
    const url = buildLiveViewerUrl(this.session, { origin: this.origin, pathname: this.pathname })
    if (!this._go(S.CONNECTING, { url, error: '' })) return
    this._connect()
  }

  _connect() {
    if (this.stopped || !this.session) return
    const wsOrigin = this.origin.replace(/^http/, 'ws')
    const ws = new this.WebSocketImpl(`${wsOrigin}${API_PATH}/${this.session.id}/ws?role=tutor`)
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: this.session.token }))
    ws.onmessage = event => {
      if (typeof event.data !== 'string') {
        this._receiveStroke(new Uint8Array(event.data))
        return
      }
      let message
      try { message = JSON.parse(event.data) } catch { return }
      if (message.type === 'ready') {
        this.reconnectDelay = 1000
        this._advanceSeq(Number.isInteger(message.lastSeq) ? message.lastSeq : message.snapshotSeq)
        if (!this._go(S.LIVE, { viewers: message.viewers || 0, error: '' })) return
        ws.send(JSON.stringify({ type: 'allow-draw', allowed: this.state.allowDrawing }))
        // A fresh snapshot after every (re)connection covers anything missed offline.
        this.documentChanged({ reset: true })
        this.lastView = null
        this.viewChanged()
      } else if (message.type === 'viewers') {
        this._setState({ viewers: message.count })
      } else if (message.type === 'stale-seq') {
        // Another tab of this session sent newer frames: continue after them with a fresh board.
        this._advanceSeq(message.lastSeq)
        this.documentChanged({ reset: true })
      } else if (message.type === 'need-snapshot') {
        this._enqueue(() => this._snapshot({ reset: false }))
      }
    }
    ws.onclose = event => {
      if (this.ws !== ws) return
      this.ws = null
      if (this.stopped) return
      if (event.code === LIVE_CLOSE_CODES.ENDED || event.code === LIVE_CLOSE_CODES.REJECTED) {
        this._end('This live session has ended.')
        return
      }
      if (event.code === LIVE_CLOSE_CODES.REPLACED) {
        // The other tab owns the session now: forget it here (without ending it for
        // everyone), so this tab can start a new one and a reload doesn't take it back.
        this._go(S.REPLACED, { viewers: 0, url: '', error: 'This live session continued in another tab.' })
        return
      }
      this._go(S.RECONNECTING)
      this._schedule('reconnect', this.reconnectDelay, () => { void this._probeThenConnect() })
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 15000)
    }
  }

  async _probeThenConnect() {
    // A WebSocket upgrade refused with 404 (room ended or expired) looks like a
    // network error to the browser; ask over HTTP before trying again.
    const session = this.session
    if (this.stopped || !session) return
    const response = await this.fetchImpl(`${this.origin}${API_PATH}/${session.id}/snapshot`, { cache: 'no-store' })
      .catch(() => null)
    if (this.stopped || this.session !== session) return
    if (response?.status === 410) {
      this._end('This live session has ended.')
      return
    }
    this._connect()
  }

  _adaptDebounce(costMs) {
    const next = Math.round(costMs * DEBOUNCE_PER_FLUSH_COST)
    this.changeDebounceMs = Math.min(MAX_CHANGE_DEBOUNCE_MS, Math.max(CHANGE_DEBOUNCE_MS, next))
  }

  _advanceSeq(lastSeq) {
    if (Number.isInteger(lastSeq) && lastSeq > this.seq) this.seq = lastSeq
  }

  _open() {
    return this.ws && this.ws.readyState === 1 && this.state.status === S.LIVE
  }

  /** Call after every committed board change (history step, board switch). */
  documentChanged({ reset = false } = {}) {
    if (!this.session) return
    if (reset) this.pendingReset = true
    if (!this.timers.changeMax) {
      this._schedule('changeMax', this.changeDebounceMs * 4, () => this._flushChange())
    }
    this._schedule('change', this.changeDebounceMs, () => this._flushChange())
  }

  _flushChange() {
    this._clear('change')
    this._clear('changeMax')
    if (!this._open()) return
    const reset = this.pendingReset
    this.pendingReset = false
    this._enqueue(async () => {
      let document
      const startedAt = this.now()
      try {
        document = await this.getDocument()
      } catch {
        // Mid-gesture (text being typed, shape being dragged): try again shortly.
        if (reset) this.pendingReset = true
        this._schedule('change', UNSTABLE_RETRY_MS, () => this._flushChange())
        return
      }
      if (reset || !this.index) return this._snapshot({ reset: true, document })
      const { index, patch } = diffBoardDocuments(this.index, document)
      this._adaptDebounce(this.now() - startedAt)
      if (!index) return this._snapshot({ reset: true, document })
      if (!patch) return
      // Tell students which of their strokes are now on the board.
      if (this.acks.length) patch.acks = this.acks.slice(0, 200)
      const frame = await encryptLiveFrame(patch, this.session.key, { type: LIVE_FRAME_TYPES.PATCH, seq: this.seq + 1 })
      if (frame.byteLength > MAX_PATCH_FRAME_BYTES || !this._open()) {
        return this._snapshot({ reset: true, document })
      }
      this.seq += 1
      this.ws.send(frame)
      this.acks = []
      this.index = index
      this.patchesSinceSnapshot += 1
      if (this.patchesSinceSnapshot >= COMPACT_AFTER_PATCHES) await this._snapshot({ reset: false, document })
      else this._schedule('compact', COMPACT_IDLE_MS, () => this._enqueue(() => this._snapshot({ reset: false })))
    })
  }

  async _snapshot({ reset, document }) {
    if (!this.session) return
    this._clear('compact')
    const doc = document || await this.getDocument().catch(() => null)
    if (!doc) {
      this._schedule('compact', UNSTABLE_RETRY_MS * 4, () => this._enqueue(() => this._snapshot({ reset })))
      return
    }
    // A reset takes a new sequence so connected viewers know to reload the board.
    const seq = reset ? this.seq + 1 : this.seq
    const frame = await encryptLiveFrame(doc, this.session.key, { type: LIVE_FRAME_TYPES.SNAPSHOT, seq })
    const response = await this.fetchImpl(`${this.origin}${API_PATH}/${this.session.id}/snapshot`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${this.session.token}`,
        'Content-Type': 'application/octet-stream',
        'X-Live-Seq': String(seq),
      },
      body: frame,
    }).catch(() => null)
    if (!response?.ok) {
      if (response?.status === 413) {
        this._setState({ error: 'This board is too large to stream live.' })
        return
      }
      if (response?.status === 401 || response?.status === 410) {
        this._end('This live session has ended.')
        return
      }
      if (response?.status === 409) {
        const body = await response.json().catch(() => null)
        this._advanceSeq(body?.lastSeq)
        this.pendingReset = true
        this._schedule('change', UNSTABLE_RETRY_MS, () => this._flushChange())
        return
      }
      this.pendingReset = true
      this._schedule('change', 2000, () => this._flushChange())
      return
    }
    this.seq = seq
    this.index = indexBoardDocument(doc)
    this.patchesSinceSnapshot = 0
    if (this.state.error) this._setState({ error: '' })
  }

  /** Let students draw with the pen (or stop them). Takes effect at once. */
  setAllowDrawing(allowed) {
    this._setState({ allowDrawing: Boolean(allowed) })
    if (this._open()) {
      this.ws.send(JSON.stringify({ type: 'allow-draw', allowed: Boolean(allowed) }))
    }
  }

  _receiveStroke(frame) {
    if (!this.state.allowDrawing || !this.session) return
    const key = this.session.key
    this.strokeQueue = this.strokeQueue.then(async () => {
      let decoded
      try { decoded = await decryptLiveFrame(frame, key) } catch { return }
      if (decoded.type !== LIVE_FRAME_TYPES.STROKE || !this.state.allowDrawing) return
      const stroke = studentStrokeToSpec(decoded.value)
      if (!stroke) return
      // The tutor may be mid-gesture; retry briefly before giving up.
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          await this.onStudentStroke(stroke.spec)
          this.acks.push(stroke.id)
          return
        } catch (error) {
          if (error?.code !== 'board_busy') return
          await new Promise(resolve => this.setTimer(resolve, 250))
        }
      }
    }).catch(() => {})
  }

  /** Call whenever the tutor's viewport may have moved (pan, zoom, resize). */
  viewChanged() {
    if (!this._open()) return
    const rect = this.getViewRect()
    if (!rect || viewRectEqual(rect, this.lastView)) return
    const wait = this.lastViewAt + VIEW_INTERVAL_MS - this.now()
    if (wait > 0) {
      if (!this.timers.view) this._schedule('view', wait, () => this.viewChanged())
      return
    }
    this.lastView = rect
    this.lastViewAt = this.now()
    this.viewSeq += 1
    void encryptLiveFrame(rect, this.session.key, { type: LIVE_FRAME_TYPES.VIEW, seq: this.viewSeq })
      .then(frame => { if (this._open()) this.ws.send(frame) })
      .catch(() => {})
  }

  /**
   * One laser pointer point in scene coordinates. Points are relayed to
   * students but never stored: they are not part of the board document.
   */
  laserPoint({ x, y, start = false }) {
    if (!this._open() || !Number.isFinite(x) || !Number.isFinite(y)) return
    if (this.laserPoints.length >= MAX_LASER_POINTS_PER_FRAME) this._flushLaser()
    this.laserPoints.push({ x, y, start: Boolean(start), t: this.now() })
    if (!this.timers.laser) this._schedule('laser', LASER_FLUSH_MS, () => this._flushLaser())
  }

  _flushLaser() {
    this._clear('laser')
    const points = this.laserPoints
    this.laserPoints = []
    if (!points.length || !this._open()) return
    const sentAt = this.now()
    const round = value => Math.round(value * 10) / 10
    // p: x, y, age in ms at send time (flat). s: indexes of points that start a stroke.
    const payload = { p: [], s: [] }
    points.forEach((point, index) => {
      payload.p.push(round(point.x), round(point.y), Math.max(0, sentAt - point.t))
      if (point.start) payload.s.push(index)
    })
    this.laserSeq += 1
    void encryptLiveFrame(payload, this.session.key, { type: LIVE_FRAME_TYPES.LASER, seq: this.laserSeq })
      .then(frame => { if (this._open()) this.ws.send(frame) })
      .catch(() => {})
  }

  _end(error) {
    this._go(S.ENDED, { viewers: 0, error })
  }

  _disconnect(reason) {
    Object.keys(this.timers).forEach(name => this._clear(name))
    this.laserPoints = []
    const ws = this.ws
    this.ws = null
    try { ws?.close(1000, reason) } catch { /* already closed */ }
  }

  _teardown() {
    this._disconnect('stopped')
    try { this.storage?.removeItem(LIVE_SESSION_STORAGE_KEY) } catch { /* private mode */ }
    this.session = null
    this.index = null
  }

  /** Ends the session for everyone and deletes the relayed board. */
  async stop() {
    const session = this.session
    this._go(S.IDLE, { viewers: 0, url: '', error: '', allowDrawing: false })
    if (!session) return
    await this.fetchImpl(`${this.origin}${API_PATH}/${session.id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${session.token}` },
    }).catch(() => null)
  }

  /** Reconnect after detach() when the page comes back from the back/forward cache. */
  reattach() {
    if (this.state.status !== S.DETACHED || !this.session) return
    this.reconnectDelay = 1000
    this.index = null
    this._begin()
  }

  /** Disconnect without ending (page unload); a reload in the same tab resumes. */
  detach() {
    if (this.session) this._go(S.DETACHED)
  }
}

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
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

/**
 * Tile cache for big boards.
 *
 * Fabric redraws every object from its vector data on each frame, so panning
 * or zooming a board with thousands of pen strokes costs thousands of path
 * draws per frame. Here, objects that are not being edited are drawn once
 * into square bitmap tiles (TILE_SIZE device pixels) for the current zoom, and
 * a frame only copies the visible tiles. Objects that are selected, being
 * transformed or edited are still drawn live, on top.
 *
 * Changes are found by comparing a small signature of every object (position,
 * size, colours, points array, text...); only the tiles that a changed, added
 * or removed object covers are redrawn. That comparison is skipped on frames
 * that only move the view (pan, zoom) when no object property was set through
 * Fabric's `set()` and no object was added, removed or restacked since the
 * last comparison (see ../objects/mutationFeed.js), so panning a big board does
 * not walk every object on every frame. Any other frame compares everything,
 * which also catches properties assigned directly. Memory stays bounded:
 * tiles are kept for the visible area plus a margin and the least recently
 * used ones are recycled. Small boards (under minObjects) render as before.
 *
 * While the zoom is changing, the previous zoom's tiles are stretched, and
 * the board is redrawn sharply once the zoom has settled.
 */

import { strokePathIdentity, strokePathLength } from '../objects/strokeFreeze.js'
import { mutationCounter, onObjectMutation } from '../objects/mutationFeed.js'
import { recordObject } from './displayList.js'

export const TILE_SIZE = 512
export const TILE_MIN_OBJECTS = 150
export const ZOOM_SETTLE_MS = 180
const MIN_TILES = 24
// About 1 MB per tile: keep at most ~64 MB of tiles beyond what the screen needs.
const MAX_TILES = 64

// ---------- pure helpers (unit tested) ----------

const SIGNATURE_KEYS = [
  'left', 'top', 'width', 'height', 'scaleX', 'scaleY', 'angle', 'skewX', 'skewY',
  'flipX', 'flipY', 'originX', 'originY', 'opacity', 'visible', 'strokeWidth', 'stroke',
  'fill', 'shadow', 'path', 'text', 'strokeDashArray', 'strokeUniform', 'strokeLineCap',
  'strokeLineJoin', 'globalCompositeOperation', 'x1', 'y1', 'x2', 'y2', 'radius', 'rx', 'ry',
  'points', 'latex', '_element', 'fontSize', 'fontFamily', 'fontWeight', 'fontStyle',
  'textAlign', 'underline', 'backgroundColor', 'clipPath', 'filters',
]

/**
 * Flat list of the values that decide how an object looks. Two calls give
 * equal lists (sameSignature) when nothing visible changed.
 */
export function objectSignature(object, out = []) {
  // 'path' goes through strokePathIdentity so frozen strokes are not unfrozen.
  for (const key of SIGNATURE_KEYS) out.push(key === 'path' ? strokePathIdentity(object) : object[key])
  out.push(strokePathLength(object))
  out.push(Array.isArray(object.points) ? object.points.length : -1)
  // Objects with their own bitmap cache report changes through `dirty`.
  out.push(object.objectCaching ? object.dirty === true : null)
  const children = typeof object.getObjects === 'function' ? object.getObjects() : null
  if (children) {
    out.push(children.length)
    for (const child of children) objectSignature(child, out)
  }
  return out
}

export function sameSignature(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !(a[i] !== a[i] && b[i] !== b[i])) return false
  return true
}

/**
 * Scene-plane bounding box of an object, padded for stroke joins, shadows
 * and anti-aliasing. `object.calcACoords()` is recomputed, not cached.
 */
export function sceneBounds(object) {
  let points
  try {
    const c = object.calcACoords()
    points = [c.tl, c.tr, c.br, c.bl]
  } catch {
    return null
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of points) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return null
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const scale = Math.max(Math.abs(object.scaleX || 1), Math.abs(object.scaleY || 1))
  const shadow = object.shadow
  const shadowPad = shadow ? (Math.abs(shadow.blur || 0) + Math.max(Math.abs(shadow.offsetX || 0), Math.abs(shadow.offsetY || 0))) * scale : 0
  // Miter joins can poke out past the stroke box; 2 units also covers anti-aliasing.
  const pad = shadowPad + (object.strokeWidth || 0) * scale * 2 + 2
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad }
}

const floorTile = (value, size) => Math.floor(value / size) || 0 // no -0

/** Tile indexes covered by scene bounds at a device scale (inclusive). */
export function tileRange(bounds, scale, tileSize = TILE_SIZE) {
  return {
    i0: floorTile(bounds.minX * scale, tileSize),
    i1: floorTile(bounds.maxX * scale, tileSize),
    j0: floorTile(bounds.minY * scale, tileSize),
    j1: floorTile(bounds.maxY * scale, tileSize),
  }
}

/** Tiles visible in a device-pixel viewport for transform (scale, e, f). */
export function visibleTiles(width, height, e, f, tileSize = TILE_SIZE) {
  return {
    i0: floorTile(-e, tileSize),
    i1: floorTile(width - 1 - e, tileSize),
    j0: floorTile(-f, tileSize),
    j1: floorTile(height - 1 - f, tileSize),
  }
}

export function boundsIntersect(b, minX, minY, maxX, maxY) {
  return b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY
}

/**
 * Compares the static objects of this frame with the previous frame.
 * Returns the bounds to redraw, or `all: true` when the stacking order of
 * surviving objects changed.
 */
export class ObjectTracker {
  constructor() {
    this.entries = new Map() // object -> { sig, bounds }
    this.list = []
  }

  reset() {
    this.entries.clear()
    this.list = []
  }

  sync(objects) {
    const changed = []
    const touched = [] // added or changed objects
    const current = new Set(objects)
    const added = new Set()
    for (const object of objects) {
      const entry = this.entries.get(object)
      if (!entry) {
        const bounds = sceneBounds(object)
        this.entries.set(object, { sig: objectSignature(object), bounds })
        added.add(object)
        changed.push(bounds)
        touched.push(object)
        continue
      }
      const sig = objectSignature(object)
      if (!sameSignature(entry.sig, sig)) {
        changed.push(entry.bounds)
        entry.bounds = sceneBounds(object)
        entry.sig = sig
        changed.push(entry.bounds)
        touched.push(object)
      }
    }
    let all = changed.includes(null)
    const survivors = []
    for (const object of this.list) {
      if (current.has(object)) { survivors.push(object); continue }
      changed.push(this.entries.get(object)?.bounds ?? null)
      this.entries.delete(object)
    }
    if (changed.includes(null)) all = true
    // Same relative order for objects present in both frames?
    if (!all) {
      let k = 0
      for (const object of objects) {
        if (added.has(object)) continue
        if (survivors[k] !== object) { all = true; break }
        k++
      }
    }
    this.list = objects.slice()
    return { all, changed: all ? [] : changed, touched }
  }

  /**
   * Like sync(), but only looks at the objects known to have changed:
   * `removed` left the board (or stopped being static), `candidates` were
   * added or had a property set. `isStatic(object)` says whether a candidate
   * belongs in the tiles. `objects` (this frame's statics, in order) becomes
   * the reference list for the next full sync().
   */
  update(candidates, removed, isStatic, objects) {
    const changed = []
    const touched = []
    for (const object of removed) {
      const entry = this.entries.get(object)
      if (!entry) continue
      changed.push(entry.bounds)
      this.entries.delete(object)
    }
    for (const object of candidates) {
      const entry = this.entries.get(object)
      if (!isStatic(object)) {
        if (entry) { changed.push(entry.bounds); this.entries.delete(object) }
        continue
      }
      if (!entry) {
        const bounds = sceneBounds(object)
        this.entries.set(object, { sig: objectSignature(object), bounds })
        changed.push(bounds)
        touched.push(object)
        continue
      }
      const sig = objectSignature(object)
      if (!sameSignature(entry.sig, sig)) {
        changed.push(entry.bounds)
        entry.bounds = sceneBounds(object)
        entry.sig = sig
        changed.push(entry.bounds)
        touched.push(object)
      }
    }
    this.list = objects.slice()
    const all = changed.includes(null)
    return { all, changed: all ? [] : changed, touched }
  }

  boundsOf(object) {
    return this.entries.get(object)?.bounds ?? null
  }
}

// ---------- renderer (browser) ----------

export function tilesDisabledByUser() {
  try { return globalThis.localStorage?.getItem('mathboard.tiles') === 'off' } catch { return false }
}

export function tileWorkerDisabledByUser() {
  try { return globalThis.localStorage?.getItem('mathboard.tileWorker') === 'off' } catch { return false }
}

/** The tile painting worker, or null where OffscreenCanvas workers are missing. */
export function createTileWorker() {
  try {
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null
    if (typeof OffscreenCanvas.prototype.transferToImageBitmap !== 'function') return null
    return new Worker(new URL('./tileWorker.js', import.meta.url), { type: 'module', name: 'mathboard-tiles' })
  } catch {
    return null
  }
}

// A full comparison of every object at least this often (ms) while objects
// change, in case a property was assigned without set().
const FULL_SYNC_MS = 300
// Tiles requested from the worker ahead of a pan, at most this many at a time.
const MAX_PREFETCH = 4

const isActiveSelection = (object) => typeof object?.isType === 'function' && object.isType('ActiveSelection', 'activeSelection')
const isBitmap = (source) => typeof ImageBitmap === 'function' && source instanceof ImageBitmap

export class TiledBoardRenderer {
  constructor(canvas, {
    tileSize = TILE_SIZE,
    minObjects = TILE_MIN_OBJECTS,
    isCacheable = () => true,
    createCanvas = () => globalThis.document.createElement('canvas'),
    now = () => globalThis.performance?.now?.() ?? Date.now(),
    mutations = mutationCounter,
    subscribe = onObjectMutation,
    worker = null,
    record = recordObject,
  } = {}) {
    this.canvas = canvas
    this.tileSize = tileSize
    this.minObjects = minObjects
    this.isCacheable = isCacheable
    this.createCanvas = createCanvas
    this.now = now
    this.mutations = mutations
    this.subscribe = subscribe
    this.record = record
    this.tracker = new ObjectTracker()
    this.tiles = new Map() // "scale:i:j" -> tile
    this.pool = []
    this.frame = 0
    this.lastScale = null
    this.lastScaleChange = -Infinity
    this.settledScale = null
    this.settleTimer = null
    this.enabled = true
    this.stats = {
      frames: 0, tiledFrames: 0, tilesRendered: 0, fullInvalidations: 0, skippedSyncs: 0,
      fullSyncs: 0, partialSyncs: 0, workerTiles: 0, workerRequests: 0, workerStale: 0, workerOrphans: 0, prefetched: 0,
    }
    this._original = null
    this._stackChanges = 0
    this._last = null
    this._lastFullSync = -Infinity
    // Objects reported changed since the last comparison.
    this._dirty = new Set()
    this._removed = new Set()
    this._off = []
    // Worker painting (optional).
    this.worker = null
    this._ids = new WeakMap() // object -> worker id
    this._records = new WeakMap() // object -> { sig, list, id, sent }
    this._sentIds = new Map() // worker id -> true, to remove on clear
    this._nextId = 1
    this._prefetch = new Map() // key -> { version }
    this._changes = 0 // bumped on every invalidation (prefetch results older than this are dropped)
    if (worker) this._attachWorker(worker)
  }

  install() {
    if (this._original) return this
    const canvas = this.canvas
    const original = canvas._renderObjects
    this._original = original
    const self = this
    canvas._renderObjects = function (ctx, objects) {
      return self.renderObjects(ctx, objects, (c, list) => original.call(canvas, c, list))
    }
    // Restacking (bring to front...) sets no property, so count it here.
    const hadOwnStack = Object.prototype.hasOwnProperty.call(canvas, '_onStackOrderChanged')
    const stackOriginal = canvas._onStackOrderChanged
    this._stackRestore = { hadOwnStack, stackOriginal }
    canvas._onStackOrderChanged = function (...args) {
      self._stackChanges++
      return stackOriginal?.apply(canvas, args)
    }
    this._off.push(this.subscribe((object) => this._markChanged(object)))
    if (typeof canvas.on === 'function') {
      const added = ({ target }) => { if (target) this._dirty.add(target) }
      const removed = ({ target }) => { if (target) { this._dirty.delete(target); this._removed.add(target) } }
      canvas.on('object:added', added)
      canvas.on('object:removed', removed)
      this._off.push(() => canvas.off('object:added', added), () => canvas.off('object:removed', removed))
    }
    return this
  }

  uninstall() {
    if (!this._original) return
    this.canvas._renderObjects = this._original
    this._original = null
    const { hadOwnStack, stackOriginal } = this._stackRestore || {}
    if (hadOwnStack) this.canvas._onStackOrderChanged = stackOriginal
    else delete this.canvas._onStackOrderChanged
    this._stackRestore = null
    for (const off of this._off.splice(0)) off()
    this.clear()
    if (this.worker) {
      this.worker.onmessage = null
      this.worker.terminate?.()
      this.worker = null
    }
  }

  _markChanged(object) {
    if (!object) return
    if (isActiveSelection(object)) {
      for (const child of object.getObjects?.() || []) this._dirty.add(child)
      return
    }
    let top = object
    while (top.parent && !isActiveSelection(top.parent)) top = top.parent
    this._dirty.add(top)
  }

  /** Forget every tile (next frame redraws what is visible). */
  invalidateAll() {
    for (const [key, tile] of this.tiles) this._drop(key, tile)
    this._prefetch.clear()
    this._changes++
  }

  clear() {
    this.invalidateAll()
    this.pool.length = 0
    this.tracker.reset()
    this._last = null
    this._dirty.clear()
    this._removed.clear()
    this._lastFullSync = -Infinity
    clearTimeout(this.settleTimer)
    if (this.worker && this._sentIds.size) {
      this.worker.postMessage({ type: 'remove', ids: [...this._sentIds.keys()] })
      this._sentIds.clear()
      this._records = new WeakMap()
    }
  }

  _isDynamic(object, active, activeObject, transformTarget) {
    return object === activeObject || object === transformTarget || active.has(object)
      || object.isEditing === true || !this.isCacheable(object)
  }

  renderObjects(ctx, objects, renderLive) {
    const canvas = this.canvas
    this.stats.frames++
    const m = ctx === canvas.contextContainer && typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
    if (!this.enabled || !m || objects.length < this.minObjects || canvas.clipPath
      || m.b !== 0 || m.c !== 0 || m.a !== m.d || !(m.a > 0)) {
      // Not tiled: drop the cache so it can't go stale while unused.
      if (this.tiles.size || this.tracker.list.length) this.clear()
      return renderLive(ctx, objects)
    }

    // Split this frame's objects into cached (static) and live (dynamic).
    const activeList = typeof canvas.getActiveObjects === 'function' ? canvas.getActiveObjects() : []
    const activeObject = canvas._activeObject || null
    const transformTarget = canvas._currentTransform?.target || null
    const changes = this.mutations() + this._stackChanges
    const last = this._last
    const sameState = last !== null && last.activeObject === activeObject
      && last.transformTarget === transformTarget && last.activeCount === activeList.length
    // A frame that only moved the view, with nothing set, added, removed or
    // restacked since the last comparison, reuses the last split.
    const viewOnly = sameState && last.changes === changes && last.objects === objects
      && last.length === objects.length && (last.a !== m.a || last.e !== m.e || last.f !== m.f)
    const now = this.now()
    let statics, dynamics
    if (viewOnly) {
      statics = last.statics
      dynamics = last.dynamics
      this.stats.skippedSyncs++
    } else {
      const active = new Set(activeList)
      statics = []
      dynamics = []
      for (const object of objects) {
        if (!object) continue
        if (this._isDynamic(object, active, activeObject, transformTarget)) dynamics.push(object)
        else statics.push(object)
      }
      // Only the objects reported changed are compared, unless the selection
      // or stacking changed, or the last full comparison is too old.
      const partial = sameState && last.stackChanges === this._stackChanges && now - this._lastFullSync < FULL_SYNC_MS
      let result
      if (partial) {
        result = this.tracker.update(this._dirty, this._removed,
          (object) => object.canvas === canvas && !object.group && !this._isDynamic(object, active, activeObject, transformTarget),
          statics)
        this.stats.partialSyncs++
      } else {
        result = this.tracker.sync(statics)
        this._lastFullSync = now
        this.stats.fullSyncs++
      }
      this._dirty.clear()
      this._removed.clear()
      if (result.all) { this.stats.fullInvalidations++; this.invalidateAll() } else if (result.changed.length) this._invalidate(result.changed, result.touched, statics)
    }
    // Read the counter again: computing bounds above may itself call set().
    this._last = {
      changes: this.mutations() + this._stackChanges, stackChanges: this._stackChanges, objects, length: objects.length,
      activeObject, transformTarget, activeCount: activeList.length,
      a: m.a, e: m.e, f: m.f, statics, dynamics,
    }

    const scale = Math.round(m.a * 1e6) / 1e6
    if (scale !== this.lastScale) {
      if (this.lastScale !== null) this.lastScaleChange = now
      this.lastScale = scale
    }
    this.frame++
    const T = this.tileSize
    const width = ctx.canvas.width, height = ctx.canvas.height
    const e = Math.round(m.e), f = Math.round(m.f)
    const view = visibleTiles(width, height, e, f, T)
    const visible = (view.i1 - view.i0 + 1) * (view.j1 - view.j0 + 1)
    this._budget = Math.max(visible + 2 * (view.i1 - view.i0 + view.j1 - view.j0 + 4), Math.min(MAX_TILES, Math.max(MIN_TILES, 3 * visible)))

    // Zooming: stretch the tiles of the last settled zoom until the zoom
    // settles, instead of redrawing every tile at each wheel step.
    const zooming = now - this.lastScaleChange < ZOOM_SETTLE_MS && this.settledScale != null
    let drawScale = scale
    let range = view
    if (zooming && this.settledScale !== scale && !this._hasAll(scale, view)) {
      clearTimeout(this.settleTimer)
      this.settleTimer = setTimeout(() => canvas.requestRenderAll?.(), ZOOM_SETTLE_MS + 10)
      const r = scale / this.settledScale
      const stretched = visibleTiles(width / r, height / r, m.e / r, m.f / r, T)
      const missing = this._missing(this.settledScale, stretched)
      // Zoomed far out: too many old-zoom tiles to make up; draw live this frame.
      if (missing > Math.max(4, this._budget / 3)) {
        this._evict()
        return renderLive(ctx, objects)
      }
      drawScale = this.settledScale
      range = stretched
    }
    if (drawScale === scale) this.settledScale = scale
    const ratio = scale / drawScale

    // Tiles waiting for the worker show their previous picture, with the
    // objects that changed since drawn live on top.
    let overlay = null
    ctx.save()
    ctx.setTransform(ratio, 0, 0, ratio, drawScale === scale ? e : m.e, drawScale === scale ? f : m.f)
    for (let j = range.j0; j <= range.j1; j++) {
      for (let i = range.i0; i <= range.i1; i++) {
        const tile = this._tile(drawScale, i, j, statics)
        if (!tile) continue
        ctx.drawImage(tile.canvas, i * T, j * T)
        if (tile.overlay) {
          overlay = overlay || new Set()
          for (const object of tile.overlay) overlay.add(object)
        }
      }
    }
    ctx.restore()
    this.stats.tiledFrames++
    this._evict()
    if (this.worker && !zooming) this._prefetchAround(scale, view, statics)
    if (overlay) return renderLive(ctx, statics.filter((object) => overlay.has(object)).concat(dynamics))
    return renderLive(ctx, dynamics)
  }

  _missing(scale, view) {
    let n = 0
    for (let j = view.j0; j <= view.j1; j++) {
      for (let i = view.i0; i <= view.i1; i++) if (!this.tiles.has(`${scale}:${i}:${j}`)) n++
    }
    return n
  }

  _hasAll(scale, view) {
    for (let j = view.j0; j <= view.j1; j++) {
      for (let i = view.i0; i <= view.i1; i++) if (!this.tiles.has(`${scale}:${i}:${j}`)) return false
    }
    return true
  }

  _tilesIn(boundsList, fn) {
    if (!this.tiles.size) return
    const scales = new Set()
    for (const tile of this.tiles.values()) scales.add(tile.scale)
    const seen = new Set()
    for (const scale of scales) {
      for (const bounds of boundsList) {
        if (!bounds) continue
        const r = tileRange(bounds, scale, this.tileSize)
        if ((r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1) > this.tiles.size) {
          for (const [key, tile] of this.tiles) {
            if (!seen.has(key) && tile.scale === scale && tile.i >= r.i0 && tile.i <= r.i1 && tile.j >= r.j0 && tile.j <= r.j1) { seen.add(key); fn(key, tile) }
          }
          continue
        }
        for (let j = r.j0; j <= r.j1; j++) {
          for (let i = r.i0; i <= r.i1; i++) {
            const key = `${scale}:${i}:${j}`
            const tile = this.tiles.get(key)
            if (tile && !seen.has(key)) { seen.add(key); fn(key, tile) }
          }
        }
      }
    }
  }

  _invalidate(boundsList, touched = [], statics = null) {
    this._changes++
    this._prefetch.clear()
    this._tilesIn(boundsList, (key, tile) => {
      // With a worker: keep the old picture, draw the changes live and ask
      // for a fresh one. Otherwise (or if the tile can't be painted there),
      // drop it so the next frame repaints it.
      if (this.worker && statics) {
        tile.version++
        tile.overlay = tile.overlay || new Set()
        for (const object of touched) tile.overlay.add(object)
        if (this._request(key, tile, statics)) return
      }
      this._drop(key, tile)
    })
  }

  _drop(key, tile) {
    this.tiles.delete(key)
    this._release(tile.canvas)
  }

  _release(source) {
    if (isBitmap(source)) source.close()
    else if (source) this.pool.push(source)
  }

  _tile(scale, i, j, statics) {
    const key = `${scale}:${i}:${j}`
    let tile = this.tiles.get(key)
    if (!tile) {
      const element = this.pool.pop() || this.createCanvas()
      if (element.width !== this.tileSize) element.width = this.tileSize
      if (element.height !== this.tileSize) element.height = this.tileSize
      tile = { canvas: element, scale, i, j, used: 0, version: 0, overlay: null, inflight: false }
      this._paint(tile, statics)
      this.tiles.set(key, tile)
    }
    tile.used = this.frame
    return tile
  }

  _tileBounds(scale, i, j) {
    const T = this.tileSize
    return { minX: (i * T) / scale, minY: (j * T) / scale, maxX: ((i + 1) * T) / scale, maxY: ((j + 1) * T) / scale }
  }

  _paint(tile, statics) {
    const T = this.tileSize, s = tile.scale
    const ctx = tile.canvas.getContext('2d')
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, T, T)
    ctx.imageSmoothingEnabled = this.canvas.imageSmoothingEnabled !== false
    ctx.setTransform(s, 0, 0, s, -tile.i * T, -tile.j * T)
    const { minX, minY, maxX, maxY } = this._tileBounds(s, tile.i, tile.j)
    // Tiles can be outside the viewport, so Fabric's own culling must not skip objects.
    const skip = this.canvas.skipOffscreen
    this.canvas.skipOffscreen = false
    try {
      for (const object of statics) {
        const b = this.tracker.boundsOf(object)
        if (b && boundsIntersect(b, minX, minY, maxX, maxY)) object.render(ctx)
      }
    } finally {
      this.canvas.skipOffscreen = skip
    }
    this.stats.tilesRendered++
  }

  _evict() {
    if (this.tiles.size <= this._budget) return
    const old = [...this.tiles].filter(([, t]) => t.used !== this.frame).sort((a, b) => a[1].used - b[1].used)
    for (const [key, tile] of old) {
      if (this.tiles.size <= this._budget) break
      this._drop(key, tile)
    }
    // Keep a few spare canvases only; free the rest.
    if (this.pool.length > 8) this.pool.length = 8
  }

  // ---------- worker painting ----------

  _attachWorker(worker) {
    this.worker = worker
    worker.onmessage = ({ data }) => this._onWorkerMessage(data)
    worker.onerror = () => this._detachWorker()
  }

  /** Stops using the worker (it failed): tiles are painted here again. */
  _detachWorker() {
    const worker = this.worker
    if (!worker) return
    this.worker = null
    worker.onmessage = null
    worker.terminate?.()
    for (const [key, tile] of this.tiles) if (tile.overlay) this._drop(key, tile)
    this._prefetch.clear()
    this.canvas.requestRenderAll?.()
  }

  /** Display list record of a static object, refreshed when it changed. */
  _recordOf(object) {
    const entry = this.tracker.entries.get(object)
    if (!entry) return null
    let rec = this._records.get(object)
    if (!rec || rec.sig !== entry.sig) {
      let id = this._ids.get(object)
      if (!id) { id = this._nextId++; this._ids.set(object, id) }
      rec = { sig: entry.sig, list: this.record(object), id, sent: false }
      this._records.set(object, rec)
    }
    return rec.list ? rec : null
  }

  /**
   * Worker ids of the objects covering a tile, in drawing order, after
   * sending the worker any it does not have yet. Null if one of them can only
   * be drawn here.
   */
  _workerIds(scale, i, j, statics) {
    const { minX, minY, maxX, maxY } = this._tileBounds(scale, i, j)
    const ids = []
    const upserts = []
    for (const object of statics) {
      const b = this.tracker.boundsOf(object)
      if (!b || !boundsIntersect(b, minX, minY, maxX, maxY)) continue
      const rec = this._recordOf(object)
      if (!rec) return null
      if (!rec.sent) { upserts.push([rec.id, rec.list]); rec.sent = true; this._sentIds.set(rec.id, true) }
      ids.push(rec.id)
    }
    if (upserts.length) this.worker.postMessage({ type: 'upsert', items: upserts })
    return ids
  }

  _post(key, version, scale, i, j, ids) {
    this.stats.workerRequests++
    this.worker.postMessage({
      type: 'render', key, version, scale, i, j, size: this.tileSize,
      smoothing: this.canvas.imageSmoothingEnabled !== false, ids,
    })
  }

  /** Asks the worker for a fresh picture of `tile`. False if it can't paint it. */
  _request(key, tile, statics) {
    if (tile.inflight) { tile.again = statics; return true }
    const ids = this._workerIds(tile.scale, tile.i, tile.j, statics)
    if (!ids) return false
    tile.inflight = true
    tile.again = null
    this._post(key, tile.version, tile.scale, tile.i, tile.j, ids)
    return true
  }

  /** Paints the ring of tiles around the view in the worker, ahead of a pan. */
  _prefetchAround(scale, view, statics) {
    if (this._prefetch.size >= MAX_PREFETCH) return
    const ring = []
    for (let j = view.j0 - 1; j <= view.j1 + 1; j++) {
      for (let i = view.i0 - 1; i <= view.i1 + 1; i++) {
        if (i >= view.i0 && i <= view.i1 && j >= view.j0 && j <= view.j1) continue
        ring.push([i, j])
      }
    }
    for (const [i, j] of ring) {
      if (this._prefetch.size >= MAX_PREFETCH) break
      const key = `${scale}:${i}:${j}`
      if (this.tiles.has(key) || this._prefetch.has(key)) continue
      const ids = this._workerIds(scale, i, j, statics)
      if (!ids) continue
      this._prefetch.set(key, { changes: this._changes, scale, i, j })
      this._post(key, -1, scale, i, j, ids)
    }
  }

  _onWorkerMessage(data) {
    if (!data) return
    if (data.type === 'error') {
      this._detachWorker()
      return
    }
    if (data.type !== 'tile') return
    const { key, version, bitmap } = data
    if (version === -1) {
      // Prefetched tile: keep it only if nothing changed meanwhile.
      const wanted = this._prefetch.get(key)
      this._prefetch.delete(key)
      if (!wanted || wanted.changes !== this._changes || this.tiles.has(key) || wanted.scale !== this.settledScale) {
        bitmap?.close?.()
        return
      }
      this.tiles.set(key, { canvas: bitmap, scale: wanted.scale, i: wanted.i, j: wanted.j, used: this.frame, version: 0, overlay: null, inflight: false })
      this.stats.prefetched++
      return
    }
    const tile = this.tiles.get(key)
    if (!tile) { this.stats.workerOrphans++; bitmap?.close?.(); return }
    tile.inflight = false
    if (tile.version !== version) {
      this.stats.workerStale++
      bitmap?.close?.()
      // Changed again while painting: ask for the latest.
      if (!tile.again || !this._request(key, tile, tile.again)) this._drop(key, tile)
      this.canvas.requestRenderAll?.()
      return
    }
    this._release(tile.canvas)
    tile.canvas = bitmap
    tile.overlay = null
    tile.again = null
    this.stats.workerTiles++
    this.canvas.requestRenderAll?.()
  }
}

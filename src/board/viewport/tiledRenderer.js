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
 * last comparison (see installMutationCounter), so panning a big board does
 * not walk every object on every frame. Any other frame compares everything,
 * which also catches properties assigned directly. Memory stays bounded:
 * tiles are kept for the visible area plus a margin and the least recently
 * used ones are recycled. Small boards (under minObjects) render as before.
 *
 * While the zoom is changing, the previous zoom's tiles are stretched, and
 * the board is redrawn sharply once the zoom has settled.
 */

import { strokePathIdentity, strokePathLength } from '../objects/strokeFreeze.js'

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
    const current = new Set(objects)
    const added = new Set()
    for (const object of objects) {
      const entry = this.entries.get(object)
      if (!entry) {
        const bounds = sceneBounds(object)
        this.entries.set(object, { sig: objectSignature(object), bounds })
        added.add(object)
        changed.push(bounds)
        continue
      }
      const sig = objectSignature(object)
      if (!sameSignature(entry.sig, sig)) {
        changed.push(entry.bounds)
        entry.bounds = sceneBounds(object)
        entry.sig = sig
        changed.push(entry.bounds)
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
    return { all, changed: all ? [] : changed }
  }

  boundsOf(object) {
    return this.entries.get(object)?.bounds ?? null
  }
}

// ---------- mutation counter ----------

const MUTATION_PATCHED = Symbol.for('mathboard.tiles.mutationCounter')
let mutationCount = 0

/** Number of Fabric `_set()` calls seen since installMutationCounter(). */
export function mutationCounter() {
  return mutationCount
}

/**
 * Counts every property change made through Fabric's `set()`/`_set()` (which
 * also covers objects joining or leaving a canvas), by wrapping the first
 * `_set` found on the prototype chain of `FabricObjectClass`. Subclasses
 * reach it through `super._set`. Safe to call more than once.
 */
export function installMutationCounter(FabricObjectClass) {
  let proto = FabricObjectClass?.prototype
  while (proto && !Object.prototype.hasOwnProperty.call(proto, '_set')) proto = Object.getPrototypeOf(proto)
  if (!proto || proto._set[MUTATION_PATCHED]) return false
  const original = proto._set
  const counted = function (key, value) {
    mutationCount++
    return original.call(this, key, value)
  }
  counted[MUTATION_PATCHED] = true
  proto._set = counted
  return true
}

// ---------- renderer (browser) ----------

export function tilesDisabledByUser() {
  try { return globalThis.localStorage?.getItem('mathboard.tiles') === 'off' } catch { return false }
}

export class TiledBoardRenderer {
  constructor(canvas, {
    tileSize = TILE_SIZE,
    minObjects = TILE_MIN_OBJECTS,
    isCacheable = () => true,
    createCanvas = () => globalThis.document.createElement('canvas'),
    now = () => globalThis.performance?.now?.() ?? Date.now(),
    mutations = mutationCounter,
  } = {}) {
    this.mutations = mutations
    this._stackChanges = 0
    this._last = null
    this.canvas = canvas
    this.tileSize = tileSize
    this.minObjects = minObjects
    this.isCacheable = isCacheable
    this.createCanvas = createCanvas
    this.now = now
    this.tracker = new ObjectTracker()
    this.tiles = new Map() // "scale:i:j" -> tile
    this.pool = []
    this.frame = 0
    this.lastScale = null
    this.lastScaleChange = -Infinity
    this.settledScale = null
    this.settleTimer = null
    this.enabled = true
    this.stats = { frames: 0, tiledFrames: 0, tilesRendered: 0, fullInvalidations: 0, skippedSyncs: 0 }
    this._original = null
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
    this.clear()
  }

  /** Forget every tile (next frame redraws what is visible). */
  invalidateAll() {
    for (const tile of this.tiles.values()) this.pool.push(tile.canvas)
    this.tiles.clear()
  }

  clear() {
    this.invalidateAll()
    this.pool.length = 0
    this.tracker.reset()
    this._last = null
    clearTimeout(this.settleTimer)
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
    // A frame that only moved the view, with nothing set, added, removed or
    // restacked since the last comparison, reuses the last split.
    const viewOnly = last !== null && last.changes === changes && last.objects === objects
      && last.length === objects.length && last.activeObject === activeObject
      && last.transformTarget === transformTarget && last.activeCount === activeList.length
      && (last.a !== m.a || last.e !== m.e || last.f !== m.f)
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
      const { all, changed } = this.tracker.sync(statics)
      if (all) { this.stats.fullInvalidations++; this.invalidateAll() } else if (changed.length) this._invalidate(changed)
    }
    // Read the counter again: computing bounds above may itself call set().
    this._last = {
      changes: this.mutations() + this._stackChanges, objects, length: objects.length,
      activeObject, transformTarget, activeCount: activeList.length,
      a: m.a, e: m.e, f: m.f, statics, dynamics,
    }

    const scale = Math.round(m.a * 1e6) / 1e6
    const now = this.now()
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

    ctx.save()
    ctx.setTransform(ratio, 0, 0, ratio, drawScale === scale ? e : m.e, drawScale === scale ? f : m.f)
    for (let j = range.j0; j <= range.j1; j++) {
      for (let i = range.i0; i <= range.i1; i++) {
        const tile = this._tile(drawScale, i, j, statics)
        if (tile) ctx.drawImage(tile.canvas, i * T, j * T)
      }
    }
    ctx.restore()
    this.stats.tiledFrames++
    this._evict()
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

  _invalidate(boundsList) {
    if (!this.tiles.size) return
    const scales = new Set()
    for (const tile of this.tiles.values()) scales.add(tile.scale)
    for (const scale of scales) {
      for (const bounds of boundsList) {
        if (!bounds) continue
        const r = tileRange(bounds, scale, this.tileSize)
        if ((r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1) > this.tiles.size) {
          for (const [key, tile] of this.tiles) {
            if (tile.scale === scale && tile.i >= r.i0 && tile.i <= r.i1 && tile.j >= r.j0 && tile.j <= r.j1) this._drop(key, tile)
          }
          continue
        }
        for (let j = r.j0; j <= r.j1; j++) {
          for (let i = r.i0; i <= r.i1; i++) {
            const key = `${scale}:${i}:${j}`
            const tile = this.tiles.get(key)
            if (tile) this._drop(key, tile)
          }
        }
      }
    }
  }

  _drop(key, tile) {
    this.tiles.delete(key)
    this.pool.push(tile.canvas)
  }

  _tile(scale, i, j, statics) {
    const key = `${scale}:${i}:${j}`
    let tile = this.tiles.get(key)
    if (!tile) {
      const element = this.pool.pop() || this.createCanvas()
      if (element.width !== this.tileSize) element.width = this.tileSize
      if (element.height !== this.tileSize) element.height = this.tileSize
      tile = { canvas: element, scale, i, j, used: 0 }
      this._paint(tile, statics)
      this.tiles.set(key, tile)
    }
    tile.used = this.frame
    return tile
  }

  _paint(tile, statics) {
    const T = this.tileSize, s = tile.scale
    const ctx = tile.canvas.getContext('2d')
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, T, T)
    ctx.imageSmoothingEnabled = this.canvas.imageSmoothingEnabled !== false
    ctx.setTransform(s, 0, 0, s, -tile.i * T, -tile.j * T)
    const minX = (tile.i * T) / s, minY = (tile.j * T) / s
    const maxX = ((tile.i + 1) * T) / s, maxY = ((tile.j + 1) * T) / s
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
}

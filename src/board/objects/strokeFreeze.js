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
 * Frozen pen strokes: less memory for the strokes nobody is touching.
 *
 * A Fabric Path keeps its points as an array of small arrays of boxed
 * numbers (['Q', x1, y1, x2, y2], about 150 bytes per segment) and keeps the
 * positions of its selection handles (oCoords, about 80 points) even when it
 * is not selected. On big boards, strokes that have not been touched for a
 * while are "frozen": the points move into one Float64Array (about 40 bytes
 * per segment) and the handle positions are computed only when Fabric asks.
 *
 * A frozen stroke stays the same Fabric object in the same place, so undo,
 * selection, saving and live view keep working. Fabric draws it straight
 * from the packed numbers. Reading `stroke.path` (erasing it, Texify, Fabric
 * export) unfreezes it first, so code that edits points sees plain arrays.
 * Saving reads the points through strokePathData() without unfreezing.
 */

const FROZEN = Symbol('mathboard.frozenStroke')
const CODES = { M: 0, L: 1, Q: 2, C: 3, Z: 4 }
const LETTERS = ['M', 'L', 'Q', 'C', 'Z']
const ARGS = [2, 2, 4, 6, 0]

// Points arrays handed out by strokePathData() for a frozen stroke -> its packed record.
const ALIASES = new WeakMap()

/** Packs Fabric path commands; null when a command is not M, L, Q, C or Z. */
export function packPath(path) {
  if (!Array.isArray(path) || !path.length) return null
  let size = 0
  for (const command of path) {
    const code = Array.isArray(command) ? CODES[command[0]] : undefined
    if (code === undefined || command.length !== ARGS[code] + 1) return null
    size += 1 + ARGS[code]
  }
  const nums = new Float64Array(size)
  let k = 0
  for (const command of path) {
    const code = CODES[command[0]]
    nums[k++] = code
    for (let a = 1; a <= ARGS[code]; a++) {
      const v = command[a]
      if (typeof v !== 'number') return null
      nums[k++] = v
    }
  }
  return { nums, length: path.length, cache: null }
}

export function unpackPath(packed) {
  const out = new Array(packed.length)
  const nums = packed.nums
  let k = 0
  for (let i = 0; i < packed.length; i++) {
    const code = nums[k++]
    const command = [LETTERS[code]]
    for (let a = 0; a < ARGS[code]; a++) command.push(nums[k++])
    out[i] = command
  }
  return out
}

export function isFrozenStroke(object) {
  return !!object && Object.prototype.hasOwnProperty.call(object, FROZEN)
}

/** Packed record of a frozen stroke, or its points array: stable while unchanged. */
export function strokePathIdentity(object) {
  return isFrozenStroke(object) ? object[FROZEN] : object?.path
}

/** Number of path commands, without unfreezing. */
export function strokePathLength(object) {
  if (isFrozenStroke(object)) return object[FROZEN].length
  return Array.isArray(object?.path) ? object.path.length : -1
}

/**
 * The stroke's points for saving or sending, without unfreezing it. For a
 * frozen stroke this is a fresh copy; pathAliasOf() maps it back to the
 * packed record so size and validity caches survive between saves.
 */
export function strokePathData(object) {
  if (!isFrozenStroke(object)) return object.path
  const packed = object[FROZEN]
  const path = unpackPath(packed)
  ALIASES.set(path, packed)
  return path
}

export function pathAliasOf(path) {
  return path && typeof path === 'object' ? ALIASES.get(path) : undefined
}

// Shared accessors: one function for every frozen stroke.
function frozenPathGet() {
  thawStroke(this)
  return this.path
}
function frozenPathSet(value) {
  thawStroke(this)
  this.path = value
}
function lazyOCoordsGet() {
  return typeof this.calcOCoords === 'function' && this.canvas ? this.calcOCoords() : {}
}
function lazyOCoordsSet() {
  // Fabric's setCoords() stores fresh handle positions here; a frozen stroke
  // computes them on demand instead.
}

function frozenRenderPathCommands(ctx) {
  const packed = this[FROZEN]
  const nums = packed.nums
  const l = -this.pathOffset.x, t = -this.pathOffset.y
  ctx.beginPath()
  let k = 0
  for (let i = 0; i < packed.length; i++) {
    switch (nums[k++]) {
      case 0: ctx.moveTo(nums[k] + l, nums[k + 1] + t); k += 2; break
      case 1: ctx.lineTo(nums[k] + l, nums[k + 1] + t); k += 2; break
      case 2: ctx.quadraticCurveTo(nums[k] + l, nums[k + 1] + t, nums[k + 2] + l, nums[k + 3] + t); k += 4; break
      case 3: ctx.bezierCurveTo(nums[k] + l, nums[k + 1] + t, nums[k + 2] + l, nums[k + 3] + t, nums[k + 4] + l, nums[k + 5] + t); k += 6; break
      case 4: ctx.closePath(); break
    }
  }
}

/** Freezes a stroke in place. Returns false when it can't be frozen. */
export function freezeStroke(object) {
  if (!object || isFrozenStroke(object) || !Object.prototype.hasOwnProperty.call(object, 'path')) return false
  const packed = packPath(object.path)
  if (!packed) return false
  delete object.path
  delete object.oCoords
  Object.defineProperty(object, 'path', { configurable: true, enumerable: true, get: frozenPathGet, set: frozenPathSet })
  Object.defineProperty(object, 'oCoords', { configurable: true, enumerable: true, get: lazyOCoordsGet, set: lazyOCoordsSet })
  Object.defineProperty(object, FROZEN, { configurable: true, enumerable: false, writable: true, value: packed })
  object._renderPathCommands = frozenRenderPathCommands
  return true
}

/** Turns a frozen stroke back into a plain Fabric Path. */
export function thawStroke(object) {
  if (!isFrozenStroke(object)) return false
  const packed = object[FROZEN]
  delete object[FROZEN]
  delete object.path
  delete object.oCoords
  delete object._renderPathCommands
  object.path = unpackPath(packed)
  if (object.canvas && typeof object.calcOCoords === 'function') object.oCoords = object.calcOCoords()
  return true
}

export function freezeDisabledByUser() {
  try { return globalThis.localStorage?.getItem('mathboard.freeze') === 'off' } catch { return false }
}

/**
 * Freezes pen strokes that have not been touched for `coldMs`, in small
 * batches between frames, once the board has at least `minObjects` objects.
 */
export class StrokeFreezer {
  constructor(canvas, {
    isStroke,
    minObjects = 150,
    coldMs = 15000,
    batch = 150,
    now = () => Date.now(),
    schedule = (fn, ms) => setTimeout(fn, ms),
    cancel = (id) => clearTimeout(id),
  } = {}) {
    this.canvas = canvas
    this.isStroke = isStroke || ((o) => o?.isType?.('Path') && o.constructor?.type === 'Path')
    this.minObjects = minObjects
    this.coldMs = coldMs
    this.batch = batch
    this.now = now
    this._schedule = schedule
    this._cancel = cancel
    this.touched = new WeakMap()
    this.timer = null
    this.frozenCount = 0
    this._onTouch = (event) => this.touch(event?.target)
    this._events = ['object:added', 'object:modified', 'object:moving', 'object:scaling', 'object:rotating', 'selection:created', 'selection:updated', 'selection:cleared']
  }

  install() {
    for (const name of this._events) this.canvas.on(name, this._onTouch)
    this.scheduleSoon()
    return this
  }

  dispose() {
    for (const name of this._events) this.canvas.off(name, this._onTouch)
    this._cancel(this.timer)
    this.timer = null
  }

  touch(object) {
    if (object) {
      this.touched.set(object, this.now())
      const members = typeof object.getObjects === 'function' ? object.getObjects() : null
      if (members) for (const member of members) this.touched.set(member, this.now())
    }
    this.scheduleSoon()
  }

  scheduleSoon(ms = this.coldMs) {
    this._cancel(this.timer)
    this.timer = this._schedule(() => this.run(), ms)
  }

  _eligible(object, active, current) {
    if (!object || object.group || isFrozenStroke(object) || !this.isStroke(object)) return false
    if (active.has(object) || object === current || object.isEditing) return false
    const t = this.touched.get(object)
    return t === undefined || this.now() - t >= this.coldMs
  }

  /** One pass; continues in later batches. Returns how many it froze. */
  run() {
    this.timer = null
    const canvas = this.canvas
    const objects = typeof canvas.getObjects === 'function' ? canvas.getObjects() : []
    if (objects.length < this.minObjects) return 0
    const active = new Set(typeof canvas.getActiveObjects === 'function' ? canvas.getActiveObjects() : [])
    const current = canvas._currentTransform?.target || null
    let done = 0, waiting = false
    for (const object of objects) {
      if (done >= this.batch) { waiting = true; break }
      if (this._eligible(object, active, current)) {
        if (freezeStroke(object)) { done++; this.frozenCount++ }
      } else if (!isFrozenStroke(object) && this.isStroke(object) && !object.group) {
        waiting = true
      }
    }
    if (waiting) this.scheduleSoon(done >= this.batch ? 50 : this.coldMs)
    return done
  }
}

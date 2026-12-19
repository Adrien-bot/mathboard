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
 * Grid index of where board objects are, for big boards.
 *
 * The eraser and the Select tool's hover/click test used to look at every
 * object on the board for each pointer sample. Here each top-level object is
 * filed under the square cells (CELL_SIZE scene units) its padded bounds
 * cover, so a query near the pointer returns the few objects that can be
 * there. Results are a superset: callers still run their exact test.
 *
 * The index is built when it is first needed and kept up to date from the
 * mutation feed (any `set()` on an object or one of its group children),
 * canvas add/remove events and a full rebuild whenever the object count does
 * not match. Gestures that rely on it call rebuild() when they start.
 */

import { sceneBounds } from './tiledRenderer.js'
import { onObjectMutation } from '../objects/mutationFeed.js'

export const CELL_SIZE = 256
export const INDEX_MIN_OBJECTS = 150
// Queries spanning more cells than this just return null (use every object).
const MAX_QUERY_CELLS = 4096

const isActiveSelection = (object) => typeof object?.isType === 'function' && object.isType('ActiveSelection', 'activeSelection')

export function spatialIndexDisabledByUser() {
  try { return globalThis.localStorage?.getItem('mathboard.spatialIndex') === 'off' } catch { return false }
}

export class SpatialGrid {
  constructor(cellSize = CELL_SIZE) {
    this.cellSize = cellSize
    this.cells = new Map() // "i,j" -> Set(object)
    this.entries = new Map() // object -> { bounds, keys }
  }

  get size() {
    return this.entries.size
  }

  clear() {
    this.cells.clear()
    this.entries.clear()
  }

  _range(b) {
    const s = this.cellSize
    return { i0: Math.floor(b.minX / s), i1: Math.floor(b.maxX / s), j0: Math.floor(b.minY / s), j1: Math.floor(b.maxY / s) }
  }

  /** Files `object` under `bounds` (null bounds: kept in a catch-all list). */
  set(object, bounds) {
    this.delete(object)
    const keys = []
    if (bounds) {
      const r = this._range(bounds)
      if ((r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1) <= MAX_QUERY_CELLS) {
        for (let j = r.j0; j <= r.j1; j++) for (let i = r.i0; i <= r.i1; i++) keys.push(`${i},${j}`)
      } else bounds = null
    }
    if (!bounds) keys.push('*')
    for (const key of keys) {
      let cell = this.cells.get(key)
      if (!cell) this.cells.set(key, (cell = new Set()))
      cell.add(object)
    }
    this.entries.set(object, { bounds, keys })
  }

  delete(object) {
    const entry = this.entries.get(object)
    if (!entry) return false
    for (const key of entry.keys) {
      const cell = this.cells.get(key)
      if (!cell) continue
      cell.delete(object)
      if (!cell.size) this.cells.delete(key)
    }
    this.entries.delete(object)
    return true
  }

  /** Objects whose bounds may meet the rectangle, or null if it is too big to ask. */
  query(minX, minY, maxX, maxY) {
    const r = this._range({ minX, minY, maxX, maxY })
    if ((r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1) > MAX_QUERY_CELLS) return null
    const found = new Set(this.cells.get('*') || [])
    for (let j = r.j0; j <= r.j1; j++) {
      for (let i = r.i0; i <= r.i1; i++) {
        const cell = this.cells.get(`${i},${j}`)
        if (!cell) continue
        for (const object of cell) {
          const b = this.entries.get(object).bounds
          if (b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY) found.add(object)
        }
      }
    }
    return found
  }
}

export class BoardSpatialIndex {
  constructor(canvas, {
    cellSize = CELL_SIZE,
    minObjects = INDEX_MIN_OBJECTS,
    boundsOf = sceneBounds,
    subscribe = onObjectMutation,
  } = {}) {
    this.canvas = canvas
    this.minObjects = minObjects
    this.boundsOf = boundsOf
    this.subscribe = subscribe
    this.grid = new SpatialGrid(cellSize)
    this.dirty = new Set()
    this.built = false
    this.maxPadding = 0 // largest selection padding seen (screen pixels)
    this.stats = { rebuilds: 0, updates: 0, queries: 0, searches: 0 }
    this._off = []
  }

  install() {
    if (this._off.length) return this
    const canvas = this.canvas
    this._off.push(this.subscribe((object) => this._markChanged(object)))
    const added = ({ target }) => { if (this.built && target) this.dirty.add(target) }
    const removed = ({ target }) => { if (target) { this.dirty.delete(target); this.grid.delete(target) } }
    const modified = ({ target }) => this._markChanged(target)
    canvas.on('object:added', added)
    canvas.on('object:removed', removed)
    canvas.on('object:modified', modified)
    this._off.push(() => canvas.off('object:added', added), () => canvas.off('object:removed', removed), () => canvas.off('object:modified', modified))
    this._installTargetSearch()
    return this
  }

  dispose() {
    for (const off of this._off.splice(0)) off()
    this._restoreSearch?.()
    this._restoreSearch = null
    this.grid.clear()
    this.dirty.clear()
    this.built = false
  }

  /** True when the board is big enough for the index to pay off. */
  get active() {
    return (this.canvas._objects?.length || 0) >= this.minObjects
  }

  _markChanged(object) {
    if (!this.built || !object) return
    if (isActiveSelection(object)) {
      for (const child of object.getObjects?.() || []) this.dirty.add(child)
      return
    }
    // Group children: the top-level group moves in the index.
    let top = object
    while (top.parent && !isActiveSelection(top.parent)) top = top.parent
    if (top.group && !isActiveSelection(top.group) && top.group !== top.parent) return
    this.dirty.add(top)
  }

  _file(object) {
    this.grid.set(object, this.boundsOf(object))
    const padding = Number(object.padding) || 0
    if (padding > this.maxPadding) this.maxPadding = padding
  }

  rebuild() {
    this.grid.clear()
    this.dirty.clear()
    this.maxPadding = 0
    for (const object of this.canvas._objects || []) this._file(object)
    this.built = true
    this.stats.rebuilds++
  }

  /** Applies pending changes; rebuilds if the index lost track of the board. */
  refresh() {
    const objects = this.canvas._objects || []
    if (!this.built) return this.rebuild()
    for (const object of this.dirty) {
      if (object.canvas !== this.canvas && !objects.includes(object)) { this.grid.delete(object); continue }
      this._file(object)
      this.stats.updates++
    }
    this.dirty.clear()
    if (this.grid.size !== objects.length) this.rebuild()
  }

  /** Objects that may be within `pad` scene units of a scene point, or null (ask everything). */
  near(point, pad = 0) {
    if (!this.active) return null
    this.refresh()
    this.stats.queries++
    return this.grid.query(point.x - pad, point.y - pad, point.x + pad, point.y + pad)
  }

  /**
   * Fabric's top-level target search (hover, click with the Select tool)
   * only tests the objects filed near the pointer, in the same stacking order.
   */
  _installTargetSearch() {
    const canvas = this.canvas
    if (typeof canvas._searchPossibleTargets !== 'function') return
    const hadOwn = Object.prototype.hasOwnProperty.call(canvas, '_searchPossibleTargets')
    const original = canvas._searchPossibleTargets
    const self = this
    canvas._searchPossibleTargets = function (objects, pointer, subTargets) {
      if (objects === canvas._objects && pointer && self.active) {
        const zoom = Math.max(canvas.getZoom?.() || 1, 1e-6)
        self.refresh()
        // Fabric grows each object's hit box by its padding (screen pixels).
        const pad = ((canvas.targetFindTolerance || 0) + self.maxPadding + 2) / zoom
        const near = self.near(pointer, pad)
        if (near) {
          self.stats.searches++
          const filtered = objects.filter((object) => near.has(object))
          return original.call(canvas, filtered, pointer, subTargets)
        }
      }
      return original.call(canvas, objects, pointer, subTargets)
    }
    this._restoreSearch = () => {
      if (hadOwn) canvas._searchPossibleTargets = original
      else delete canvas._searchPossibleTargets
    }
  }
}

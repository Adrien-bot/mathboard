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

import { Group } from 'fabric'
import { INK_MODE_AUTO } from '../../config/themes.js'

/**
 * Base class of board objects drawn from a short description, the *spec*:
 * a formula from its LaTeX, a plot from its plotSpec, a matrix from its
 * matrixSpec. The spec is what gets saved and shared; the Fabric children are
 * only its drawing and can always be rebuilt from it.
 *
 * What it does once for every subclass:
 * - the group is one atomic object: children are never targets
 * - the ink mode (automatic board ink or a fixed colour) defaults to automatic
 * - toObject() adds the subclass's `savedKeys`
 * - fromObject() rebuilds from the spec when the subclass has `fromSpec()`
 *
 * A subclass declares:
 * - static objectKind: the kind id stored on the object ('plot', 'matrix'), or null
 * - static specKeys: constructor options kept as own fields, not passed to Fabric
 * - static savedKeys: extra fields written by toObject()
 * - static fromSpec(serialized), optional: rebuilds the object from toObject() output
 */
export class SpecObject extends Group {
  static objectKind = null
  static specKeys = []
  static savedKeys = []

  /**
   * @param {import('fabric').FabricObject[]} objects the drawing
   * @param {object} options Fabric options plus the subclass's specKeys and mathboardInkMode
   * @param {object} [groupOptions] Fabric options the subclass forces (padding...)
   */
  constructor(objects = [], options = {}, groupOptions = {}) {
    const fabricOptions = { ...options }
    for (const key of new.target.specKeys) delete fabricOptions[key]
    delete fabricOptions.mathboardInkMode
    super(objects, { ...fabricOptions, ...groupOptions, subTargetCheck: false, interactive: false })
    if (new.target.objectKind) this.objectKind = new.target.objectKind
    this.mathboardInkMode = options.mathboardInkMode || INK_MODE_AUTO
    lockDescendants(this)
  }

  /**
   * Paints every painted child (stroke or fill not transparent) with `color`,
   * except children `keep(child)` says to leave alone.
   */
  recolorChildren(color, keep = () => false) {
    this.getObjects().forEach((child) => {
      if (keep(child)) return
      const patch = {}
      if (child.stroke && child.stroke !== 'transparent') patch.stroke = color
      if (child.fill && child.fill !== 'transparent') patch.fill = color
      child.set(patch)
      child.dirty = true
    })
    this.dirty = true
  }

  toObject(propertiesToInclude = []) {
    return super.toObject([...propertiesToInclude, ...this.constructor.savedKeys])
  }

  static async fromObject(serialized, options) {
    if (typeof this.fromSpec !== 'function') return super.fromObject(serialized, options)
    const { objects, type, ...rest } = serialized
    void objects
    void type
    return this.fromSpec(rest)
  }
}

/** Children (and their children) are paint only: never selectable, never targets. */
function lockDescendants(root) {
  const stack = [...root.getObjects()]
  while (stack.length) {
    const child = stack.pop()
    child.set?.({ selectable: false, evented: false })
    if (typeof child.getObjects === 'function') stack.push(...child.getObjects())
  }
}

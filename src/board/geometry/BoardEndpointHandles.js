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

import { geometryControls, lineGeometryAdapter } from './geometryHandles.js'
import { arrowGeometryAdapter } from './arrowGeometryAdapter.js'

/**
 * Swaps a selected line or arrow's box handles for endpoint handles, and puts
 * the original handles back when the selection or tool changes.
 *
 * Only one object at a time has endpoint handles: a single line or arrow
 * selected with the Select tool.
 */
export class BoardEndpointHandles {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {() => string} options.getSelectedTool
   */
  constructor({ getCanvas, getSelectedTool }) {
    this._getCanvas = getCanvas
    this._getSelectedTool = getSelectedTool
    this._current = null
  }

  /** Gives endpoint handles to the active object if it qualifies, and takes them from any other. */
  sync() {
    const canvas = this._getCanvas()
    const active = canvas?.getActiveObject()
    const adapter = adapterFor(active)
    const editable = this._getSelectedTool() === 'select'
      && adapter
      && canvas.getObjects().includes(active)
      && canvas.getActiveObjects().length === 1 ? active : null
    if (this._current?.object === editable) return
    this.clear()
    if (!editable) return
    this._current = {
      object: editable,
      controls: editable.controls,
      hadOwnControls: Object.prototype.hasOwnProperty.call(editable, 'controls'),
      hasBorders: editable.hasBorders,
    }
    editable.controls = geometryControls(adapter)
    editable.hasBorders = false
    // Rebuild oCoords before the next hit test: stale native keys crash findControl.
    editable.setCoords()
    canvas.requestRenderAll()
  }

  /** Restores the original handles of the object that has endpoint handles, if any. */
  clear() {
    const previous = this._current
    if (!previous) return
    const { object, controls, hadOwnControls, hasBorders } = previous
    if (hadOwnControls) object.controls = controls
    else delete object.controls
    object.hasBorders = hasBorders
    // Fabric caches hit regions (oCoords) by control name: rebuild them with the controls.
    object.setCoords()
    this._current = null
    // The endpoint handles may still be painted on the upper canvas.
    this._getCanvas()?.requestRenderAll()
  }
}

// Line and Arrow share the controls; only their intrinsic geometry differs.
function adapterFor(object) {
  if (object?.isType?.('Line')) return lineGeometryAdapter
  if (object?.mathboardShapeType === 'arrow') return arrowGeometryAdapter
  return null
}

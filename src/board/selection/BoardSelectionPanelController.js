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

import { panelSize, sceneBoxToViewport, selectionMeta, selectionPanelPosition } from '../../config/selectionActions.js'

/** A fresh panel state with nothing shown. */
export const hiddenSelectionPanel = () => ({
  visible: false,
  x: 0,
  y: 0,
  placement: 'top',
  selectionType: null,
  selectionCount: 0,
  actions: [],
  matrix: null,
})

/**
 * Places the floating selection panel (Delete, Duplicate, Group...) next to
 * the active selection, or hides it.
 *
 * The panel state itself stays in the component (it is reactive and drives
 * the template); this class only computes it and writes it when it changed.
 */
export class BoardSelectionPanelController {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {() => HTMLElement|null} options.getOverlay element the panel is positioned in
   * @param {() => boolean} options.isAllowed false while a gesture runs or a drawing tool is active
   * @param {() => object} options.getState current panel state
   * @param {(state: object) => void} options.setState
   */
  constructor({ getCanvas, getOverlay, isAllowed, getState, setState }) {
    this._getCanvas = getCanvas
    this._getOverlay = getOverlay
    this._isAllowed = isAllowed
    this._getState = getState
    this._setState = setState
  }

  /** Shows, moves or hides the panel to match the current selection. */
  refresh() {
    const next = this._nextState()
    if (!next) {
      this.hide()
      return
    }
    if (!sameState(this._getState(), next)) this._setState(next)
  }

  hide() {
    const state = this._getState()
    if (state.visible) this._setState({ ...state, visible: false, actions: [] })
  }

  /** The panel state for the current selection, or null when it should be hidden. */
  _nextState() {
    const canvas = this._getCanvas()
    if (!canvas || !this._isAllowed()) return null
    const active = canvas.getActiveObject()
    if (!active || active.isEditing) return null
    const meta = selectionMeta(active)
    const overlay = this._getOverlay()
    const client = this._selectionClientBox(canvas, active)
    if (!meta.hasSelection || !overlay || !client) return null

    const overlayBounds = overlay.getBoundingClientRect()
    const position = selectionPanelPosition({
      frame: {
        left: client.left - overlayBounds.left,
        top: client.top - overlayBounds.top,
        width: client.width,
        height: client.height,
      },
      viewport: { left: 0, top: 0, width: overlayBounds.width, height: overlayBounds.height },
      panel: panelSize(meta.actions.length),
    })
    if (!position) return null
    return {
      visible: true,
      x: position.x,
      y: position.y,
      placement: position.placement,
      selectionType: meta.selectionType,
      selectionCount: meta.selectionCount,
      actions: meta.actions,
      matrix: meta.matrix || null,
    }
  }

  /** The selection's bounding box in page (client) pixels. */
  _selectionClientBox(canvas, active) {
    const canvasEl = canvas.upperCanvasEl
    if (!canvasEl) return null
    const scene = sceneBoxToViewport(active.getBoundingRect(), canvas.viewportTransform)
    if (!scene) return null
    const bounds = canvasEl.getBoundingClientRect()
    const logicalW = canvas.getWidth() || bounds.width
    const logicalH = canvas.getHeight() || bounds.height
    const scaleX = logicalW ? bounds.width / logicalW : 1
    const scaleY = logicalH ? bounds.height / logicalH : 1
    return {
      left: bounds.left + scene.left * scaleX,
      top: bounds.top + scene.top * scaleY,
      width: scene.width * scaleX,
      height: scene.height * scaleY,
    }
  }
}

function sameState(prev, next) {
  return prev.visible === next.visible
    && prev.x === next.x
    && prev.y === next.y
    && prev.placement === next.placement
    && prev.selectionType === next.selectionType
    && prev.selectionCount === next.selectionCount
    && prev.actions.join() === next.actions.join()
    && JSON.stringify(prev.matrix || null) === JSON.stringify(next.matrix)
}

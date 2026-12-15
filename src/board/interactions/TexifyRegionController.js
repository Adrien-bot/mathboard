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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { TexifyGesture } from './TexifyGesture.js'
import { BOARD_OBJECT_KINDS } from '../BoardObjectPolicy.js'
import { ensureMathBoardObjectId } from '../ids.js'
import { sceneBoxToViewport } from '../../config/selectionActions.js'
import { captureInk, collectInkStrokes, padBox, sameBox } from '../../texify/inkStrokes.js'

/** Screen pixels between the ink and its outline. */
const OUTLINE_PADDING_PX = 6

/**
 * Board side of Texify: the region gesture, the outline shown while a region
 * is reviewed, and capture of the pen strokes inside it. The outline is a DOM
 * overlay (`onOverlay` receives viewport boxes), so nothing touches history.
 */
export class TexifyRegionController {
  /**
   * @param {object} options
   * @param {import('fabric').Canvas} options.canvas
   * @param {import('../BoardObjectPolicy.js').BoardObjectPolicy} options.policy
   * @param {(overlay: {left: number, top: number, width: number, height: number, busy: boolean}|null) => void} options.onOverlay
   * @param {(region: {ids: string[]} & import('../../texify/TexifyService.js').TexifyInput) => void} options.onRegion
   * @param {() => void} options.onEmpty
   */
  constructor({ canvas, policy, onOverlay, onRegion, onEmpty }) {
    this._canvas = canvas
    this._policy = policy
    this._onOverlay = onOverlay
    this._onRegion = onRegion
    this._onEmpty = onEmpty
    this._sceneBox = null
    this._overlay = null
    this._gesture = new TexifyGesture({
      canvas,
      onChange: (box) => this._show(box, false),
      onComplete: (box) => this.captureRegion(box),
    })
    // Keep the outline on its strokes while the board pans or zooms.
    this._refresh = () => this._follow()
    canvas.on('after:render', this._refresh)
  }

  get overlay() { return this._overlay }

  /** Starts region selection; pen paths that were already selected are captured at once. */
  activate(selectedObjects = []) {
    this._gesture.activate()
    const paths = selectedObjects.filter((object) => this._policy.kindOf(object) === BOARD_OBJECT_KINDS.PATH
      && this._canvas.getObjects().includes(object))
    if (paths.length) this.capturePaths(paths)
  }

  deactivate() {
    this._gesture.deactivate()
  }

  /** Drops a region being drawn (Escape); true when there was one. */
  cancelGesture() {
    return this._gesture.cancel()
  }

  captureRegion(region) {
    const paths = collectInkStrokes(this._canvas.getObjects(), region, this._policy)
    if (!paths.length) this._onEmpty()
    else this.capturePaths(paths)
  }

  capturePaths(paths) {
    const ink = captureInk(paths)
    if (!ink) {
      this._onEmpty()
      return
    }
    // Outline the ink itself, not the dragged box.
    this._show(padBox(ink.bounds, OUTLINE_PADDING_PX / (this._canvas.getZoom() || 1)), true)
    this._onRegion({ ids: paths.map((path) => ensureMathBoardObjectId(path)), ...ink })
  }

  setBusy(busy) {
    if (this._overlay) this._emit({ ...this._overlay, busy })
  }

  clear() {
    this._show(null, false)
  }

  dispose() {
    this._gesture.dispose()
    this._canvas.off('after:render', this._refresh)
  }

  _show(sceneBox, busy) {
    this._sceneBox = sceneBox
    const box = sceneBox ? sceneBoxToViewport(sceneBox, this._canvas.viewportTransform) : null
    this._emit(box ? { ...box, busy } : null)
  }

  _follow() {
    if (!this._sceneBox || !this._overlay) return
    const box = sceneBoxToViewport(this._sceneBox, this._canvas.viewportTransform)
    if (box && !sameBox(box, this._overlay)) this._emit({ ...box, busy: this._overlay.busy })
  }

  _emit(overlay) {
    this._overlay = overlay
    this._onOverlay(overlay)
  }
}

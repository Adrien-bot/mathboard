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

import { wheelZoomLevel } from './wheelZoom.js'

const ZOOM_STEP = 1.1
const MIN_ZOOM = 0.1
const MAX_ZOOM = 5

/**
 * The board's view of the scene: canvas size, zoom and the visible centre.
 * Scene objects and history are never touched here; only the viewport
 * transform changes.
 */
export class BoardViewportController {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {() => DOMRect|null} options.measureRoot size of the element the canvas fills
   * @param {() => boolean} options.isSidebarPinned a pinned sidebar resizes the board sideways
   * @param {() => boolean} options.isReady wheel zoom only works once the board is ready
   * @param {() => void} options.onViewChanged after any zoom, pan reset or resize
   * @param {(zoom: number) => void} options.onWheelZoom after a wheel zoom
   */
  constructor({ getCanvas, measureRoot, isSidebarPinned, isReady, onViewChanged, onWheelZoom }) {
    this._getCanvas = getCanvas
    this._measureRoot = measureRoot
    this._isSidebarPinned = isSidebarPinned
    this._isReady = isReady
    this._onViewChanged = onViewChanged
    this._onWheelZoom = onWheelZoom
    this._wasSidebarPinned = false
  }

  /** Matches the canvas to its element; keeps the centre in place when a pinned sidebar resizes it. */
  resize() {
    const canvas = this._getCanvas()
    const rect = this._measureRoot()
    if (!canvas || !rect) return
    const width = Math.max(1, Math.round(rect.width))
    const height = Math.max(1, Math.round(rect.height))
    const previousWidth = canvas.getWidth()
    if (previousWidth === width && canvas.getHeight() === height) return
    canvas.setDimensions({ width, height })
    const sidebarPinned = this._isSidebarPinned()
    if (width !== previousWidth && (sidebarPinned || this._wasSidebarPinned)) {
      const vpt = canvas.viewportTransform.slice()
      vpt[4] += (width - previousWidth) / 2
      canvas.setViewportTransform(vpt)
    }
    this._wasSidebarPinned = sidebarPinned
    canvas.renderAll()
    canvas.calcOffset()
    this._onViewChanged()
  }

  /** Mouse wheel / trackpad zoom around the pointer. */
  zoomWithWheel(event) {
    const canvas = this._getCanvas()
    if (!this._isReady() || !canvas) return
    // Keep the page from scrolling while the board zooms.
    event.preventDefault()
    event.stopPropagation()
    const zoom = canvas.getZoom()
    const nextZoom = wheelZoomLevel(zoom, event.deltaY, event.deltaMode)
    if (nextZoom === zoom) return
    canvas.zoomToPoint(canvas.getViewportPoint(event), nextZoom)
    this._render()
    this._onWheelZoom(nextZoom)
  }

  zoomIn() {
    this._setZoom(this.getZoom() * ZOOM_STEP)
  }

  zoomOut() {
    this._setZoom(this.getZoom() / ZOOM_STEP)
  }

  /** Back to 100 % with no pan. */
  reset() {
    const canvas = this._getCanvas()
    canvas.setZoom(1)
    canvas.viewportTransform[4] = 0
    canvas.viewportTransform[5] = 0
    this._render()
  }

  getZoom() {
    return this._getCanvas().getZoom()
  }

  /** Scene point at the centre of the visible board. */
  centerScenePoint() {
    const canvas = this._getCanvas()
    const vpt = canvas.viewportTransform
    return {
      x: (canvas.getWidth() / 2 - vpt[4]) / vpt[0],
      y: (canvas.getHeight() / 2 - vpt[5]) / vpt[3],
    }
  }

  _setZoom(zoom) {
    if (zoom > MAX_ZOOM || zoom < MIN_ZOOM) return
    this._getCanvas().setZoom(zoom)
    this._render()
  }

  _render() {
    this._getCanvas().requestRenderAll()
    this._onViewChanged()
  }
}

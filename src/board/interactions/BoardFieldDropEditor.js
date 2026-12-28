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

import { getMathBoardObjectId } from '../ids.js'
import { MATRIX_LIMITS, setMatrixCell } from '../../matrices/matrixSpec.js'
import { PLOT_LEGEND_MAX_LENGTH } from '../../plots/plotSpec.js'

/**
 * Drag a formula or a text onto a field of another object to put it there:
 *
 *   dropped on        becomes
 *   a matrix cell     the cell's content (a formula keeps its LaTeX)
 *   a graph           the graph's legend (a formula is written as $LaTeX$)
 *
 * The dropped object goes away and the matrix or graph is redrawn with the new
 * content, as one undo step. While the object is dragged, the cell or graph it
 * would go into is highlighted. Matrix cells and legends hold text, so the result
 * saves, syncs and converts like any other matrix or graph
 * (see src/formulas/fieldFormulas.js).
 */
export class BoardFieldDropEditor {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {import('../BoardKindRegistry.js').BoardKindRegistry} options.kindRegistry
   * @param {() => import('../BoardCommandApi.js').BoardCommandApi} options.getCommandApi
   */
  constructor({ getCanvas, kindRegistry, getCommandApi }) {
    this._getCanvas = getCanvas
    this._kinds = kindRegistry
    this._getCommandApi = getCommandApi
    /** Scene corners of the highlighted cell or graph, or null. */
    this._hint = null
  }

  /**
   * During a drag: highlight the field `dropped` would go into at `scenePoint`.
   * @returns {boolean} whether the highlight changed (the canvas needs a render)
   */
  showHint(dropped, scenePoint) {
    const corners = this.findField(dropped, scenePoint)?.corners ?? null
    const changed = JSON.stringify(corners) !== JSON.stringify(this._hint)
    this._hint = corners
    return changed
  }

  /** @returns {boolean} whether a highlight was showing */
  clearHint() {
    const had = Boolean(this._hint)
    this._hint = null
    return had
  }

  /** Fabric's `after:render`: paints the highlight over the board. */
  drawHint(ctx) {
    const canvas = this._getCanvas()
    if (!this._hint || !ctx || !canvas) return
    const [a, b, c, d, e, f] = canvas.viewportTransform
    const toScreen = ({ x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f })
    const points = this._hint.map(toScreen)
    ctx.save()
    ctx.beginPath()
    points.forEach(({ x, y }, index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
    ctx.fillStyle = 'rgba(37, 99, 235, 0.12)'
    ctx.fill()
    ctx.setLineDash([4, 3])
    ctx.lineWidth = 1.5
    ctx.strokeStyle = '#2563eb'
    ctx.stroke()
    ctx.restore()
  }

  /**
   * The field under `scenePoint` that `dropped` can go into, or null.
   * @returns {{ owner: object, dropped: object, patch: object, corners: {x: number, y: number}[] } | null}
   *   `corners`: scene corners of the cell or graph, clockwise from top-left
   */
  findField(dropped, scenePoint) {
    const canvas = this._getCanvas()
    const content = this._contentOf(dropped)
    if (!canvas || content === null || !scenePoint || !canvas.getObjects().includes(dropped)) return null
    // Topmost first, as the user sees them.
    const owners = canvas.getObjects().filter((object) => object !== dropped).reverse()
    for (const owner of owners) {
      if (this._kinds.isMatrix(owner)) {
        const cell = owner.cellAtScenePoint(scenePoint)
        if (!cell) continue
        if (content.length > MATRIX_LIMITS.maxCellLength) return null
        return {
          owner, dropped,
          patch: { cells: setMatrixCell(owner.matrixSpec, cell.row, cell.col, content).cells },
          corners: owner.cellSceneCorners(cell.row, cell.col).map(({ x, y }) => ({ x, y })),
        }
      }
      if (this._kinds.isPlot(owner) && owner.containsPoint(scenePoint)) {
        const legend = this._kinds.isFormula(dropped) ? `$${content}$` : content.replace(/\$/g, '\\$')
        if (legend.length > PLOT_LEGEND_MAX_LENGTH) return null
        return { owner, dropped, patch: { legend }, corners: owner.getCoords().map(({ x, y }) => ({ x, y })) }
      }
    }
    return null
  }

  /** Puts the dropped object into the field found by findField(). */
  async attach({ owner, dropped, patch }) {
    this._hint = null
    const api = this._getCommandApi()
    const ownerId = getMathBoardObjectId(owner)
    const { id, ...current } = api.get(ownerId)
    void id
    return api.replaceWithObject([ownerId, getMathBoardObjectId(dropped)], { ...current, ...patch }, { select: true })
  }

  /** What a dropped object puts into a field: a formula's LaTeX, a text's words, or null. */
  _contentOf(object) {
    if (!object || object.group) return null
    if (this._kinds.isFormula(object)) return object.latex?.trim() || null
    if (this._kinds.isText(object) && !object.isEditing) {
      const text = String(object.text ?? '').replace(/\s+/g, ' ').trim()
      return text || null
    }
    return null
  }
}

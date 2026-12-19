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

import { InteractiveFabricObject, PencilBrush, Shadow } from 'fabric'
import { applyBoardTheme } from './boardRendering.js'
import { createBoardGridPattern } from './createBoardGridPattern.js'
import { applySelectionObjectChrome, selectionChromeForBoard, selectionObjectChromeForBoard } from '../../config/selectionChrome.js'
import { installStrokeSimplification } from '../objects/strokeSimplify.js'
import { extendedShapeInkPatch } from '../objects/shapeInk.js'
import { syncObjectAutoInk } from '../../config/colors.js'
import { INK_MODE_AUTO, INK_MODE_FIXED } from '../../config/themes.js'
import { strokeStyleProps } from '../../config/lineStyles.js'

const STROKE_INK_TYPES = ['Path', 'Rect', 'Circle', 'Line']
const FILL_INK_TYPES = ['IText', 'Text', 'Textbox']

// The brush colour is left out on purpose: new strokes take the palette
// colour, or the board theme's ink when none is picked.
const BRUSH = Object.freeze({ width: 2, shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, shadowColor: '#000000' })

/**
 * How the board theme paints the board: background grid, selection chrome,
 * the pen brush, and the ink of objects drawn in "automatic" ink.
 *
 * Objects with a fixed colour are never repainted, and nothing here records
 * history: theme changes are presentation only.
 */
export class BoardInkService {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {() => string} options.getThemeName board theme id (for selection chrome)
   * @param {() => object} options.getTheme board theme config (background, defaultInk...)
   * @param {() => string} options.getBrushInk colour for new pen strokes
   * @param {() => object} options.getLineStyle line style for new pen strokes
   * @param {object} options.formulaRenderer repaints formulas
   * @param {import('../BoardObjectPolicy.js').BoardObjectPolicy} options.objectPolicy
   * @param {(suspended: boolean) => void} options.suspendHistory
   */
  constructor({ getCanvas, getThemeName, getTheme, getBrushInk, getLineStyle, formulaRenderer, objectPolicy, suspendHistory }) {
    this._getCanvas = getCanvas
    this._getThemeName = getThemeName
    this._getTheme = getTheme
    this._getBrushInk = getBrushInk
    this._getLineStyle = getLineStyle
    this._formulaRenderer = formulaRenderer
    this._policy = objectPolicy
    this._suspendHistory = suspendHistory
  }

  /** The theme changed: repaint everything that follows it. */
  applyTheme() {
    const canvas = this._getCanvas()
    if (!canvas) return
    this.paintBackground()
    this.updateBrushInk()
    this.applySelectionChrome()
    this.repaintAutoInk()
    canvas.requestRenderAll()
  }

  paintBackground() {
    const canvas = this._getCanvas()
    canvas.backgroundColor = createBoardGridPattern(this._getTheme())
    canvas.renderAll()
  }

  /** Repaints every object drawn in automatic ink, groups and stamps included. */
  repaintAutoInk() {
    const theme = this._getTheme()
    const services = { formulaRenderer: this._formulaRenderer, boardObjectPolicy: this._policy }
    this._getCanvas().forEachObject((object) => applyBoardTheme(object, theme, services))
  }

  /** Repaints one object (after an edit) if it uses automatic ink. */
  repaintObject(object) {
    syncObjectAutoInk(object, this._getTheme(), { formulaRenderer: this._formulaRenderer, objectPolicy: this._policy })
  }

  /**
   * Gives a newly inserted object tree (stamp, agent-created object) the
   * board's automatic ink, except parts that keep a fixed colour.
   */
  applyAutoInkToTree(root) {
    if (!root) return
    const theme = this._getTheme()
    const ink = theme.defaultInk
    const walk = (object) => {
      if (!object) return
      if (this._policy.isPlot(object)) {
        object.applyTheme(theme)
        return
      }
      if (this._policy.isMatrix(object) || this._policy.isFormula(object)) {
        if (object.mathboardInkMode === INK_MODE_FIXED) return
        object.mathboardInkMode = INK_MODE_AUTO
        if (this._policy.isMatrix(object)) object.applyInk(ink)
        else this._formulaRenderer.syncInk(object, theme)
        return
      }
      if (this._policy.isBoardGroup(object)) {
        object.getObjects?.().forEach(walk)
        return
      }
      if (object.mathboardInkMode === INK_MODE_FIXED) return
      const extended = extendedShapeInkPatch(object, ink)
      if (extended) {
        object.set({ ...extended, mathboardInkMode: INK_MODE_AUTO })
      } else if (object.isType?.(...STROKE_INK_TYPES)) {
        const filledCircle = object.isType('Circle') && object.fill && object.fill !== 'transparent'
        object.set({ stroke: ink, ...(filledCircle && { fill: ink }), mathboardInkMode: INK_MODE_AUTO })
      } else if (object.isType?.(...FILL_INK_TYPES)) {
        object.set({ fill: ink, mathboardInkMode: INK_MODE_AUTO })
      }
    }
    walk(root)
  }

  /** Selection box and handle colours that stay visible on the current theme. */
  applySelectionChrome() {
    const canvas = this._getCanvas()
    if (!canvas) return
    const { selectionColor, selectionBorderColor, selectionLineWidth, selectionDashArray } = selectionChromeForBoard(this._getThemeName())
    const objectChrome = this.objectChrome()
    Object.assign(InteractiveFabricObject.ownDefaults, objectChrome)
    Object.assign(canvas, { selectionColor, selectionBorderColor, selectionLineWidth, selectionDashArray })
    this._suspendHistory(true)
    try {
      canvas.forEachObject((object) => applySelectionObjectChrome(object, objectChrome))
      const active = canvas.getActiveObject()
      if (active?.isType?.('ActiveSelection')) applySelectionObjectChrome(active, objectChrome)
    } finally {
      this._suspendHistory(false)
    }
    canvas.requestRenderAll()
  }

  /** Handle and border style for objects on the current theme. */
  objectChrome() {
    return selectionObjectChromeForBoard(this._getThemeName())
  }

  /** Gives one object the current theme's selection handles. */
  applyObjectChrome(object) {
    applySelectionObjectChrome(object, this.objectChrome())
  }

  /** Creates the pen brush (Shift+pen is the laser, so Fabric's straight-line key is off). */
  setupBrush() {
    const canvas = this._getCanvas()
    const brush = new PencilBrush(canvas)
    brush.color = this._getBrushInk()
    brush.width = BRUSH.width
    brush.shadow = new Shadow({
      blur: BRUSH.shadowBlur, offsetX: BRUSH.shadowOffsetX, offsetY: BRUSH.shadowOffsetY,
      affectStroke: true, color: BRUSH.shadowColor,
    })
    brush.straightLineKey = null
    installStrokeSimplification(brush)
    canvas.freeDrawingBrush = brush
    this.updateBrushLineStyle()
  }

  updateBrushInk() {
    const brush = this._getCanvas()?.freeDrawingBrush
    if (brush) brush.color = this._getBrushInk()
  }

  /** Width and dash pattern; the brush keeps round caps, so dotted strokes draw as dots. */
  updateBrushLineStyle() {
    const brush = this._getCanvas()?.freeDrawingBrush
    if (!brush) return
    const { strokeWidth, strokeDashArray } = strokeStyleProps(this._getLineStyle())
    brush.width = strokeWidth
    brush.strokeDashArray = strokeDashArray
  }
}

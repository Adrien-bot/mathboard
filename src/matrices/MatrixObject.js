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

import { Path, Point, Rect, Text, classRegistry, util } from 'fabric'
import { INK_MODE_FIXED } from '../config/themes.js'
import { SpecObject } from '../board/objects/SpecObject.js'
import { TRANSFORM_KEYS } from '../board/objects/constants.js'
import { matrixSemanticProps, validateMatrixSpec } from './matrixSpec.js'
import { renderMatrixCellFormulas } from './matrixCellFormulas.js'
import { MATRIX_MAIN_FAMILY, MATRIX_MATH_FAMILY } from './matrixFontRegistry.js'
import {
  computeMatrixLayout,
  matrixCellAtLocalPoint,
  matrixCellRect,
} from './matrixLayout.js'

const DEFAULT_INK = '#333333'

/** Editable matrix/table. The semantic spec is the source of truth; children are paint only. */
export class MatrixObject extends SpecObject {
  static objectKind = 'matrix'
  static specKeys = ['matrixSpec', 'matrixLayout', 'matrixBoardInk']
  static savedKeys = ['objectKind', 'matrixSpec', 'mathboardInkMode', 'matrixBoardInk']

  constructor(objects = [], options = {}) {
    super(objects, options)
    this.matrixSpec = matrixSemanticProps(options.matrixSpec)
    this.matrixLayout = options.matrixLayout || null
    this.matrixBoardInk = options.matrixBoardInk || DEFAULT_INK
  }

  applyInk(color) {
    if (!color) return false
    this.matrixBoardInk = color
    this.recolorChildren(color, (object) => object.matrixSurface || object.matrixCellFormula)
    this.getObjects().filter((object) => object.matrixCellFormula).forEach((formula) => formula.applyInk(color))
    return true
  }

  /** Layout coordinates of a scene point (top-left of the matrix is 0, 0). */
  _toLayoutPoint(scenePoint) {
    const inverse = util.invertTransform(this.calcTransformMatrix())
    const local = util.transformPoint(new Point(scenePoint.x, scenePoint.y), inverse)
    return { x: local.x + this.width / 2, y: local.y + this.height / 2 }
  }

  cellAtScenePoint(scenePoint) {
    if (!scenePoint) return null
    return matrixCellAtLocalPoint(this.matrixLayout, this._toLayoutPoint(scenePoint))
  }

  /** Scene-plane corners of one cell, clockwise from top-left. */
  cellSceneCorners(row, col) {
    const rect = matrixCellRect(this.matrixLayout, row, col)
    if (!rect) return null
    const matrix = this.calcTransformMatrix()
    const toScene = (x, y) => util.transformPoint(new Point(x - this.width / 2, y - this.height / 2), matrix)
    return [
      toScene(rect.left, rect.top),
      toScene(rect.left + rect.width, rect.top),
      toScene(rect.left + rect.width, rect.top + rect.height),
      toScene(rect.left, rect.top + rect.height),
    ]
  }

  static async fromSpec({ matrixSpec, ...options }) {
    const cellFormulas = await renderMatrixCellFormulas(matrixSemanticProps(matrixSpec))
    return buildMatrixObject({ ...matrixSpec, ...options, type: 'matrix' }, { cellFormulas })
  }
}

MatrixObject.type = 'MathBoardMatrix'
classRegistry.setClass(MatrixObject, MatrixObject.type)

/** TeX typesets a hyphen in math mode as a minus sign. */
export function displayMatrixText(text) {
  return String(text).replace(/-/g, '\u2212')
}

/** Latin letters are math italic, as TeX sets them; digits and symbols stay upright. */
export function mathItalicStyles(text) {
  const line = {}
  Array.from(text).forEach((char, index) => {
    if (/[A-Za-z]/.test(char)) line[index] = { fontFamily: MATRIX_MATH_FAMILY, fontStyle: 'italic' }
  })
  return Object.keys(line).length ? { 0: line } : {}
}

/**
 * Build a MatrixObject from a semantic node (spec keys plus optional transform).
 * Formula cells are drawn from `options.cellFormulas`, the result of
 * renderMatrixCellFormulas(); a cell without a drawing is shown as text.
 * @param {object} node
 * @param {{ ink?: string, cellFormulas?: (import('fabric').FabricObject | null)[][] }} [options]
 */
export function buildMatrixObject(node, options = {}) {
  validateMatrixSpec(node)
  const spec = matrixSemanticProps(node)
  // A FIXED matrix stores its colour as `stroke` in the semantic node.
  const fixedInk = node.mathboardInkMode === INK_MODE_FIXED ? node.stroke : null
  const ink = options.ink || fixedInk || node.matrixBoardInk || DEFAULT_INK
  const fontSize = spec.fontSize

  const texts = spec.cells.map(row => row.map(text => new Text(displayMatrixText(text), {
    fontSize,
    fontFamily: MATRIX_MAIN_FAMILY,
    styles: mathItalicStyles(text),
    fill: ink,
    originX: 'center',
    originY: 'center',
  })))
  const cells = texts.map((row, r) => row.map((text, c) => options.cellFormulas?.[r]?.[c] || (text.text ? text : null)))
  const widths = cells.map(row => row.map(cell => (cell ? cell.getScaledWidth() : 0)))
  cells.flat().forEach(cell => cell?.matrixCellFormula && cell.applyInk(ink))
  const heights = cells.map(row => row.map(cell => (cell?.matrixCellFormula ? cell.getScaledHeight() : 0)))
  const layout = computeMatrixLayout(spec, widths, heights)

  const surface = new Rect({
    left: 0, top: 0, originX: 'left', originY: 'top',
    width: layout.width, height: layout.height,
    fill: 'transparent', stroke: null, strokeWidth: 0,
  })
  surface.matrixSurface = true
  const objects = [surface]

  if (layout.border) {
    objects.push(new Path(layout.border, {
      fill: null,
      stroke: ink,
      strokeWidth: layout.strokeWidth,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      strokeUniform: true,
    }))
  }

  cells.forEach((row, r) => row.forEach((cell, c) => {
    const rect = matrixCellRect(layout, r, c)
    if (cell) {
      cell.set({ left: layout.columns[c].center, top: rect.top + rect.height / 2 })
      objects.push(cell)
      return
    }
    // Empty cells keep a faint slot so they stay discoverable and clickable.
    const slot = new Rect({
      left: layout.columns[c].center,
      top: rect.top + rect.height / 2,
      originX: 'center',
      originY: 'center',
      width: fontSize * 0.55,
      height: fontSize * 0.75,
      fill: 'transparent',
      stroke: ink,
      strokeWidth: 1,
      strokeDashArray: [3, 3],
      opacity: 0.35,
      strokeUniform: true,
    })
    slot.matrixPlaceholder = true
    objects.push(slot)
  }))

  const transform = Object.fromEntries(
    [...TRANSFORM_KEYS, 'opacity'].filter(key => node[key] !== undefined).map(key => [key, node[key]]),
  )
  return new MatrixObject(objects, {
    originX: 'left',
    originY: 'top',
    ...transform,
    matrixSpec: spec,
    matrixLayout: layout,
    matrixBoardInk: ink,
    mathboardInkMode: node.mathboardInkMode,
  })
}

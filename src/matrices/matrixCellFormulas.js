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

import { FORMULA_EM_PX } from './matrixSpec.js'

/**
 * Formulas inside matrix cells.
 *
 * A cell whose text contains LaTeX markup (a backslash, ^, _ or braces) is
 * drawn as a formula; any other cell stays plain matrix text. The cell text is
 * the formula's LaTeX, so saving, sharing and converting the matrix to a
 * formula need nothing extra.
 *
 * Drawing a formula needs the board's formula renderer, which lives in the
 * browser. The app installs it once with setMatrixCellFormulaRenderer();
 * without it (tests, stored-board tools) formula cells fall back to text.
 */

let renderFormula = null

/**
 * @param {((latex: string) => Promise<import('fabric').FabricObject>) | null} render
 *   draws one formula at its natural size, or rejects when the LaTeX is invalid
 */
export function setMatrixCellFormulaRenderer(render) {
  renderFormula = typeof render === 'function' ? render : null
}

export function isFormulaCell(text) {
  return /[\\^_{}]/.test(String(text ?? ''))
}

/**
 * Draws every formula cell of a spec.
 *
 * @returns {Promise<(import('fabric').FabricObject | null)[][]>} one entry per
 *   cell: the formula scaled to the matrix font, or null for a text cell and
 *   for a formula that could not be drawn (it then shows as text)
 */
export async function renderMatrixCellFormulas(spec) {
  const scale = spec.fontSize / FORMULA_EM_PX
  return Promise.all(spec.cells.map(row => Promise.all(row.map(async (text) => {
    if (!renderFormula || !isFormulaCell(text)) return null
    try {
      const formula = await renderFormula(text.trim())
      formula.set({ scaleX: scale, scaleY: scale, originX: 'center', originY: 'center', padding: 0 })
      formula.matrixCellFormula = true
      return formula
    } catch {
      return null
    }
  }))))
}

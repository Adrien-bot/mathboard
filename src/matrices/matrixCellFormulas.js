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

import { renderFieldFormula } from '../formulas/fieldFormulas.js'
import { FORMULA_EM_PX } from './matrixSpec.js'

/**
 * Formulas inside matrix cells: a cell whose text contains LaTeX markup (a
 * backslash, ^, _ or braces) is drawn as a formula; any other cell stays plain
 * matrix text. The cell text is the formula's LaTeX.
 */
export function isFormulaCell(text) {
  return /[\\^_{}]/.test(String(text ?? ''))
}

/**
 * Draws every formula cell of a spec, scaled to the matrix font (same scale as
 * the matrix-to-formula conversion).
 *
 * @returns {Promise<(import('fabric').FabricObject | null)[][]>} one entry per
 *   cell: the formula, or null for a text cell and for a formula that could not
 *   be drawn (it then shows as text)
 */
export function renderMatrixCellFormulas(spec) {
  const scale = spec.fontSize / FORMULA_EM_PX
  return Promise.all(spec.cells.map(row => Promise.all(row.map(text =>
    (isFormulaCell(text) ? renderFieldFormula(text, scale) : null)))))
}

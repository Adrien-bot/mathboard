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

/**
 * Formulas drawn inside the fields of other objects: matrix cells
 * (src/matrices/matrixCellFormulas.js) and graph legends
 * (src/plots/plotLegend.js). The field keeps the LaTeX as text, so saving,
 * sharing and undo need nothing extra; only the drawing uses MathJax.
 *
 * Drawing needs the board's formula renderer, which lives in the browser.
 * createMathBoardServices() installs it once; without it (unit tests,
 * stored-board tools) fields fall back to showing their text.
 */

let renderFormula = null

/**
 * @param {((latex: string) => Promise<import('./FormulaObject.js').FormulaObject>) | null} render
 *   draws one formula at its natural size, or rejects when the LaTeX is invalid
 */
export function setFieldFormulaRenderer(render) {
  renderFormula = typeof render === 'function' ? render : null
}

/**
 * Draws `latex` for a field, at `scale` times its natural size, centred on its
 * position. Resolves to null when no renderer is installed or the LaTeX is
 * invalid, so the caller can show the text instead.
 */
export async function renderFieldFormula(latex, scale = 1) {
  if (!renderFormula) return null
  try {
    const formula = await renderFormula(latex.trim())
    formula.set({ scaleX: scale, scaleY: scale, originX: 'center', originY: 'center', padding: 0 })
    formula.fieldFormula = true
    return formula
  } catch {
    return null
  }
}

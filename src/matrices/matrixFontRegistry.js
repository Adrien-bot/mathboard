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

/** Font names and an optional loader shared by the matrix builder (no DOM imports). */
export const MATRIX_MAIN_FONT = 'MathBoard Matrix Main'
export const MATRIX_MATH_FONT = 'MathBoard Matrix Math'
export const MATRIX_MAIN_FAMILY = `"${MATRIX_MAIN_FONT}", "Latin Modern Roman", "Times New Roman", serif`
export const MATRIX_MATH_FAMILY = `"${MATRIX_MATH_FONT}", "Latin Modern Math", "Times New Roman", serif`

let loader = null

export function setMatrixFontLoader(load) {
  loader = typeof load === 'function' ? load : null
}

/** Resolves once matrix fonts are usable (immediately where no loader is installed). */
export async function whenMatrixFontsReady() {
  if (!loader) return
  try { await loader() } catch { /* Fall back to the serif stack. */ }
}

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
 * Pure matrix geometry. Coordinates are local to the matrix with (0, 0) at
 * its top-left corner. Text widths are measured by the caller so this module
 * stays free of Fabric and the DOM.
 */

export const MATRIX_FONT_FAMILY = 'Arial'

/**
 * @param {{ rows: number, cols: number, border: string, fontSize: number }} spec
 * @param {number[][]} textWidths measured width of each cell's text
 */
export function computeMatrixLayout(spec, textWidths) {
  const f = spec.fontSize
  const padX = 0.45 * f
  const rowHeight = 1.5 * f
  const minContent = 0.9 * f
  const bracketed = ['parens', 'brackets', 'bars'].includes(spec.border)
  const gutter = bracketed ? 0.5 * f : 0
  const strokeWidth = Math.max(1, Math.round((f / 16) * 10) / 10)

  const columns = []
  let x = gutter
  for (let col = 0; col < spec.cols; col += 1) {
    let content = minContent
    for (let row = 0; row < spec.rows; row += 1) {
      const width = textWidths?.[row]?.[col]
      if (Number.isFinite(width) && width > content) content = width
    }
    const width = content + 2 * padX
    columns.push({ x, width })
    x += width
  }
  const rows = Array.from({ length: spec.rows }, (_, row) => ({ y: row * rowHeight, height: rowHeight }))
  const width = x + gutter
  const height = spec.rows * rowHeight

  return { width, height, gutter, strokeWidth, columns, rows, border: matrixBorderPath(spec.border, { width, height, gutter, strokeWidth, columns, rows }) }
}

function n(value) {
  return Math.round(value * 100) / 100
}

/** SVG path data for the border, or null when the matrix has none. */
export function matrixBorderPath(border, { width: w, height: h, gutter: g, strokeWidth: s, columns, rows }) {
  const inset = s / 2
  switch (border) {
    case 'parens':
      return [
        `M ${n(g * 0.8)} ${n(inset)} Q ${n(g * 0.05)} ${n(h / 2)} ${n(g * 0.8)} ${n(h - inset)}`,
        `M ${n(w - g * 0.8)} ${n(inset)} Q ${n(w - g * 0.05)} ${n(h / 2)} ${n(w - g * 0.8)} ${n(h - inset)}`,
      ].join(' ')
    case 'brackets':
      return [
        `M ${n(g * 0.75)} ${n(inset)} L ${n(g * 0.3)} ${n(inset)} L ${n(g * 0.3)} ${n(h - inset)} L ${n(g * 0.75)} ${n(h - inset)}`,
        `M ${n(w - g * 0.75)} ${n(inset)} L ${n(w - g * 0.3)} ${n(inset)} L ${n(w - g * 0.3)} ${n(h - inset)} L ${n(w - g * 0.75)} ${n(h - inset)}`,
      ].join(' ')
    case 'bars':
      return `M ${n(g * 0.5)} 0 L ${n(g * 0.5)} ${n(h)} M ${n(w - g * 0.5)} 0 L ${n(w - g * 0.5)} ${n(h)}`
    case 'box':
    case 'grid': {
      const parts = [`M ${n(inset)} ${n(inset)} L ${n(w - inset)} ${n(inset)} L ${n(w - inset)} ${n(h - inset)} L ${n(inset)} ${n(h - inset)} Z`]
      if (border === 'grid') {
        columns.slice(1).forEach(({ x }) => parts.push(`M ${n(x)} ${n(inset)} L ${n(x)} ${n(h - inset)}`))
        rows.slice(1).forEach(({ y }) => parts.push(`M ${n(inset)} ${n(y)} L ${n(w - inset)} ${n(y)}`))
      }
      return parts.join(' ')
    }
    default:
      return null
  }
}

/** Cell under a local point, or null over the border gutter or outside. */
export function matrixCellAtLocalPoint(layout, point) {
  if (!layout || !point) return null
  const col = layout.columns.findIndex(({ x, width }) => point.x >= x && point.x <= x + width)
  const row = layout.rows.findIndex(({ y, height }) => point.y >= y && point.y <= y + height)
  if (col < 0 || row < 0) return null
  return { row, col }
}

/** Local rectangle of one cell. */
export function matrixCellRect(layout, row, col) {
  const column = layout?.columns?.[col]
  const line = layout?.rows?.[row]
  if (!column || !line) return null
  return { left: column.x, top: line.y, width: column.width, height: line.height }
}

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

/**
 * @param {{ rows: number, cols: number, border: string, fontSize: number }} spec
 * @param {number[][]} textWidths measured width of each cell's content
 * @param {number[][]} [contentHeights] measured height of each cell's content;
 *   a cell taller than a line of text (a fraction, a sum) makes its row taller
 */
export function computeMatrixLayout(spec, textWidths, contentHeights = null) {
  const f = spec.fontSize
  const bracketed = ['parens', 'brackets', 'bars'].includes(spec.border)
  // Proportions follow the MathJax rendering of the converted formula: about
  // 1em between columns, 1.35em between rows, delimiters close to the entries.
  const innerPad = 0.5 * f
  const outerPad = bracketed ? 0.3 * f : innerPad
  const rowHeight = 1.35 * f
  const minContent = 0.6 * f
  const gutter = bracketed ? 0.35 * f : 0
  const strokeWidth = Math.max(1, Math.round(0.06 * f * 10) / 10)

  const columns = []
  let x = gutter
  for (let col = 0; col < spec.cols; col += 1) {
    let content = minContent
    for (let row = 0; row < spec.rows; row += 1) {
      const width = textWidths?.[row]?.[col]
      if (Number.isFinite(width) && width > content) content = width
    }
    const left = col === 0 ? outerPad : innerPad
    const right = col === spec.cols - 1 ? outerPad : innerPad
    columns.push({ x, width: left + content + right, center: x + left + content / 2 })
    x += left + content + right
  }
  const rows = []
  let y = 0
  for (let row = 0; row < spec.rows; row += 1) {
    let height = rowHeight
    for (let col = 0; col < spec.cols; col += 1) {
      const content = contentHeights?.[row]?.[col]
      // Same 0.35em breathing room a line of text has inside its row.
      if (Number.isFinite(content) && content + 0.35 * f > height) height = content + 0.35 * f
    }
    rows.push({ y, height })
    y += height
  }
  const width = x + gutter
  const height = y

  return { width, height, gutter, strokeWidth, columns, rows, border: matrixBorderPath(spec.border, { width, height, gutter, strokeWidth, columns, rows }) }
}

function n(value) {
  return Math.round(value * 100) / 100
}

/** SVG path data for the border, or null when the matrix has none. */
export function matrixBorderPath(border, { width: w, height: h, gutter: g, strokeWidth: s, columns, rows }) {
  const inset = s / 2
  const v = Math.max(inset, h * 0.04)
  switch (border) {
    case 'parens':
      return [
        `M ${n(g * 0.95)} ${n(v)} Q ${n(g * 0.05)} ${n(h / 2)} ${n(g * 0.95)} ${n(h - v)}`,
        `M ${n(w - g * 0.95)} ${n(v)} Q ${n(w - g * 0.05)} ${n(h / 2)} ${n(w - g * 0.95)} ${n(h - v)}`,
      ].join(' ')
    case 'brackets':
      return [
        `M ${n(g * 0.95)} ${n(v)} L ${n(g * 0.35)} ${n(v)} L ${n(g * 0.35)} ${n(h - v)} L ${n(g * 0.95)} ${n(h - v)}`,
        `M ${n(w - g * 0.95)} ${n(v)} L ${n(w - g * 0.35)} ${n(v)} L ${n(w - g * 0.35)} ${n(h - v)} L ${n(w - g * 0.95)} ${n(h - v)}`,
      ].join(' ')
    case 'bars':
      return `M ${n(g * 0.6)} ${n(v)} L ${n(g * 0.6)} ${n(h - v)} M ${n(w - g * 0.6)} ${n(v)} L ${n(w - g * 0.6)} ${n(h - v)}`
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

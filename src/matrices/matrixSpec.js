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
 * Semantic matrix/table spec. Cells hold the text the user typed (LaTeX
 * fragments are allowed and pass through to the formula conversion).
 */

export const MATRIX_KEYS = ['rows', 'cols', 'cells', 'border', 'fontSize']

/** Bracket styles follow LaTeX matrix environments; box/grid use straight edges. */
export const MATRIX_BORDERS = Object.freeze(['parens', 'brackets', 'bars', 'box', 'grid', 'none'])

export const MATRIX_BORDER_LABELS = Object.freeze({
  parens: 'Parentheses',
  brackets: 'Brackets',
  bars: 'Bars',
  box: 'Box',
  grid: 'Grid',
  none: 'No border',
})

export const MATRIX_LIMITS = Object.freeze({
  maxRows: 20,
  maxCols: 20,
  maxCellLength: 256,
  minFontSize: 8,
  maxFontSize: 160,
})

/**
 * Matrix font size that matches a formula at scale 1. Formulas render at
 * 20px per em, but the MathJax NewCM glyphs come out about 12% larger than
 * the KaTeX faces matrices use, so the conversion divides by 22.5.
 */
export const FORMULA_EM_PX = 22.5
export const DEFAULT_MATRIX_FONT_SIZE = 24

export const DEFAULT_MATRIX = Object.freeze({
  type: 'matrix',
  rows: 2,
  cols: 2,
  cells: [['', ''], ['', '']],
  border: 'brackets',
  fontSize: DEFAULT_MATRIX_FONT_SIZE,
})

export class MatrixSpecError extends Error {
  constructor(message) {
    super(message)
    this.name = 'MatrixSpecError'
    this.code = 'invalid_matrix'
  }
}

function fail(message) {
  throw new MatrixSpecError(message)
}

export function validateMatrixSpec(spec) {
  if (!spec || typeof spec !== 'object') fail('Matrix spec must be an object.')
  const { rows, cols, cells } = spec
  if (!Number.isInteger(rows) || rows < 1 || rows > MATRIX_LIMITS.maxRows) {
    fail(`Matrix rows must be an integer between 1 and ${MATRIX_LIMITS.maxRows}.`)
  }
  if (!Number.isInteger(cols) || cols < 1 || cols > MATRIX_LIMITS.maxCols) {
    fail(`Matrix columns must be an integer between 1 and ${MATRIX_LIMITS.maxCols}.`)
  }
  if (!Array.isArray(cells) || cells.length !== rows) fail('Matrix cells must have one array per row.')
  for (const row of cells) {
    if (!Array.isArray(row) || row.length !== cols) fail('Matrix cells must have one entry per column.')
    for (const cell of row) {
      if (typeof cell !== 'string') fail('Matrix cells must be strings.')
      if (cell.length > MATRIX_LIMITS.maxCellLength) fail('Matrix cell text is too long.')
    }
  }
  if (spec.border !== undefined && !MATRIX_BORDERS.includes(spec.border)) fail('Unsupported matrix border.')
  if (spec.fontSize !== undefined && (!Number.isFinite(spec.fontSize)
    || spec.fontSize < MATRIX_LIMITS.minFontSize || spec.fontSize > MATRIX_LIMITS.maxFontSize)) {
    fail('Matrix font size is out of range.')
  }
  return spec
}

/** Normalized, detached copy of the semantic matrix keys. */
export function matrixSemanticProps(spec) {
  return {
    rows: spec.rows,
    cols: spec.cols,
    cells: spec.cells.map(row => row.slice()),
    border: spec.border ?? DEFAULT_MATRIX.border,
    fontSize: spec.fontSize ?? DEFAULT_MATRIX_FONT_SIZE,
  }
}

export function emptyMatrixCells(rows, cols) {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''))
}

export function createMatrixSpec({ rows = 2, cols = 2, border = DEFAULT_MATRIX.border, fontSize } = {}) {
  return validateMatrixSpec({
    rows, cols, cells: emptyMatrixCells(rows, cols), border,
    fontSize: fontSize ?? DEFAULT_MATRIX_FONT_SIZE,
  })
}

function clampIndex(index, length) {
  if (!Number.isInteger(index)) return length
  return Math.min(Math.max(index, 0), length)
}

/** Returns a new spec with an empty row inserted before `index` (default: at the end). */
export function insertMatrixRow(spec, index = spec.rows) {
  if (spec.rows >= MATRIX_LIMITS.maxRows) return null
  const props = matrixSemanticProps(spec)
  props.cells.splice(clampIndex(index, props.rows), 0, Array.from({ length: props.cols }, () => ''))
  props.rows += 1
  return props
}

export function removeMatrixRow(spec, index = spec.rows - 1) {
  if (spec.rows <= 1) return null
  const props = matrixSemanticProps(spec)
  props.cells.splice(Math.min(clampIndex(index, props.rows), props.rows - 1), 1)
  props.rows -= 1
  return props
}

export function insertMatrixColumn(spec, index = spec.cols) {
  if (spec.cols >= MATRIX_LIMITS.maxCols) return null
  const props = matrixSemanticProps(spec)
  const at = clampIndex(index, props.cols)
  props.cells.forEach(row => row.splice(at, 0, ''))
  props.cols += 1
  return props
}

export function removeMatrixColumn(spec, index = spec.cols - 1) {
  if (spec.cols <= 1) return null
  const props = matrixSemanticProps(spec)
  const at = Math.min(clampIndex(index, props.cols), props.cols - 1)
  props.cells.forEach(row => row.splice(at, 1))
  props.cols -= 1
  return props
}

export function setMatrixCell(spec, row, col, text) {
  if (!Number.isInteger(row) || !Number.isInteger(col)
    || row < 0 || col < 0 || row >= spec.rows || col >= spec.cols) return null
  const props = matrixSemanticProps(spec)
  props.cells[row][col] = String(text ?? '').slice(0, MATRIX_LIMITS.maxCellLength)
  return props
}

export function nextMatrixBorder(border) {
  const index = MATRIX_BORDERS.indexOf(border)
  return MATRIX_BORDERS[(index + 1) % MATRIX_BORDERS.length]
}

const ENVIRONMENTS = Object.freeze({
  parens: 'pmatrix',
  brackets: 'bmatrix',
  bars: 'vmatrix',
  none: 'matrix',
})

/**
 * Cells are LaTeX fragments. Only the characters that would break the
 * surrounding environment (column and row separators, comments) are escaped.
 */
export function matrixCellToLatex(text) {
  return String(text ?? '')
    .trim()
    .replace(/\\\\/g, ' ')
    .replace(/(?<!\\)([&%#])/g, '\\$1')
    .replace(/\s+/g, ' ')
}

/** LaTeX source for the formula conversion. */
export function matrixToLatex(spec) {
  const props = matrixSemanticProps(spec)
  const body = props.cells.map(row => row.map(matrixCellToLatex).join(' & '))
  const environment = ENVIRONMENTS[props.border]
  if (environment) {
    return `\\begin{${environment}} ${body.join(' \\\\ ')} \\end{${environment}}`
  }
  if (props.border === 'box') {
    return `\\begin{array}{|${'c'.repeat(props.cols)}|} \\hline ${body.join(' \\\\ ')} \\\\ \\hline \\end{array}`
  }
  const columns = `|${Array.from({ length: props.cols }, () => 'c').join('|')}|`
  return `\\begin{array}{${columns}} \\hline ${body.map(row => `${row} \\\\ \\hline`).join(' ')} \\end{array}`
}

/**
 * Cell reached from (row, col) by keyboard navigation, or null at the edge.
 * `next`/`prev` walk in reading order; `down`/`up` stay in the column.
 */
export function nextMatrixCell(spec, row, col, direction) {
  const index = row * spec.cols + col
  const total = spec.rows * spec.cols
  let target
  switch (direction) {
    case 'next': target = index + 1; break
    case 'prev': target = index - 1; break
    case 'down': target = row + 1 < spec.rows ? index + spec.cols : -1; break
    case 'up': target = row > 0 ? index - spec.cols : -1; break
    default: return null
  }
  if (target < 0 || target >= total) return null
  return { row: Math.floor(target / spec.cols), col: target % spec.cols }
}

/**
 * Row/column edit relative to the selected cell. Without a cell, rows and
 * columns are added or removed at the end. Returns the new spec and the cell
 * that should stay selected, or null when the edit is not possible.
 */
export function applyMatrixStructureEdit(spec, action, cell = null) {
  const at = cell && cell.row < spec.rows && cell.col < spec.cols ? cell : null
  let props
  let next = null
  switch (action) {
    case 'add-row':
      props = insertMatrixRow(spec, at ? at.row + 1 : spec.rows)
      if (at) next = { row: at.row + 1, col: at.col }
      break
    case 'remove-row':
      props = removeMatrixRow(spec, at ? at.row : spec.rows - 1)
      if (at) next = { row: Math.min(at.row, spec.rows - 2), col: at.col }
      break
    case 'add-column':
      props = insertMatrixColumn(spec, at ? at.col + 1 : spec.cols)
      if (at) next = { row: at.row, col: at.col + 1 }
      break
    case 'remove-column':
      props = removeMatrixColumn(spec, at ? at.col : spec.cols - 1)
      if (at) next = { row: at.row, col: Math.min(at.col, spec.cols - 2) }
      break
    default:
      return null
  }
  return props ? { props, cell: next } : null
}

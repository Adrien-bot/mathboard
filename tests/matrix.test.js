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

import test from 'node:test'
import assert from 'node:assert/strict'
import { Path } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { makeControllerCanvas } from './helpers/controller-canvas.js'
import {
  DEFAULT_MATRIX,
  applyMatrixStructureEdit,
  createMatrixSpec,
  insertMatrixColumn,
  insertMatrixRow,
  matrixCellToLatex,
  matrixToLatex,
  nextMatrixBorder,
  nextMatrixCell,
  removeMatrixColumn,
  removeMatrixRow,
  setMatrixCell,
  validateMatrixSpec,
} from '../src/matrices/matrixSpec.js'
import { computeMatrixLayout, matrixCellAtLocalPoint } from '../src/matrices/matrixLayout.js'
import { MatrixObject, buildMatrixObject, mathItalicStyles } from '../src/matrices/MatrixObject.js'
import { BoardKindRegistry } from '../src/board/BoardKindRegistry.js'
import { readSemanticBoardObject } from '../src/board/objects/serialize.js'
import { materializeBoardObject } from '../src/board/objects/materialize.js'
import { validateCreateSpec, validateObjectPatch } from '../src/board/objects/validateCreateSpec.js'
import { boardDocumentVersionForObjects, validateBoardDocument } from '../src/board/persistence/schema.js'
import { stampDocumentFromObjects } from '../src/stamps/serialize.js'
import { validateStampDocument } from '../src/stamps/schema.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { BoardCommandApi } from '../src/board/BoardCommandApi.js'
import { selectionActions, panelSize, selectionMeta } from '../src/config/selectionActions.js'

installFabricDomStub()

const spec = (overrides = {}) => ({ type: 'matrix', ...createMatrixSpec(), ...overrides })

test('matrix spec validation enforces shape, limits and border names', () => {
  assert.doesNotThrow(() => validateMatrixSpec(DEFAULT_MATRIX))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, rows: 3 }))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, rows: 0, cells: [] }))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, rows: 1.5 }))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, cells: [['', 1], ['', '']] }))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, border: 'stars' }))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, fontSize: 2 }))
  assert.throws(() => validateMatrixSpec({ ...DEFAULT_MATRIX, cells: [['x'.repeat(257), ''], ['', '']] }))
  assert.throws(() => createMatrixSpec({ rows: 21 }))
})

test('row and column edits return detached specs and respect limits', () => {
  const base = setMatrixCell(createMatrixSpec(), 0, 1, 'b')
  const withRow = insertMatrixRow(base)
  assert.deepEqual(withRow.cells, [['', 'b'], ['', ''], ['', '']])
  assert.equal(withRow.rows, 3)
  assert.deepEqual(base.cells, [['', 'b'], ['', '']])
  const withCol = insertMatrixColumn(base, 1)
  assert.deepEqual(withCol.cells, [['', '', 'b'], ['', '', '']])
  assert.deepEqual(removeMatrixColumn(base).cells, [[''], ['']])
  assert.deepEqual(removeMatrixRow(base).cells, [['', 'b']])
  assert.equal(removeMatrixRow(removeMatrixRow(base)), null)
  assert.equal(removeMatrixColumn(removeMatrixColumn(base)), null)
  assert.equal(insertMatrixRow(createMatrixSpec({ rows: 20 })), null)
  assert.equal(setMatrixCell(base, 2, 0, 'x'), null)
  for (const next of [withRow, withCol]) assert.doesNotThrow(() => validateMatrixSpec(next))
})

test('row and column edits follow the selected cell, or the end without one', () => {
  const base = { rows: 3, cols: 3, cells: [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']], border: 'brackets', fontSize: 24 }
  let result = applyMatrixStructureEdit(base, 'remove-row', { row: 0, col: 1 })
  assert.deepEqual(result.props.cells, [['d', 'e', 'f'], ['g', 'h', 'i']])
  assert.deepEqual(result.cell, { row: 0, col: 1 })
  result = applyMatrixStructureEdit(base, 'remove-column', { row: 2, col: 2 })
  assert.deepEqual(result.props.cells, [['a', 'b'], ['d', 'e'], ['g', 'h']])
  assert.deepEqual(result.cell, { row: 2, col: 1 })
  result = applyMatrixStructureEdit(base, 'remove-row', null)
  assert.deepEqual(result.props.cells, [['a', 'b', 'c'], ['d', 'e', 'f']])
  assert.equal(result.cell, null)
  result = applyMatrixStructureEdit(base, 'add-row', { row: 0, col: 2 })
  assert.deepEqual(result.props.cells[1], ['', '', ''])
  assert.deepEqual(result.cell, { row: 1, col: 2 })
  result = applyMatrixStructureEdit(base, 'add-column', { row: 1, col: 0 })
  assert.deepEqual(result.props.cells[1], ['d', '', 'e', 'f'])
  assert.deepEqual(applyMatrixStructureEdit(base, 'add-column').props.cells[0], ['a', 'b', 'c', ''])
  // A stale cell outside the matrix falls back to the end.
  assert.deepEqual(applyMatrixStructureEdit(base, 'remove-row', { row: 5, col: 0 }).props.cells.at(-1), ['d', 'e', 'f'])
  assert.equal(applyMatrixStructureEdit({ ...base, rows: 1, cells: [['a', 'b', 'c']] }, 'remove-row', { row: 0, col: 0 }), null)
})

test('letters are set in math italic, digits upright', () => {
  assert.deepEqual(Object.keys(mathItalicStyles('2x+y')[0]), ['1', '3'])
  assert.equal(mathItalicStyles('42').hasOwnProperty(0), false)
})

test('borders cycle through every style', () => {
  const seen = new Set()
  let border = 'parens'
  for (let i = 0; i < 6; i += 1) { seen.add(border); border = nextMatrixBorder(border) }
  assert.deepEqual([...seen].sort(), ['bars', 'box', 'brackets', 'grid', 'none', 'parens'])
  assert.equal(border, 'parens')
})

test('keyboard navigation walks cells in reading order and stops at edges', () => {
  const s = createMatrixSpec({ rows: 2, cols: 3 })
  assert.deepEqual(nextMatrixCell(s, 0, 2, 'next'), { row: 1, col: 0 })
  assert.deepEqual(nextMatrixCell(s, 1, 0, 'prev'), { row: 0, col: 2 })
  assert.deepEqual(nextMatrixCell(s, 0, 1, 'down'), { row: 1, col: 1 })
  assert.equal(nextMatrixCell(s, 1, 1, 'down'), null)
  assert.equal(nextMatrixCell(s, 0, 1, 'up'), null)
  assert.equal(nextMatrixCell(s, 1, 2, 'next'), null)
  assert.equal(nextMatrixCell(s, 0, 0, 'prev'), null)
})

test('LaTeX conversion uses matrix environments or bordered arrays', () => {
  const cells = [['1', 'x^2'], ['a & b', '']]
  const s = (border) => ({ rows: 2, cols: 2, cells, border })
  assert.equal(matrixToLatex(s('parens')), '\\begin{pmatrix} 1 & x^2 \\\\ a \\& b &  \\end{pmatrix}')
  assert.match(matrixToLatex(s('brackets')), /^\\begin\{bmatrix\}/)
  assert.match(matrixToLatex(s('bars')), /^\\begin\{vmatrix\}/)
  assert.match(matrixToLatex(s('none')), /^\\begin\{matrix\}/)
  assert.equal(matrixToLatex(s('box')), '\\begin{array}{|cc|} \\hline 1 & x^2 \\\\ a \\& b &  \\\\ \\hline \\end{array}')
  assert.equal(matrixToLatex(s('grid')), '\\begin{array}{|c|c|} \\hline 1 & x^2 \\\\ \\hline a \\& b &  \\\\ \\hline \\end{array}')
  assert.equal(matrixCellToLatex('50% \\& #1 \\\\ x'), '50\\% \\& \\#1 x')
})

test('layout sizes columns to the widest cell and maps points to cells', () => {
  const layout = computeMatrixLayout({ rows: 2, cols: 2, border: 'brackets', fontSize: 20 }, [[100, 0], [0, 5]])
  assert.equal(layout.gutter, 7)
  assert.equal(layout.columns[0].width, 6 + 100 + 10)
  assert.equal(layout.columns[0].center, 7 + 6 + 50)
  assert.equal(layout.columns[1].width, 10 + 12 + 6)
  assert.equal(layout.width, 7 + 116 + 28 + 7)
  assert.equal(layout.height, 54)
  assert.deepEqual(matrixCellAtLocalPoint(layout, { x: 140, y: 45 }), { row: 1, col: 1 })
  assert.equal(matrixCellAtLocalPoint(layout, { x: 3, y: 10 }), null)
  assert.ok(layout.border.startsWith('M'))
  assert.equal(computeMatrixLayout({ rows: 1, cols: 1, border: 'none', fontSize: 20 }, [[0]]).border, null)
  const grid = computeMatrixLayout({ rows: 2, cols: 2, border: 'grid', fontSize: 20 }, [[0, 0], [0, 0]])
  assert.equal(grid.gutter, 0)
  assert.equal((grid.border.match(/M /g) || []).length, 3)
})

test('MatrixObject is a semantic matrix, round-trips through serialize/materialize, and finds cells', async () => {
  const policy = new BoardKindRegistry()
  const object = buildMatrixObject(spec({ cells: [['1', '2'], ['3', '4']], left: 50, top: 60 }))
  assert.ok(object instanceof MatrixObject)
  assert.equal(policy.kindOf(object), 'matrix')
  assert.equal(policy.isBoardGroup(object), false)
  assert.equal(policy.capabilitiesOf(object).edit, true)
  const node = readSemanticBoardObject(object, { includeId: false })
  assert.equal(node.type, 'matrix')
  assert.deepEqual(node.cells, [['1', '2'], ['3', '4']])
  assert.equal(node.border, 'brackets')
  assert.equal(node.left, 50)
  const again = await materializeBoardObject(node, { buildFormula: async () => null })
  assert.ok(again instanceof MatrixObject)
  assert.deepEqual(readSemanticBoardObject(again, { includeId: false }), node)
  const layout = object.matrixLayout
  const cell = layout.columns[1]
  const row = layout.rows[1]
  const center = { x: 50 + cell.x + cell.width / 2, y: 60 + row.y + row.height / 2 }
  assert.deepEqual(object.cellAtScenePoint(center), { row: 1, col: 1 })
  const corners = object.cellSceneCorners(1, 1)
  assert.ok(Math.abs(corners[0].x - (50 + cell.x)) < 1e-6)
  assert.ok(Math.abs(corners[0].y - (60 + row.y)) < 1e-6)
})

test('applyInk repaints strokes and text but leaves the hit surface transparent', () => {
  const object = buildMatrixObject(spec({ cells: [['1', ''], ['', '']] }))
  object.applyInk('#ff0000')
  const surface = object.getObjects().find((child) => child.matrixSurface)
  assert.equal(surface.fill, 'transparent')
  const painted = object.getObjects().filter((child) => !child.matrixSurface)
  assert.ok(painted.every((child) => child.stroke === '#ff0000' || child.fill === '#ff0000'))
})

test('create and patch validators accept matrices and reject malformed ones', () => {
  assert.doesNotThrow(() => validateCreateSpec(spec()))
  assert.throws(() => validateCreateSpec(spec({ rows: 3 })))
  assert.throws(() => validateCreateSpec(spec({ bogus: true })))
  assert.doesNotThrow(() => validateObjectPatch({ border: 'grid', left: 3 }, 'matrix'))
  assert.throws(() => validateObjectPatch({ latex: 'x' }, 'matrix'))
})

test('documents and stamps with a matrix use version 3', () => {
  const matrix = { id: 'mbobj_m', ...spec() }
  assert.equal(boardDocumentVersionForObjects([{ type: 'rect' }]), 1)
  assert.equal(boardDocumentVersionForObjects([{ type: 'plot' }]), 2)
  assert.equal(boardDocumentVersionForObjects([{ type: 'plot' }, { type: 'group', objects: [matrix] }]), 3)
  const doc = { format: 'mathboard-board', version: 3, title: 't', objects: [matrix] }
  assert.doesNotThrow(() => validateBoardDocument(doc))
  assert.throws(() => validateBoardDocument({ ...doc, version: 2 }), /v3/)
  assert.throws(() => validateBoardDocument({ ...doc, objects: [{ ...matrix, border: 'x' }] }))
  const stamp = stampDocumentFromObjects([buildMatrixObject(spec())])
  assert.equal(stamp.version, 3)
  assert.doesNotThrow(() => validateStampDocument(stamp))
  assert.throws(() => validateStampDocument({ ...stamp, version: 2 }), /v3/)
})

test('selection panel offers matrix actions in two columns', () => {
  const actions = selectionActions('matrix')
  assert.equal(actions.length, 9)
  assert.deepEqual(panelSize(actions.length), { width: 4 * 2 + 44 * 2 + 4, height: 4 * 2 + 44 * 5 + 4 * 4 })
  assert.deepEqual(panelSize(3), { width: 52, height: 4 * 2 + 44 * 3 + 4 * 2 })
  const meta = selectionMeta(buildMatrixObject(spec({ border: 'grid' })))
  assert.deepEqual(meta.matrix, { border: 'grid', rows: 2, cols: 2 })
})

function setup() {
  const canvas = makeControllerCanvas()
  const history = []
  const controller = new BoardCommandApi({
    getCanvas: () => canvas,
    boardKindRegistry: new BoardKindRegistry(),
    buildFormula: async (s) => new FormulaObject([new Path('M 0 0 L 20 20')], { ...s, latex: s.latex }),
    pushHistoryCommand: (command) => history.push(command),
    isMutationStable: () => true,
  })
  return { canvas, history, controller }
}

test('controller edits a matrix as one replace command and keeps its identity', async () => {
  const { controller, canvas, history } = setup()
  const created = await controller.create({ ...spec(), left: 10, top: 20 })
  const before = canvas.getObjects()[0]
  const updated = await controller.update(created.id, { ...setMatrixCell(before.matrixSpec, 0, 0, '7'), border: 'parens' })
  assert.equal(updated.id, created.id)
  assert.equal(updated.cells[0][0], '7')
  assert.equal(updated.border, 'parens')
  assert.equal(updated.left, 10)
  assert.notEqual(canvas.getObjects()[0], before)
  assert.deepEqual(history.map((entry) => entry.type), ['add', 'replace'])
  const same = await controller.update(created.id, { border: 'parens' })
  assert.equal(same.border, 'parens')
  assert.equal(history.length, 2)
  await assert.rejects(controller.update(created.id, { rows: 3 }), (error) => error.code === 'invalid_object_patch')
})

test('controller converts a matrix into a formula in place', async () => {
  const { controller, canvas, history } = setup()
  const created = await controller.create({ ...spec({ cells: [['1', '0'], ['0', '1']] }), left: 30, top: 40 })
  const latex = matrixToLatex(canvas.getObjects()[0].matrixSpec)
  const formula = await controller.convertMatrixToFormula(created.id, latex, { select: true })
  assert.equal(formula.type, 'formula')
  assert.equal(formula.latex, '\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}')
  assert.equal(formula.id, created.id)
  assert.equal(formula.left, 30)
  assert.equal(formula.scaleX, 24 / 22.5)
  assert.equal(canvas.getObjects().length, 1)
  assert.equal(canvas.getActiveObject(), canvas.getObjects()[0])
  assert.equal(history.at(-1).type, 'replace')
  await assert.rejects(controller.convertMatrixToFormula(formula.id, latex))
})

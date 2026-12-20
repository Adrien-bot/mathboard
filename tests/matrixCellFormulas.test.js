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
import { Rect } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import {
  isFormulaCell,
  renderMatrixCellFormulas,
  setMatrixCellFormulaRenderer,
} from '../src/matrices/matrixCellFormulas.js'
import { MatrixObject, buildMatrixObject } from '../src/matrices/MatrixObject.js'
import { createMatrixSpec, matrixToLatex } from '../src/matrices/matrixSpec.js'
import { materializeBoardObject } from '../src/board/objects/materialize.js'
import { readSemanticBoardObject } from '../src/board/objects/serialize.js'

installFabricDomStub()

/** Stand-in for MathJax: a formula is a box 40 wide and 50 tall, or fails on "\bad". */
async function fakeRender(latex) {
  if (latex.includes('\\bad')) throw new Error('Invalid TeX')
  return new FormulaObject([new Rect({ width: 40, height: 50, fill: '#000000' })], { latex })
}

const spec = (cells) => ({ type: 'matrix', ...createMatrixSpec({ rows: 1, cols: 2 }), cells })

test.afterEach(() => setMatrixCellFormulaRenderer(null))

test('a cell with LaTeX markup is a formula cell; plain text is not', () => {
  for (const text of ['x^2', 'a_1', '\\frac{1}{2}', '{x}']) assert.equal(isFormulaCell(text), true, text)
  for (const text of ['', '12', 'a + b', '-3']) assert.equal(isFormulaCell(text), false, text)
})

test('formula cells are drawn by the installed renderer, scaled to the matrix font', async () => {
  setMatrixCellFormulaRenderer(fakeRender)
  const [[plain, formula]] = await renderMatrixCellFormulas(spec([['12', '\\frac{1}{2}']]))
  assert.equal(plain, null)
  assert.ok(formula instanceof FormulaObject)
  assert.equal(formula.latex, '\\frac{1}{2}')
  assert.ok(Math.abs(formula.scaleX - 24 / 22.5) < 1e-9)
})

test('without a renderer, or when the LaTeX is invalid, the cell falls back to text', async () => {
  assert.deepEqual(await renderMatrixCellFormulas(spec([['x^2', '1']])), [[null, null]])
  setMatrixCellFormulaRenderer(fakeRender)
  assert.deepEqual(await renderMatrixCellFormulas(spec([['\\bad', '1']])), [[null, null]])
})

test('a tall formula makes its row taller and is centred in its cell', async () => {
  setMatrixCellFormulaRenderer(fakeRender)
  const node = spec([['1', '\\frac{a}{b}']])
  const plain = buildMatrixObject(spec([['1', '2']]))
  const object = buildMatrixObject(node, { cellFormulas: await renderMatrixCellFormulas(node) })
  assert.ok(object.matrixLayout.rows[0].height > plain.matrixLayout.rows[0].height)
  const formula = object.getObjects().find((child) => child.matrixCellFormula)
  assert.ok(formula)
  assert.equal(formula.selectable, false)
})

test('a matrix with a formula cell saves its LaTeX and rebuilds it as a formula', async () => {
  setMatrixCellFormulaRenderer(fakeRender)
  const node = { ...spec([['x^2', '3']]), left: 10, top: 20 }
  const object = await materializeBoardObject(node, { buildFormula: async () => null })
  assert.ok(object instanceof MatrixObject)
  const saved = readSemanticBoardObject(object, { includeId: false })
  assert.deepEqual(saved.cells, [['x^2', '3']])
  const again = await MatrixObject.fromObject(object.toObject())
  assert.ok(again.getObjects().some((child) => child.matrixCellFormula))
  assert.equal(matrixToLatex(saved), '\\begin{bmatrix} x^2 & 3 \\end{bmatrix}')
})

test('matrix ink reaches the formulas inside its cells', async () => {
  setMatrixCellFormulaRenderer(fakeRender)
  const node = spec([['x^2', '3']])
  const object = buildMatrixObject(node, { cellFormulas: await renderMatrixCellFormulas(node) })
  object.applyInk('#ff0000')
  const formula = object.getObjects().find((child) => child.matrixCellFormula)
  assert.equal(formula.getObjects()[0].fill, '#ff0000')
})

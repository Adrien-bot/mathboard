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
import { createMatrixSpec, setMatrixCell } from '../src/matrices/matrixSpec.js'
import { BoardObjectPolicy } from '../src/board/BoardObjectPolicy.js'
import { BoardController } from '../src/board/BoardController.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { readSemanticBoardObject } from '../src/board/objects/serialize.js'
import { materializeBoardObject } from '../src/board/objects/materialize.js'
import { CREATION_INK_OPT_OUT, creationInkProps } from '../src/board/objects/creationInk.js'
import { syncObjectAutoInk } from '../src/config/colors.js'

installFabricDomStub()

function setup() {
  const canvas = makeControllerCanvas()
  const controller = new BoardController({
    getCanvas: () => canvas,
    boardObjectPolicy: new BoardObjectPolicy(),
    buildFormula: async (s) => new FormulaObject([new Path('M 0 0 L 20 20', { fill: s.fill || '#333333' })], { ...s, latex: s.latex }),
    pushHistoryCommand: () => {},
    isMutationStable: () => true,
  })
  return { canvas, controller }
}

test('new elements take the selected colour, in the field where each type keeps its ink', () => {
  assert.deepEqual(creationInkProps('formula', '#E11D48'), { fill: '#e11d48', mathboardInkMode: 'fixed' })
  assert.deepEqual(creationInkProps('text', '#e11d48'), { fill: '#e11d48', mathboardInkMode: 'fixed' })
  assert.deepEqual(creationInkProps('matrix', '#e11d48'), { stroke: '#e11d48', mathboardInkMode: 'fixed' })
  assert.deepEqual(creationInkProps('rect', '#e11d48'), { stroke: '#e11d48', mathboardInkMode: 'fixed' })
  // A type nobody listed follows the rule by default.
  assert.deepEqual(creationInkProps('some-future-type', '#e11d48'), { stroke: '#e11d48', mathboardInkMode: 'fixed' })
})

test('no selected colour keeps automatic ink, and opted-out types never take a colour', () => {
  assert.deepEqual(creationInkProps('formula', null), {})
  assert.deepEqual(creationInkProps('matrix', 'not-a-colour'), {})
  assert.deepEqual([...CREATION_INK_OPT_OUT].sort(), ['group', 'image', 'plot'])
  for (const type of CREATION_INK_OPT_OUT) assert.deepEqual(creationInkProps(type, '#e11d48'), {})
})

test('a matrix created in a colour paints in it and keeps it through save, reload, edit and theme change', async () => {
  const { canvas, controller } = setup()
  const created = await controller.create({ type: 'matrix', ...createMatrixSpec(), left: 0, top: 0, ...creationInkProps('matrix', '#e11d48') })
  assert.equal(created.mathboardInkMode, 'fixed')
  assert.equal(created.stroke, '#e11d48')
  const matrix = canvas.getObjects()[0]
  const painted = matrix.getObjects().filter((child) => !child.matrixSurface)
  assert.ok(painted.length > 0)
  for (const child of painted) {
    const paint = child.stroke && child.stroke !== 'transparent' ? child.stroke : child.fill
    assert.equal(paint, '#e11d48')
  }

  // Theme change leaves a FIXED matrix alone.
  syncObjectAutoInk(matrix, { defaultInk: '#ffffff' })
  assert.equal(matrix.matrixBoardInk, '#e11d48')

  // Save + reload (the same semantic node feeds board sync and live viewing).
  const node = readSemanticBoardObject(matrix)
  const reloaded = await materializeBoardObject(node, { buildFormula: async () => null })
  assert.equal(reloaded.matrixBoardInk, '#e11d48')
  assert.equal(reloaded.mathboardInkMode, 'fixed')

  // Editing a cell rebuilds the matrix in the same colour.
  await controller.update(created.id, setMatrixCell(matrix.matrixSpec, 0, 0, '7'))
  assert.equal(canvas.getObjects()[0].matrixBoardInk, '#e11d48')

  // Converting it to a formula keeps the colour too.
  const formula = await controller.convertMatrixToFormula(created.id, '\\begin{bmatrix} 7 \\end{bmatrix}')
  assert.equal(formula.mathboardInkMode, 'fixed')
  assert.equal(canvas.getObjects()[0].fill, '#e11d48')
})

test('a matrix created without a colour stays automatic and stores no stroke', async () => {
  const { canvas, controller } = setup()
  const created = await controller.create({ type: 'matrix', ...createMatrixSpec(), left: 0, top: 0, ...creationInkProps('matrix', null) })
  assert.notEqual(created.mathboardInkMode, 'fixed')
  const matrix = canvas.getObjects()[0]
  syncObjectAutoInk(matrix, { defaultInk: '#ffffff' })
  assert.equal(matrix.matrixBoardInk, '#ffffff')
})

test('a formula created in a colour is FIXED in that colour', async () => {
  const { canvas, controller } = setup()
  const created = await controller.create({ type: 'formula', latex: 'x^2', left: 0, top: 0, ...creationInkProps('formula', '#2563eb') })
  assert.equal(created.mathboardInkMode, 'fixed')
  assert.equal(canvas.getObjects()[0].fill, '#2563eb')
})

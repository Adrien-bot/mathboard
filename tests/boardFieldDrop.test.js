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
import { BoardKindRegistry } from '../src/board/BoardKindRegistry.js'
import { BoardCommandApi } from '../src/board/BoardCommandApi.js'
import { BoardFieldDropEditor } from '../src/board/interactions/BoardFieldDropEditor.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { DEFAULT_PLOT } from '../src/plots/plotSpec.js'

installFabricDomStub()

function setup() {
  const canvas = makeControllerCanvas()
  const history = []
  const kindRegistry = new BoardKindRegistry()
  const api = new BoardCommandApi({
    getCanvas: () => canvas,
    boardKindRegistry: kindRegistry,
    buildFormula: async (s) => new FormulaObject([new Path('M 0 0 L 20 20')], { ...s, latex: s.latex }),
    pushHistoryCommand: (command) => history.push(command),
    isMutationStable: () => true,
  })
  const editor = new BoardFieldDropEditor({ getCanvas: () => canvas, kindRegistry, getCommandApi: () => api })
  const objectOf = (node) => findObject(canvas, api, node.id)
  return { canvas, history, api, editor, objectOf }
}

function findObject(canvas, api, id) {
  return canvas.getObjects().find((object) => api._read(object).id === id)
}

function cellCentre(matrix, row, col) {
  const [a, , c] = matrix.cellSceneCorners(row, col)
  return { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }
}

test('a formula dropped on a matrix cell becomes that cell, in one undo step', async () => {
  const { canvas, history, api, editor, objectOf } = setup()
  const matrixNode = await api.create({ type: 'matrix', rows: 2, cols: 2, cells: [['1', '2'], ['3', '4']], left: 0, top: 0 })
  const formulaNode = await api.create({ type: 'formula', latex: '\\frac{1}{2}', left: 400, top: 400 })
  const matrix = objectOf(matrixNode)
  const field = editor.findField(objectOf(formulaNode), cellCentre(matrix, 1, 0))
  assert.deepEqual(field.patch, { cells: [['1', '2'], ['\\frac{1}{2}', '4']] })
  history.length = 0
  await editor.attach(field)
  assert.equal(history.length, 1)
  assert.equal(history[0].type, 'replace-many')
  const nodes = api.getObjects()
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].type, 'matrix')
  assert.deepEqual(nodes[0].cells, [['1', '2'], ['\\frac{1}{2}', '4']])
  assert.equal(nodes[0].left, 0)
  assert.equal(canvas.getObjects().length, 1)
})

test('a text dropped on a graph becomes its legend; a formula is wrapped in dollar signs', async () => {
  const { api, editor, objectOf } = setup()
  await api.create({ ...DEFAULT_PLOT, left: 0, top: 0 })
  const textNode = await api.create({ type: 'text', text: 'Price in $', left: 600, top: 600 })
  const formulaNode = await api.create({ type: 'formula', latex: 'y = x^2', left: 700, top: 700 })
  const centre = { x: 240, y: 160 }
  assert.deepEqual(editor.findField(objectOf(textNode), centre).patch, { legend: 'Price in \\$' })
  const field = editor.findField(objectOf(formulaNode), centre)
  assert.deepEqual(field.patch, { legend: '$y = x^2$' })
  await editor.attach(field)
  const nodes = api.getObjects()
  assert.equal(nodes.filter((node) => node.type === 'plot').length, 1)
  assert.equal(nodes.find((node) => node.type === 'plot').legend, '$y = x^2$')
  assert.equal(nodes.some((node) => node.type === 'formula'), false)
})

test('dropping away from any field, or dropping a shape, changes nothing', async () => {
  const { api, editor, objectOf } = setup()
  const matrixNode = await api.create({ type: 'matrix', rows: 1, cols: 1, cells: [['1']], left: 0, top: 0 })
  const formulaNode = await api.create({ type: 'formula', latex: 'x', left: 400, top: 400 })
  const rectNode = await api.create({ type: 'rect', width: 10, height: 10, left: 500, top: 500 })
  assert.equal(editor.findField(objectOf(formulaNode), { x: 900, y: 900 }), null)
  assert.equal(editor.findField(objectOf(rectNode), cellCentre(objectOf(matrixNode), 0, 0)), null)
})

test('dragging over a cell highlights it; leaving clears the highlight', async () => {
  const { api, editor, objectOf } = setup()
  const matrixNode = await api.create({ type: 'matrix', rows: 1, cols: 2, cells: [['1', '2']], left: 0, top: 0 })
  const formulaNode = await api.create({ type: 'formula', latex: 'x', left: 400, top: 400 })
  const matrix = objectOf(matrixNode)
  const formula = objectOf(formulaNode)
  assert.equal(editor.showHint(formula, cellCentre(matrix, 0, 1)), true)
  assert.equal(editor.showHint(formula, cellCentre(matrix, 0, 1)), false, 'same cell: no new render')
  assert.deepEqual(editor._hint, matrix.cellSceneCorners(0, 1).map(({ x, y }) => ({ x, y })))
  assert.equal(editor.showHint(formula, { x: 900, y: 900 }), true)
  assert.equal(editor._hint, null)
  editor.showHint(formula, cellCentre(matrix, 0, 0))
  assert.equal(editor.clearHint(), true)
  assert.equal(editor.clearHint(), false)
})

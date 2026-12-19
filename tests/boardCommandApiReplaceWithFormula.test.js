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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { Path, Rect, ActiveSelection } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { makeControllerCanvas } from './helpers/controller-canvas.js'
import { BoardKindRegistry } from '../src/board/BoardKindRegistry.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { BoardHistory } from '../src/history/BoardHistory.js'
import { ensureMathBoardObjectId, getMathBoardObjectId } from '../src/board/ids.js'
import { BoardCommandApi, BOARD_COMMAND_API_ERROR_CODES as C } from '../src/board/BoardCommandApi.js'

installFabricDomStub()

function stroke(d) {
  const path = new Path(d, { stroke: '#111111', fill: null })
  ensureMathBoardObjectId(path)
  return path
}

function setup({ buildFormula } = {}) {
  const other = new Rect({ left: 400, top: 20, width: 30, height: 30 })
  ensureMathBoardObjectId(other)
  const a = stroke('M 10 10 Q 20 40 30 10')
  const b = stroke('M 40 10 L 60 40')
  const canvas = makeControllerCanvas([a, other, b])
  const history = new BoardHistory({ getCanvas: () => canvas, onDocumentChanged: () => {}, syncAutoInk: () => {} })
  const controller = new BoardCommandApi({
    getCanvas: () => canvas,
    boardKindRegistry: new BoardKindRegistry(),
    buildFormula: buildFormula
      ?? (async (spec) => new FormulaObject([new Path('M 0 0 L 40 20')], { ...spec, latex: spec.latex })),
    pushHistoryCommand: (command) => history.record(command),
    isMutationStable: () => true,
  })
  return { canvas, history, controller, a, b, other }
}

const ids = (...objects) => objects.map((object) => getMathBoardObjectId(object))
const rejectsCode = (operation, code) => assert.rejects(operation, (error) => error.code === code)

test('replaceWithFormula swaps strokes for one formula at the lowest stroke index', async () => {
  const { controller, canvas, a, b, other } = setup()
  const node = await controller.replaceWithFormula(ids(a, b), { type: 'formula', latex: 'x^2' })
  assert.equal(node.type, 'formula')
  assert.equal(node.latex, 'x^2')
  const objects = canvas.getObjects()
  assert.equal(objects.length, 2)
  assert.equal(objects[1], other)
  assert.equal(objects[0].latex, 'x^2')
  assert.equal(node.id, getMathBoardObjectId(objects[0]))
})

test('one undo restores the same stroke instances in their original z-order, redo replaces again', async () => {
  const { controller, canvas, history, a, b, other } = setup()
  await controller.replaceWithFormula(ids(b, a), { type: 'formula', latex: 'y' })
  const formula = canvas.getObjects()[0]
  assert.equal(history.undo().type, 'replace-many')
  assert.deepEqual(canvas.getObjects(), [a, other, b])
  assert.equal(history.redo().type, 'replace-many')
  assert.deepEqual(canvas.getObjects(), [formula, other])
})

test('fit centres the formula on the box and clamps its scale', async () => {
  const { controller, canvas, a } = setup()
  await controller.replaceWithFormula(ids(a), { type: 'formula', latex: 'z' },
    { fit: { box: { left: 100, top: 200, width: 80, height: 1000 }, maxScale: 3 } })
  const formula = canvas.getObjects()[0]
  assert.equal(formula.scaleX, 3)
  const center = formula.getCenterPoint()
  assert.ok(Math.abs(center.x - 140) < 1e-6)
  assert.ok(Math.abs(center.y - 700) < 1e-6)
})

test('a failed render changes nothing and records no history', async () => {
  const { controller, canvas, history, a, b, other } = setup({ buildFormula: async () => null })
  await rejectsCode(controller.replaceWithFormula(ids(a, b), { type: 'formula', latex: 'x' }), C.FORMULA_RENDER_FAILED)
  assert.deepEqual(canvas.getObjects(), [a, other, b])
  assert.equal(history.undo(), null)
})

test('invalid requests are rejected before rendering', async () => {
  let renders = 0
  const { controller, a } = setup({ buildFormula: async () => { renders++; return null } })
  await rejectsCode(controller.replaceWithFormula([], { type: 'formula', latex: 'x' }), C.INVALID_SPEC)
  await rejectsCode(controller.replaceWithFormula(ids(a, a), { type: 'formula', latex: 'x' }), C.INVALID_SPEC)
  await rejectsCode(controller.replaceWithFormula(ids(a), { type: 'rect', width: 1, height: 1 }), C.INVALID_SPEC)
  await rejectsCode(controller.replaceWithFormula(['missing'], { type: 'formula', latex: 'x' }), C.OBJECT_NOT_FOUND)
  assert.equal(renders, 0)
})

test('strokes inside an active selection are released before removal', async () => {
  const { controller, canvas, a, b } = setup()
  canvas.setActiveObject(new ActiveSelection([a, b]))
  await controller.replaceWithFormula(ids(a, b), { type: 'formula', latex: 'x' })
  assert.equal(canvas.getActiveObject(), null)
  assert.equal(canvas.getObjects().length, 2)
})

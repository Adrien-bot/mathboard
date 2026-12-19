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
import {
  AGENT_NODE_TYPES, BOARD_KINDS, DOCUMENT_NODE_TYPES, STAMP_NODE_TYPES, formatVersionFor, kindDefinition, nodeTypeDefinition,
} from '../src/board/kinds/index.js'
import { defineKind } from '../src/board/kinds/defineKind.js'
import { BOARD_OBJECT_TYPES } from '../src/board/objects/constants.js'
import { BOARD_OBJECT_KINDS } from '../src/board/BoardObjectPolicy.js'
import { selectionActions } from '../src/config/selectionActions.js'
import { STAMP_ERROR_CODES, STAMP_MATRIX_VERSION, STAMP_VERSION, validateStampDocument } from '../src/stamps/schema.js'
import { BOARD_LATEX_MAX_LENGTH, BOARD_TEXT_MAX_LENGTH } from '../src/board/persistence/schema.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { PlotObject } from '../src/plots/PlotObject.js'

test('the inventory lists every kind once, in matching order', () => {
  assert.deepEqual(BOARD_KINDS.map((kind) => kind.kind),
    ['formula', 'plot', 'matrix', 'image', 'shape', 'group', 'text', 'path'])
  const known = Object.values(BOARD_OBJECT_KINDS).filter((kind) => !['activeSelection', 'unknown'].includes(kind))
  assert.deepEqual([...known].sort(), BOARD_KINDS.map((kind) => kind.kind).sort())
})

test('node type lists come from the kinds', () => {
  assert.deepEqual([...DOCUMENT_NODE_TYPES].sort(), [...BOARD_OBJECT_TYPES, 'image'].sort())
  assert.deepEqual([...STAMP_NODE_TYPES].sort(), [...BOARD_OBJECT_TYPES].sort(), 'pictures never go into stamps')
  assert.deepEqual([...AGENT_NODE_TYPES].sort(), [...BOARD_OBJECT_TYPES].sort(),
    'the public create contract changed: update BOARD_OBJECT_TYPES on purpose, not by adding a kind')
  assert.equal(nodeTypeDefinition('arrow').kind, 'shape')
})

test('format versions come from each node type', () => {
  assert.equal(formatVersionFor([{ type: 'rect' }], 'document', 1), 1)
  assert.equal(formatVersionFor([{ type: 'group', objects: [{ type: 'plot' }] }], 'document', 1), 2)
  assert.equal(formatVersionFor([{ type: 'plot' }, { type: 'matrix' }], 'stamp', 1), 3)
  assert.equal(formatVersionFor([{ type: 'image' }], 'document', 1), 4)
})

test('defineKind refuses an incomplete kind', () => {
  assert.throws(() => defineKind({ kind: 'note', matches: () => false }), /missing "capabilities"/)
  assert.throws(() => defineKind({
    kind: 'note', matches: () => false, capabilities: {}, selectionActions: [], read: () => ({}),
    nodeTypes: { note: { since: { document: 5, stamp: null }, agentCreatable: true, validate() {}, materialize() {} } },
  }), /lists no createKeys/)
})

test('pictures cannot be saved as a stamp; other kinds can', () => {
  assert.ok(!selectionActions('image').includes('save-stamp'))
  assert.ok(selectionActions('matrix').includes('save-stamp'))
  assert.deepEqual(selectionActions('unknown'), ['duplicate', 'delete'])
  assert.equal(kindDefinition('shape').capabilities.recolor, true)
})

function stampError(objects, version = STAMP_VERSION) {
  try {
    validateStampDocument({ version, objects })
  } catch (error) {
    return error.code
  }
  return null
}

test('stamps now get the saved-board rules for paths, text and LaTeX', () => {
  assert.equal(stampError([{ type: 'path', path: [['M', 0, 0], ['L', 'x', 1]] }]), STAMP_ERROR_CODES.INVALID_SHAPE)
  assert.equal(stampError([{ type: 'text', text: 'x'.repeat(BOARD_TEXT_MAX_LENGTH + 1) }]), STAMP_ERROR_CODES.TOO_LARGE)
  assert.equal(stampError([{ type: 'formula', latex: 'x'.repeat(BOARD_LATEX_MAX_LENGTH + 1) }]), STAMP_ERROR_CODES.TOO_LARGE)
  assert.equal(stampError([{ type: 'text', text: 'a', width: 0 }]), STAMP_ERROR_CODES.INVALID_SHAPE)
  assert.equal(stampError([{ type: 'path', path: [['M', 0, 0], ['L', 10, 10]] }]), null)
  assert.equal(stampError([{ type: 'rect', width: 0, height: 0 }]), null, 'zero sizes still load')
})

test('stamp version gates keep their messages', () => {
  assert.equal(stampError([{ type: 'plot', latex: 'x' }]), STAMP_ERROR_CODES.UNSUPPORTED_VERSION)
  assert.throws(() => validateStampDocument({ version: 2, objects: [{ type: 'matrix', rows: 1, cols: 1, cells: [['']] }] }),
    /Matrices require Stamp v3\./)
  assert.equal(stampError([{ type: 'image', src: 'data:image/png;base64,AA', width: 1, height: 1 }], STAMP_MATRIX_VERSION),
    STAMP_ERROR_CODES.UNKNOWN_TYPE)
})

test('spec objects are atomic and save their spec fields', () => {
  const child = new Path('M 0 0 L 10 10')
  const formula = new FormulaObject([child], { latex: 'x^2' })
  assert.equal(child.selectable, false)
  assert.equal(child.evented, false)
  assert.equal(formula.mathboardInkMode, 'auto')
  assert.equal(formula.padding, 12)
  const saved = formula.toObject()
  assert.equal(saved.latex, 'x^2')
  assert.equal(saved.formulaType !== undefined, true)
  const plot = new PlotObject([new Path('M 0 0 L 1 1')], { plotSpec: { latex: 'x' }, mathboardInkMode: 'fixed' })
  assert.equal(plot.objectKind, 'plot')
  assert.equal(plot.mathboardInkMode, 'fixed')
  assert.equal(plot.toObject().objectKind, 'plot')
  assert.equal(plot.plotBoardInk, '#333333')
})

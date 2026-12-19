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
import { createBoardTools } from '../src/board/tools/createBoardTools.js'

function fakeBoard() {
  const listeners = new Map()
  const canvas = {
    isDrawingMode: false,
    selection: true,
    discarded: 0,
    active: [],
    on(name, fn) { listeners.set(name, [...(listeners.get(name) || []), fn]) },
    off(name, fn) { listeners.set(name, (listeners.get(name) || []).filter((f) => f !== fn)) },
    fire(name, opt) { (listeners.get(name) || []).forEach((fn) => fn(opt)) },
    discardActiveObject() { this.discarded += 1 },
    requestRenderAll() {},
    getActiveObjects() { return this.active },
    forEachObject() {},
  }
  const board = {
    canvas,
    selectable: null,
    cursor: null,
    setObjectsSelectable(value) { this.selectable = value },
    setCursor(cursor) { this.cursor = cursor },
  }
  return board
}

function fakeController(extra = {}) {
  return {
    calls: [],
    activate(...args) { this.calls.push(['activate', ...args]) },
    deactivate() { this.calls.push(['deactivate']) },
    cancel() { return true },
    cancelGesture() { return true },
    isActive() { return false },
    ...extra,
  }
}

function setup() {
  const board = fakeBoard()
  const controllers = {
    pan: fakeController(), text: fakeController(), shapes: fakeController(),
    texify: fakeController(), eraser: fakeController(), laser: fakeController(),
  }
  const clicked = []
  const click = (id) => (opt) => clicked.push([id, opt])
  const tools = createBoardTools({
    board, controllers,
    clicks: { formula: click('formula'), graph: click('graph'), matrix: click('matrix'), stamps: click('stamps') },
  })
  return { board, controllers, clicked, tools }
}

test('every rail tool has one entry', () => {
  const { tools } = setup()
  assert.deepEqual([...tools.keys()].sort(), [
    'eraser', 'font', 'formula', 'graph', 'laser', 'matrix', 'pan', 'pencil', 'select', 'shapes', 'stamps', 'texify',
  ])
})

test('tools that never use a hit object skip target finding', () => {
  const { tools } = setup()
  const skipping = [...tools.values()].filter((tool) => !tool.findsTargets).map((tool) => tool.id).sort()
  assert.deepEqual(skipping, ['eraser', 'graph', 'laser', 'pan', 'pencil', 'stamps'])
})

test('the pen turns on free drawing, other tools turn it off', () => {
  const { board, tools } = setup()
  tools.get('pencil').activate()
  assert.equal(board.canvas.isDrawingMode, true)
  assert.equal(board.canvas.selection, false)
  assert.equal(board.selectable, true)
  tools.get('pencil').deactivate()
  tools.get('select').activate()
  assert.equal(board.canvas.isDrawingMode, false)
  assert.equal(board.canvas.selection, true)
})

test('click tools listen only while selected', () => {
  const { board, tools, clicked } = setup()
  const graph = tools.get('graph')
  graph.activate()
  assert.equal(board.canvas.discarded, 1, 'picking the plot tool drops the selection')
  assert.equal(board.selectable, false)
  board.canvas.fire('mouse:down', { x: 1 })
  graph.deactivate()
  board.canvas.fire('mouse:down', { x: 2 })
  assert.deepEqual(clicked, [['graph', { x: 1 }]])
})

test('texify captures the selection before it is dropped', () => {
  const { board, controllers, tools } = setup()
  const stroke = { id: 'stroke' }
  board.canvas.active = [stroke]
  tools.get('texify').activate()
  assert.deepEqual(controllers.texify.calls, [['activate', [stroke]]])
  assert.equal(board.canvas.discarded, 1)
})

test('eraser and laser set up the canvas and cursor themselves', () => {
  const { board, controllers, tools } = setup()
  board.selectable = 'untouched'
  for (const id of ['eraser', 'laser']) {
    const tool = tools.get(id)
    tool.activate()
    tool.applyCursor()
    tool.deactivate()
    assert.deepEqual(controllers[id].calls, [['activate'], ['deactivate']])
  }
  assert.equal(board.selectable, 'untouched')
  assert.equal(board.cursor, null)
})

test('Escape cancels only for tools with a gesture to drop', () => {
  const { tools } = setup()
  const cancelling = [...tools.values()].filter((tool) => tool.cancel()).map((tool) => tool.id).sort()
  assert.deepEqual(cancelling, ['eraser', 'shapes', 'texify'])
})

test('pan keeps the grabbing cursor while a drag is running', () => {
  const { board, controllers, tools } = setup()
  const pan = tools.get('pan')
  pan.applyCursor()
  assert.equal(board.cursor, 'grab')
  board.cursor = 'grabbing'
  controllers.pan.isActive = () => true
  pan.applyCursor()
  assert.equal(board.cursor, 'grabbing')
})

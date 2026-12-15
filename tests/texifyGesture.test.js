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
import { TexifyGesture } from '../src/board/interactions/TexifyGesture.js'

function setup() {
  const handlers = {}
  const canvas = {
    on: (name, handler) => { handlers[name] = handler },
    off: (name) => { delete handlers[name] },
  }
  const changes = []
  const completed = []
  const gesture = new TexifyGesture({ canvas, onChange: (box) => changes.push(box), onComplete: (box) => completed.push(box) })
  gesture.activate()
  const fire = (name, scenePoint, e) => handlers[name]?.({ scenePoint, e })
  return { gesture, handlers, changes, completed, fire }
}

test('a mouse drag reports the scene box; a click does not', () => {
  const { completed, changes, fire } = setup()
  fire('mouse:down', { x: 10, y: 20 }, { button: 0, clientX: 100, clientY: 100 })
  fire('mouse:move', { x: 30, y: 25 }, { clientX: 120, clientY: 105 })
  fire('mouse:up', { x: 40, y: 10 }, { clientX: 130, clientY: 90 })
  assert.deepEqual(completed, [{ left: 10, top: 10, width: 30, height: 10 }])
  assert.equal(changes.at(-1), null)
  fire('mouse:down', { x: 0, y: 0 }, { button: 0, clientX: 5, clientY: 5 })
  fire('mouse:up', { x: 1, y: 1 }, { clientX: 6, clientY: 6 })
  assert.equal(completed.length, 1)
})

test('a touch drag completes: its position comes from touches and changedTouches', () => {
  const { completed, fire } = setup()
  fire('mouse:down', { x: 0, y: 0 }, { touches: [{ clientX: 10, clientY: 10 }] })
  fire('mouse:up', { x: 50, y: 40 }, { touches: [], changedTouches: [{ clientX: 60, clientY: 50 }] })
  assert.deepEqual(completed, [{ left: 0, top: 0, width: 50, height: 40 }])
})

test('middle and right buttons are ignored, and deactivating cancels a drag in progress', () => {
  const { gesture, handlers, completed, changes, fire } = setup()
  fire('mouse:down', { x: 0, y: 0 }, { button: 1, clientX: 0, clientY: 0 })
  assert.equal(gesture.isActive(), false)
  fire('mouse:down', { x: 0, y: 0 }, { button: 0, clientX: 0, clientY: 0 })
  gesture.deactivate()
  assert.equal(changes.at(-1), null)
  assert.equal(Object.keys(handlers).length, 0)
  assert.equal(completed.length, 0)
})

test('a pen region ends where the pen last moved, whatever position the release reports', () => {
  const { completed, fire } = setup()
  fire('mouse:down', { x: 10, y: 10 }, { button: 0, pointerType: 'pen', clientX: 100, clientY: 100 })
  fire('mouse:move', { x: 60, y: 40 }, { pointerType: 'pen', clientX: 150, clientY: 130 })
  fire('mouse:up', { x: -500, y: -500 }, { pointerType: 'pen', clientX: 0, clientY: 0 })
  assert.deepEqual(completed, [{ left: 10, top: 10, width: 50, height: 30 }])
})

test('a pen tap without a drag starts a two-tap region that follows the hovering pen', () => {
  const { gesture, completed, changes, fire } = setup()
  fire('mouse:down', { x: 10, y: 10 }, { button: 0, pointerType: 'pen', clientX: 100, clientY: 100 })
  fire('mouse:up', { x: 10, y: 10 }, { pointerType: 'pen', clientX: 100, clientY: 100 })
  assert.equal(completed.length, 0)
  assert.equal(gesture.isActive(), true)
  fire('mouse:move', { x: 40, y: 30 }, { pointerType: 'pen', buttons: 0, clientX: 130, clientY: 120 })
  assert.deepEqual(changes.at(-1), { left: 10, top: 10, width: 30, height: 20 })
  fire('mouse:down', { x: 50, y: 50 }, { button: 0, pointerType: 'pen', clientX: 140, clientY: 140 })
  assert.deepEqual(completed, [{ left: 10, top: 10, width: 40, height: 40 }])
  fire('mouse:up', { x: 50, y: 50 }, { pointerType: 'pen', clientX: 140, clientY: 140 })
  assert.equal(completed.length, 1, 'the second release is not a new region')
  assert.equal(gesture.isActive(), false)
})

test('a mouse click still does nothing, and Escape-style cancel ends a two-tap region', () => {
  const { gesture, completed, fire } = setup()
  fire('mouse:down', { x: 0, y: 0 }, { button: 0, pointerType: 'mouse', clientX: 5, clientY: 5 })
  fire('mouse:up', { x: 0, y: 0 }, { pointerType: 'mouse', clientX: 5, clientY: 5 })
  assert.equal(gesture.isActive(), false)
  fire('mouse:down', { x: 0, y: 0 }, { button: 0, pointerType: 'pen', clientX: 5, clientY: 5 })
  fire('mouse:up', { x: 0, y: 0 }, { pointerType: 'pen', clientX: 5, clientY: 5 })
  assert.equal(gesture.cancel(), true)
  assert.equal(gesture.isActive(), false)
  assert.equal(completed.length, 0)
})

test('compatibility mouse events count as pen when pen pointer events came first', () => {
  const listeners = {}
  const document = {
    addEventListener: (type, handler) => { listeners[type] = handler },
    removeEventListener: (type) => { delete listeners[type] },
  }
  const handlers = {}
  const canvas = { upperCanvasEl: { ownerDocument: document }, on: (n, h) => { handlers[n] = h }, off: (n) => { delete handlers[n] } }
  const completed = []
  const gesture = new TexifyGesture({ canvas, onChange: () => {}, onComplete: (box) => completed.push(box) })
  gesture.activate()
  listeners.pointerdown({ pointerType: 'pen' })
  handlers['mouse:down']({ scenePoint: { x: 0, y: 0 }, e: { type: 'mousedown', button: 0, clientX: 0, clientY: 0 } })
  handlers['mouse:up']({ scenePoint: { x: 0, y: 0 }, e: { type: 'mouseup', clientX: 0, clientY: 0 } })
  assert.equal(gesture.isActive(), true, 'waiting for the second tap')
  handlers['mouse:move']({ scenePoint: { x: 20, y: 10 }, e: { clientX: 40, clientY: 20 } })
  handlers['mouse:down']({ scenePoint: { x: 20, y: 10 }, e: { type: 'mousedown', button: 0, clientX: 40, clientY: 20 } })
  assert.deepEqual(completed, [{ left: 0, top: 0, width: 20, height: 10 }])
  gesture.deactivate()
  assert.equal(Object.keys(listeners).length, 0)
})

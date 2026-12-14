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

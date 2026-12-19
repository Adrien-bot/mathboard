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

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Rect } from 'fabric'
import { BoardModifyController } from '../src/board/interactions/BoardModifyController.js'

function setup({ suspended = false, newText = () => false } = {}) {
  const commits = []
  const panel = []
  const textEdits = []
  const canvas = { requestRenderAll() {}, endCurrentTransform() { this.ended = true }, _currentTransform: null }
  const controller = new BoardModifyController({
    getCanvas: () => canvas,
    history: { isSuspended: () => suspended },
    committer: { commitApplied: (_canvas, command, options) => { commits.push({ command, options }); return true } },
    isNewText: newText,
    hidePanel: () => panel.push('hide'),
    refreshPanel: () => panel.push('refresh'),
    onTextEditStarted: () => textEdits.push('started'),
  })
  return { controller, commits, panel, textEdits, canvas }
}

test('a drag that moves an object is committed as one modify step', () => {
  const { controller, commits, panel } = setup()
  const rect = new Rect({ left: 10, top: 10, width: 20, height: 20 })
  controller.onBeforeTransform({ transform: { target: rect, action: 'drag' } })
  assert.equal(controller.isDragging(), true)
  assert.equal(controller.hasPendingTransform(), true)
  rect.set({ left: 50 })
  controller.onObjectModified({ transform: {}, target: rect })
  assert.equal(commits.length, 1)
  assert.equal(commits[0].command.type, 'modify')
  assert.equal(commits[0].command.entries[0].before.left, 10)
  assert.equal(commits[0].command.entries[0].after.left, 50)
  assert.equal(controller.isDragging(), false)
  assert.deepEqual(panel, ['hide', 'refresh'])
})

test('a drag that changes nothing records nothing, and a plain click drops its snapshot', () => {
  const { controller, commits } = setup()
  const rect = new Rect({ left: 10, top: 10, width: 20, height: 20 })
  controller.onBeforeTransform({ transform: { target: rect } })
  controller.onObjectModified({ transform: {}, target: rect })
  assert.equal(commits.length, 0)

  controller.onBeforeTransform({ transform: { target: rect } })
  controller.onPointerUp()
  assert.equal(controller.hasPendingTransform(), false)
  assert.equal(controller.isDragging(), false)
})

test('editing existing text is one step with a text_edit effect; new text is left to its insertion session', () => {
  const { controller, commits, textEdits } = setup()
  // Fabric text needs a DOM; any object stands in, the controller only snapshots it.
  const text = new Rect({ left: 0, top: 0, width: 10, height: 10 })
  controller.onTextEditingEntered({ target: text })
  text.set({ left: 5 })
  controller.onObjectModified({ target: text })
  assert.deepEqual(textEdits, ['started'])
  assert.equal(commits.length, 1)
  assert.deepEqual(commits[0].options, { effect: { kind: 'text_edit' } })

  const fresh = setup({ newText: () => true })
  fresh.controller.onTextEditingEntered({ target: text })
  assert.equal(fresh.controller.hasPendingTextEdit(), false)
})

test('nothing is recorded while history is suspended', () => {
  const { controller, commits } = setup({ suspended: true })
  const rect = new Rect({ left: 10, top: 10, width: 20, height: 20 })
  controller.onBeforeTransform({ transform: { target: rect } })
  rect.set({ left: 99 })
  controller.onObjectModified({ transform: {}, target: rect })
  assert.equal(commits.length, 0)
})

test('cancelling an endpoint drag restores the object without a step', () => {
  const { controller, commits, canvas } = setup()
  const rect = new Rect({ left: 10, top: 10, width: 20, height: 20 })
  const transform = { target: rect, action: 'modifyGeometry', actionPerformed: true }
  controller.onBeforeTransform({ transform })
  rect.set({ left: 70 })
  canvas._currentTransform = transform
  assert.equal(controller.cancelEndpointDrag(), true)
  assert.equal(rect.left, 10)
  assert.equal(transform.actionPerformed, false)
  assert.equal(canvas.ended, true)
  assert.equal(commits.length, 0)
  canvas._currentTransform = null
  assert.equal(controller.cancelEndpointDrag(), false)
})

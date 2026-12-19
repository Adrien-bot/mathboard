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
import { BoardCommitter, HistoryRefusedError } from '../src/board/BoardCommitter.js'

function fakeCanvas(objects = []) {
  return {
    renderOnAddRemove: true,
    renders: 0,
    requestRenderAll() { this.renders += 1 },
    getObjects() { return objects },
    remove(object) { objects.splice(objects.indexOf(object), 1) },
    getActiveObjects() { return [] },
    discardActiveObject() {},
  }
}

function committer(overrides = {}) {
  const log = []
  const instance = new BoardCommitter({
    recordCommand: (command) => { log.push(['record', command.type]); return true },
    runWithoutHistory: (change) => { log.push(['suspended']); return change() },
    onCommitted: (effect) => log.push(['committed', effect?.kind]),
    ...overrides,
  })
  return { instance, log }
}

test('a commit applies the change outside history, records one command, then presents and reports', () => {
  const { instance, log } = committer()
  const canvas = fakeCanvas()
  const recorded = instance.commit({
    canvas,
    change: () => log.push(['change']),
    command: { type: 'group' },
    rollback: () => log.push(['rollback']),
    effect: { kind: 'group' },
    present: () => log.push(['present']),
  })
  assert.equal(recorded, true)
  assert.deepEqual(log, [['suspended'], ['change'], ['record', 'group'], ['present'], ['committed', 'group']])
  assert.equal(canvas.renderOnAddRemove, true)
  assert.equal(canvas.renders, 1)
})

test('a failed change is rolled back and rethrown, with nothing reported', () => {
  const { instance, log } = committer()
  assert.throws(() => instance.commit({
    canvas: fakeCanvas(),
    change: () => { throw new Error('boom') },
    command: { type: 'group' },
    rollback: () => log.push(['rollback']),
    effect: { kind: 'group' },
    present: () => log.push(['present']),
  }), /boom/)
  assert.deepEqual(log.filter(([step]) => step !== 'suspended'), [['rollback']])
})

test('a command refused by history rolls the change back', () => {
  const { instance, log } = committer({ recordCommand: () => false })
  assert.throws(() => instance.commit({
    canvas: fakeCanvas(),
    change: () => {},
    command: { type: 'group' },
    rollback: () => log.push(['rollback']),
  }), HistoryRefusedError)
  assert.ok(log.some(([step]) => step === 'rollback'))
})

test('a commit with no command presents but records and reports nothing', () => {
  const { instance, log } = committer()
  const recorded = instance.commit({
    canvas: fakeCanvas(), change: () => {}, command: null, rollback: () => {},
    effect: { kind: 'recolor' }, present: () => log.push(['present']),
  })
  assert.equal(recorded, false)
  assert.deepEqual(log.filter(([step]) => step !== 'suspended'), [['present']])
})

test('commitAdded records an add at the object index and removes the object if recording fails', () => {
  const object = { id: 'a' }
  const commands = []
  const ok = new BoardCommitter({ recordCommand: (command) => { commands.push(command); return true } })
  assert.equal(ok.commitAdded(fakeCanvas([object]), object), true)
  assert.deepEqual(commands, [{ type: 'add', object, index: 0 }])

  const objects = [object]
  const refused = new BoardCommitter({ recordCommand: () => false })
  assert.equal(refused.commitAdded(fakeCanvas(objects), object), false)
  assert.deepEqual(objects, [])
})

test('commitAdded refuses an object that is not on the canvas', () => {
  const { instance } = committer()
  assert.equal(instance.commitAdded(fakeCanvas([]), { id: 'missing' }), false)
})

test('commitApplied records a change Fabric already made, and reports false when history refuses it', () => {
  const { instance, log } = committer()
  assert.equal(instance.commitApplied(fakeCanvas(), { type: 'modify', entries: [] }, { effect: { kind: 'text_edit' } }), true)
  assert.deepEqual(log.filter(([step]) => step !== 'suspended'), [['record', 'modify'], ['committed', 'text_edit']])
  const refused = new BoardCommitter({ recordCommand: () => false })
  assert.equal(refused.commitApplied(fakeCanvas(), { type: 'modify', entries: [] }), false)
})

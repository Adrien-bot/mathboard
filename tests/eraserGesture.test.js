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
import { isPenEraserEvent } from '../src/board/interactions/EraserGesture.js'
import { TOOL_SHORTCUTS, getToolShortcutHint } from '../src/config/shortcuts.js'

test('only a pen with its eraser button counts as the eraser end', () => {
  assert.equal(isPenEraserEvent({ pointerType: 'pen', button: 5, buttons: 32 }), true)
  assert.equal(isPenEraserEvent({ pointerType: 'pen', button: -1, buttons: 32 }), true)
  assert.equal(isPenEraserEvent({ pointerType: 'pen', button: 0, buttons: 1 }), false)
  assert.equal(isPenEraserEvent({ pointerType: 'mouse', button: 5, buttons: 32 }), false)
  assert.equal(isPenEraserEvent(null), false)
})

test('E selects the eraser', () => {
  assert.equal(TOOL_SHORTCUTS.e, 'eraser')
  assert.equal(getToolShortcutHint('eraser'), 'E')
})

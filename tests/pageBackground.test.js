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
import { BOARD_THEMES, applyPageBackground } from '../src/config/themes.js'

const fakeDoc = () => ({ documentElement: { style: {} } })

test('page background follows the board theme so viewport growth never flashes white', () => {
  for (const name of Object.keys(BOARD_THEMES)) {
    const doc = fakeDoc()
    applyPageBackground(name, doc)
    assert.equal(doc.documentElement.style.backgroundColor, BOARD_THEMES[name].background)
    assert.equal(doc.documentElement.style.colorScheme, name === 'light' ? 'light' : 'dark')
  }
})

test('unknown theme falls back to the default board colour; no document is a no-op', () => {
  const doc = fakeDoc()
  applyPageBackground('nope', doc)
  assert.equal(doc.documentElement.style.backgroundColor, BOARD_THEMES.light.background)
  assert.doesNotThrow(() => applyPageBackground('dark', null))
})

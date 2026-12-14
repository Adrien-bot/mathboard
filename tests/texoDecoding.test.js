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
import { endsInRunawayRepetition, maxTokensForInk, TEXO_MAX_NEW_TOKENS } from '../src/texify/texoDecoding.js'

test('the token budget grows with the ink and is capped', () => {
  assert.equal(maxTokensForInk(1), 52)
  assert.equal(maxTokensForInk(10), 160)
  assert.equal(maxTokensForInk(0), 52)
  assert.equal(maxTokensForInk(500), TEXO_MAX_NEW_TOKENS)
})

test('runaway repetition is detected at the end only, for short periods', () => {
  assert.equal(endsInRunawayRepetition([5, 1, 1, 1, 1, 1, 1]), true)
  assert.equal(endsInRunawayRepetition([9, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2]), true)
  assert.equal(endsInRunawayRepetition([1, 1, 1, 1, 1, 1, 2]), false)
  assert.equal(endsInRunawayRepetition([1, 1, 1, 1, 1]), false)
  // x_{1}+x_{2}+x_{3}: similar blocks that are not identical keep going.
  assert.equal(endsInRunawayRepetition([7, 3, 1, 4, 8, 7, 3, 2, 4, 8, 7, 3, 9, 4]), false)
  assert.equal(endsInRunawayRepetition([1n, 1n, 1n, 1n, 1n, 1n]), true)
})

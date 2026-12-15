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
import { Group, Path, Rect } from 'fabric'
import { BoardObjectPolicy } from '../src/board/BoardObjectPolicy.js'
import { configureStrokeRendering } from '../src/board/objects/strokeRendering.js'

const policy = new BoardObjectPolicy()

test('pen strokes skip the per-object cache', () => {
  const stroke = new Path('M 0 0 Q 5 5 10 0', { stroke: '#000', fill: null })
  assert.equal(stroke.objectCaching, true)
  assert.equal(configureStrokeRendering(stroke, policy), true)
  assert.equal(stroke.objectCaching, false)
  assert.equal(stroke.shouldCache(), false)
})

test('shapes, groups and empty input keep their caching', () => {
  const rect = new Rect({ width: 10, height: 10 })
  const group = new Group([new Path('M 0 0 L 10 10')])
  assert.equal(configureStrokeRendering(rect, policy), false)
  assert.equal(configureStrokeRendering(group, policy), false)
  assert.equal(configureStrokeRendering(null, policy), false)
  assert.equal(rect.objectCaching, true)
  assert.equal(group.objectCaching, true)
})

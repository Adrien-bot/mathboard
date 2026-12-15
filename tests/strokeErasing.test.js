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
import { Path, Rect } from 'fabric'
import {
  StrokeCut, flattenPathCommands, isCuttableStroke,
} from '../src/board/interactions/strokeErasing.js'

function xRange(object) {
  const xs = object.getCoords().map((point) => point.x)
  return [Math.min(...xs), Math.max(...xs)]
}

test('flattening keeps points no further apart than the step', () => {
  const [line] = flattenPathCommands([['M', 0, 0], ['Q', 5, 0, 10, 0], ['L', 30, 0]], 2)
  assert.deepEqual(line[0], { x: 0, y: 0 })
  assert.equal(line.at(-1).x, 30)
  for (let i = 1; i < line.length; i += 1) {
    assert.ok(Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y) <= 2.0001)
  }
})

test('only unfilled pen paths can be cut', () => {
  assert.equal(isCuttableStroke(new Path('M 0 0 L 10 0', { fill: null })), true)
  assert.equal(isCuttableStroke(new Path('M 0 0 L 10 0 L 10 10 Z', { fill: 'red' })), false)
  assert.equal(isCuttableStroke(new Rect({ width: 10, height: 10 })), false)
})

test('erasing the middle of a stroke leaves two pieces with its style', () => {
  const path = new Path('M 0 0 Q 50 0 100 0 L 200 0', { stroke: 'red', strokeWidth: 4, fill: null })
  path.mathboardId = 'mbobj_source'
  path.mathboardInkMode = 'explicit'
  const cut = new StrokeCut(path, 1)
  assert.equal(cut.erase({ x: 100, y: 0 }, 10), true)
  const pieces = cut.buildPieces()
  assert.equal(pieces.length, 2)
  const [left, right] = pieces.map(xRange).sort((a, b) => a[0] - b[0])
  assert.ok(Math.abs(left[0] - -2) < 1.5, `left piece starts at ${left[0]}`)
  assert.ok(left[1] < 90 && left[1] > 80, `left piece ends at ${left[1]}`)
  assert.ok(right[0] > 110 && right[0] < 120, `right piece starts at ${right[0]}`)
  assert.ok(Math.abs(right[1] - 202) < 1.5, `right piece ends at ${right[1]}`)
  for (const piece of pieces) {
    assert.equal(piece.stroke, 'red')
    assert.equal(piece.strokeWidth, 4)
    assert.equal(piece.mathboardInkMode, 'explicit')
    assert.match(piece.mathboardId, /^mbobj_/)
    assert.notEqual(piece.mathboardId, 'mbobj_source')
  }
})

test('pieces of a moved, scaled and rotated stroke stay where they were', () => {
  const path = new Path('M 0 0 L 200 0', { stroke: 'blue', strokeWidth: 4, fill: null })
  path.set({ angle: 90, scaleX: 2, scaleY: 2, left: 300, top: 50 })
  path.setCoords()
  const before = path.getCoords()
  const cut = new StrokeCut(path, 1)
  cut.erase(path.getCenterPoint(), 10)
  const pieces = cut.buildPieces()
  assert.equal(pieces.length, 2)
  const ys = pieces.flatMap((piece) => piece.getCoords().map((point) => point.y))
  const xs = pieces.flatMap((piece) => piece.getCoords().map((point) => point.x))
  const beforeYs = before.map((point) => point.y)
  const beforeXs = before.map((point) => point.x)
  assert.ok(Math.abs(Math.min(...ys) - Math.min(...beforeYs)) < 1)
  assert.ok(Math.abs(Math.max(...ys) - Math.max(...beforeYs)) < 1)
  assert.ok(Math.abs(Math.min(...xs) - Math.min(...beforeXs)) < 1)
  assert.ok(Math.abs(Math.max(...xs) - Math.max(...beforeXs)) < 1)
})

test('erasing a whole stroke leaves nothing, missing it changes nothing', () => {
  const path = new Path('M 0 0 L 10 0', { stroke: 'red', strokeWidth: 2, fill: null })
  const cut = new StrokeCut(path, 1)
  assert.equal(cut.erase({ x: 100, y: 100 }, 5), false)
  assert.equal(cut.buildPieces().length, 1)
  assert.equal(cut.erase({ x: 5, y: 0 }, 10), true)
  assert.equal(cut.buildPieces().length, 0)
})

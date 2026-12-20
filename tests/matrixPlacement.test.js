/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyMatrixSize, matrixGridForArea, matrixPlacementForDrag } from '../src/matrices/matrixPlacement.js'
import { MATRIX_LIMITS } from '../src/matrices/matrixSpec.js'

test('a dragged area gives the matrix whose real size is nearest to it', () => {
  const three = emptyMatrixSize({ rows: 3, cols: 4 })
  const grid = matrixGridForArea(three.width + 2, three.height - 2)
  assert.equal(grid.rows, 3)
  assert.equal(grid.cols, 4)
  // The preview is the matrix itself, not the dragged rectangle.
  assert.equal(grid.width, three.width)
  assert.equal(grid.height, three.height)
})

test('tiny drags give one cell; huge drags stop at the limits', () => {
  assert.deepEqual(pick(matrixGridForArea(1, 1)), { rows: 1, cols: 1 })
  assert.deepEqual(pick(matrixGridForArea(1e6, 1e6)), { rows: MATRIX_LIMITS.maxRows, cols: MATRIX_LIMITS.maxCols })
})

test('the matrix grows from the press point toward the pointer in any direction', () => {
  const origin = { x: 500, y: 400 }
  const down = matrixPlacementForDrag(origin, { x: 650, y: 500 })
  assert.equal(down.left, 500)
  assert.equal(down.top, 400)
  const up = matrixPlacementForDrag(origin, { x: 350, y: 300 })
  assert.equal(up.left, 500 - up.width)
  assert.equal(up.top, 400 - up.height)
  assert.deepEqual(pick(up), pick(down))
})

test('font size scales the grid', () => {
  const small = matrixGridForArea(300, 200, { fontSize: 24 })
  const big = matrixGridForArea(300, 200, { fontSize: 48 })
  assert.ok(big.rows < small.rows)
  assert.ok(big.cols < small.cols)
})

function pick({ rows, cols }) {
  return { rows, cols }
}

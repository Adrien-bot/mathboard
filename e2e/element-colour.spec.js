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

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { insertStamp, selectShape, selectTool } from './helpers/board.js'
import { clickOnCanvas, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

const RED = '#d32f2f'

// Issue #35: every new element takes the selected colour, like pen and text.
// Stamps opt out and keep their own colours.
test('shapes, matrices and formulas are created in the selected colour; stamps are not', async ({ page }) => {
  await gotoBoard(page)
  await page.keyboard.press('2') // Red preset

  await selectShape(page, 'Rectangle')
  await dragOnCanvas(page, { x1: 200, y1: 160, x2: 300, y2: 240 })
  let state = await waitForState(page, (s) => s.objects.some((o) => o.type === 'Rect'))
  const rect = state.objects.find((o) => o.type === 'Rect')
  expect(rect.stroke).toBe(RED)
  expect(rect.inkMode).toBe('fixed')

  await selectTool(page, 'Matrix')
  await clickOnCanvas(page, { x: 480, y: 200 })
  state = await waitForState(page, (s) => s.objects.some((o) => o.objectKind === 'matrix'))
  await page.keyboard.press('Escape')
  const matrix = state.objects.find((o) => o.objectKind === 'matrix')
  expect(matrix.matrixInk).toBe(RED)
  expect(matrix.inkMode).toBe('fixed')

  await selectTool(page, 'Formula')
  await clickOnCanvas(page, { x: 300, y: 380 })
  await page.getByLabel('LaTeX Formula:').fill('x^2')
  await page.getByRole('button', { name: 'Insert', exact: true }).click()
  state = await waitForState(page, (s) => s.objects.some((o) => o.latex === 'x^2'), { timeout: 15000 })
  const formula = state.objects.find((o) => o.latex === 'x^2')
  expect(formula.inkMode).toBe('fixed')
  expect(formula.vectorPaints.length).toBeGreaterThan(0)
  expect(new Set(formula.vectorPaints.map((paint) => paint.toLowerCase()))).toEqual(new Set([RED]))

  // Stamps keep their stored colours: nothing in the kit becomes red.
  const before = state.objects.length
  await insertStamp(page, 'Cartesian plane', { x: 620, y: 420 })
  state = await waitForState(page, (s) => s.objects.length === before + 1)
  const stamp = state.objects.at(-1)
  expect(stamp.inkMode).not.toBe('fixed')

  // Reload: the colours are saved with the board.
  await page.reload()
  state = await waitForState(page, (s) => s.objects.length === before + 1, { timeout: 15000 })
  expect(state.objects.find((o) => o.type === 'Rect').stroke).toBe(RED)
  expect(state.objects.find((o) => o.objectKind === 'matrix').matrixInk).toBe(RED)
  expect(state.objects.find((o) => o.latex === 'x^2').inkMode).toBe('fixed')
})

test('with Main selected, new elements keep the automatic board ink', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Matrix')
  await clickOnCanvas(page, { x: 400, y: 240 })
  const state = await waitForState(page, (s) => s.objects.some((o) => o.objectKind === 'matrix'))
  const matrix = state.objects.find((o) => o.objectKind === 'matrix')
  expect(matrix.inkMode).not.toBe('fixed')
  expect((await getBoardState(page)).objects.length).toBe(1)
})

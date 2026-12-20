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
import { selectTool, clickUndo } from './helpers/board.js'
import { canvasBox, clickOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'
import { emptyMatrixSize } from '../src/matrices/matrixPlacement.js'

const matrices = (state) => state.objects.filter((o) => o.objectKind === 'matrix')

async function insertMatrix(page, { x = 360, y = 240 } = {}) {
  await selectTool(page, 'Matrix')
  await clickOnCanvas(page, { x, y })
  await waitForState(page, (s) => matrices(s).length === 1)
  const cell = page.getByRole('textbox', { name: 'Matrix cell' })
  await expect(cell).toBeFocused()
  return cell
}

test('matrix tool inserts a matrix whose cells are typed in place', async ({ page }) => {
  await gotoBoard(page)
  const cell = await insertMatrix(page)
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true')

  for (const [index, value] of ['1', 'a', 'x^2', '0'].entries()) {
    await cell.fill(value)
    await page.keyboard.press(index < 3 ? 'Tab' : 'Enter')
  }
  await expect(cell).toBeHidden()
  const state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cells[1][1] === '0')
  expect(matrices(state)[0].matrixSpec.cells).toEqual([['1', 'a'], ['x^2', '0']])

  // Escape abandons an edit without touching the board.
  const matrix = matrices(state)[0]
  await clickOnCanvas(page, { x: Math.round(matrix.left + matrix.width * 0.3), y: Math.round(matrix.top + matrix.height * 0.25) })
  await expect(cell).toBeFocused()
  await expect(cell).toHaveValue('1')
  await cell.fill('changed')
  await page.keyboard.press('Escape')
  await expect(cell).toBeHidden()
  expect(matrices(await getBoardState(page))[0].matrixSpec.cells[0][0]).toBe('1')
})

test('selection panel changes rows, columns and border as undoable steps', async ({ page }) => {
  await gotoBoard(page)
  const cell = await insertMatrix(page)
  await page.keyboard.press('Escape')
  await expect(cell).toBeHidden()

  await page.getByRole('button', { name: 'Add row' }).click()
  await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.rows === 3)
  await page.getByRole('button', { name: 'Add column' }).click()
  await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cols === 3)
  await page.getByRole('button', { name: 'Remove row' }).click()
  await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.rows === 2)
  await page.getByRole('button', { name: 'Switch border to bars' }).click()
  let state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.border === 'bars')
  expect(matrices(state)[0].matrixSpec.cols).toBe(3)
  expect(state.history.tipType).toBe('replace')

  await clickUndo(page)
  state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.border === 'brackets')
  expect(matrices(state)[0].matrixSpec.rows).toBe(2)
  await clickUndo(page)
  await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.rows === 3)
})

test('double-click with the Formula tool converts a matrix into a formula', async ({ page }) => {
  await gotoBoard(page)
  const cell = await insertMatrix(page)
  for (const value of ['1', '0', '0']) {
    await cell.fill(value)
    await page.keyboard.press('Tab')
  }
  await cell.fill('1')
  await page.keyboard.press('Enter')
  let state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cells[1][1] === '1')
  const matrix = matrices(state)[0]

  await selectTool(page, 'Formula')
  await clickOnCanvas(page, {
    x: Math.round(matrix.left + matrix.width / 2),
    y: Math.round(matrix.top + matrix.height / 2),
    clickCount: 2,
  })
  state = await waitForState(page, (s) => s.objects.length === 1 && Boolean(s.objects[0].latex), { timeout: 15000 })
  expect(state.objects[0].latex).toBe('\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}')
  expect(state.objects[0].mathboardId).toBe(matrix.mathboardId)
  await expect(page.getByLabel('LaTeX Formula:')).toBeHidden()

  await clickUndo(page)
  await waitForState(page, (s) => matrices(s).length === 1)
})

test('remove row and column act on the selected cell', async ({ page }) => {
  await gotoBoard(page)
  const cell = await insertMatrix(page)
  for (const [index, value] of ['a', 'b', 'c', 'd'].entries()) {
    await cell.fill(value)
    await page.keyboard.press(index < 3 ? 'Tab' : 'Enter')
  }
  let state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cells[1][1] === 'd')
  let matrix = matrices(state)[0]
  await expect(page.getByRole('button', { name: 'Switch border to bars' })).toBeVisible()

  // Click the top-left cell, then remove its row while the cell is open.
  await clickOnCanvas(page, { x: Math.round(matrix.left + matrix.width * 0.3), y: Math.round(matrix.top + matrix.height * 0.25) })
  await expect(cell).toHaveValue('a')
  await page.getByRole('button', { name: 'Remove row' }).click()
  state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.rows === 1)
  expect(matrices(state)[0].matrixSpec.cells).toEqual([['c', 'd']])
  await expect(cell).toHaveValue('c')

  await page.getByRole('button', { name: 'Remove column' }).click()
  state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cols === 1)
  expect(matrices(state)[0].matrixSpec.cells).toEqual([['d']])
  await page.keyboard.press('Escape')

  // Clicking the empty board forgets the cell; removal falls back to the end.
  await page.getByRole('button', { name: 'Add column' }).click()
  await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cols === 2)
  matrix = matrices(await getBoardState(page))[0]
  await clickOnCanvas(page, { x: 900, y: 600 })
  await clickOnCanvas(page, { x: Math.round(matrix.left + 2), y: Math.round(matrix.top + matrix.height / 2) })
  await page.getByRole('button', { name: 'Remove column' }).click()
  state = await waitForState(page, (s) => matrices(s)[0]?.matrixSpec.cols === 1)
  expect(matrices(state)[0].matrixSpec.cells).toEqual([['d']])
})

test('dragging with the matrix tool creates a matrix exactly the size of the dragged preview', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Matrix')
  const box = await canvasBox(page)
  const target = emptyMatrixSize({ rows: 3, cols: 4 })
  await page.mouse.move(box.x + 300, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 300 + target.width, box.y + 200 + target.height, { steps: 10 })
  await page.mouse.up()
  const state = await waitForState(page, (s) => matrices(s).length === 1)
  const matrix = matrices(state)[0]
  expect(matrix.matrixSpec.rows).toBe(3)
  expect(matrix.matrixSpec.cols).toBe(4)
  expect(Math.abs(matrix.left - 300)).toBeLessThan(3)
  expect(Math.abs(matrix.top - 200)).toBeLessThan(3)
  expect(Math.abs(matrix.width - target.width)).toBeLessThan(3)
  expect(Math.abs(matrix.height - target.height)).toBeLessThan(3)
  await expect(page.getByRole('textbox', { name: 'Matrix cell' })).toBeFocused()

  // Escape during a drag places nothing.
  await page.keyboard.press('Escape')
  await selectTool(page, 'Matrix')
  await page.mouse.move(box.x + 300, box.y + 450)
  await page.mouse.down()
  await page.mouse.move(box.x + 500, box.y + 560, { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(matrices(await getBoardState(page))).toHaveLength(1)
})

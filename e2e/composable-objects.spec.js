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
import { canvasBox, clickOnCanvas, waitForState } from './helpers/canvas.js'

const ofKind = (state, kind) => state.objects.filter((o) => o.objectKind === kind)

test('LaTeX typed in a matrix cell is drawn as a formula', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Matrix')
  await clickOnCanvas(page, { x: 360, y: 240 })
  const cell = page.getByRole('textbox', { name: 'Matrix cell' })
  await expect(cell).toBeFocused()
  for (const [index, value] of ['\\frac{1}{2}', 'a', 'x^2', '0'].entries()) {
    await cell.fill(value)
    await page.keyboard.press(index < 3 ? 'Tab' : 'Enter')
  }
  const state = await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[1][1] === '0'
    && ofKind(s, 'matrix')[0]?.fieldFormulaCount === 2)
  expect(ofKind(state, 'matrix')[0].matrixSpec.cells).toEqual([['\\frac{1}{2}', 'a'], ['x^2', '0']])
  await page.screenshot({ path: test.info().outputPath('matrix-with-formulas.png') })
})

test('a graph shows its legend below the frame', async ({ page }) => {
  await gotoBoard(page)
  await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects([{
    type: 'plot', syntax: 'latex-v1', latex: 'x^2-5x+6',
    mathWindow: { xMin: -6, xMax: 6, yMin: -4, yMax: 4 }, frame: { width: 360, height: 240 },
    axes: true, grid: true, legend: 'Graph of $f(x) = x^2 - 5x + 6$', left: 300, top: 120,
  }]))
  const state = await waitForState(page, (s) => ofKind(s, 'plot')[0]?.fieldFormulaCount === 1)
  const plot = ofKind(state, 'plot')[0]
  expect(plot.plotSpec.legend).toBe('Graph of $f(x) = x^2 - 5x + 6$')
  expect(plot.height).toBeGreaterThan(240)
  await page.screenshot({ path: test.info().outputPath('graph-with-legend.png') })
})

test('dragging a formula onto a matrix cell puts it in that cell, undone in one step', async ({ page }) => {
  await gotoBoard(page)
  await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects([
    { type: 'matrix', rows: 2, cols: 2, cells: [['1', '2'], ['3', '4']], left: 300, top: 150 },
    { type: 'formula', latex: '\\sqrt{2}', left: 600, top: 400 },
  ]))
  let state = await waitForState(page, (s) => ofKind(s, 'matrix').length === 1 && s.objects.some((o) => o.latex === '\\sqrt{2}'))
  const matrix = ofKind(state, 'matrix')[0]
  const formula = state.objects.find((o) => o.latex === '\\sqrt{2}')
  const box = await canvasBox(page)
  await page.mouse.move(box.x + formula.left + formula.width / 2, box.y + formula.top + formula.height / 2)
  await page.mouse.down()
  // Bottom-right cell of the matrix.
  await page.mouse.move(box.x + matrix.left + matrix.width * 0.72, box.y + matrix.top + matrix.height * 0.75, { steps: 15 })
  await page.mouse.up()
  state = await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[1][1] === '\\sqrt{2}')
  expect(state.objects.some((o) => o.latex === '\\sqrt{2}')).toBe(false)
  expect(ofKind(state, 'matrix')[0].fieldFormulaCount).toBe(1)
  await page.screenshot({ path: test.info().outputPath('formula-dropped-in-cell.png') })

  await clickUndo(page)
  state = await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[1][1] === '4'
    && s.objects.some((o) => o.latex === '\\sqrt{2}'))
  const restored = state.objects.find((o) => o.latex === '\\sqrt{2}')
  expect(Math.abs(restored.left - formula.left)).toBeLessThan(2)
})

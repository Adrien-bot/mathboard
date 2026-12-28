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

test('a long graph legend wraps onto several lines within the graph width', async ({ page }) => {
  await gotoBoard(page)
  await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects([{
    type: 'plot', syntax: 'latex-v1', latex: '\\sin(x)',
    mathWindow: { xMin: -6, xMax: 6, yMin: -2, yMax: 2 }, frame: { width: 240, height: 160 },
    axes: true, grid: true, left: 300, top: 120,
    legend: 'The graph of $f(x) = \\sin(x)$ repeats every $2\\pi$, so it is periodic with period $2\\pi$',
  }]))
  const state = await waitForState(page, (s) => ofKind(s, 'plot')[0]?.fieldFormulaCount === 3)
  const plot = ofKind(state, 'plot')[0]
  // Three lines or more of legend under a 160 px frame, and no wider than the frame.
  expect(plot.height).toBeGreaterThan(160 + 3 * 18)
  // The frame border's stroke adds a few pixels.
  expect(plot.width).toBeLessThanOrEqual(246)
  await page.screenshot({ path: test.info().outputPath('graph-legend-wrapped.png') })
})

test('dragging a formula over a matrix cell highlights that cell', async ({ page }) => {
  await gotoBoard(page)
  await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects([
    { type: 'matrix', rows: 2, cols: 2, cells: [['1', '2'], ['3', '4']], left: 300, top: 150 },
    { type: 'formula', latex: '\\pi', left: 600, top: 400 },
  ]))
  const state = await waitForState(page, (s) => ofKind(s, 'matrix').length === 1 && s.objects.some((o) => o.latex === '\\pi'))
  const matrix = ofKind(state, 'matrix')[0]
  const formula = state.objects.find((o) => o.latex === '\\pi')
  const box = await canvasBox(page)
  const target = { x: box.x + matrix.left + matrix.width * 0.72, y: box.y + matrix.top + matrix.height * 0.25 }
  const pixel = () => page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('canvas.lower-canvas')
    const rect = canvas.getBoundingClientRect()
    const ratio = canvas.width / rect.width
    return Array.from(canvas.getContext('2d').getImageData((x - rect.left) * ratio, (y - rect.top) * ratio, 1, 1).data)
  }, { x: target.x + 12, y: target.y + 12 })
  const before = await pixel()
  await page.mouse.move(box.x + formula.left + formula.width / 2, box.y + formula.top + formula.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 15 })
  await expect.poll(async () => {
    const [r, g, b] = await pixel()
    return b - r
  }).toBeGreaterThan(before[2] - before[0] + 5)
  await page.screenshot({ path: test.info().outputPath('drag-highlight.png') })
  await page.mouse.up()
  await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[0][1] === '\\pi')
})

test('picking the Formula tool while a matrix cell is selected writes the formula into that cell', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Matrix')
  await clickOnCanvas(page, { x: 360, y: 240 })
  const cell = page.getByRole('textbox', { name: 'Matrix cell' })
  await expect(cell).toBeFocused()
  await cell.fill('1')
  await page.keyboard.press('Tab')
  await expect(cell).toBeFocused()

  await selectTool(page, 'Formula')
  const latexInput = page.getByLabel('LaTeX Formula:')
  await expect(latexInput).toBeVisible()
  await latexInput.fill('\\frac{a}{b}')
  await page.getByRole('button', { name: 'Update', exact: true }).click()
  let state = await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[0][1] === '\\frac{a}{b}'
    && ofKind(s, 'matrix')[0]?.fieldFormulaCount === 1)
  expect(state.objects.filter((o) => o.latex)).toHaveLength(0)
  expect(ofKind(state, 'matrix')[0].matrixSpec.cells[0][0]).toBe('1')

  // With the Formula tool still on, clicking another cell edits that cell's formula.
  const matrix = ofKind(state, 'matrix')[0]
  await clickOnCanvas(page, { x: Math.round(matrix.left + matrix.width * 0.3), y: Math.round(matrix.top + matrix.height * 0.75) })
  await expect(latexInput).toBeVisible()
  await latexInput.fill('\\sqrt{3}')
  await page.getByRole('button', { name: 'Update', exact: true }).click()
  state = await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[1][0] === '\\sqrt{3}')
  expect(state.objects.filter((o) => o.latex)).toHaveLength(0)
  await page.screenshot({ path: test.info().outputPath('formula-tool-into-cell.png') })

  // One undo removes the last cell formula only.
  await clickUndo(page)
  await waitForState(page, (s) => ofKind(s, 'matrix')[0]?.matrixSpec.cells[1][0] === ''
    && ofKind(s, 'matrix')[0]?.matrixSpec.cells[0][1] === '\\frac{a}{b}')
})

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

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { selectTool, clickUndo, clickRedo } from './helpers/board.js'
import { canvasBox, clickOnCanvas, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

const paths = (state) => state.objects.filter((o) => o.type === 'Path')
const formulas = (state) => state.objects.filter((o) => o.formulaType === 'katex-formula')

async function drawHandwriting(page) {
  await selectTool(page, 'Pen')
  await dragOnCanvas(page, { x1: 300, y1: 220, x2: 340, y2: 260 })
  await dragOnCanvas(page, { x1: 360, y1: 220, x2: 400, y2: 260 })
  return waitForState(page, (s) => paths(s).length === 2)
}

async function texifyRegion(page) {
  await page.keyboard.press('x')
  await expect(page.getByRole('button', { name: 'Texify', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dragOnCanvas(page, { x1: 280, y1: 200, x2: 420, y2: 280 })
  return page.getByRole('dialog', { name: 'Texify suggestion' })
}

test('Texify sits between Text and Formula and is selected with X', async ({ page }) => {
  await gotoBoard(page)
  const names = await page.locator('button.tool-button').evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')))
  const text = names.indexOf('Text')
  expect(names[text + 1]).toBe('Texify')
  expect(names[text + 2]).toBe('Formula')
  await page.keyboard.press('x')
  await expect(page.getByRole('button', { name: 'Texify', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('Accept replaces the strokes with one formula; one Undo brings the strokes back', async ({ page }) => {
  await gotoBoard(page)
  const before = await drawHandwriting(page)
  const dialog = await texifyRegion(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Suggestion x^{2}+1', exact: true })).toBeVisible()
  const calls = await page.evaluate(() => window.__MATHBOARD_E2E_TEXIFY__.calls)
  expect(calls[0].strokes).toBeGreaterThanOrEqual(2)
  expect(calls[0].height).toBeGreaterThan(30)

  await dialog.getByRole('button', { name: 'Accept' }).click()
  let state = await waitForState(page, (s) => formulas(s).length === 1, { timeout: 15000 })
  expect(paths(state)).toHaveLength(0)
  expect(formulas(state)[0].latex).toBe('x^{2}+1')
  expect(state.history.length).toBe(before.history.length + 1)
  expect(state.history.tipType).toBe('replace-many')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Texify', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await clickUndo(page)
  state = await waitForState(page, (s) => formulas(s).length === 0 && paths(s).length === 2)
  await clickRedo(page)
  state = await waitForState(page, (s) => formulas(s).length === 1 && paths(s).length === 0)
})

test('Retry shows the next suggestion; Enter accepts it', async ({ page }) => {
  await gotoBoard(page)
  await drawHandwriting(page)
  const dialog = await texifyRegion(page)
  await expect(dialog.getByRole('button', { name: 'Suggestion x^{2}+1', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await expect(dialog.getByRole('button', { name: 'Suggestion y', exact: true })).toBeVisible()
  await page.keyboard.press('Enter')
  const state = await waitForState(page, (s) => formulas(s).length === 1, { timeout: 15000 })
  expect(formulas(state)[0].latex).toBe('y')
})

test('Cancel and Escape leave the board unchanged', async ({ page }) => {
  await gotoBoard(page)
  const before = await drawHandwriting(page)
  let dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  dialog = await texifyRegion(page)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('r')
  await expect(page.getByRole('button', { name: 'Texify', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const after = await getBoardState(page)
  expect(after.objects).toEqual(before.objects)
  expect(after.history).toEqual(before.history)
})

test('Edit opens the formula editor and inserts the corrected formula in place of the strokes', async ({ page }) => {
  await gotoBoard(page)
  await drawHandwriting(page)
  const dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Edit' }).click()
  const latexInput = page.getByLabel('LaTeX Formula:')
  await expect(latexInput).toHaveValue('x^{2}+1')
  await latexInput.fill('x^{2}+2')
  await page.getByRole('button', { name: 'Insert', exact: true }).click()
  const state = await waitForState(page, (s) => formulas(s).length === 1, { timeout: 15000 })
  expect(paths(state)).toHaveLength(0)
  expect(formulas(state)[0].latex).toBe('x^{2}+2')
})

const readCorrections = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('mathboard-texify')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const request = open.result.transaction('corrections').objectStore('corrections').getAll()
    request.onsuccess = () => { open.result.close(); resolve(request.result) }
    request.onerror = () => reject(request.error)
  }
}))

test('once opted in, a later edit of a Texify formula keeps only the final LaTeX with the original strokes, on this device', async ({ page }) => {
  await gotoBoard(page)
  await page.evaluate(() => localStorage.setItem('mathboard.texify', JSON.stringify({ saveCorrections: true })))
  await drawHandwriting(page)
  let dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Accept' }).click()
  let state = await waitForState(page, (s) => formulas(s).length === 1, { timeout: 15000 })
  await expect.poll(async () => (await readCorrections(page)).length).toBe(1)

  const latexInput = page.getByLabel('LaTeX Formula:')
  await selectTool(page, 'Select')
  for (const latex of ['x^{3}+1', 'x^{3}+2']) {
    const formula = formulas(state)[0]
    await clickOnCanvas(page, { x: Math.round(formula.left + formula.width / 2), y: Math.round(formula.top + formula.height / 2), clickCount: 2 })
    await latexInput.fill(latex)
    await page.getByRole('button', { name: 'Update', exact: true }).click()
    state = await waitForState(page, (s) => formulas(s)[0]?.latex === latex, { timeout: 15000 })
  }
  await expect.poll(async () => (await readCorrections(page))[0]?.latex).toBe('x^{3}+2')
  const [record] = await readCorrections(page)
  expect(record.recognizedLatex).toBe('x^{2}+1')
  expect(record.edited).toBe(true)
  expect(record.strokes.length).toBeGreaterThanOrEqual(2)

  // The count shows in the recognizer settings; Export downloads only the edited samples.
  await drawHandwriting(page)
  dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Recognizer settings' }).click()
  await expect(dialog.getByText('1 corrected formula saved on this device.')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export' }).click()])
  const exported = JSON.parse(await (await download.createReadStream()).toArray().then((parts) => Buffer.concat(parts).toString('utf8')))
  expect(exported.samples).toHaveLength(1)
  expect(exported.samples[0].latex).toBe('x^{3}+2')
  await dialog.getByRole('button', { name: 'Clear' }).click()
  await dialog.getByRole('button', { name: 'Confirm delete' }).click()
  await expect(dialog.getByText('0 corrected formulas saved on this device.')).toBeVisible()
})

test('no correction is kept by default', async ({ page }) => {
  await gotoBoard(page)
  await drawHandwriting(page)
  const dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('LaTeX Formula:').fill('x^{2}+2')
  await page.getByRole('button', { name: 'Insert', exact: true }).click()
  await waitForState(page, (s) => formulas(s).length === 1, { timeout: 15000 })
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => indexedDB.databases().then((list) => list.some((db) => db.name === 'mathboard-texify')))).toBe(false)
})

test('a region without handwriting says so and changes nothing', async ({ page }) => {
  const before = await gotoBoard(page)
  await page.keyboard.press('x')
  await dragOnCanvas(page, { x1: 500, y1: 400, x2: 600, y2: 460 })
  await expect(page.getByText('No handwriting in this area.')).toBeVisible()
  const after = await getBoardState(page)
  expect(after.objects).toEqual(before.objects)
  expect(after.history).toEqual(before.history)
})

test('X typed in a text box does not start Texify', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Text')
  const box = await canvasBox(page)
  await page.mouse.click(box.x + 320, box.y + 220)
  const textarea = page.locator('textarea').first()
  await expect(textarea).toBeAttached()
  await page.keyboard.type('x')
  await expect(page.getByRole('button', { name: 'Texify', exact: true })).toHaveAttribute('aria-pressed', 'false')
})

test('a suggestion that cannot be placed keeps the review open with an error, and Edit can fix it', async ({ page }) => {
  await gotoBoard(page)
  await page.evaluate(() => { window.__MATHBOARD_E2E_TEXIFY__ = { candidates: ['\\frac{1}'] } })
  await drawHandwriting(page)
  const dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Accept' }).click()
  await expect(dialog.getByRole('alert')).toContainText('could not be rendered')
  let state = await getBoardState(page)
  expect(paths(state)).toHaveLength(2)
  expect(formulas(state)).toHaveLength(0)

  await dialog.getByRole('button', { name: 'Edit' }).click()
  const latexInput = page.getByLabel('LaTeX Formula:')
  await latexInput.fill('\\frac{1}{2}')
  await page.getByRole('button', { name: 'Insert', exact: true }).click()
  state = await waitForState(page, (s) => formulas(s).length === 1, { timeout: 15000 })
  expect(paths(state)).toHaveLength(0)
  await expect(dialog).toHaveCount(0)
})

test('a "?" next to the MyScript keys explains where to get them', async ({ page }) => {
  await gotoBoard(page)
  await drawHandwriting(page)
  const dialog = await texifyRegion(page)
  await dialog.getByRole('button', { name: 'Recognizer settings' }).click()
  await dialog.getByRole('radio', { name: /MyScript Cloud/ }).check()
  const help = dialog.getByRole('button', { name: 'Where do I get MyScript keys?' })
  await expect(help).toHaveAttribute('aria-expanded', 'false')
  await help.click()
  await expect(help).toHaveAttribute('aria-expanded', 'true')
  await expect(dialog.getByRole('link', { name: 'developer.myscript.com' })).toHaveAttribute('href', 'https://developer.myscript.com/getting-started/web')
  await expect(dialog.getByRole('link', { name: 'MyScript Cloud dashboard' })).toHaveAttribute('href', 'https://cloud.myscript.com/')
  await help.click()
  await expect(dialog.getByRole('link', { name: 'developer.myscript.com' })).toHaveCount(0)
})

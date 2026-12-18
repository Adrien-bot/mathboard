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
import { clickUndo, selectShape, selectTool } from './helpers/board.js'
import { canvasBox, clickOnCanvas, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

const isStamp = (o) => o.type === 'Group' && o.childCount === 2

async function drawRectAndFormula(page) {
  await selectShape(page, 'Rectangle')
  await dragOnCanvas(page, { x1: 200, y1: 160, x2: 300, y2: 240 })
  await waitForState(page, (s) => s.objects.some((o) => o.type === 'Rect'))
  await selectTool(page, 'Formula')
  await clickOnCanvas(page, { x: 360, y: 200 })
  await page.getByLabel('LaTeX Formula:').fill('x^2')
  await page.getByRole('button', { name: 'Insert', exact: true }).click()
  await waitForState(page, (s) => s.objects.some((o) => o.latex === 'x^2'), { timeout: 15000 })
}

async function saveSelectionAsStamp(page, name) {
  await selectTool(page, 'Select')
  await page.keyboard.press('ControlOrMeta+A')
  await page.getByRole('button', { name: 'Save as stamp', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Save as stamp' })
  await dialog.getByLabel(/Name/).fill(name)
  await dialog.getByRole('button', { name: 'Save stamp' }).click()
  await expect(dialog).toBeHidden()
}

async function openStampsMenu(page) {
  const stamps = page.getByRole('button', { name: 'Stamps', exact: true })
  if (await page.getByRole('group', { name: 'Stamp kits' }).count() === 0) await stamps.click()
  await expect(page.getByRole('group', { name: 'Stamp kits' })).toBeVisible()
}

async function placeStamp(page, name, at) {
  await openStampsMenu(page)
  await page.getByRole('group', { name: 'Stamp kits' }).getByRole('button', { name, exact: true }).click()
  await clickOnCanvas(page, at)
}

test('a selection saved as a stamp is in the Stamps menu on every board and inserts as one undo step', async ({ page, context }) => {
  await gotoBoard(page)
  await drawRectAndFormula(page)
  await saveSelectionAsStamp(page, 'Triangle with formula')

  const before = (await getBoardState(page)).objects.length
  await placeStamp(page, 'Triangle with formula', { x: 520, y: 380 })
  let state = await waitForState(page, (s) => s.objects.length === before + 1, { timeout: 15000 })
  const stamp = state.objects.at(-1)
  expect(isStamp(stamp)).toBe(true)
  expect(stamp.children.some((child) => child.latex === 'x^2')).toBe(true)
  expect(state.history.tipType).toBe('add')

  await clickUndo(page)
  await waitForState(page, (s) => s.objects.length === before)

  // A new board (fresh tab) still offers the stamp.
  const other = await context.newPage()
  await gotoBoard(other)
  expect((await getBoardState(other)).objects).toHaveLength(0)
  await placeStamp(other, 'Triangle with formula', { x: 400, y: 300 })
  state = await waitForState(other, (s) => s.objects.length === 1, { timeout: 15000 })
  expect(isStamp(state.objects[0])).toBe(true)

  // And after reloading the app.
  await other.reload()
  await openStampsMenu(other)
  await expect(other.getByRole('button', { name: 'Triangle with formula', exact: true })).toBeVisible()
})

test('stamp settings set a shortcut, refuse taken keys, rename and delete', async ({ page }) => {
  await gotoBoard(page)
  await drawRectAndFormula(page)
  await saveSelectionAsStamp(page, 'Number line')

  await openStampsMenu(page)
  await page.getByRole('button', { name: 'Stamp settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Stamp settings' })
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'Shortcut for Number line' }).click()
  await page.keyboard.press('t') // the Wacom pad's Text key
  await expect(dialog.getByRole('alert')).toContainText('already a MathBoard shortcut')
  await page.keyboard.press('ControlOrMeta+c')
  await expect(dialog.getByRole('alert')).toContainText('browser')
  await page.keyboard.press('q')
  await expect(dialog.getByRole('button', { name: 'Shortcut for Number line' })).toHaveText('Q')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // The shortcut inserts the stamp under the pointer.
  const box = await canvasBox(page)
  await page.mouse.move(box.x + 600, box.y + 400)
  const before = (await getBoardState(page)).objects.length
  await page.keyboard.press('q')
  const state = await waitForState(page, (s) => s.objects.length === before + 1, { timeout: 15000 })
  expect(isStamp(state.objects.at(-1))).toBe(true)

  // Rename, then delete.
  await openStampsMenu(page)
  await page.getByRole('button', { name: 'Stamp settings' }).click()
  const name = dialog.getByRole('textbox', { name: 'Name of Number line' })
  await name.fill('Axis')
  await name.press('Enter')
  await expect(dialog.getByRole('textbox', { name: 'Name of Axis' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete Axis' }).click()
  await expect(dialog.getByText('No custom stamps yet')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await openStampsMenu(page)
  await expect(page.getByRole('button', { name: 'Axis', exact: true })).toHaveCount(0)
  // The key is free again: nothing is inserted.
  await page.keyboard.press('Escape')
  const count = (await getBoardState(page)).objects.length
  await page.keyboard.press('q')
  await page.waitForTimeout(300)
  expect((await getBoardState(page)).objects.length).toBe(count)
})

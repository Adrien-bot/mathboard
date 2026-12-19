/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { canvasBox, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

/** Number of clearly red pixels on the laser overlay. */
function redPixels(page) {
  return page.evaluate(() => {
    let count = 0
    for (const canvas of document.querySelectorAll('canvas.laser-overlay')) {
      if (!canvas.width || !canvas.height) continue
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 40 && data[i] > 180 && data[i + 1] < 120 && data[i + 2] < 120) count += 1
      }
    }
    return count
  })
}

test('holding Shift while drawing with the pen points with the laser instead of drawing a line', async ({ page }) => {
  await gotoBoard(page)
  const pen = page.getByRole('button', { name: 'Pen', exact: true })
  await page.keyboard.press('p')
  await expect(pen).toHaveAttribute('title', 'Pen (P)')
  const before = await getBoardState(page)

  await page.keyboard.down('Shift')
  await dragOnCanvas(page, { x1: 300, y1: 220, x2: 460, y2: 300 })
  await page.keyboard.up('Shift')
  await expect.poll(() => redPixels(page)).toBeGreaterThan(50)
  const after = await getBoardState(page)
  expect(after.objects.length).toBe(before.objects.length)
  expect(after.history).toEqual(before.history)
  // The pen stays the pen.
  await expect(pen).toHaveAttribute('title', 'Pen (P)')

  // Without Shift it draws ink again.
  await dragOnCanvas(page, { x1: 300, y1: 320, x2: 420, y2: 360 })
  await waitForState(page, s => s.objects.length === before.objects.length + 1)
})

test('the line style menu sets dash and thickness for new strokes and restyles the selection', async ({ page }) => {
  await gotoBoard(page)
  const styleButton = page.getByRole('img', { name: 'Pen color' })
  await page.keyboard.press('p')

  await styleButton.hover()
  await page.getByRole('button', { name: 'Dashed line' }).click()
  await styleButton.hover()
  await page.getByRole('button', { name: 'Bold thickness' }).click()
  await expect(page.getByRole('button', { name: 'Bold thickness' })).toHaveAttribute('aria-pressed', 'true')

  await dragOnCanvas(page, { x1: 300, y1: 220, x2: 440, y2: 260 })
  await waitForState(page, s => s.objects.length === 1)
  let stroke = (await getBoardState(page)).objects[0]
  expect(stroke.strokeWidth).toBe(7)
  expect(stroke.strokeDashArray).toEqual([28, 28])

  // Select it and make it dotted and fine: one undo step brings dashed bold back.
  await page.keyboard.press('v')
  const box = await canvasBox(page)
  await page.mouse.move(box.x + 250, box.y + 180)
  await page.mouse.down()
  await page.mouse.move(box.x + 500, box.y + 300, { steps: 8 })
  await page.mouse.up()
  await waitForState(page, s => s.active.selectionCount === 1)
  const historyBefore = (await getBoardState(page)).history

  await styleButton.hover()
  await page.getByRole('button', { name: 'Dotted line' }).click()
  stroke = (await getBoardState(page)).objects[0]
  expect(stroke.strokeWidth).toBe(7)
  expect(stroke.strokeDashArray).toEqual([0, 21])

  await page.getByRole('button', { name: 'Fine thickness' }).click()
  stroke = (await getBoardState(page)).objects[0]
  expect(stroke.strokeWidth).toBe(2)
  expect(stroke.strokeDashArray).toEqual([0, 6])

  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await waitForState(page, s => s.history.step === historyBefore.step)
  stroke = (await getBoardState(page)).objects[0]
  expect(stroke.strokeWidth).toBe(7)
  expect(stroke.strokeDashArray).toEqual([28, 28])
})

test('shapes follow the line style', async ({ page }) => {
  await gotoBoard(page)
  const styleButton = page.getByRole('img', { name: 'Pen color' })
  await styleButton.hover()
  await page.getByRole('button', { name: 'Dashed line' }).click()
  await page.keyboard.press('s')
  await dragOnCanvas(page, { x1: 300, y1: 200, x2: 420, y2: 300 })
  await waitForState(page, s => s.objects.length === 1)
  const shape = (await getBoardState(page)).objects[0]
  expect(shape.strokeWidth).toBe(2)
  expect(shape.strokeDashArray).toEqual([8, 8])
})

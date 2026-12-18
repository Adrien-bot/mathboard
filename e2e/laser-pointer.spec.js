/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { test, expect } from '@playwright/test'
import { gotoBoard, seedBoardStorage } from './fixtures.js'
import { dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'
import { installFakeLiveRelay } from './helpers/liveRelay.js'

/** Number of clearly red pixels on a laser overlay canvas. */
function redPixels(page, selector) {
  return page.evaluate((sel) => {
    const canvases = [...document.querySelectorAll(sel)]
    let count = 0
    for (const canvas of canvases) {
      if (!canvas.width || !canvas.height) continue
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 40 && data[i] > 180 && data[i + 1] < 120 && data[i + 2] < 120) count += 1
      }
    }
    return count
  }, selector)
}

test('Shift+P switches the pen to the laser, which leaves no object or undo step and fades out', async ({ page }) => {
  await gotoBoard(page)
  const pen = page.getByRole('button', { name: 'Pen', exact: true })
  await page.keyboard.press('p')
  await expect(pen).toHaveAttribute('aria-pressed', 'true')
  await expect(pen).toHaveAttribute('title', 'Pen (P)')

  await page.keyboard.press('Shift+P')
  // Same rail button, now in laser mode.
  await expect(pen).toHaveAttribute('aria-pressed', 'true')
  await expect(pen).toHaveAttribute('title', 'Laser pointer (Shift+P)')

  const before = await getBoardState(page)
  await dragOnCanvas(page, { x1: 300, y1: 220, x2: 460, y2: 300 })
  await expect.poll(() => redPixels(page, 'canvas.laser-overlay')).toBeGreaterThan(50)
  const after = await getBoardState(page)
  expect(after.objects.length).toBe(before.objects.length)
  expect(after.history).toEqual(before.history)

  // Gone after five seconds.
  await expect.poll(() => redPixels(page, 'canvas.laser-overlay'), { timeout: 8000 }).toBe(0)

  // P goes back to drawing real ink.
  await page.keyboard.press('p')
  await expect(pen).toHaveAttribute('title', 'Pen (P)')
  await dragOnCanvas(page, { x1: 300, y1: 320, x2: 420, y2: 360 })
  await waitForState(page, s => s.objects.length === before.objects.length + 1)
})

test('the pen menu offers the laser, and a laser drag never selects or moves ink', async ({ page }) => {
  await gotoBoard(page)
  const pen = page.getByRole('button', { name: 'Pen', exact: true })
  await pen.click()
  await dragOnCanvas(page, { x1: 300, y1: 220, x2: 420, y2: 260 })
  await waitForState(page, s => s.objects.length === 1)
  const stroke = (await getBoardState(page)).objects[0]

  await pen.hover()
  await page.getByRole('button', { name: 'Laser pointer', exact: true }).click()
  await expect(pen).toHaveAttribute('title', 'Laser pointer (Shift+P)')
  // Drag straight across the stroke: it must stay where it is.
  await dragOnCanvas(page, { x1: 360, y1: 240, x2: 520, y2: 320 })
  const state = await getBoardState(page)
  expect(state.objects).toHaveLength(1)
  expect(state.objects[0].left).toBeCloseTo(stroke.left, 3)
  expect(state.objects[0].top).toBeCloseTo(stroke.top, 3)
  expect(state.active.selectionCount).toBe(0)

  await pen.hover()
  await page.getByRole('button', { name: 'Pen mode', exact: true }).click()
  await expect(pen).toHaveAttribute('title', 'Pen (P)')
})

test('students see the tutor laser live, without it becoming a board object', async ({ page: tutor, context }) => {
  const relay = await installFakeLiveRelay(context)
  await gotoBoard(tutor)
  await tutor.getByRole('button', { name: 'Share current board' }).click()
  await tutor.getByRole('button', { name: 'Start live session' }).click()
  const link = tutor.getByLabel('Student link')
  await expect(link).toHaveValue(/#live=/)
  const url = await link.inputValue()
  await tutor.getByRole('button', { name: 'Close share panel' }).click()

  const student = await context.newPage()
  await seedBoardStorage(student)
  await student.goto(url)
  await expect(student.getByRole('status').filter({ hasText: 'Live' }).first()).toHaveText('Live')
  await expect(student.locator('#live-board-summary')).toHaveText('0 objects on the board.')

  await tutor.keyboard.press('Shift+P')
  await dragOnCanvas(tutor, { x1: 300, y1: 220, x2: 460, y2: 300 })
  await expect.poll(() => relay.frames.filter(frame => frame.type === 5).length).toBeGreaterThan(0)
  await expect.poll(() => redPixels(student, '.live__ink')).toBeGreaterThan(50)
  // Nothing was published as a board change.
  expect(relay.frames.filter(frame => frame.type === 1)).toHaveLength(0)
  await expect(student.locator('#live-board-summary')).toHaveText('0 objects on the board.')
  await expect.poll(() => redPixels(student, '.live__ink'), { timeout: 8000 }).toBe(0)
})

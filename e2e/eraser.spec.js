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
import { selectTool, selectShape, clickUndo, clickRedo } from './helpers/board.js'
import { canvasBox, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

const paths = (state) => state.objects.filter((o) => o.type === 'Path')

async function drawTwoStrokes(page) {
  await selectTool(page, 'Pen')
  await dragOnCanvas(page, { x1: 300, y1: 200, x2: 460, y2: 200 })
  await dragOnCanvas(page, { x1: 300, y1: 360, x2: 460, y2: 360 })
  return waitForState(page, (s) => paths(s).length === 2)
}

/** Sends the pointer events a pen's eraser end produces (buttons bit 32). */
async function penEraserDrag(page, { x1, y1, x2, y2 }) {
  const box = await canvasBox(page)
  await page.evaluate(({ x1, y1, x2, y2 }) => {
    const target = document.querySelector('canvas.upper-canvas')
    const base = { pointerId: 7, pointerType: 'pen', bubbles: true, cancelable: true, composed: true }
    target.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: x1, clientY: y1, button: 5, buttons: 32 }))
    for (let i = 1; i <= 10; i += 1) {
      const x = x1 + (x2 - x1) * i / 10, y = y1 + (y2 - y1) * i / 10
      window.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: x, clientY: y, button: -1, buttons: 32 }))
    }
    window.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: x2, clientY: y2, button: 5, buttons: 0 }))
  }, { x1: box.x + x1, y1: box.y + y1, x2: box.x + x2, y2: box.y + y2 })
}

test('eraser cuts only the part of a stroke it passes over, in one undoable step', async ({ page }) => {
  await gotoBoard(page)
  const before = await drawTwoStrokes(page)
  const [top, bottom] = paths(before).sort((a, b) => a.top - b.top)

  await page.keyboard.press('e')
  await expect(page.getByRole('button', { name: 'Eraser', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // Cross the middle of the top stroke only.
  await dragOnCanvas(page, { x1: 380, y1: 160, x2: 380, y2: 240 })
  let state = await waitForState(page, (s) => paths(s).length === 3)
  const ids = paths(state).map((o) => o.mathboardId)
  expect(ids).toContain(bottom.mathboardId)
  expect(ids).not.toContain(top.mathboardId)
  const pieces = paths(state).filter((o) => o.mathboardId !== bottom.mathboardId)
    .sort((a, b) => a.left - b.left)
  // Two long pieces on either side of a gap the size of the eraser.
  expect(pieces[0].width + pieces[1].width).toBeLessThan(top.width - 10)
  expect(pieces[0].width + pieces[1].width).toBeGreaterThan(top.width - 40)
  expect(pieces[0].width).toBeGreaterThan(40)
  expect(pieces[1].width).toBeGreaterThan(40)
  expect(state.history.tipType).toBe('erase')

  await clickUndo(page)
  state = await waitForState(page, (s) => paths(s).length === 2)
  expect(paths(state).map((o) => o.mathboardId).sort()).toEqual([top.mathboardId, bottom.mathboardId].sort())
  expect(paths(state).every((o) => (o.opacity ?? 1) === 1)).toBe(true)

  await clickRedo(page)
  state = await waitForState(page, (s) => paths(s).length === 3)
  expect(paths(state).map((o) => o.mathboardId).sort()).toEqual(ids.sort())
})

test('eraser over the end of a stroke shortens it; shapes are removed whole', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Pen')
  await dragOnCanvas(page, { x1: 300, y1: 200, x2: 460, y2: 200 })
  await selectShape(page, 'Rectangle')
  await dragOnCanvas(page, { x1: 300, y1: 300, x2: 420, y2: 380 })
  const before = await waitForState(page, (s) => s.objects.length === 2)
  const stroke = paths(before)[0]

  await selectTool(page, 'Eraser')
  // Rub out the last stretch of the stroke, then cross the rectangle's left edge.
  await dragOnCanvas(page, { x1: 420, y1: 200, x2: 480, y2: 200 })
  let state = await waitForState(page, (s) => paths(s).length === 1 && paths(s)[0].mathboardId !== stroke.mathboardId)
  expect(paths(state)[0].width).toBeLessThan(stroke.width - 30)
  expect(paths(state)[0].width).toBeGreaterThan(stroke.width - 70)

  await dragOnCanvas(page, { x1: 280, y1: 340, x2: 320, y2: 340 })
  state = await waitForState(page, (s) => s.objects.length === 1)
  expect(state.objects[0].type).toBe('Path')
})

test('escape during an eraser drag keeps every stroke', async ({ page }) => {
  await gotoBoard(page)
  await drawTwoStrokes(page)
  await selectTool(page, 'Eraser')
  const box = await canvasBox(page)
  await page.mouse.move(box.x + 380, box.y + 160)
  await page.mouse.down()
  await page.mouse.move(box.x + 380, box.y + 400, { steps: 12 })
  // Mid-drag the strokes are already shown cut.
  expect(paths(await getBoardState(page)).length).toBe(4)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  const state = await getBoardState(page)
  expect(paths(state)).toHaveLength(2)
  expect(paths(state).every((o) => (o.opacity ?? 1) === 1)).toBe(true)
})

test("the pen's eraser end erases while the Pen tool stays selected", async ({ page }) => {
  await gotoBoard(page)
  const before = await drawTwoStrokes(page)
  const bottom = paths(before).sort((a, b) => a.top - b.top)[1]

  await penEraserDrag(page, { x1: 380, y1: 320, x2: 380, y2: 400 })
  const state = await waitForState(page, (s) => paths(s).length === 3)
  expect(paths(state).map((o) => o.mathboardId)).not.toContain(bottom.mathboardId)
  await expect(page.getByRole('button', { name: 'Pen', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // The pen tip still draws afterwards.
  await dragOnCanvas(page, { x1: 520, y1: 200, x2: 600, y2: 260 })
  await waitForState(page, (s) => paths(s).length === 4)
})

test('the eraser offers only a size, and a bigger eraser cuts a wider gap without changing the pen', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Pen')
  await dragOnCanvas(page, { x1: 260, y1: 260, x2: 520, y2: 260 })
  await waitForState(page, (s) => paths(s).length === 1)

  await page.keyboard.press('e')
  const sizeButton = page.getByRole('img', { name: 'Eraser size' })
  await sizeButton.hover()
  // No colours and no dash patterns for the eraser: only its size.
  await expect(page.getByRole('group', { name: 'Pen colors' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Dashed line' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Bold eraser' }).click()
  await expect(page.getByRole('button', { name: 'Bold eraser' })).toHaveAttribute('aria-pressed', 'true')

  await dragOnCanvas(page, { x1: 390, y1: 200, x2: 390, y2: 320 })
  const state = await waitForState(page, (s) => paths(s).length === 2)
  const [left, right] = paths(state).sort((a, b) => a.left - b.left)
  // A bold eraser is 3.5 times the fine one (10 px radius): the gap is ~70 px.
  expect(right.left - (left.left + left.width)).toBeGreaterThan(50)

  // The pen keeps its own thickness and its colour/style menu.
  await page.keyboard.press('p')
  await page.getByRole('img', { name: 'Pen color' }).hover()
  await expect(page.getByRole('button', { name: 'Fine thickness' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Dashed line' })).toBeVisible()
})

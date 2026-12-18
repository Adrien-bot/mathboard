/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { clickUndo, clickRedo, selectTool } from './helpers/board.js'
import { canvasBox, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'
import { buildTestPdf, dropFileOnBoard, sendPictureToBoard } from './helpers/pictureFiles.js'

const pictures = (state) => state.objects.filter((object) => object.objectKind === 'image')

async function waitForPictures(page, count) {
  return waitForState(page, (state) => pictures(state).length === count, { timeout: 15000 })
}

/** Screen point of a picture's centre or of one corner (inserted pictures use a centre origin). */
async function pictureScreenPoint(page, picture, corner = null) {
  const box = await canvasBox(page)
  const { viewportTransform: [a, , , d, e, f] } = await getBoardState(page)
  const halfW = (picture.width * picture.scaleX) / 2
  const halfH = (picture.height * picture.scaleY) / 2
  const dx = corner === 'br' ? halfW : 0
  const dy = corner === 'br' ? halfH : 0
  return { x: box.x + (picture.left + dx) * a + e, y: box.y + (picture.top + dy) * d + f }
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 10 })
  await page.mouse.up()
}

test('a pasted screenshot lands centred in view, selected, as one Undo step', async ({ page }) => {
  await gotoBoard(page)
  await sendPictureToBoard(page, { how: 'paste', width: 800, height: 600 })
  const state = await waitForPictures(page, 1)
  const [picture] = pictures(state)
  const box = await canvasBox(page)
  expect(picture.left).toBeCloseTo(box.width / 2, 0)
  expect(picture.top).toBeCloseTo(box.height / 2, 0)
  // Readable: large enough to read, never bigger than the view.
  expect(picture.width * picture.scaleX).toBeGreaterThan(box.width * 0.3)
  expect(picture.height * picture.scaleY).toBeLessThanOrEqual(box.height * 0.86)
  expect(picture.scaleX).toBeCloseTo(picture.scaleY, 6)
  expect(state.active.selectionCount).toBe(1)
  expect(state.history.tipType).toBe('add')
  await expect(page.getByRole('button', { name: 'Lock picture' })).toBeVisible()

  await clickUndo(page)
  await waitForPictures(page, 0)
  await clickRedo(page)
  await waitForPictures(page, 1)
})

test('a dropped large photo is shrunk to 2000 px and stored as JPEG', async ({ page }) => {
  await gotoBoard(page)
  await sendPictureToBoard(page, { how: 'drop', width: 4000, height: 3000, type: 'image/jpeg', name: 'photo.jpg' })
  const [picture] = pictures(await waitForPictures(page, 1))
  expect(Math.max(picture.width, picture.height)).toBe(2000)
  expect(picture.imageMime).toBe('image/jpeg')
  expect(picture.imageSrcLength).toBeLessThan(1_400_000)
})

test('a transparent PNG keeps its transparency', async ({ page }) => {
  await gotoBoard(page)
  await sendPictureToBoard(page, { how: 'paste', width: 300, height: 200, transparent: true })
  const [picture] = pictures(await waitForPictures(page, 1))
  expect(picture.imageMime).toBe('image/png')
  expect(picture.width).toBe(300)
})

test('a picture moves and resizes with the mouse, keeping its shape, each as one Undo step', async ({ page }) => {
  await gotoBoard(page)
  await sendPictureToBoard(page, { how: 'paste', width: 600, height: 400 })
  let [picture] = pictures(await waitForPictures(page, 1))
  const historyAfterAdd = (await getBoardState(page)).history.length

  const center = await pictureScreenPoint(page, picture)
  await drag(page, center, { x: center.x - 60, y: center.y - 40 })
  let state = await waitForState(page, (s) => pictures(s)[0].left < picture.left - 50)
  expect(state.history.length).toBe(historyAfterAdd + 1)
  expect(state.history.tipType).toBe('modify')
  picture = pictures(state)[0]

  const corner = await pictureScreenPoint(page, picture, 'br')
  await drag(page, { x: corner.x - 1, y: corner.y - 1 }, { x: corner.x + 100, y: corner.y + 60 })
  state = await waitForState(page, (s) => pictures(s)[0].scaleX > picture.scaleX * 1.05)
  const resized = pictures(state)[0]
  expect(resized.scaleX).toBeCloseTo(resized.scaleY, 4)
  expect(state.history.length).toBe(historyAfterAdd + 2)

  await clickUndo(page)
  state = await waitForState(page, (s) => Math.abs(pictures(s)[0].scaleX - picture.scaleX) < 1e-6)
  await clickUndo(page)
  await waitForState(page, (s) => pictures(s)[0].left > picture.left + 50)
})

test('a locked picture stays put under the pen and selection boxes until unlocked', async ({ page }) => {
  await gotoBoard(page)
  await sendPictureToBoard(page, { how: 'paste', width: 600, height: 400 })
  let [picture] = pictures(await waitForPictures(page, 1))
  await page.getByRole('button', { name: 'Lock picture' }).click()
  let state = await waitForState(page, (s) => pictures(s)[0].locked === true)
  expect(state.history.tipType).toBe('modify')

  // Dragging on it with Select draws a selection box instead of moving it.
  const center = await pictureScreenPoint(page, picture)
  await page.mouse.click(center.x + 400, center.y + 300)
  await drag(page, { x: center.x - 20, y: center.y - 20 }, { x: center.x + 40, y: center.y + 30 })
  state = await getBoardState(page)
  expect(pictures(state)[0].left).toBeCloseTo(picture.left, 3)
  expect(pictures(state)[0].top).toBeCloseTo(picture.top, 3)

  // Writing on top adds a stroke and leaves the picture alone.
  await selectTool(page, 'Pen')
  const box = await canvasBox(page)
  await dragOnCanvas(page, { x1: center.x - box.x - 30, y1: center.y - box.y, x2: center.x - box.x + 30, y2: center.y - box.y + 10 })
  state = await waitForState(page, (s) => s.objects.some((o) => o.type === 'Path'))
  expect(pictures(state)[0].left).toBeCloseTo(picture.left, 3)

  // Select all leaves the locked picture out.
  await selectTool(page, 'Select')
  await page.keyboard.press('Control+a')
  state = await waitForState(page, (s) => s.active.selectionCount === 1)
  expect(state.active.type).toBe('Path')

  // Double-click selects it on purpose and offers Unlock; it still can't be dragged.
  await page.mouse.click(center.x + 400, center.y + 300)
  await page.mouse.dblclick(center.x + 80, center.y + 60)
  await expect(page.getByRole('button', { name: 'Unlock picture' })).toBeVisible()
  await drag(page, { x: center.x + 80, y: center.y + 60 }, { x: center.x + 140, y: center.y + 120 })
  expect(pictures(await getBoardState(page))[0].left).toBeCloseTo(picture.left, 3)
  await page.getByRole('button', { name: 'Unlock picture' }).click()
  state = await waitForState(page, (s) => pictures(s)[0].locked === false)
  picture = pictures(state)[0]
  await drag(page, { x: center.x + 80, y: center.y + 60 }, { x: center.x + 140, y: center.y + 100 })
  await waitForState(page, (s) => pictures(s)[0].left > picture.left + 40)

  // Unlock is one Undo step of its own.
  await clickUndo(page)
  await clickUndo(page)
  await waitForState(page, (s) => pictures(s)[0].locked === true)
})

test('a picture and its lock survive a reload', async ({ page }) => {
  await gotoBoard(page)
  await sendPictureToBoard(page, { how: 'paste', width: 640, height: 480 })
  const [picture] = pictures(await waitForPictures(page, 1))
  await page.getByRole('button', { name: 'Lock picture' }).click()
  await waitForState(page, (s) => pictures(s)[0].locked === true)
  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence())
  await page.reload()
  await page.waitForFunction(() => window.__MATHBOARD_E2E__?.getState?.()?.boardId)
  const [restored] = pictures(await waitForPictures(page, 1))
  expect(restored.mathboardId).toBe(picture.mathboardId)
  expect(restored.locked).toBe(true)
  expect(restored.selectable).toBe(false)
  expect(restored.width).toBe(picture.width)
  expect(restored.left).toBeCloseTo(picture.left, 3)
  expect(restored.scaleX).toBeCloseTo(picture.scaleX, 6)
})

test('the Picture button opens a PDF and asks which page to add', async ({ page }) => {
  await gotoBoard(page)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Picture', exact: true }).click()
  await (await chooser).setFiles({ name: 'homework.pdf', mimeType: 'application/pdf', buffer: buildTestPdf() })
  const dialog = page.getByRole('dialog', { name: 'Choose a PDF page' })
  await expect(dialog).toBeVisible({ timeout: 15000 })
  await expect(dialog.getByRole('option')).toHaveCount(3)
  await expect(dialog.locator('img')).toHaveCount(3, { timeout: 15000 })
  await dialog.getByRole('option', { name: 'Page 2' }).click()
  await dialog.getByRole('button', { name: 'Add page 2' }).click()
  await expect(dialog).toHaveCount(0)
  const [picture] = pictures(await waitForPictures(page, 1))
  // Page 2 is 300 x 400 pt, rendered with its longest side at 2000 px.
  expect(picture.height).toBe(2000)
  expect(picture.width).toBe(1500)
  // The page's green block, not the red (page 1) or blue (page 3) one.
  const pixel = await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('canvas.lower-canvas')
    const ratio = canvas.width / canvas.getBoundingClientRect().width
    return Array.from(canvas.getContext('2d').getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data)
  }, { x: picture.left + 0, y: picture.top + 0 })
  expect(pixel[1]).toBeGreaterThan(100)
  expect(pixel[0]).toBeLessThan(80)
  expect(pixel[2]).toBeLessThan(80)
})

test('a one-page PDF is added straight away when dropped', async ({ page }) => {
  await gotoBoard(page)
  await dropFileOnBoard(page, { name: 'sheet.pdf', type: 'application/pdf', bytes: [...buildTestPdf([[0, 0, 1]])] })
  await waitForPictures(page, 1)
  await expect(page.getByRole('dialog', { name: 'Choose a PDF page' })).toHaveCount(0)
})

test('unsupported, damaged or too big files show a clear message', async ({ page }) => {
  await gotoBoard(page)
  const alert = page.getByRole('alert')
  await dropFileOnBoard(page, { name: 'notes.txt', type: 'text/plain' })
  await expect(alert).toContainText('Only PNG, JPEG or WebP pictures and PDF files')
  await alert.getByRole('button', { name: 'Dismiss' }).click()

  await dropFileOnBoard(page, { name: 'huge.png', type: 'image/png', size: 26 * 1024 * 1024 })
  await expect(alert).toContainText('too big')
  await alert.getByRole('button', { name: 'Dismiss' }).click()

  await dropFileOnBoard(page, { name: 'broken.png', type: 'image/png', size: 64 })
  await expect(alert).toContainText('could not be read')
  await alert.getByRole('button', { name: 'Dismiss' }).click()

  await dropFileOnBoard(page, { name: 'broken.pdf', type: 'application/pdf', size: 64 })
  await expect(alert).toContainText('PDF could not be read', { timeout: 15000 })
  expect(pictures(await getBoardState(page))).toHaveLength(0)
})

test('pasting into a text field does not add a picture', async ({ page }) => {
  await gotoBoard(page)
  await selectTool(page, 'Formula')
  await page.mouse.click(500, 300)
  const input = page.getByLabel('LaTeX Formula:')
  await input.focus()
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 10
    canvas.height = 10
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'x.png', { type: 'image/png' }))
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  })
  await page.waitForTimeout(300)
  expect(pictures(await getBoardState(page))).toHaveLength(0)
})

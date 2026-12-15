/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { test, expect } from '@playwright/test'
import { gotoBoard, seedBoardStorage } from './fixtures.js'
import { selectTool, clickUndo } from './helpers/board.js'
import { dragOnCanvas, waitForState } from './helpers/canvas.js'
import { installFakeLiveRelay } from './helpers/liveRelay.js'

async function startLiveSession(tutor) {
  await tutor.getByRole('button', { name: 'Share current board' }).click()
  await tutor.getByRole('button', { name: 'Start live session' }).click()
  const link = tutor.getByLabel('Student link')
  await expect(link).toHaveValue(/#live=/)
  return link.inputValue()
}

async function openStudent(context, url) {
  const student = await context.newPage()
  await seedBoardStorage(student)
  await student.goto(url)
  await expect(student.getByRole('status').filter({ hasText: 'Live' }).first()).toHaveText('Live')
  return student
}

const objectCount = page => page.locator('#live-board-summary')

test('student watches the tutor draw live, catches up late, and sees Stop', async ({ page: tutor, context }) => {
  const relay = await installFakeLiveRelay(context)
  await gotoBoard(tutor)
  await selectTool(tutor, 'Pen')
  await dragOnCanvas(tutor, { x1: 300, y1: 200, x2: 420, y2: 260 })
  await waitForState(tutor, s => s.objects.length === 1)

  const url = await startLiveSession(tutor)
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:4173\/#live=[A-Za-z0-9_-]{22},[A-Za-z0-9_-]{43}$/)
  await expect(tutor.getByText('Live · 0 viewers')).toBeVisible()

  const student = await openStudent(context, url)
  await expect(objectCount(student)).toHaveText('1 objects on the board.')
  await expect(tutor.getByText('Live · 1 viewer', { exact: true })).toBeVisible()
  await tutor.getByRole('button', { name: 'Close share panel' }).click()
  await expect(tutor.getByRole('button', { name: /Live session: 1 viewers/ })).toBeVisible()

  await dragOnCanvas(tutor, { x1: 300, y1: 320, x2: 460, y2: 380 })
  await expect(objectCount(student)).toHaveText('2 objects on the board.')
  // Only the new stroke travels, not the whole board.
  const patches = relay.frames.filter(frame => frame.type === 1)
  expect(patches.length).toBeGreaterThan(0)
  expect(patches.at(-1).bytes).toBeLessThan(4096)

  await clickUndo(tutor)
  await expect(objectCount(student)).toHaveText('1 objects on the board.')

  const late = await openStudent(context, url)
  await expect(objectCount(late)).toHaveText('1 objects on the board.')

  await tutor.getByRole('button', { name: /Live session/ }).click()
  await tutor.getByRole('button', { name: 'Stop' }).click()
  await expect(student.getByText('Session ended')).toBeVisible()
  await expect(objectCount(student)).toHaveText('1 objects on the board.')
})

test('student view is read-only, navigates freely, and can jump back to the tutor', async ({ page: tutor, context }) => {
  await installFakeLiveRelay(context)
  await gotoBoard(tutor)
  await selectTool(tutor, 'Pen')
  await dragOnCanvas(tutor, { x1: 300, y1: 200, x2: 420, y2: 260 })
  await waitForState(tutor, s => s.objects.length === 1)
  const url = await startLiveSession(tutor)
  const student = await openStudent(context, url)
  await expect(objectCount(student)).toHaveText('1 objects on the board.')

  // No editing tools, and editor shortcuts do nothing.
  await expect(student.getByRole('button', { name: 'Pen', exact: true })).toHaveCount(0)
  await expect(student.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
  const board = student.getByRole('region', { name: 'Live board' })
  await board.click({ position: { x: 400, y: 300 } })
  for (const key of ['Delete', 'Backspace', 'Control+z', 'Control+a', 'p', 'Control+v']) await student.keyboard.press(key)
  await expect(objectCount(student)).toHaveText('1 objects on the board.')

  const follow = student.getByRole('switch', { name: 'Follow' })
  await expect(follow).toBeChecked()
  const box = await board.boundingBox()
  await student.mouse.move(box.x + 500, box.y + 400)
  await student.mouse.down()
  await student.mouse.move(box.x + 300, box.y + 300, { steps: 8 })
  await student.mouse.up()
  await expect(follow).not.toBeChecked()

  await student.getByRole('button', { name: 'Go to tutor' }).click()
  await expect(follow).toBeChecked()

  await student.getByRole('button', { name: 'Save a copy' }).click()
  await expect(student.getByRole('button', { name: 'Saved again' })).toBeVisible()
  await tutor.getByRole('button', { name: 'Stop' }).click()
})

test('students draw with the pen when allowed; the tutor can delete it and Undo ignores it', async ({ page: tutor, context }) => {
  const relay = await installFakeLiveRelay(context)
  await gotoBoard(tutor)
  await selectTool(tutor, 'Pen')
  await dragOnCanvas(tutor, { x1: 300, y1: 200, x2: 420, y2: 260 })
  const before = await waitForState(tutor, s => s.objects.length === 1)
  const url = await startLiveSession(tutor)
  const student = await openStudent(context, url)
  await expect(objectCount(student)).toHaveText('1 objects on the board.')

  // Drawing is off by default: no pen for the student.
  await expect(student.getByRole('button', { name: 'Pen', exact: true })).toHaveCount(0)
  await tutor.getByRole('switch', { name: 'Let students draw (pen only)' }).check()
  const pen = student.getByRole('button', { name: 'Pen', exact: true })
  await expect(pen).toBeVisible()
  await student.getByRole('radio', { name: 'Red' }).click()
  await expect(pen).toHaveAttribute('aria-pressed', 'true')

  const board = student.getByRole('region', { name: 'Live board' })
  const box = await board.boundingBox()
  await student.mouse.move(box.x + 300, box.y + 400)
  await student.mouse.down()
  await student.mouse.move(box.x + 500, box.y + 450, { steps: 10 })
  await student.mouse.up()

  // The stroke lands on the tutor's board in red, outside the tutor's Undo history.
  const after = await waitForState(tutor, s => s.objects.length === 2)
  expect(after.objects[1].type).toBe('Path')
  expect(after.objects[1].stroke).toBe('#d32f2f')
  expect(after.history).toEqual(before.history)
  await expect(objectCount(student)).toHaveText('2 objects on the board.')
  expect(relay.frames.filter(frame => frame.type === 4)).toHaveLength(1)

  // Undo removes the tutor's own stroke, not the student's.
  await tutor.getByRole('button', { name: 'Close share panel' }).click()
  await clickUndo(tutor)
  let state = await waitForState(tutor, s => s.objects.length === 1)
  expect(state.objects[0].stroke).toBe('#d32f2f')

  // The tutor selects the student's stroke and deletes it.
  await selectTool(tutor, 'Select')
  await tutor.keyboard.press('Control+a')
  await tutor.keyboard.press('Delete')
  state = await waitForState(tutor, s => s.objects.length === 0)
  await expect(objectCount(student)).toHaveText('0 objects on the board.')

  // Switching drawing off removes the student's pen again.
  await tutor.getByRole('button', { name: /Live session/ }).click()
  await tutor.getByRole('switch', { name: 'Let students draw (pen only)' }).uncheck()
  await expect(pen).toHaveCount(0)
  await tutor.getByRole('button', { name: 'Stop' }).click()
})

test('an incomplete live link explains itself', async ({ page }) => {
  await seedBoardStorage(page)
  await page.goto('/#live=abc,def')
  await expect(page.getByRole('alert')).toHaveText(/This live link is incomplete/)
})

test('the student page loads the matrix fonts, so matrices lay out like the tutor board', async ({ page: tutor, context }) => {
  await installFakeLiveRelay(context)
  await gotoBoard(tutor)
  const url = await startLiveSession(tutor)
  const student = await openStudent(context, url)
  const loaded = page => page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replace(/"/g, ''))
  })
  const tutorFonts = await loaded(tutor)
  const studentFonts = await loaded(student)
  const matrixFaces = tutorFonts.filter(family => /matrix/i.test(family))
  expect(matrixFaces.length).toBeGreaterThan(0)
  for (const family of matrixFaces) expect(studentFonts).toContain(family)
})

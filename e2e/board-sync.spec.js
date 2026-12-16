/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only board sync. Two browser contexts are two devices (for example the
// site and the desktop app); the sync routes run in the test (helpers/syncServer.js).

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { selectTool } from './helpers/board.js'
import { dragOnCanvas, waitForState } from './helpers/canvas.js'
import { createFakeSyncServer } from './helpers/syncServer.js'

const PASSPHRASE = 'purple otter lamp river'

async function openDevice(browser, server) {
  const context = await browser.newContext()
  await server.install(context)
  const page = await context.newPage()
  await gotoBoard(page)
  return page
}

async function turnOnSync(page) {
  await page.getByRole('button', { name: /^Cloud sync/ }).click()
  await page.getByLabel('Sync passphrase').fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Turn on sync' }).click()
  const code = page.getByLabel('Access code', { exact: true })
  await expect(code).toHaveText(/^[0-9a-f]{64}$/, { timeout: 15000 })
  return code.textContent()
}

async function syncNow(page) {
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect(page.getByRole('status').filter({ hasText: /^Synced/ })).toBeVisible()
}

async function boardTitle(page) {
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const title = await page.locator('.board-library-current-name').first().textContent()
  await page.getByRole('button', { name: 'Close board library' }).click()
  return title
}

test('boards sync between two devices, follow live edits, and delete everywhere', async ({ browser }) => {
  // Two devices, each deriving keys from the passphrase (PBKDF2, 600,000 rounds).
  test.setTimeout(120000)
  const server = createFakeSyncServer()
  const web = await openDevice(browser, server)
  await selectTool(web, 'Pen')
  await dragOnCanvas(web, { x1: 300, y1: 200, x2: 420, y2: 260 })
  await waitForState(web, s => s.objects.length === 1)
  const title = await boardTitle(web)

  // First device: the access code is shown until it is stored in Cloudflare.
  const code = await turnOnSync(web)
  await expect(web.getByText('The site has no access code yet.')).toBeVisible()
  server.env.SYNC_ACCESS_HASH = code
  await syncNow(web)
  await expect(web.getByText(/of 5\.00 GB used|used$/)).toBeVisible()
  await web.getByRole('button', { name: 'Close cloud sync' }).click()

  // Second device gets the board after entering the same passphrase.
  const desktop = await openDevice(browser, server)
  expect(await turnOnSync(desktop)).toBe(code)
  await syncNow(desktop)
  await desktop.getByRole('button', { name: 'Close cloud sync' }).click()
  await desktop.getByRole('button', { name: 'Open Board library' }).click()
  await desktop.getByRole('button', { name: title, exact: true }).click()
  await waitForState(desktop, s => s.objects.length === 1)
  await expect(desktop.getByRole('dialog', { name: 'Board library' })).toHaveCount(0)

  // An edit on the first device shows up on the second, which has the board open.
  await dragOnCanvas(web, { x1: 300, y1: 320, x2: 460, y2: 380 })
  await waitForState(web, s => s.objects.length === 2)
  await web.getByRole('button', { name: /^Cloud sync/ }).click()
  await syncNow(web)
  await desktop.getByRole('button', { name: /^Cloud sync/ }).click()
  await syncNow(desktop)
  await waitForState(desktop, s => s.objects.length === 2)

  // The storage manager deletes the board from the cloud and every device.
  await web.getByRole('button', { name: 'Refresh' }).click()
  const row = web.getByRole('list', { name: 'Synced boards' }).getByRole('listitem').filter({ hasText: title })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: `Delete ${title}` }).click()
  await row.getByRole('button', { name: `Confirm delete ${title}` }).click()
  await expect(web.getByRole('list', { name: 'Synced boards' })).toHaveCount(0)
  await expect(web.getByText('No synced boards yet.')).toBeVisible()

  await syncNow(desktop)
  await expect.poll(() => desktop.evaluate(() => window.__MATHBOARD_E2E__.getState().objects.length)).toBe(0)
  await desktop.getByRole('button', { name: 'Close cloud sync' }).click()
  await desktop.getByRole('button', { name: 'Open Board library' }).click()
  await expect(desktop.getByRole('button', { name: title, exact: true })).toHaveCount(0)
})

test('a wrong passphrase is refused and explained', async ({ browser }) => {
  const server = createFakeSyncServer()
  server.env.SYNC_ACCESS_HASH = 'a'.repeat(64)
  const web = await openDevice(browser, server)
  await turnOnSync(web)
  await web.getByRole('button', { name: 'Sync now' }).click()
  await expect(web.getByRole('alert').first()).toContainText('did not accept this sync passphrase')
  await expect(web.getByRole('button', { name: /^Cloud sync paused/ })).toBeVisible()
  await web.getByRole('button', { name: 'Turn off sync on this device' }).click()
  await expect(web.getByLabel('Sync passphrase')).toBeVisible()
})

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

// Fork build: with Texify and Matrix the rail switches to two columns on 720p
// screens instead of shrinking every button.
test('every tool stays visible at full size on a 1280x720 screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await gotoBoard(page)
  await expect(page.locator('.left-chrome')).toHaveClass(/tools-two-column/)
  for (const name of ['Select', 'Pan', 'Pen', 'Eraser', 'Text', 'Texify', 'Formula', 'Graph', 'Matrix', 'Shapes', 'Stamps']) {
    const button = page.getByRole('button', { name, exact: true })
    await expect(button).toBeInViewport()
    // Stamps opens a menu and keeps upstream's smaller plain button.
    if (name === 'Stamps') continue
    const box = await button.boundingBox()
    expect(box.height, name).toBeGreaterThanOrEqual(40)
  }
})

test('the rail does not flip columns back and forth near the threshold', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 760 })
  await gotoBoard(page)
  const rail = page.locator('.left-chrome')
  await expect(rail).toHaveClass(/tools-two-column/)
  const isTwoColumn = () => rail.evaluate((el) => el.classList.contains('tools-two-column'))

  // Grow the window until the single column fits.
  let height = 760
  while (await isTwoColumn()) {
    height += 2
    expect(height).toBeLessThan(900)
    await page.setViewportSize({ width: 1366, height })
    await page.waitForTimeout(30)
  }
  // A small shrink keeps the single column, the hover/leave dance changes nothing...
  await page.setViewportSize({ width: 1366, height: height - 10 })
  await page.mouse.move(600, 300)
  await page.mouse.move(30, 200, { steps: 5 })
  await page.mouse.move(-1, 200)
  await page.waitForTimeout(100)
  expect(await isTwoColumn()).toBe(false)
  // ...and only a clear shrink brings two columns back.
  await page.setViewportSize({ width: 1366, height: height - 40 })
  await expect(rail).toHaveClass(/tools-two-column/)
  await page.setViewportSize({ width: 1366, height: height - 10 })
  await page.waitForTimeout(100)
  expect(await isTwoColumn()).toBe(true)
})

// A person moves the pointer from a rail button across to its menu: the menu
// must stay open on the way, whatever sits next to the button in the rail.
for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
  test(`stamp kits stay reachable with a gradual pointer move at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await gotoBoard(page)
    for (const [index, kit] of ['Cartesian plane', 'Unit circle'].entries()) {
      const trigger = page.getByRole('button', { name: 'Stamps', exact: true })
      const from = await trigger.boundingBox()
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 4 })
      await page.mouse.down()
      await page.mouse.up()
      const option = page.getByRole('button', { name: kit, exact: true })
      await expect(option).toBeVisible()
      const to = await option.boundingBox()
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 25 })
      await expect(option).toBeVisible()
      await page.mouse.down()
      await page.mouse.up()
      await expect(option).toHaveAttribute('aria-pressed', 'true')
      // The chosen kit is placed where the board is clicked.
      await page.mouse.click(500 + index * 250, 400)
      await expect.poll(async () => (await page.evaluate(() => window.__MATHBOARD_E2E__.getState())).objects.length).toBe(index + 1)
    }
  })
}

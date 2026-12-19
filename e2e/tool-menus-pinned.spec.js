// SPDX-License-Identifier: AGPL-3.0-or-later
// Fork build: a rail submenu opened by a click stays open while the pointer
// crosses other buttons; Escape, a click on the board or a choice closes it.

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'

const MENUS = [
  { button: 'Pen', option: 'Laser pointer', neighbours: ['Eraser', 'Pan', 'Text'] },
  { button: 'Shapes', option: 'Rectangle', neighbours: ['Picture', 'Matrix', 'Stamps'] },
  { button: 'Stamps', option: 'Cartesian plane', neighbours: ['Picture', 'Shapes', 'Graph'] },
]

async function hover(page, name) {
  const box = await page.getByRole('button', { name, exact: true }).boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 })
}

// One test per rail layout (two columns at 720p, one column at 900p), so each
// menu is checked against the buttons that really sit next to it.
for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
  test(`menus opened by a click survive hovering other buttons at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await gotoBoard(page)
    for (const menu of MENUS) {
      const option = page.getByRole('button', { name: menu.option, exact: true })

      await page.getByRole('button', { name: menu.button, exact: true }).click()
      await expect(option, menu.button).toBeVisible()
      for (const neighbour of menu.neighbours) {
        await hover(page, neighbour)
        await expect(option, `${menu.button} after hovering ${neighbour}`).toBeVisible()
      }
      await page.mouse.move(700, 500, { steps: 6 })
      await expect(option, menu.button).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(option, menu.button).toBeHidden()

      await page.getByRole('button', { name: menu.button, exact: true }).click()
      await expect(option, menu.button).toBeVisible()
      await page.mouse.click(700, 500)
      await expect(option, menu.button).toBeHidden()
      // The click on the board closed the menu; Escape leaves the next menu
      // tool from a clean state.
      await page.keyboard.press('Escape')
    }
  })
}

test('hovering an active menu tool opens its submenu again, leaving closes it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoBoard(page)
  const option = page.getByRole('button', { name: 'Cartesian plane', exact: true })
  await page.getByRole('button', { name: 'Stamps', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(option).toBeHidden()
  await page.mouse.move(700, 500, { steps: 6 })
  await hover(page, 'Stamps')
  await expect(option).toBeVisible()
  await page.mouse.move(700, 500, { steps: 6 })
  await expect(option).toBeHidden()
})

// One rule set for every rail button with a submenu (Pen, Shapes, Stamps).
test('every menu tool follows the same click and hover rules', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoBoard(page)
  for (const menu of [
    { button: 'Pen', options: ['Pen mode', 'Laser pointer'] },
    { button: 'Shapes', options: ['Rectangle', 'Ellipse'] },
    { button: 'Stamps', options: ['Cartesian plane', 'Unit circle'] },
  ]) {
    const button = page.getByRole('button', { name: menu.button, exact: true })
    const [first, second] = menu.options.map((name) => page.getByRole('button', { name, exact: true }))

    // Not the active tool: hovering does not open the submenu.
    await hover(page, menu.button)
    await expect(first).toBeHidden()

    // A click selects the tool (pressed) and opens its submenu.
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(first).toHaveAttribute('aria-pressed', 'true')

    // A second click on the button closes the submenu; the tool stays.
    await button.click()
    await expect(first).toBeHidden()
    await expect(button).toHaveAttribute('aria-pressed', 'true')

    // Choosing an option highlights it and keeps the tool selected.
    await button.click()
    await second.click()
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    await expect(first).toHaveAttribute('aria-pressed', 'false')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    // Close the submenu before checking the next tool.
    await page.keyboard.press('Escape')
  }
})

test('the Stamps tool places the chosen kit where the board is clicked', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoBoard(page)
  await page.getByRole('button', { name: 'Stamps', exact: true }).click()
  await page.getByRole('button', { name: 'Unit circle', exact: true }).click()
  await page.keyboard.press('Escape')
  const box = await page.locator('canvas.upper-canvas').first().boundingBox()
  await page.mouse.click(box.x + 900, box.y + 450)
  await expect.poll(async () => (await page.evaluate(() => window.__MATHBOARD_E2E__.getState())).objects.length).toBe(1)
  const object = await page.evaluate(() => window.__MATHBOARD_E2E__.getState().objects[0])
  expect(object.type).toBe('Group')
  // Centred on the click (board zoom is 1 on a fresh board).
  expect(object.left).toBeCloseTo(900, -1)
  expect(object.top).toBeCloseTo(450, -1)
  // Then, like the Matrix tool, the board goes back to Select with the stamp selected.
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('picking from a pinned menu closes it once the pointer leaves', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await gotoBoard(page)
  await page.getByRole('button', { name: 'Shapes', exact: true }).click()
  await page.getByRole('button', { name: 'Ellipse', exact: true }).click()
  await page.mouse.move(700, 500, { steps: 6 })
  await expect(page.getByRole('button', { name: 'Ellipse', exact: true })).toBeHidden()
})

test('a click on another menu button switches the pinned menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await gotoBoard(page)
  await page.getByRole('button', { name: 'Shapes', exact: true }).click()
  await page.getByRole('button', { name: 'Stamps', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Cartesian plane', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toBeHidden()
  await page.mouse.move(700, 500, { steps: 6 })
  await expect(page.getByRole('button', { name: 'Cartesian plane', exact: true })).toBeVisible()
})

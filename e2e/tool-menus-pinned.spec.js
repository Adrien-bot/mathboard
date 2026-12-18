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

for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
  for (const menu of MENUS) {
    test(`${menu.button} menu opened by a click survives hovering other buttons at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await gotoBoard(page)
      const option = page.getByRole('button', { name: menu.option, exact: true })

      await page.getByRole('button', { name: menu.button, exact: true }).click()
      await expect(option).toBeVisible()
      for (const neighbour of menu.neighbours) {
        await hover(page, neighbour)
        await expect(option).toBeVisible()
      }
      await page.mouse.move(700, 500, { steps: 6 })
      await expect(option).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(option).toBeHidden()

      await page.getByRole('button', { name: menu.button, exact: true }).click()
      await expect(option).toBeVisible()
      await page.mouse.click(700, 500)
      await expect(option).toBeHidden()
    })
  }
}

test('hovering a menu without clicking still opens and closes it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoBoard(page)
  const option = page.getByRole('button', { name: 'Cartesian plane', exact: true })
  await hover(page, 'Stamps')
  await expect(option).toBeVisible()
  await page.mouse.move(700, 500, { steps: 6 })
  await expect(option).toBeHidden()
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

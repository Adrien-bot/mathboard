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

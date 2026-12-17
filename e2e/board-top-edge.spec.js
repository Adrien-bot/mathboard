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
import { selectTool } from './helpers/board.js'
import { canvasBox, getBoardState, waitForState } from './helpers/canvas.js'

test('a stroke and a selection can start beside the logo row at the top of the board', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoBoard(page)
  const box = await canvasBox(page)
  await selectTool(page, 'Pen')
  await page.mouse.move(box.x + 600, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 700, box.y + 60, { steps: 8 })
  await page.mouse.up()
  await waitForState(page, (s) => s.objects.some((o) => o.type === 'Path'))

  await selectTool(page, 'Select')
  await page.mouse.move(box.x + 560, box.y + 25)
  await page.mouse.down()
  await page.mouse.move(box.x + 760, box.y + 200, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await getBoardState(page)).active.selectionCount).toBe(1)

  // The logo row's own buttons still work.
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeEnabled()
})

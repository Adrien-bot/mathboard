/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { expect, test } from '@playwright/test'

test('native MCP settings refresh the endpoint and confirm copying it', async ({ page }) => {
  const permission = { available: true, enabled: true, endpoint: 'http://127.0.0.1:43180/mcp', token: 'a'.repeat(64) }
  const clipboard = []
  await page.exposeFunction('invokeTestTauri', (command, args) => {
    if (command === 'mcp_set_enabled') permission.enabled = args.enabled
    else if (command !== 'mcp_permission_status') throw new Error(`Unexpected native command: ${command}`)
    return permission
  })
  await page.exposeFunction('writeTestClipboard', value => { clipboard.push(value) })
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: window.invokeTestTauri }
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: value => window.writeTestClipboard(value) },
    })
  })
  await page.clock.install()
  await page.goto('/agent/settings/mcp-settings.html')

  const connection = page.getByRole('region', { name: 'Local MCP connection' })
  await expect(connection.getByText(permission.endpoint, { exact: true })).toBeVisible()

  permission.endpoint = 'http://127.0.0.1:43181/mcp'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(connection.getByText(permission.endpoint, { exact: true })).toBeVisible()

  const copy = connection.getByRole('button', { name: 'Copy MCP URL' })
  await copy.click()
  const confirmation = connection.getByRole('status', { includeHidden: true })
  await expect(confirmation).toHaveText('MCP URL copied to clipboard.')
  await expect(confirmation).toBeVisible()
  expect(clipboard).toEqual([permission.endpoint])
  await page.clock.fastForward(10000)
  await expect(confirmation).toBeHidden()

  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('Clipboard permission denied') }
    document.execCommand = command => {
      if (command !== 'copy' || !(document.activeElement instanceof HTMLTextAreaElement)) return false
      const { selectionStart, selectionEnd, value } = document.activeElement
      void window.writeTestClipboard(value.slice(selectionStart, selectionEnd))
      return true
    }
  })
  await copy.click()
  await expect(confirmation).toBeVisible()
  await expect.poll(() => clipboard).toEqual([permission.endpoint, permission.endpoint])

  const enable = page.getByRole('switch', { name: 'Allow local MCP connections' })
  await enable.press('Space')
  await expect(connection).toBeHidden()
  // Native On makes a new token; the window must show the new one, never the old.
  permission.token = 'b'.repeat(64)
  await enable.press('Space')
  await expect(copy).toBeEnabled()
  await expect(confirmation).toBeHidden()
  await expect(connection.getByText(permission.token, { exact: true })).toBeVisible()
  await expect(connection.getByText('a'.repeat(64), { exact: true })).toHaveCount(0)
})

test('native MCP settings copy the access token and a Claude Code command', async ({ page }) => {
  const permission = { available: true, enabled: true, endpoint: 'http://127.0.0.1:43180/mcp', token: 'c'.repeat(64) }
  const clipboard = []
  await page.exposeFunction('invokeTestTauri', () => permission)
  await page.exposeFunction('writeTestClipboard', value => { clipboard.push(value) })
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: window.invokeTestTauri }
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: value => window.writeTestClipboard(value) },
    })
  })
  await page.goto('/agent/settings/mcp-settings.html')
  const connection = page.getByRole('region', { name: 'Local MCP connection' })
  await connection.getByRole('button', { name: 'Copy token' }).click()
  await expect(connection.getByRole('status')).toHaveText('Access token copied to clipboard.')
  await connection.getByRole('button', { name: 'Copy Claude Code command' }).click()
  await expect(connection.getByRole('status')).toHaveText('Claude Code command copied to clipboard.')
  expect(clipboard).toEqual([permission.token,
    `claude mcp add --transport http mathboard ${permission.endpoint} --header "Authorization: Bearer ${permission.token}"`])
})

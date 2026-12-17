/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { isDesktopRuntime } from './runtime.js'
import { saveTextFileNatively } from './desktopFork.js'

/**
 * Saves text as a file: a temporary download link in browsers, the native Save
 * dialog in the desktop app (fork; falls back to the link if the dialog fails).
 * @param {{ type?: string, revokeAfterMs?: number }} [options] Some WebKit builds cancel a
 *   download whose blob URL is revoked at once; pass a delay where that matters.
 */
export function downloadTextFile(text, fileName, { type = 'application/json', revokeAfterMs = 0, desktop = isDesktopRuntime() } = {}) {
  if (desktop) {
    return saveTextFileNatively(text, fileName).catch((error) => {
      console.warn('Native Save dialog failed, downloading instead:', error)
      downloadWithLink(text, fileName, { type, revokeAfterMs: Math.max(revokeAfterMs, 1000) })
      return true
    })
  }
  downloadWithLink(text, fileName, { type, revokeAfterMs })
  return Promise.resolve(true)
}

function downloadWithLink(text, fileName, { type, revokeAfterMs }) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  window.document.body.appendChild(anchor)
  try { anchor.click() }
  finally {
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs)
  }
}

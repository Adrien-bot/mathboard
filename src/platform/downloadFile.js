/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/** Saves text as a file through a temporary link (works in browsers and the desktop webview). */
export function downloadTextFile(text, fileName, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  window.document.body.appendChild(anchor)
  try { anchor.click() }
  finally {
    anchor.remove()
    // Some WebKit builds cancel a download whose blob URL is revoked right away.
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

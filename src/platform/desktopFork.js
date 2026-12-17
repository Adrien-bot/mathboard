/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only desktop wiring (src-tauri/src/fork_desktop.rs): saving before the
// app closes, quits or restarts for an update, opening .mathboard files from
// the file manager, and the native Save dialog.

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
import { listen as tauriListen } from '@tauri-apps/api/event'

export const FLUSH_EVENT = 'mathboard-flush-request'
export const OPEN_FILES_EVENT = 'mathboard-open-files'

/**
 * Runs `flush` (save the board, write backups, sync) whenever the app is about
 * to close, then tells the native side it may go on. Returns a disconnect function.
 */
export async function connectDesktopFlush(flush, { invoke = tauriInvoke, listen = tauriListen } = {}) {
  const unlisten = await listen(FLUSH_EVENT, async () => {
    try { await flush() }
    catch (error) { console.warn('Saving before closing failed:', error) }
    finally { await invoke('desktop_flush_done').catch(() => {}) }
  })
  await invoke('desktop_flush_ready')
  return unlisten
}

/**
 * Hands each .mathboard file the app was asked to open (at launch, from a
 * second launch, or from Finder) to `onFile` as a File. Returns a disconnect function.
 */
export async function connectDesktopOpenFiles(onFile, { invoke = tauriInvoke, listen = tauriListen } = {}) {
  let chain = Promise.resolve()
  const take = () => {
    chain = chain.then(async () => {
      const files = await invoke('desktop_take_opened_files')
      for (const { name, text } of files || []) {
        await onFile(new File([text], name, { type: 'application/json' }))
      }
    }).catch(error => console.warn('Could not open a board file:', error))
    return chain
  }
  const unlisten = await listen(OPEN_FILES_EVENT, take)
  await take()
  return unlisten
}

/** Native Save dialog. Resolves false when the user cancels. */
export function saveTextFileNatively(text, fileName, { invoke = tauriInvoke } = {}) {
  return invoke('desktop_save_text_file', { name: fileName, text })
}

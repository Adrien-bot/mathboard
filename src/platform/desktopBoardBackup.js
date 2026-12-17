/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: in the desktop app every saved board is also written as a file in
// the app's data folder (<app data>/board-backups/<id>.json, by
// src-tauri/src/fork_desktop.rs). Boards still live in IndexedDB; the files
// are a safety copy. If the app ever starts with no boards in IndexedDB (its
// WebView storage was reset or moved) while backups exist, they are restored.

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
import { isDesktopRuntime } from './runtime.js'
import { IndexedDbBoardRepository } from '../storage/local/IndexedDbBoardRepository.js'

const BACKUP_DELAY_MS = 3000

function isRestorableRecord(record) {
  return Boolean(record && typeof record === 'object' && typeof record.id === 'string'
    && /^[A-Za-z0-9_-]{1,100}$/.test(record.id) && record.document && typeof record.document === 'object')
}

/** Wraps a board repository so each change is mirrored to a backup file. */
export class BackedUpBoardRepository {
  constructor(repository, { invoke = tauriInvoke, delayMs = BACKUP_DELAY_MS, timers = globalThis } = {}) {
    this._repository = repository
    this._invoke = invoke
    this._delayMs = delayMs
    this._timers = timers
    this._pending = new Map()
    this._ready = null
    this._encoder = new TextEncoder()
  }

  /** Restores the backups once, before the first use, if IndexedDB has no boards at all. */
  _whenReady() {
    if (!this._ready) {
      this._ready = (async () => {
        try {
          if ((await this._repository.list()).length) return
          const texts = await this._invoke('board_backup_list')
          for (const text of texts || []) {
            let record
            try { record = JSON.parse(text) } catch { continue }
            if (!isRestorableRecord(record)) continue
            try { await this._repository.create({ ...record, revision: 1 }) }
            catch (error) { console.warn('Could not restore a board backup:', error) }
          }
        } catch (error) {
          console.warn('Board backups unavailable:', error)
        }
      })()
    }
    return this._ready
  }

  _schedule(boardId) {
    const timer = this._pending.get(boardId)
    if (timer) this._timers.clearTimeout(timer)
    this._pending.set(boardId, this._timers.setTimeout(() => {
      this._pending.delete(boardId)
      void this._write(boardId)
    }, this._delayMs))
  }

  async _write(boardId) {
    try {
      const record = await this._repository.get(boardId)
      if (!record) {
        await this._invoke('board_backup_delete', { id: boardId })
        return
      }
      const bytes = this._encoder.encode(JSON.stringify(record))
      await this._invoke('board_backup_write', bytes, { headers: { 'x-board-id': boardId } })
    } catch (error) {
      console.warn('Board backup failed:', error)
    }
  }

  /** Writes every pending backup now (the app is closing). */
  async flush() {
    const ids = [...this._pending.keys()]
    for (const id of ids) {
      this._timers.clearTimeout(this._pending.get(id))
      this._pending.delete(id)
    }
    await Promise.all(ids.map(id => this._write(id)))
  }

  async create(record) {
    await this._whenReady()
    const created = await this._repository.create(record)
    this._schedule(created.id)
    return created
  }

  async get(boardId) {
    await this._whenReady()
    return this._repository.get(boardId)
  }

  async list() {
    await this._whenReady()
    return this._repository.list()
  }

  async updateIfRevisionMatches(boardId, expectedRevision, buildNextRecordFromCurrent) {
    await this._whenReady()
    const record = await this._repository.updateIfRevisionMatches(boardId, expectedRevision, buildNextRecordFromCurrent)
    // An update that changed nothing keeps its revision: nothing to back up.
    if (record?.revision !== expectedRevision) this._schedule(boardId)
    return record
  }

  async deleteIfRevisionMatches(boardId, expectedRevision) {
    await this._whenReady()
    await this._repository.deleteIfRevisionMatches(boardId, expectedRevision)
    const timer = this._pending.get(boardId)
    if (timer) this._timers.clearTimeout(timer)
    this._pending.delete(boardId)
    try { await this._invoke('board_backup_delete', { id: boardId }) }
    catch (error) { console.warn('Could not remove a board backup:', error) }
  }
}

let shared = null

/** The local board repository: backed up to files in the desktop app, plain IndexedDB on the web. */
export function createLocalBoardRepository({ desktop = isDesktopRuntime() } = {}) {
  if (!desktop) return new IndexedDbBoardRepository()
  // One wrapper per app, so every writer shares the same pending backups.
  if (!shared) shared = new BackedUpBoardRepository(new IndexedDbBoardRepository())
  return shared
}

/** Writes pending backups (desktop only; nothing to do on the web). */
export async function flushBoardBackups() {
  await shared?.flush()
}

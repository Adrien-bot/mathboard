/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: keeps this device's boards (IndexedDB) in step with the encrypted
// copies in the cloud (worker/boardSync.js), so the site and the desktop app
// show the same boards.
//
// One sync pass compares three things per board: the local record, the cloud
// object, and what this device saw at the last sync ({ etag, revision }):
//   - changed here only  -> upload (only if the cloud still holds the version we saw)
//   - changed there only -> download and replace the local copy
//   - changed in both    -> keep this device's version on the board, and save the
//                           other device's version as a new board "(from other device)"
// Deletions travel as tombstones, so a board deleted on one device is deleted
// everywhere unless the other device edited it in the meantime.

import { createBoardId } from '../storage/local/IndexedDbBoardRepository.js'
import { decryptSyncRecord, encryptSyncRecord, syncFingerprint } from './syncCrypto.js'
import { readSyncSettings, readSyncState, writeSyncState } from './syncSettings.js'
import { appStorage } from '../platform/desktopSecrets.js'
import { SyncApiError, syncErrorMessage } from './syncApi.js'

export const SYNC_INTERVAL_MS = 60 * 1000
export const SYNC_AFTER_SAVE_MS = 10 * 1000
const FOCUS_THROTTLE_MS = 5 * 1000
const RETRY_LIMIT = 3
export const CONFLICT_SUFFIX = ' (from other device)'

export const SYNC_STATES = Object.freeze({
  OFF: 'off',
  IDLE: 'idle',
  SYNCING: 'syncing',
  ERROR: 'error',
})

const isUntouchedEmptyBoard = record => record.revision === 1 && !(record.document?.objects?.length)

function conflictTitle(title) {
  const base = String(title || 'Untitled board')
  return (base.length + CONFLICT_SUFFIX.length > 120 ? base.slice(0, 120 - CONFLICT_SUFFIX.length) : base) + CONFLICT_SUFFIX
}

export class BoardSyncService {
  constructor({
    api,
    repository,
    persistence,
    isDocumentStable = () => true,
    storage = appStorage(),
    now = () => new Date().toISOString(),
    onStatusChanged = () => {},
    onBoardsChanged = () => {},
    pageLifecycle = globalThis.window,
    timers = globalThis,
  }) {
    this._api = api
    this._repository = repository
    this._persistence = persistence
    this._isDocumentStable = isDocumentStable
    this._storage = storage
    this._now = now
    this._onStatusChanged = onStatusChanged
    this._onBoardsChanged = onBoardsChanged
    this._page = pageLifecycle
    this._timers = timers
    this._running = null
    this._rerun = false
    this._afterSaveTimer = null
    this._interval = null
    this._lastFocusSync = 0
    this._detach = () => {}
    this.status = { state: SYNC_STATES.OFF, lastSyncedAt: null, error: null, errorCode: null, conflicts: 0, storageWarning: null }
  }

  get enabled() {
    return Boolean(readSyncSettings(this._storage))
  }

  _settings() {
    const settings = readSyncSettings(this._storage)
    if (!settings) throw new SyncApiError('not_enabled', 0)
    return settings
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch }
    this._onStatusChanged(this.status)
  }

  /** Starts automatic sync: now, every minute, on focus, after saves and when hidden. */
  start() {
    this.stop()
    if (!this.enabled) {
      this._setStatus({ state: SYNC_STATES.OFF, error: null, errorCode: null })
      return
    }
    this._setStatus({ state: SYNC_STATES.IDLE })
    const page = this._page
    const visible = () => page?.document?.visibilityState !== 'hidden'
    this._interval = this._timers.setInterval(() => { if (visible()) this.requestSync() }, SYNC_INTERVAL_MS)
    if (typeof page?.addEventListener === 'function') {
      const onFocus = () => {
        if (Date.now() - this._lastFocusSync < FOCUS_THROTTLE_MS) return
        this._lastFocusSync = Date.now()
        this.requestSync()
      }
      const onVisibility = () => {
        if (visible()) onFocus()
        else this.pushPendingChanges({ keepalive: true })
      }
      const onOnline = () => this.requestSync()
      page.addEventListener('focus', onFocus)
      page.addEventListener('online', onOnline)
      page.document?.addEventListener?.('visibilitychange', onVisibility)
      this._detach = () => {
        page.removeEventListener('focus', onFocus)
        page.removeEventListener('online', onOnline)
        page.document?.removeEventListener?.('visibilitychange', onVisibility)
      }
    }
    this.requestSync()
  }

  stop() {
    if (this._interval) this._timers.clearInterval(this._interval)
    if (this._afterSaveTimer) this._timers.clearTimeout(this._afterSaveTimer)
    this._interval = null
    this._afterSaveTimer = null
    this._detach()
    this._detach = () => {}
  }

  /** Called when the board was saved on this device: sync a little later. */
  notifyLocalSave() {
    if (!this.enabled) return
    if (this._afterSaveTimer) this._timers.clearTimeout(this._afterSaveTimer)
    this._afterSaveTimer = this._timers.setTimeout(() => {
      this._afterSaveTimer = null
      this.requestSync()
    }, SYNC_AFTER_SAVE_MS)
  }

  requestSync() {
    void this.syncNow().catch(() => { /* reported in status */ })
  }

  /** Runs one full sync pass; overlapping requests are merged into one more pass. */
  syncNow() {
    if (!this.enabled) return Promise.resolve(null)
    if (this._running) {
      this._rerun = true
      return this._running
    }
    this._running = (async () => {
      let result
      let passes = 0
      do {
        this._rerun = false
        passes += 1
        result = await this._syncPass()
      } while ((this._rerun || result?.retry) && passes < RETRY_LIMIT)
      return result
    })().finally(() => { this._running = null })
    return this._running
  }

  async _syncPass() {
    const { encryptionKey } = this._settings()
    this._setStatus({ state: SYNC_STATES.SYNCING })
    const summary = { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, failed: 0, retry: false }
    let boardsChanged = false
    try {
      try { await this._persistence?.flush?.() } catch { /* a failing local save is reported by persistence */ }
      const [remoteList, localList] = await Promise.all([this._api.listBoards(), this._repository.list()])
      const remote = new Map(remoteList.map(board => [board.id, board]))
      const local = new Map(localList.map(record => [record.id, record]))
      const state = readSyncState(this._storage)
      const ids = new Set([...remote.keys(), ...local.keys(), ...Object.keys(state)])
      let fatal = null

      for (const id of ids) {
        if (fatal) break
        try {
          const outcome = await this._syncBoard(id, remote.get(id), local.get(id), state, encryptionKey)
          if (outcome) {
            summary[outcome] = (summary[outcome] || 0) + 1
            if (outcome !== 'uploaded') boardsChanged = true
          }
        } catch (error) {
          if (error?.code === 'conflict') { summary.retry = true; continue }
          if (['storage_full', 'wrong_passphrase', 'not_configured', 'offline', 'rate_limited', 'wrong_key'].includes(error?.code)) {
            fatal = error
            break
          }
          summary.failed += 1
          console.warn('Board sync skipped a board.', error)
        } finally {
          writeSyncState(state, this._storage)
        }
      }
      if (fatal) throw fatal
      this._setStatus({
        state: SYNC_STATES.IDLE,
        lastSyncedAt: this._now(),
        error: summary.failed ? `${summary.failed} board${summary.failed === 1 ? '' : 's'} could not sync.` : null,
        errorCode: summary.failed ? 'partial' : null,
        conflicts: this.status.conflicts + summary.conflicts,
      })
      return summary
    } catch (error) {
      this._setStatus({ state: SYNC_STATES.ERROR, error: error?.message || syncErrorMessage(error?.code), errorCode: error?.code || 'unavailable' })
      throw error
    } finally {
      if (boardsChanged) this._onBoardsChanged()
    }
  }

  async _upload(record, state, ifMatch, { keepalive = false } = {}) {
    const bytes = await encryptSyncRecord(record, this._settings().encryptionKey)
    const result = await this._api.putBoard(record.id, bytes, { ifMatch, keepalive })
    state[record.id] = { etag: result.board.etag, revision: record.revision }
    if (result.storageWarning) this._setStatus({ storageWarning: result.storageWarning })
    return 'uploaded'
  }

  async _syncBoard(id, remoteBoard, localRecord, state, encryptionKey) {
    const seen = state[id]
    const localChanged = Boolean(localRecord) && (!seen || seen.revision !== localRecord.revision)
    const remoteChanged = Boolean(remoteBoard) && (!seen || seen.etag !== remoteBoard.etag)

    if (!remoteBoard) {
      if (!localRecord) { delete state[id]; return null }
      if (!seen && isUntouchedEmptyBoard(localRecord)) return null
      return this._upload(localRecord, state, null)
    }

    if (!remoteChanged) {
      if (localRecord && localChanged) return this._upload(localRecord, state, remoteBoard.etag)
      if (!localRecord && seen && !remoteBoard.deleted) {
        // Deleted for good on this device since the last sync.
        const result = await this._api.deleteBoard(id, { ifMatch: remoteBoard.etag })
        state[id] = { etag: result.board.etag, revision: null }
        return 'deleted'
      }
      return null
    }

    // The cloud copy changed since this device last looked.
    if (remoteBoard.deleted) {
      if (!localRecord) { state[id] = { etag: remoteBoard.etag, revision: null }; return null }
      if (localChanged) return this._upload(localRecord, state, remoteBoard.etag)
      await this._deleteLocal(id)
      state[id] = { etag: remoteBoard.etag, revision: null }
      return 'deleted'
    }

    const download = await this._api.getBoard(id)
    if (download.etag && download.etag !== remoteBoard.etag) {
      throw Object.assign(new Error('Board changed during sync.'), { code: 'conflict' })
    }
    if (download.deleted) throw Object.assign(new Error('Board deleted during sync.'), { code: 'conflict' })
    const remoteRecord = await decryptSyncRecord(download.bytes, id, encryptionKey)

    if (!localRecord) {
      const created = await this._repository.create({ ...remoteRecord, kind: remoteRecord.kind || 'saved', revision: 1 })
      state[id] = { etag: remoteBoard.etag, revision: created.revision }
      return 'downloaded'
    }
    if (syncFingerprint(localRecord) === syncFingerprint(remoteRecord)) {
      state[id] = { etag: remoteBoard.etag, revision: localRecord.revision }
      return null
    }
    if (!localChanged) {
      const revision = await this._replaceLocal(localRecord, remoteRecord)
      if (revision === null) return null // the open board is being edited; next pass
      state[id] = { etag: remoteBoard.etag, revision }
      return 'downloaded'
    }

    // Edited on both sides: nothing is overwritten.
    const copy = { ...remoteRecord, id: createBoardId(), title: conflictTitle(remoteRecord.title), revision: 1 }
    copy.document = { ...remoteRecord.document, title: copy.title }
    const created = await this._repository.create(copy)
    await this._upload(localRecord, state, remoteBoard.etag)
    try { await this._upload(created, state, null) } catch { /* uploads on the next pass */ }
    return 'conflicts'
  }

  async _deleteLocal(id) {
    const persistence = this._persistence
    if (persistence?.deleteBoard) {
      try { await persistence.deleteBoard(id, { confirm: true }) }
      catch (error) { if (error?.code !== 'board_not_found') throw error }
      return
    }
    const record = await this._repository.get(id)
    if (record) await this._repository.deleteIfRevisionMatches(id, record.revision)
  }

  /** Writes the cloud version over an unchanged local board. Returns the new local revision, or null to retry later. */
  async _replaceLocal(localRecord, remoteRecord) {
    const persistence = this._persistence
    const isActive = persistence?.boardId === localRecord.id
    let current = localRecord
    if (isActive) {
      if (persistence.status?.state !== 'clean' || !this._isDocumentStable()) return null
      const leaving = remoteRecord.deletedAt ? 'trashBoard' : (remoteRecord.archivedAt || remoteRecord.trashedAt) ? 'archiveBoard' : null
      if (leaving) {
        // Let persistence move the screen to another board first.
        await persistence[leaving](localRecord.id)
        current = await this._repository.get(localRecord.id)
      }
    }
    const next = { ...remoteRecord, kind: remoteRecord.kind || current.kind }
    const updated = await this._repository.updateIfRevisionMatches(current.id, current.revision, existing => {
      const merged = { ...existing, ...next, id: existing.id }
      // Archive and Trash marks removed on the other device are removed here too.
      for (const field of ['archivedAt', 'trashedAt', 'deletedAt']) if (!next[field]) delete merged[field]
      return merged
    })
    if (isActive && persistence.boardId === localRecord.id) {
      // Show the other device's version on screen.
      await persistence.openBoard(localRecord.id)
    }
    return updated.revision
  }

  /**
   * Desktop app closing or restarting: lets a running pass finish, then uploads
   * every changed board (any size, no keepalive limit).
   */
  async flushBeforeExit() {
    if (!this.enabled) return
    try { await this._running } catch { /* reported by the pass */ }
    await this.pushPendingChanges()
  }

  /**
   * Called when the page is being hidden or closed: upload boards changed here,
   * without the full pass. Small boards use keepalive requests, which browsers
   * finish even after the page is gone; larger ones upload on the next visit.
   */
  async pushPendingChanges({ keepalive = false } = {}) {
    if (!this.enabled || this._running) return
    try {
      try { await this._persistence?.flush?.() } catch { /* reported by persistence */ }
      const state = readSyncState(this._storage)
      const records = await this._repository.list()
      for (const record of records) {
        const seen = state[record.id]
        if (seen && seen.revision === record.revision) continue
        if (!seen && isUntouchedEmptyBoard(record)) continue
        try { await this._upload(record, state, seen?.etag || null, { keepalive }) }
        catch { /* the next full pass sorts it out */ }
        writeSyncState(state, this._storage)
      }
    } catch { /* best effort while hiding */ }
  }

  /** Storage manager: deletes a synced board from the cloud and from this device. */
  async deleteEverywhere(id) {
    const state = readSyncState(this._storage)
    const result = await this._api.deleteBoard(id)
    state[id] = { etag: result.board.etag, revision: null }
    writeSyncState(state, this._storage)
    await this._deleteLocal(id)
    this._onBoardsChanged()
    return result
  }

  /** Storage manager: titles of synced boards, decrypted on this device. */
  async describeCloudBoards(boards) {
    const local = new Map((await this._repository.list()).map(record => [record.id, record]))
    return boards.map(board => {
      const record = local.get(board.id)
      return {
        ...board,
        title: record?.title || null,
        onThisDevice: Boolean(record),
        archived: Boolean(record?.archivedAt || record?.trashedAt),
        trashed: Boolean(record?.deletedAt),
      }
    })
  }
}

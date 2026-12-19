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

import { BoardPersistenceService } from '../persistence/BoardPersistenceService.js'
import { BoardWorkspaceService } from '../BoardWorkspaceService.js'
import { createLocalBoardRepository, flushBoardBackups } from '../../platform/desktopBoardBackup.js'
import { BoardSyncService } from '../../sync/BoardSyncService.js'
import { createSyncApi } from '../../sync/syncApi.js'
import { readSyncSettings } from '../../sync/syncSettings.js'

/**
 * The saved-board side of the open board: which board is open, loading it,
 * autosaving it, the board library, and (fork) cloud sync and desktop backups.
 *
 * Services are created on first use, because some pages (shared links,
 * embedded viewers) never need them.
 */
export class BoardSessionService {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {import('../BoardObjectPolicy.js').BoardObjectPolicy} options.objectPolicy
   * @param {import('../BoardLifecycle.js').BoardLifecycle} options.readiness
   * @param {(spec: object) => Promise<object>} options.buildFormula
   * @param {() => void} options.onBoardReplaced a board was loaded: reset history, repaint AUTO ink
   * @param {(suspended: boolean) => void} options.suspendHistory
   * @param {() => boolean} options.isDocumentStable false while a gesture or edit is in progress
   * @param {(board: object) => void} options.onActiveBoardChanged
   * @param {(status: object) => void} options.onStatusChanged save status (saving, clean, conflict...)
   */
  constructor({ getCanvas, objectPolicy, readiness, buildFormula, onBoardReplaced, suspendHistory, isDocumentStable, onActiveBoardChanged, onStatusChanged }) {
    this._options = { getCanvas, objectPolicy, readiness, buildFormula, onBoardReplaced, suspendHistory, isDocumentStable, onActiveBoardChanged, onStatusChanged }
    this._persistence = null
    this._repository = null
    this._sync = null
    this._library = null
    this._loaded = false
  }

  /** The autosave service, created on first use. */
  get persistence() {
    if (!this._persistence) this._persistence = this._createPersistence()
    return this._persistence
  }

  /** Where boards are stored (IndexedDB, plus a backup file in the desktop app). */
  get repository() {
    void this.persistence
    return this._repository
  }

  get boardId() { return this._persistence?.boardId || null }
  get status() { return this._persistence?.status || null }
  get revision() { return this._persistence?.revision ?? null }
  get changeVersion() { return this._persistence?.changeVersion ?? null }

  /** Something on the board changed: schedule an autosave. */
  notifyDocumentChanged() {
    this._persistence?.notifyDocumentChanged()
  }

  /**
   * Opens the last board, or (adoptCurrent) saves what is on the canvas as a
   * new board. Runs once; later calls return null.
   */
  async load({ adoptCurrent = false } = {}) {
    if (this._loaded || !this._options.getCanvas()) return null
    const record = adoptCurrent
      ? await this.persistence.adoptCurrentCanvasAsNewBoard()
      : await this.persistence.bootstrap()
    this._loaded = true
    return record
  }

  /** Opens a complete shared board as a new local board. */
  async loadShared(document) {
    if (this._loaded || !this._options.getCanvas()) throw new Error('Board is already loaded.')
    const record = await this.persistence.importSharedBoard(document)
    this._loaded = true
    return record
  }

  /** A snapshot of the saved board, for sharing. Never changes the board. */
  captureDocument() {
    if (!this._loaded || !this._options.isDocumentStable()) {
      throw new Error('Finish editing before sharing this board.')
    }
    return this.persistence.serializeCurrent()
  }

  flush() {
    return this._persistence?.flush()
  }

  flushThrough(version) {
    return this.persistence.flushThrough(version)
  }

  recoverConflictAsCopy() {
    return this.persistence.recoverConflictAsCopy()
  }

  /** Board library actions: create, open, rename, archive. */
  library() {
    if (!this._library) this._library = new BoardWorkspaceService(this.persistence)
    return this._library
  }

  /** Fork-only: cloud sync of saved boards (src/sync/BoardSyncService.js). */
  sync({ onStatusChanged, onBoardsChanged } = {}) {
    if (this._sync) return this._sync
    const persistence = this.persistence
    this._sync = new BoardSyncService({
      api: createSyncApi({ getAccessToken: () => readSyncSettings()?.accessToken || '' }),
      repository: this._repository,
      persistence,
      isDocumentStable: this._options.isDocumentStable,
      onStatusChanged,
      onBoardsChanged,
    })
    return this._sync
  }

  /**
   * Fork-only, desktop app: before the app closes, quits or restarts, save
   * pending edits, write board backups and upload changed boards.
   */
  async flushForDesktopExit() {
    try { await this._persistence?.flush() } catch (error) { console.warn('Save before closing failed:', error) }
    await flushBoardBackups()
    await this._sync?.flushBeforeExit()
    await flushBoardBackups()
  }

  dispose() {
    this._sync?.stop()
    this._persistence?.dispose()
  }

  _createPersistence() {
    const o = this._options
    // Fork: the desktop app also keeps a backup file of each board.
    this._repository = createLocalBoardRepository()
    return new BoardPersistenceService({
      repository: this._repository,
      boardObjectPolicy: o.objectPolicy,
      getCanvas: o.getCanvas,
      buildFormula: o.buildFormula,
      resetHistory: o.onBoardReplaced,
      suspendHistory: o.suspendHistory,
      isDocumentStable: o.isDocumentStable,
      onActiveBoardChanged: o.onActiveBoardChanged,
      onStatusChanged: (status) => {
        o.onStatusChanged(status)
        // Fork-only board sync: upload a little after each local save.
        if (status?.state === 'clean') this._sync?.notifyLocalSave()
      },
      lifecycle: o.readiness,
    })
  }
}

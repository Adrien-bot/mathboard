/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: state for the Cloud sync panel (sync setup, status, storage manager).

import { ref, shallowRef, watch } from 'vue'
import { forkWorkerAvailable } from '../platform/siteOrigin.js'
import { createSyncApi } from '../sync/syncApi.js'
import { deriveSyncKeys } from '../sync/syncCrypto.js'
import {
  clearSyncSettings, forgetShareLink, readShareHistory, readSyncSettings, writeSyncSettings,
} from '../sync/syncSettings.js'

export function useBoardSync({ boardSessionReady, boardCanvasRef, desktopRuntime, onBoardsChanged = () => {} }) {
  const syncAvailable = forkWorkerAvailable(desktopRuntime)
  const showCloudPanel = ref(false)
  const syncStatus = ref({ state: 'off', lastSyncedAt: null, error: null, errorCode: null, conflicts: 0 })
  const syncEnabled = ref(Boolean(readSyncSettings()))
  const accessHash = ref(readSyncSettings()?.accessHash || '')
  const syncSetupBusy = ref(false)
  const syncSetupError = ref('')
  const storageOverview = shallowRef(null)
  const storageBusy = ref(false)
  const storageError = ref('')
  const siteConfigured = ref(null)
  const api = createSyncApi({ getAccessToken: () => readSyncSettings()?.accessToken || '' })
  let service = null

  const getService = () => {
    if (service || !syncAvailable) return service
    service = boardCanvasRef.value?.getBoardSync({
      onStatusChanged: status => { syncStatus.value = { ...status } },
      onBoardsChanged,
    }) || null
    return service
  }

  watch(boardSessionReady, ready => {
    if (ready && syncAvailable && syncEnabled.value) getService()?.start()
  }, { immediate: true })

  const refreshSiteStatus = async () => {
    siteConfigured.value = (await api.status()).configured === true
  }

  const openCloudPanel = () => {
    if (!syncAvailable || !boardSessionReady.value) return
    syncSetupError.value = ''
    storageError.value = ''
    showCloudPanel.value = true
    void refreshSiteStatus()
    if (syncEnabled.value) void loadStorage()
  }
  const closeCloudPanel = () => {
    if (syncSetupBusy.value || storageBusy.value) return
    showCloudPanel.value = false
  }

  const enableSync = async passphrase => {
    if (syncSetupBusy.value) return
    syncSetupBusy.value = true
    syncSetupError.value = ''
    try {
      const keys = await deriveSyncKeys(passphrase)
      if (!writeSyncSettings({ ...keys, enabledAt: new Date().toISOString() })) {
        throw new Error('This browser could not store the sync settings.')
      }
      syncEnabled.value = true
      accessHash.value = keys.accessHash
      getService()?.start()
      await refreshSiteStatus()
      void loadStorage()
    } catch (error) {
      syncSetupError.value = error?.message || 'Could not turn on sync.'
    } finally {
      syncSetupBusy.value = false
    }
  }

  const disableSync = () => {
    getService()?.stop()
    clearSyncSettings()
    syncEnabled.value = false
    accessHash.value = ''
    storageOverview.value = null
    syncStatus.value = { state: 'off', lastSyncedAt: null, error: null, errorCode: null, conflicts: 0 }
  }

  const syncNow = async () => {
    try { await getService()?.syncNow() } catch { /* shown in status */ }
    await loadStorage()
  }

  const loadStorage = async () => {
    if (!syncEnabled.value) return
    storageBusy.value = true
    storageError.value = ''
    try {
      const overview = await api.storage()
      const history = readShareHistory()
      const boards = await (getService()?.describeCloudBoards(overview.boards) ?? overview.boards)
      storageOverview.value = {
        ...overview,
        boards: boards.filter(board => !board.deleted)
          .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt))),
        shares: overview.shares.map(share => ({ ...share, title: history[share.id]?.title || null }))
          .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt))),
      }
    } catch (error) {
      storageError.value = error?.message || 'Could not load cloud storage.'
    } finally {
      storageBusy.value = false
    }
  }

  const deleteCloudBoard = async id => {
    storageBusy.value = true
    storageError.value = ''
    try { await getService()?.deleteEverywhere(id) }
    catch (error) { storageError.value = error?.message || 'Could not delete this board.' }
    finally { storageBusy.value = false }
    await loadStorage()
  }

  const deleteShareLink = async id => {
    storageBusy.value = true
    storageError.value = ''
    try {
      await api.deleteShare(id)
      forgetShareLink(id)
    } catch (error) {
      storageError.value = error?.message || 'Could not delete this share link.'
    } finally { storageBusy.value = false }
    await loadStorage()
  }

  return {
    syncAvailable, showCloudPanel, syncStatus, syncEnabled, accessHash, syncSetupBusy, syncSetupError,
    storageOverview, storageBusy, storageError, siteConfigured,
    openCloudPanel, closeCloudPanel, enableSync, disableSync, syncNow, loadStorage, deleteCloudBoard, deleteShareLink,
  }
}

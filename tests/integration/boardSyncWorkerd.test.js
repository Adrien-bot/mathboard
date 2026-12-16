/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only board sync against the real Worker in local workerd, with local R2
// and the ShareQuota Durable Object: conditional writes, tombstones, the
// storage cap and two simulated devices.

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createTestHarness } from 'wrangler'
import { createSyncApi } from '../../src/sync/syncApi.js'
import { BoardSyncService } from '../../src/sync/BoardSyncService.js'
import { writeSyncSettings } from '../../src/sync/syncSettings.js'
import { toBase64url } from '../../src/sync/syncCrypto.js'
import { createEmptyBoardDocument } from '../../src/board/persistence/schema.js'
import { MemoryRepository, MemoryStorage } from '../helpers/syncDevices.js'

// Test-only token; its SHA-256 is SYNC_ACCESS_HASH in wrangler.sync.json.
const ACCESS_TOKEN = '-6ww4_sXRzS5gASi8b1e_uueD7gyPX2aWIhIrRKAzGk'
const ENCRYPTION_KEY = toBase64url(crypto.getRandomValues(new Uint8Array(32)))

let harness
let origin

before(async () => {
  harness = createTestHarness({
    root: process.cwd(),
    workers: [{ configPath: new URL('./wrangler.sync.json', import.meta.url) }],
  })
  origin = (await harness.listen()).url.origin
})

after(async () => {
  await harness?.close()
})

const fetchFromSite = (url, init = {}) => fetch(origin + url, {
  ...init, keepalive: undefined, headers: { Origin: origin, ...init.headers },
})

function device(token = ACCESS_TOKEN) {
  const storage = new MemoryStorage()
  writeSyncSettings({ encryptionKey: ENCRYPTION_KEY, accessToken: token, accessHash: '' }, storage)
  const repository = new MemoryRepository()
  const api = createSyncApi({ getAccessToken: () => token, fetchImpl: fetchFromSite, apiUrl: path => path })
  return { repository, api, sync: new BoardSyncService({ api, repository, persistence: null, storage, pageLifecycle: null }) }
}

const record = (id, title) => ({
  id, kind: 'saved', title, createdAt: '2026-12-16T10:00:00.000Z', updatedAt: '2026-12-16T10:00:00.000Z',
  document: createEmptyBoardDocument(title), revision: 2,
})

test('status is public; everything else needs the token and the site origin', async () => {
  assert.deepEqual(await (await fetch(origin + '/api/sync/status')).json(), { configured: true })
  const wrong = device(toBase64url(crypto.getRandomValues(new Uint8Array(32))))
  await assert.rejects(() => wrong.api.listBoards(), { code: 'wrong_passphrase', status: 401 })
  const foreign = await fetch(origin + '/api/sync/boards', {
    headers: { Origin: 'https://evil.example', Authorization: `Bearer ${ACCESS_TOKEN}` } })
  assert.equal(foreign.status, 403)
  const desktopPreflight = await fetch(origin + '/api/sync/boards/x', {
    method: 'OPTIONS', headers: { Origin: 'tauri://localhost', 'Access-Control-Request-Method': 'PUT' } })
  assert.equal(desktopPreflight.status, 204)
  assert.equal(desktopPreflight.headers.get('Access-Control-Allow-Origin'), 'tauri://localhost')
})

test('real R2 conditional writes, tombstones and quota accounting', async () => {
  const { api } = device()
  const bytes = new Uint8Array(1000).fill(3)
  const first = await api.putBoard('mb_workerd_a', bytes)
  await assert.rejects(() => api.putBoard('mb_workerd_a', bytes), { code: 'conflict', status: 409 })
  const second = await api.putBoard('mb_workerd_a', new Uint8Array(500).fill(4), { ifMatch: first.board.etag })
  await assert.rejects(() => api.putBoard('mb_workerd_a', bytes, { ifMatch: first.board.etag }), { code: 'conflict' })
  const download = await api.getBoard('mb_workerd_a')
  assert.equal(download.bytes.byteLength, 500)
  assert.equal(download.etag, second.board.etag)

  const storageBefore = await api.storage()
  assert.equal(storageBefore.limitBytes, 200000)
  assert.equal(storageBefore.totals.sync, 500)

  const removed = await api.deleteBoard('mb_workerd_a', { ifMatch: second.board.etag })
  assert.equal(removed.board.deleted, true)
  const listed = (await api.listBoards()).find(board => board.id === 'mb_workerd_a')
  assert.equal(listed.deleted, true)
  assert.equal(listed.size, 0)

  // Past the 200 kB test cap the upload is refused.
  await assert.rejects(() => api.putBoard('mb_workerd_big', new Uint8Array(250000)), { code: 'storage_full', status: 507 })
  await assert.rejects(() => api.putBoard('mb_workerd_big', new Uint8Array(5 * 1024 * 1024)), { status: 413 })
})

test('two devices sync a board, its edits and its deletion through the Worker', async () => {
  const web = device()
  const desktop = device()
  const id = 'mb_00000000-0000-4000-8000-00000000ab01'
  await web.repository.create(record(id, 'Workerd lesson'))
  await web.sync.syncNow()
  await desktop.sync.syncNow()
  assert.equal((await desktop.repository.get(id)).title, 'Workerd lesson')

  const current = await desktop.repository.get(id)
  await desktop.repository.updateIfRevisionMatches(id, current.revision, existing => ({ ...existing, title: 'Workerd lesson 2' }))
  await desktop.sync.syncNow()
  await web.sync.syncNow()
  assert.equal((await web.repository.get(id)).title, 'Workerd lesson 2')

  await web.sync.deleteEverywhere(id)
  await desktop.sync.syncNow()
  assert.equal(await desktop.repository.get(id), null)
})

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only board sync: crypto, the Worker routes (worker/boardSync.js) with an
// in-memory R2 bucket, and two simulated devices syncing through them.

import test from 'node:test'
import assert from 'node:assert/strict'
import { handleSyncRequest, isSyncPath } from '../worker/boardSync.js'
import { createSyncApi } from '../src/sync/syncApi.js'
import {
  decryptSyncRecord, deriveSyncKeys, encryptSyncRecord, syncAccessHash, toBase64url,
} from '../src/sync/syncCrypto.js'
import { BoardSyncService, CONFLICT_SUFFIX } from '../src/sync/BoardSyncService.js'
import { readSyncState, rememberShareLink, readShareHistory, writeSyncSettings } from '../src/sync/syncSettings.js'
import { createEmptyBoardDocument } from '../src/board/persistence/schema.js'
import { FakeBucket } from './helpers/fakeR2.js'
import { MemoryRepository, MemoryStorage } from './helpers/syncDevices.js'

const ORIGIN = 'https://board.example.workers.dev'
const allowedOrigin = (origin, url) => origin === url.origin || origin === 'tauri://localhost'

const randomKey = () => toBase64url(crypto.getRandomValues(new Uint8Array(32)))

async function setup() {
  const encryptionKey = randomKey()
  const accessToken = randomKey()
  const env = { BOARD_SHARES: new FakeBucket(), SYNC_ACCESS_HASH: await syncAccessHash(accessToken) }
  const fetchImpl = async (url, init = {}) => {
    const headers = new Headers(init.headers)
    headers.set('Origin', ORIGIN)
    return handleSyncRequest(new Request(ORIGIN + url, { ...init, headers, keepalive: undefined, cache: undefined }), env, { allowedOrigin })
  }
  const device = () => {
    const storage = new MemoryStorage()
    writeSyncSettings({ encryptionKey, accessToken, accessHash: env.SYNC_ACCESS_HASH }, storage)
    const repository = new MemoryRepository()
    const api = createSyncApi({ getAccessToken: () => accessToken, fetchImpl, apiUrl: path => path })
    const sync = new BoardSyncService({ api, repository, persistence: null, storage, pageLifecycle: null })
    return { storage, repository, sync, api }
  }
  return { env, fetchImpl, device, encryptionKey, accessToken }
}

let nextId = 0
function boardRecord(title, objects = [{ id: 'o1', type: 'path' }]) {
  const document = { ...createEmptyBoardDocument(title), objects: [] }
  return {
    id: `mb_00000000-0000-4000-8000-${String(++nextId).padStart(12, '0')}`,
    kind: 'saved', title, createdAt: '2026-12-16T10:00:00.000Z', updatedAt: '2026-12-16T10:00:00.000Z',
    document, revision: objects.length ? 2 : 1,
  }
}

async function edit(repository, id, patch) {
  const current = await repository.get(id)
  return repository.updateIfRevisionMatches(id, current.revision, existing => ({ ...existing, ...patch, updatedAt: new Date().toISOString() }))
}

test('passphrase derivation is stable, gives a 43-character token and a hex access code', async () => {
  const one = await deriveSyncKeys('correct horse battery staple', { iterations: 1000 })
  const two = await deriveSyncKeys('  correct horse battery staple ', { iterations: 1000 })
  assert.deepEqual(one, two)
  assert.match(one.accessToken, /^[A-Za-z0-9_-]{43}$/)
  assert.match(one.accessHash, /^[0-9a-f]{64}$/)
  assert.notEqual(one.encryptionKey, one.accessToken)
  assert.equal(one.accessHash, await syncAccessHash(one.accessToken))
  await assert.rejects(() => deriveSyncKeys('short'), { code: 'weak_passphrase' })
})

test('synced boards are encrypted, bound to their ID and need the right key', async () => {
  const key = randomKey()
  const record = boardRecord('Algebra')
  const blob = await encryptSyncRecord(record, key)
  assert.equal(blob[0], 1)
  assert.equal(new TextDecoder().decode(blob).includes('Algebra'), false)
  const back = await decryptSyncRecord(blob, record.id, key)
  assert.equal(back.title, 'Algebra')
  assert.deepEqual(back.document, record.document)
  assert.equal('revision' in back, false)
  await assert.rejects(() => decryptSyncRecord(blob, record.id, randomKey()), { code: 'wrong_key' })
  await assert.rejects(() => decryptSyncRecord(blob, 'mb_other', key), { code: 'wrong_key' })
})

test('sync routes need the access token, the site origin and a configured secret', async () => {
  const { env, accessToken } = await setup()
  const request = (path, { token = accessToken, origin = ORIGIN, method = 'GET' } = {}) => handleSyncRequest(
    new Request(ORIGIN + path, { method, headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) } }),
    env, { allowedOrigin })
  assert.equal((await request('/api/sync/boards')).status, 200)
  assert.equal((await request('/api/sync/boards', { origin: 'tauri://localhost' })).status, 200)
  assert.equal((await request('/api/sync/boards', { token: randomKey() })).status, 401)
  assert.equal((await request('/api/sync/boards', { token: null })).status, 401)
  assert.equal((await request('/api/sync/boards', { origin: 'https://evil.example' })).status, 403)
  assert.equal((await request('/api/storage', { token: randomKey() })).status, 401)
  const status = await request('/api/sync/status', { token: null, origin: 'https://evil.example' })
  assert.deepEqual(await status.json(), { configured: true })
  const unconfigured = await handleSyncRequest(new Request(ORIGIN + '/api/sync/boards', {
    headers: { Origin: ORIGIN, Authorization: `Bearer ${accessToken}` } }), { BOARD_SHARES: env.BOARD_SHARES }, { allowedOrigin })
  assert.equal(unconfigured.status, 503)
  assert.equal(isSyncPath('/api/sync/boards/x'), true)
  assert.equal(isSyncPath('/api/shares'), false)
})

test('uploads only replace the version the device saw', async () => {
  const { device } = await setup()
  const { api } = device()
  const bytes = new Uint8Array(40).fill(7)
  const first = await api.putBoard('mb_a', bytes)
  await assert.rejects(() => api.putBoard('mb_a', bytes), { code: 'conflict', status: 409 })
  const second = await api.putBoard('mb_a', bytes, { ifMatch: first.board.etag })
  await assert.rejects(() => api.putBoard('mb_a', bytes, { ifMatch: first.board.etag }), { code: 'conflict' })
  const removed = await api.deleteBoard('mb_a', { ifMatch: second.board.etag })
  assert.equal(removed.board.deleted, true)
  assert.equal(removed.board.size, 0)
  const [listed] = await api.listBoards()
  assert.equal(listed.deleted, true)
})

test('a board made on one device appears on the other, and edits travel both ways', async () => {
  const { device } = await setup()
  const web = device()
  const desktop = device()
  const board = boardRecord('Lesson 1')
  await web.repository.create(board)
  await web.sync.syncNow()
  await desktop.sync.syncNow()
  assert.equal((await desktop.repository.get(board.id)).title, 'Lesson 1')

  await edit(desktop.repository, board.id, { title: 'Lesson 1 (done)' })
  await desktop.sync.syncNow()
  await web.sync.syncNow()
  assert.equal((await web.repository.get(board.id)).title, 'Lesson 1 (done)')
  // Nothing changed: a further pass uploads and downloads nothing.
  const quiet = await web.sync.syncNow()
  assert.equal(quiet.uploaded + quiet.downloaded + quiet.conflicts, 0)
})

test('edits on both devices keep both versions', async () => {
  const { device } = await setup()
  const web = device()
  const desktop = device()
  const board = boardRecord('Geometry')
  await web.repository.create(board)
  await web.sync.syncNow()
  await desktop.sync.syncNow()

  await edit(web.repository, board.id, { title: 'Geometry web' })
  await edit(desktop.repository, board.id, { title: 'Geometry desktop' })
  await web.sync.syncNow()
  const result = await desktop.sync.syncNow()
  assert.equal(result.conflicts, 1)
  const titles = (await desktop.repository.list()).map(record => record.title).sort()
  assert.deepEqual(titles, ['Geometry desktop', 'Geometry web' + CONFLICT_SUFFIX])
  assert.equal(desktop.sync.status.conflicts, 1)

  await web.sync.syncNow()
  const webTitles = (await web.repository.list()).map(record => record.title).sort()
  assert.deepEqual(webTitles, titles)
})

test('a board deleted on one device is deleted on the other, unless edited there', async () => {
  const { device } = await setup()
  const web = device()
  const desktop = device()
  const kept = boardRecord('Kept')
  const gone = boardRecord('Gone')
  await web.repository.create(kept)
  await web.repository.create(gone)
  await web.sync.syncNow()
  await desktop.sync.syncNow()

  await web.repository.deleteIfRevisionMatches(gone.id, (await web.repository.get(gone.id)).revision)
  await web.repository.deleteIfRevisionMatches(kept.id, (await web.repository.get(kept.id)).revision)
  await edit(desktop.repository, kept.id, { title: 'Kept and edited' })
  await web.sync.syncNow()
  await desktop.sync.syncNow()
  assert.equal(await desktop.repository.get(gone.id), null)
  assert.equal((await desktop.repository.get(kept.id)).title, 'Kept and edited')
  await web.sync.syncNow()
  assert.equal((await web.repository.get(kept.id)).title, 'Kept and edited')
})

test('archive and trash travel with the board; untouched empty boards stay local', async () => {
  const { device } = await setup()
  const web = device()
  const desktop = device()
  const board = boardRecord('Archive me')
  const empty = boardRecord('Blank', [])
  await web.repository.create(board)
  await web.repository.create(empty)
  await web.sync.syncNow()
  await desktop.sync.syncNow()
  assert.equal(await desktop.repository.get(empty.id), null)

  await edit(web.repository, board.id, { archivedAt: '2026-12-16T12:00:00.000Z' })
  await web.sync.syncNow()
  await desktop.sync.syncNow()
  assert.equal((await desktop.repository.get(board.id)).archivedAt, '2026-12-16T12:00:00.000Z')

  await edit(desktop.repository, board.id, { archivedAt: undefined })
  const unarchived = await desktop.repository.get(board.id)
  delete unarchived.archivedAt
  desktop.repository.records.set(board.id, unarchived)
  await desktop.sync.syncNow()
  await web.sync.syncNow()
  assert.equal('archivedAt' in (await web.repository.get(board.id)), false)
})

test('the storage manager lists usage and deletes boards everywhere and share links', async () => {
  const { device, env } = await setup()
  env.BOARD_SHARES.objects.set('boards/abc', { bytes: new Uint8Array(100), etag: 's1', uploaded: new Date(),
    customMetadata: { expiresAt: String(Date.now() + 1000) } })
  const web = device()
  const desktop = device()
  const board = boardRecord('Delete me')
  await web.repository.create(board)
  await web.sync.syncNow()
  await desktop.sync.syncNow()

  const overview = await web.api.storage()
  assert.equal(overview.boards.length, 1)
  assert.equal(overview.shares[0].id, 'abc')
  assert.equal(overview.totals.shares, 100)
  assert.equal(overview.usedBytes, overview.totals.sync + 100)
  const described = await web.sync.describeCloudBoards(overview.boards)
  assert.equal(described[0].title, 'Delete me')

  await web.sync.deleteEverywhere(board.id)
  assert.equal(await web.repository.get(board.id), null)
  await desktop.sync.syncNow()
  assert.equal(await desktop.repository.get(board.id), null)
  // The board does not come back from the device that synced it before.
  await web.sync.syncNow()
  assert.equal((await web.api.listBoards())[0].deleted, true)

  await web.api.deleteShare('abc')
  assert.equal(env.BOARD_SHARES.objects.has('boards/abc'), false)
  await assert.rejects(() => web.api.deleteShare('abc'), { status: 404 })
})

test('storage cap applies to sync uploads', async () => {
  const { device, env } = await setup()
  const calls = []
  env.SHARE_STORAGE_LIMIT_BYTES = '1000'
  env.SHARE_STORAGE_WARN_BYTES = '800'
  let used = 990
  env.SHARE_QUOTA = {
    idFromName: name => name,
    get: () => ({ fetch: async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push([new URL(url).pathname, body.bytes])
      if (new URL(url).pathname === '/reserve') {
        if (used + body.bytes > body.limit) return Response.json({ ok: false, usedBytes: used, limitBytes: body.limit })
        used += body.bytes
        return Response.json({ ok: true, usedBytes: used, limitBytes: body.limit, warn: used >= body.warn })
      }
      used -= body.bytes
      return Response.json({ ok: true, usedBytes: used })
    } }),
  }
  const web = device()
  await web.repository.create(boardRecord('Too big for the cap'))
  await assert.rejects(() => web.sync.syncNow(), { code: 'storage_full' })
  assert.equal(web.sync.status.state, 'error')
  assert.match(web.sync.status.error, /Cloud storage is full/)
  assert.equal(calls[0][0], '/reserve')
})

test('share links made on this device are remembered for the storage list', () => {
  const storage = new MemoryStorage()
  rememberShareLink({ id: 'abc', title: 'Fractions' }, storage)
  assert.equal(readShareHistory(storage).abc.title, 'Fractions')
  assert.deepEqual(readSyncState(storage), {})
})

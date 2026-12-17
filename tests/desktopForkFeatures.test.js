/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only desktop features: keyring-backed settings, board backup files,
// the update manifest and the Worker's update feed.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createSecretStorage, prepareDesktopSecrets, appStorage, resetDesktopSecretsForTests } from '../src/platform/desktopSecrets.js'
import { BackedUpBoardRepository } from '../src/platform/desktopBoardBackup.js'
import { connectDesktopFlush, connectDesktopOpenFiles } from '../src/platform/desktopFork.js'
import { buildUpdaterManifest } from '../tools/updater-manifest.mjs'
import { handleDesktopUpdateFeed, pickFeedAsset } from '../worker/desktopUpdates.js'
import { readSyncSettings, writeSyncSettings, clearSyncSettings } from '../src/sync/syncSettings.js'

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    dump: () => Object.fromEntries(map),
  }
}

test('secret storage keeps secret fields out of the base storage and merges them back on read', async () => {
  const base = memoryStorage()
  const secrets = {}
  const persisted = []
  const storage = createSecretStorage({ base, secrets, persist: value => { persisted.push(JSON.parse(JSON.stringify(value))) } })
  writeSyncSettings({ encryptionKey: 'k', accessToken: 't', accessHash: 'h', enabledAt: 'now' }, storage)
  assert.deepEqual(JSON.parse(base.getItem('mathboard.sync.v1.settings')), { accessHash: 'h', enabledAt: 'now' })
  assert.deepEqual(persisted.at(-1), { 'mathboard.sync.v1.settings': { encryptionKey: 'k', accessToken: 't' } })
  assert.deepEqual(readSyncSettings(storage), { encryptionKey: 'k', accessToken: 't', accessHash: 'h', enabledAt: 'now' })
  storage.setItem('mathboard.texify', JSON.stringify({ engine: 'myscript', myscriptApplicationKey: 'app', myscriptHmacKey: 'hmac' }))
  assert.deepEqual(JSON.parse(base.getItem('mathboard.texify')), { engine: 'myscript' })
  assert.equal(JSON.parse(storage.getItem('mathboard.texify')).myscriptHmacKey, 'hmac')
  storage.setItem('other', 'plain')
  assert.equal(base.getItem('other'), 'plain')
  clearSyncSettings(storage)
  assert.equal(readSyncSettings(storage), null)
  assert.deepEqual(Object.keys(persisted.at(-1)), ['mathboard.texify'])
})

test('preparing moves secrets from localStorage into the keyring, then serves them from memory', async () => {
  resetDesktopSecretsForTests()
  const base = memoryStorage({
    'mathboard.texify': JSON.stringify({ engine: 'myscript', myscriptApplicationKey: 'app', myscriptHmacKey: 'hmac' }),
  })
  let keyring = null
  const invoke = async (command, args) => {
    if (command === 'desktop_secrets_load') return keyring
    if (command === 'desktop_secrets_store') { keyring = args.value; return null }
    throw new Error(command)
  }
  assert.equal(await prepareDesktopSecrets({ invoke, base, desktop: true }), true)
  assert.deepEqual(JSON.parse(keyring), { 'mathboard.texify': { myscriptApplicationKey: 'app', myscriptHmacKey: 'hmac' } })
  assert.deepEqual(JSON.parse(base.getItem('mathboard.texify')), { engine: 'myscript' })
  assert.equal(JSON.parse(appStorage().getItem('mathboard.texify')).myscriptApplicationKey, 'app')
  resetDesktopSecretsForTests()
})

test('without a keyring, or on the website, nothing moves', async () => {
  resetDesktopSecretsForTests()
  const base = memoryStorage({ 'mathboard.texify': JSON.stringify({ myscriptHmacKey: 'hmac' }) })
  const failing = async () => { throw new Error('no secret service') }
  const warn = console.warn
  console.warn = () => {}
  try { assert.equal(await prepareDesktopSecrets({ invoke: failing, base, desktop: true }), false) }
  finally { console.warn = warn }
  assert.equal(await prepareDesktopSecrets({ invoke: failing, base, desktop: false }), false)
  assert.equal(JSON.parse(base.getItem('mathboard.texify')).myscriptHmacKey, 'hmac')
  assert.equal(appStorage(), globalThis.localStorage)
})

function fakeRepository(records = []) {
  const map = new Map(records.map(record => [record.id, record]))
  return {
    map,
    async create(record) { map.set(record.id, record); return record },
    async get(id) { return map.get(id) || null },
    async list() { return [...map.values()] },
    async updateIfRevisionMatches(id, revision, build) { const next = { ...build(map.get(id)), revision: revision + 1 }; map.set(id, next); return next },
    async deleteIfRevisionMatches(id) { map.delete(id) },
  }
}

function manualTimers() {
  const pending = new Map()
  let next = 1
  return {
    setTimeout: (fn) => { const id = next++; pending.set(id, fn); return id },
    clearTimeout: (id) => { pending.delete(id) },
    runAll: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach(fn => fn()) },
  }
}

test('board backups: written after changes, removed on delete, restored only into an empty library', async () => {
  const calls = []
  const files = new Map([['mb_old', JSON.stringify({ id: 'mb_old', title: 'Old', document: { objects: [] }, revision: 7 })]])
  const invoke = async (command, args, options) => {
    calls.push(command)
    if (command === 'board_backup_list') return [...files.values(), 'not json', JSON.stringify({ id: '../x', document: {} })]
    if (command === 'board_backup_write') files.set(options.headers['x-board-id'], new TextDecoder().decode(args))
    if (command === 'board_backup_delete') files.delete(args.id)
    return null
  }
  const timers = manualTimers()
  const inner = fakeRepository()
  const repository = new BackedUpBoardRepository(inner, { invoke, timers })
  const restored = await repository.list()
  assert.deepEqual(restored.map(record => [record.id, record.revision]), [['mb_old', 1]])

  await repository.create({ id: 'mb_new', title: 'New', document: { objects: [] }, revision: 1 })
  assert.ok(!files.has('mb_new'))
  await repository.flush()
  assert.equal(JSON.parse(files.get('mb_new')).title, 'New')

  await repository.updateIfRevisionMatches('mb_new', 1, current => ({ ...current, title: 'Renamed' }))
  timers.runAll()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(JSON.parse(files.get('mb_new')).title, 'Renamed')

  await repository.deleteIfRevisionMatches('mb_new', 2)
  assert.ok(!files.has('mb_new'))

  // A library that already has boards is never touched by old backups.
  const second = new BackedUpBoardRepository(fakeRepository([{ id: 'mb_keep', document: {}, revision: 3 }]), { invoke, timers })
  assert.deepEqual((await second.list()).map(record => record.id), ['mb_keep'])
})

test('flush listener saves first and then releases the native side; opened files arrive as File objects', async () => {
  const invoked = []
  const listeners = {}
  const listen = async (name, handler) => { listeners[name] = handler; return () => { delete listeners[name] } }
  const order = []
  const invoke = async (command) => {
    invoked.push(command)
    if (command === 'desktop_take_opened_files') return order.includes('opened') ? [] : [{ name: 'Lesson.mathboard', text: '{"a":1}' }]
    return null
  }
  const unlisten = await connectDesktopFlush(async () => { order.push('flushed') }, { invoke, listen })
  assert.deepEqual(invoked, ['desktop_flush_ready'])
  await listeners['mathboard-flush-request']()
  assert.deepEqual(invoked.slice(-1), ['desktop_flush_done'])
  unlisten()

  const opened = []
  await connectDesktopOpenFiles(async (file) => { opened.push([file.name, await file.text()]); order.push('opened') }, { invoke, listen })
  assert.deepEqual(opened, [['Lesson.mathboard', '{"a":1}']])
})

test('update manifest maps each signed installer to its updater keys', () => {
  const manifest = buildUpdaterManifest({
    tag: 'v1.16.0',
    repo: 'Adrien-bot/mathboard',
    pubDate: '2026-12-17T00:00:00Z',
    files: [
      { name: 'MathBoard_1.16.0_amd64.deb', signature: 'DEB' },
      { name: 'MathBoard_1.16.0_amd64.AppImage', signature: 'APPIMAGE\n' },
      { name: 'MathBoard_1.16.0_x64-setup.exe', signature: 'NSIS' },
      { name: 'MathBoard_1.16.0_x64_en-US.msi', signature: 'MSI' },
      { name: 'MathBoard_1.16.0_aarch64.app.tar.gz', signature: 'ARM' },
      { name: 'MathBoard_1.16.0_aarch64.dmg', signature: 'ignored' },
    ],
  })
  assert.equal(manifest.version, '1.16.0')
  assert.equal(manifest.platforms['linux-x86_64-deb'].signature, 'DEB')
  assert.equal(manifest.platforms['linux-x86_64-appimage'].signature, 'APPIMAGE')
  assert.equal(manifest.platforms['linux-x86_64'].signature, 'APPIMAGE')
  assert.equal(manifest.platforms['windows-x86_64-msi'].signature, 'MSI')
  assert.equal(manifest.platforms['windows-x86_64'].signature, 'NSIS')
  assert.equal(manifest.platforms['darwin-aarch64-app'].url,
    'https://github.com/Adrien-bot/mathboard/releases/download/v1.16.0/MathBoard_1.16.0_aarch64.app.tar.gz')
  assert.equal(manifest.platforms['darwin-x86_64'], undefined)
  assert.throws(() => buildUpdaterManifest({ tag: 'v1.16.0', repo: 'a/b', files: [] }), /TAURI_SIGNING_PRIVATE_KEY/)
  assert.throws(() => buildUpdaterManifest({ tag: 'nightly', repo: 'a/b', files: [] }), /release tag/)
})

test('update manifest of a Linux-only release lists only Linux', () => {
  const manifest = buildUpdaterManifest({
    tag: 'v1.18.0',
    repo: 'Adrien-bot/mathboard',
    files: [
      { name: 'MathBoard_1.18.0_amd64.deb', signature: 'DEB' },
      { name: 'MathBoard_1.18.0_amd64.AppImage', signature: 'APPIMAGE' },
    ],
  })
  assert.deepEqual(Object.keys(manifest.platforms).sort(),
    ['linux-x86_64', 'linux-x86_64-appimage', 'linux-x86_64-deb'])
  assert.equal(manifest.platforms['linux-x86_64-deb'].url,
    'https://github.com/Adrien-bot/mathboard/releases/download/v1.18.0/MathBoard_1.18.0_amd64.deb')
})

test('Worker update feed serves latest.json of the newest published release, prereleases included', async () => {
  const releases = [
    { tag_name: 'v1.17.0', draft: true, published_at: null, assets: [{ name: 'latest.json', browser_download_url: 'https://x/draft' }] },
    { tag_name: 'v1.10.0', draft: false, published_at: 'x', prerelease: true, assets: [{ name: 'latest.json', browser_download_url: 'https://x/110' }] },
    { tag_name: 'v1.16.0', draft: false, published_at: 'x', prerelease: true, assets: [{ name: 'latest.json', browser_download_url: 'https://x/116' }] },
    { tag_name: 'v1.18.0', draft: false, published_at: 'x', assets: [{ name: 'SHA256SUMS.txt', browser_download_url: 'https://x/sums' }] },
  ]
  assert.equal(pickFeedAsset(releases), 'https://x/116')
  const fetched = []
  const fetchImpl = async (url) => {
    fetched.push(url)
    if (url.includes('/releases/download/update-feed/')) return new Response('Not Found', { status: 404 })
    if (url.startsWith('https://api.github.com/')) return Response.json(releases)
    return new Response('{"version":"1.16.0","platforms":{}}')
  }
  const stored = new Map()
  const cache = { match: async (key) => stored.get(key.url)?.clone(), put: async (key, response) => { stored.set(key.url, response) } }
  const request = new Request('https://w.example/desktop/latest.json')
  const response = await handleDesktopUpdateFeed(request, {}, { fetchImpl, cache })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).version, '1.16.0')
  assert.equal(fetched[0], 'https://github.com/Adrien-bot/mathboard/releases/download/update-feed/latest.json')
  assert.match(fetched[1], /api\.github\.com\/repos\/Adrien-bot\/mathboard\/releases/)
  await handleDesktopUpdateFeed(request, {}, { fetchImpl, cache })
  assert.equal(fetched.length, 3, 'second request comes from the cache')
  const none = await handleDesktopUpdateFeed(request, {}, {
    fetchImpl: async (url) => url.startsWith('https://api.github.com/') ? Response.json([]) : new Response('', { status: 404 }),
    cache: null,
  })
  assert.equal(none.status, 404)
  const post = await handleDesktopUpdateFeed(new Request(request, { method: 'POST' }), {}, { fetchImpl, cache: null })
  assert.equal(post.status, 405)
})

test('Worker update feed reads the update-feed release without the GitHub API, and keeps the last good feed', async () => {
  const fetched = []
  let rateLimited = false
  const fetchImpl = async (url) => {
    fetched.push(url)
    if (rateLimited) return new Response('{"message":"API rate limit exceeded"}', { status: 403 })
    return new Response('{"version":"1.17.0","platforms":{"linux-x86_64-deb":{}}}')
  }
  const stored = new Map()
  const cache = {
    match: async (key) => stored.get(key.url)?.clone(),
    put: async (key, response) => { stored.set(key.url, response) },
  }
  const request = new Request('https://w.example/desktop/latest.json')
  const first = await handleDesktopUpdateFeed(request, {}, { fetchImpl, cache })
  assert.equal(first.status, 200)
  assert.equal((await first.json()).version, '1.17.0')
  assert.deepEqual(fetched, ['https://github.com/Adrien-bot/mathboard/releases/download/update-feed/latest.json'])

  // The 5-minute copy expires and GitHub refuses everything: the last good feed is served.
  stored.delete('https://w.example/desktop/latest.json')
  rateLimited = true
  const stale = await handleDesktopUpdateFeed(request, {}, { fetchImpl, cache })
  assert.equal(stale.status, 200)
  assert.equal((await stale.json()).version, '1.17.0')
  assert.equal(stale.headers.get('Cache-Control'), 'public, max-age=60')

  const cold = await handleDesktopUpdateFeed(request, {}, { fetchImpl, cache: null })
  assert.equal(cold.status, 502)
  assert.equal((await cold.json()).error, 'releases_unavailable')
})

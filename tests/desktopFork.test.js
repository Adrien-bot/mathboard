/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only desktop build: site origin, Tauri overlay and Worker CORS for the desktop app.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeSiteOrigin, siteApiUrl, siteOrigin, forkWorkerAvailable, DESKTOP_FORK_SITE } from '../src/platform/siteOrigin.js'
import { publicSitePageUrl } from '../src/platform/siteLinks.js'
import {
  forkDesktopConfig, normalizeSiteOrigin as toolNormalize, FORK_IDENTIFIER, FORK_SITE_ORIGIN, FORK_MAIN_CAPABILITY, RELEASE_PROFILE_ENV, updaterPubkey,
} from '../tools/desktop-fork.mjs'
import { withDesktopCors } from '../worker/desktopCors.js'

test('site origin accepts https origins and loopback http only', () => {
  for (const normalize of [normalizeSiteOrigin, toolNormalize]) {
    assert.equal(normalize('https://mathboard-live.example.workers.dev/'), 'https://mathboard-live.example.workers.dev')
    assert.equal(normalize(' https://board.example.org '), 'https://board.example.org')
    assert.equal(normalize('http://127.0.0.1:8787'), 'http://127.0.0.1:8787')
    assert.equal(normalize('http://example.org'), '')
    assert.equal(normalize('https://example.org/path'), '')
    assert.equal(normalize('https://user:pw@example.org'), '')
    assert.equal(normalize('javascript:alert(1)'), '')
    assert.equal(normalize(undefined), '')
  }
})

test('web pages keep same-origin API calls; unconfigured desktop keeps upstream', () => {
  assert.equal(DESKTOP_FORK_SITE, false)
  assert.equal(siteApiUrl('/api/live', false), '/api/live')
  assert.equal(siteApiUrl('/api/live', true), 'https://mathboard.app/api/live')
  assert.equal(siteOrigin(true), 'https://mathboard.app')
  assert.equal(forkWorkerAvailable(false), true)
  assert.equal(forkWorkerAvailable(true), false)
})

test('fork desktop opens the fork site and its GitHub releases', () => {
  const fork = { forkSite: true, origin: 'https://live.example.dev' }
  assert.equal(publicSitePageUrl('/download/', fork), 'https://github.com/Adrien-bot/mathboard/releases')
  assert.equal(publicSitePageUrl('/privacy-policy.html', fork), 'https://live.example.dev/privacy-policy.html')
  assert.equal(publicSitePageUrl('/download/'), 'https://mathboard.app/download/')
})

test('Tauri overlay allows the Worker, its WebSocket and the model hosts, and drops analytics', () => {
  const config = forkDesktopConfig('https://mathboard-live.example.workers.dev')
  assert.equal(config.identifier, FORK_IDENTIFIER)
  const { csp, capabilities, headers } = config.app.security
  const connect = csp['connect-src'].split(' ')
  for (const source of ['https://mathboard-live.example.workers.dev', 'wss://mathboard-live.example.workers.dev',
    "'self'", 'https://cloud.myscript.com', 'ipc:']) {
    assert.ok(connect.includes(source), source)
  }
  // The model ships with the app, so Hugging Face is not reachable at all.
  assert.ok(!connect.includes('https://huggingface.co'))
  assert.match(config.build.beforeBuildCommand, /npm run build && node tools\/desktop-fork\.mjs copy-model/)
  const download = forkDesktopConfig('https://x.example', { bundleModel: false })
  assert.match(download.app.security.csp['connect-src'], /https:\/\/huggingface\.co https:\/\/\*\.hf\.co/)
  assert.equal(download.build.beforeBuildCommand, undefined)
  assert.ok(!connect.includes('https://mathboard.app'))
  assert.match(csp['script-src'], /'wasm-unsafe-eval'/)
  assert.doesNotMatch(csp['script-src'], /'unsafe-eval'/)
  assert.deepEqual(capabilities, [FORK_MAIN_CAPABILITY, 'board-bridge', 'mcp-permissions'])
  assert.equal(headers['Cross-Origin-Embedder-Policy'], 'require-corp')
  assert.throws(() => forkDesktopConfig(''), /MATHBOARD_SITE_ORIGIN/)
  assert.equal(toolNormalize(FORK_SITE_ORIGIN), FORK_SITE_ORIGIN)
  assert.throws(() => forkDesktopConfig('http://example.org'), /MATHBOARD_SITE_ORIGIN/)
  const local = forkDesktopConfig('http://127.0.0.1:8787', { modelHost: 'https://models.example.org', bundleModel: false })
  assert.match(local.app.security.csp['connect-src'], /ws:\/\/127\.0\.0\.1:8787 .*https:\/\/models\.example\.org/)
})

test('Worker answers desktop preflights and tags desktop responses only', async () => {
  const handler = async () => new Response('{"ok":true}', { status: 201, headers: { 'Content-Type': 'application/json' } })
  const preflight = await withDesktopCors(new Request('https://w.example/api/live', {
    method: 'OPTIONS', headers: { Origin: 'tauri://localhost' } }), handler)
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'tauri://localhost')
  assert.match(preflight.headers.get('Access-Control-Allow-Methods'), /PUT/)
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/)
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /X-Live-Seq/)

  const desktop = await withDesktopCors(new Request('https://w.example/api/live', {
    method: 'POST', headers: { Origin: 'http://tauri.localhost' } }), handler)
  assert.equal(desktop.status, 201)
  assert.equal(desktop.headers.get('Access-Control-Allow-Origin'), 'http://tauri.localhost')
  assert.equal(await desktop.text(), '{"ok":true}')
  assert.equal(desktop.headers.get('Access-Control-Expose-Headers'), 'X-Live-Seq, X-Sync-Etag, X-Sync-Deleted')

  const other = await withDesktopCors(new Request('https://w.example/api/live', {
    method: 'POST', headers: { Origin: 'https://evil.example' } }), handler)
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null)
  let called = false
  const otherPreflight = await withDesktopCors(new Request('https://w.example/api/live', {
    method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), async () => { called = true; return new Response(null, { status: 404 }) })
  assert.ok(called)
  assert.equal(otherPreflight.headers.get('Access-Control-Allow-Origin'), null)
})

test('bundled model files are fetched once with exact sizes and served from the app', async () => {
  const { BUNDLED_MODEL_FILES, BUNDLED_MODEL_HOST, fetchBundledModel } = await import('../tools/desktop-fork.mjs')
  const { TEXO_MODEL_FILE_SIZES, TEXO_MODEL_REVISION } = await import('../src/texify/texoModelPatch.js')
  const { resolveModelHost } = await import('../src/texify/engines/TexoEngine.js')
  for (const file of BUNDLED_MODEL_FILES) assert.ok(TEXO_MODEL_FILE_SIZES[`${TEXO_MODEL_REVISION}/${file}`] > 0, file)
  assert.equal(resolveModelHost(BUNDLED_MODEL_HOST, 'tauri://localhost'), 'tauri://localhost/texify-model/')
  assert.equal(resolveModelHost(undefined), 'https://huggingface.co/')
  assert.equal(resolveModelHost('https://models.example.org/', 'tauri://localhost'), 'https://models.example.org/')

  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'model-'))
  const urls = []
  const fakeFetch = async (url) => {
    urls.push(url)
    const file = url.split(`/resolve/${TEXO_MODEL_REVISION}/`)[1]
    return new Response(new Uint8Array(TEXO_MODEL_FILE_SIZES[`${TEXO_MODEL_REVISION}/${file}`]))
  }
  await fetchBundledModel({ cacheDir: dir, fetchImpl: fakeFetch, log: () => {} })
  assert.equal(urls.length, BUNDLED_MODEL_FILES.length)
  assert.ok(urls.every((url) => url.startsWith('https://huggingface.co/alephpi/FormulaNet/resolve/')))
  await fetchBundledModel({ cacheDir: dir, fetchImpl: fakeFetch, log: () => {} })
  assert.equal(urls.length, BUNDLED_MODEL_FILES.length, 'cached files are not downloaded again')
  const short = async () => new Response(new Uint8Array(3))
  await assert.rejects(fetchBundledModel({ cacheDir: mkdtempSync(join(tmpdir(), 'model-')), fetchImpl: short, log: () => {} }), /expected/)
})

test('fork main window gets only the permissions the page uses, not core:default', () => {
  const permissions = FORK_MAIN_CAPABILITY.permissions.map(item => typeof item === 'string' ? item : item.identifier)
  assert.deepEqual(FORK_MAIN_CAPABILITY.windows, ['main'])
  assert.ok(!permissions.includes('core:default'))
  for (const needed of ['core:event:default', 'core:window:allow-set-fullscreen', 'opener:allow-open-url',
    'allow-desktop-flush-ready', 'allow-board-backup-write', 'allow-desktop-secrets-load']) {
    assert.ok(permissions.includes(needed), needed)
  }
  // Every fork command the page calls has a permission, and build.rs declares it.
  const buildRs = readFileSync(new URL('../src-tauri/build.rs', import.meta.url), 'utf8')
  for (const permission of permissions.filter(name => name.startsWith('allow-'))) {
    const command = permission.slice('allow-'.length).replaceAll('-', '_')
    assert.match(buildRs, new RegExp(`"${command}"`), command)
  }
})

test('fork overlay: updater only with a key, feed on the Worker, signed artifacts only with both keys, smaller binary', () => {
  const key = Buffer.from('untrusted comment: minisign public key: TEST\nRWTEST\n').toString('base64')
  const off = forkDesktopConfig('https://mathboard-live.example.workers.dev', { signUpdates: true })
  assert.equal(off.plugins, undefined)
  assert.equal(off.bundle.createUpdaterArtifacts, false)
  const config = forkDesktopConfig('https://mathboard-live.example.workers.dev', { updaterKey: key })
  assert.deepEqual(config.plugins.updater.endpoints, ['https://mathboard-live.example.workers.dev/desktop/latest.json'])
  assert.equal(config.plugins.updater.pubkey, key)
  assert.equal(config.bundle.createUpdaterArtifacts, false)
  assert.equal(forkDesktopConfig('https://x.example', { signUpdates: true, updaterKey: key }).bundle.createUpdaterArtifacts, true)
  assert.equal(updaterPubkey({ MATHBOARD_UPDATER_PUBKEY: ` ${key}\n` }), key)
  assert.equal(updaterPubkey({}), '')
  assert.equal(config.build.removeUnusedCommands, true)
  assert.equal(config.plugins.updater.dangerousInsecureTransportProtocol, undefined)
  assert.equal(forkDesktopConfig('http://127.0.0.1:8787', { updaterKey: key }).plugins.updater.dangerousInsecureTransportProtocol, true)
  assert.deepEqual(config.bundle.fileAssociations[0].ext, ['mathboard'])
  assert.match(config.bundle.linux.deb.desktopTemplate, /tools\/desktop-fork\/mathboard\.desktop$/)
  assert.equal(RELEASE_PROFILE_ENV.CARGO_PROFILE_RELEASE_LTO, 'true')
  assert.equal(RELEASE_PROFILE_ENV.CARGO_PROFILE_RELEASE_STRIP, 'symbols')
  assert.equal(RELEASE_PROFILE_ENV.CARGO_PROFILE_RELEASE_PANIC, undefined)
})

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only desktop build: site origin, Tauri overlay and Worker CORS for the desktop app.
import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSiteOrigin, siteApiUrl, siteOrigin, forkWorkerAvailable, DESKTOP_FORK_SITE } from '../src/platform/siteOrigin.js'
import { publicSitePageUrl } from '../src/platform/siteLinks.js'
import { forkDesktopConfig, normalizeSiteOrigin as toolNormalize, FORK_IDENTIFIER, FORK_SITE_ORIGIN } from '../tools/desktop-fork.mjs'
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
    'https://huggingface.co', 'https://*.hf.co', 'https://cloud.myscript.com', 'ipc:']) {
    assert.ok(connect.includes(source), source)
  }
  assert.ok(!connect.includes('https://mathboard.app'))
  assert.match(csp['script-src'], /'wasm-unsafe-eval'/)
  assert.doesNotMatch(csp['script-src'], /'unsafe-eval'/)
  assert.deepEqual(capabilities, ['main', 'board-bridge', 'mcp-permissions'])
  assert.equal(headers['Cross-Origin-Embedder-Policy'], 'require-corp')
  assert.throws(() => forkDesktopConfig(''), /MATHBOARD_SITE_ORIGIN/)
  assert.equal(toolNormalize(FORK_SITE_ORIGIN), FORK_SITE_ORIGIN)
  assert.throws(() => forkDesktopConfig('http://example.org'), /MATHBOARD_SITE_ORIGIN/)
  const local = forkDesktopConfig('http://127.0.0.1:8787', { modelHost: 'https://models.example.org' })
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

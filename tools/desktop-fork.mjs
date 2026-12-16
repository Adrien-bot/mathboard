#!/usr/bin/env node
/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only desktop build. Runs `tauri build` (or `tauri dev`) with a config
// overlay that points the app at the fork's Cloudflare Worker:
//
//   npm run desktop:build:fork -- --bundles deb,appimage
//
// It uses the fork's deployed Worker (FORK_SITE_ORIGIN). Set MATHBOARD_SITE_ORIGIN
// to use another one, e.g. http://127.0.0.1:8787 for a local `wrangler dev`.
//
// The overlay (forkDesktopConfig below) is merged by Tauri over
// src-tauri/tauri.conf.json, which stays identical to upstream so syncs merge
// cleanly. See docs/desktop/FORK.md.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const FORK_IDENTIFIER = 'io.github.adrien-bot.mathboard'
/** The fork's Cloudflare Worker (wrangler.fork.json, deployed from main). A public URL. */
export const FORK_SITE_ORIGIN = 'https://mathboard-live.cloudflare-unfair713.workers.dev'

// Hosts Texify downloads its on-device model from (huggingface.co redirects to *.hf.co).
const MODEL_HOSTS = ['https://huggingface.co', 'https://*.hf.co']
const MYSCRIPT_HOST = 'https://cloud.myscript.com'

/** Same rule as src/platform/siteOrigin.js: https, or http on loopback for local testing. */
export function normalizeSiteOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  let url
  try { url = new URL(value.trim()) }
  catch { return '' }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return ''
  if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return ''
  return url.origin
}

/** Tauri config overlay (JSON Merge Patch over tauri.conf.json). */
export function forkDesktopConfig(siteOrigin, { modelHost = '' } = {}) {
  const origin = normalizeSiteOrigin(siteOrigin)
  if (!origin) throw new Error('MATHBOARD_SITE_ORIGIN must be an https:// origin, e.g. https://mathboard-live.example.workers.dev')
  const socketOrigin = origin.replace(/^http/, 'ws')
  const extraModelHost = normalizeSiteOrigin(modelHost)
  const connect = ['ipc:', 'http://ipc.localhost', origin, socketOrigin, ...MODEL_HOSTS, MYSCRIPT_HOST]
  if (extraModelHost && !connect.includes(extraModelHost)) connect.push(extraModelHost)
  return {
    // Own OS identity and data folder, so it never mixes boards or settings with an
    // upstream MathBoard install. Installer file names stay MathBoard_<version>_*.
    identifier: FORK_IDENTIFIER,
    app: {
      security: {
        // Upstream's list without "desktop-analytics": the fork sends no usage events.
        capabilities: ['main', 'board-bridge', 'mcp-permissions'],
        // Same cross-origin isolation as public/_headers on the fork's site, so
        // Texify's ONNX Runtime may use several threads where the WebView allows it.
        // WebKit has no "credentialless", and every cross-origin load is a CORS fetch.
        headers: {
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        },
        csp: {
          // WebAssembly (Texify's ONNX Runtime) needs wasm-unsafe-eval; no JS eval is allowed.
          'script-src': "'self' 'wasm-unsafe-eval'",
          'worker-src': "'self' blob:",
          'connect-src': connect.join(' '),
        },
      },
    },
  }
}

function main(argv) {
  const [mode = 'build', ...rest] = argv
  if (!['build', 'dev'].includes(mode)) {
    console.error('Usage: node tools/desktop-fork.mjs <build|dev> [tauri args...]')
    return 2
  }
  const args = rest[0] === '--' ? rest.slice(1) : rest
  const site = process.env.MATHBOARD_SITE_ORIGIN || FORK_SITE_ORIGIN
  let config
  try {
    config = forkDesktopConfig(site, { modelHost: process.env.VITE_TEXIFY_MODEL_HOST })
  } catch (error) {
    console.error(error.message)
    return 2
  }
  const dir = mkdtempSync(join(tmpdir(), 'mathboard-fork-'))
  const file = join(dir, 'tauri.fork.conf.json')
  writeFileSync(file, JSON.stringify(config, null, 2))
  const origin = normalizeSiteOrigin(site)
  console.log(`Fork desktop ${mode}: site ${origin}, identifier ${FORK_IDENTIFIER}`)
  const result = spawnSync('npx', ['tauri', mode, '--config', file, ...args], {
    stdio: 'inherit',
    // Read by Vite (beforeBuildCommand / beforeDevCommand) through src/platform/siteOrigin.js.
    env: { ...process.env, VITE_DESKTOP_SITE_ORIGIN: origin },
    shell: process.platform === 'win32',
  })
  return result.status ?? 1
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exit(main(process.argv.slice(2)))

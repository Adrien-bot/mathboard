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
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { TEXO_MODEL_FILE_SIZES, TEXO_MODEL_REVISION } from '../src/texify/texoModelPatch.js'

export const FORK_IDENTIFIER = 'io.github.adrien-bot.mathboard'
/** The fork's Cloudflare Worker (wrangler.fork.json, deployed from main). A public URL. */
export const FORK_SITE_ORIGIN = 'https://mathboard-live.cloudflare-unfair713.workers.dev'

// Hosts Texify downloads its on-device model from (huggingface.co redirects to *.hf.co).
// Only used when the model is not bundled (MATHBOARD_BUNDLE_MODEL=0).
const MODEL_HOSTS = ['https://huggingface.co', 'https://*.hf.co']

// Texify's on-device model ships inside the app, so it works offline from the first use.
// Served from the app itself at /texify-model/<model>/resolve/<revision>/<file>
// (the layout TexoEngine expects from VITE_TEXIFY_MODEL_HOST).
export const BUNDLED_MODEL_HOST = '/texify-model/'
const MODEL_ID = 'alephpi/FormulaNet'
// What the app loads (fp32 encoder + merged decoder, configs, tokenizer): about 80 MB.
export const BUNDLED_MODEL_FILES = Object.freeze([
  'config.json', 'generation_config.json', 'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json',
  'onnx/encoder_model.onnx', 'onnx/decoder_model_merged.onnx',
])
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODEL_CACHE = join(ROOT, 'node_modules', '.cache', 'mathboard-texify-model', TEXO_MODEL_REVISION)
const MYSCRIPT_HOST = 'https://cloud.myscript.com'

/**
 * Public half of the key that signs in-app updates (minisign, made with
 * `npx tauri signer generate`), from the repository variable
 * DESKTOP_UPDATER_PUBKEY (env MATHBOARD_UPDATER_PUBKEY). The private half is
 * the secret TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD). Without a public key the
 * app has no in-app updates and points to the release page instead. Changing
 * the key later strands installed apps on their version until a manual install.
 */
export const updaterPubkey = (env = process.env) => (env.MATHBOARD_UPDATER_PUBKEY || '').trim()

/**
 * The page's own window permissions, instead of upstream's broad
 * `core:default` (capabilities/main.json). Only what src/platform uses.
 */
export const FORK_MAIN_CAPABILITY = Object.freeze({
  identifier: 'fork-main',
  description: 'Fork: the main MathBoard window (only the APIs the page uses)',
  windows: ['main'],
  permissions: [
    'core:event:default',
    'core:window:default',
    'core:window:allow-set-fullscreen',
    { identifier: 'opener:allow-open-url', allow: [{ url: 'https://*' }, { url: 'mailto:*' }] },
    // src-tauri/src/fork_desktop.rs
    'allow-desktop-flush-ready',
    'allow-desktop-flush-done',
    'allow-desktop-take-opened-files',
    'allow-desktop-save-text-file',
    'allow-board-backup-write',
    'allow-board-backup-delete',
    'allow-board-backup-list',
    'allow-desktop-secrets-load',
    'allow-desktop-secrets-store',
  ],
})

/**
 * Release-build settings from Tauri's size guide (v2.tauri.app/concept/size),
 * as environment variables so upstream's Cargo.toml stays untouched.
 * panic = "abort" is left out: a panic in one background task (the MCP
 * server) would then close the whole app.
 */
export const RELEASE_PROFILE_ENV = Object.freeze({
  CARGO_PROFILE_RELEASE_STRIP: 'symbols',
  CARGO_PROFILE_RELEASE_LTO: 'true',
  CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '1',
  CARGO_PROFILE_RELEASE_OPT_LEVEL: 's',
})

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
export function forkDesktopConfig(siteOrigin, { modelHost = '', bundleModel = true, signUpdates = false, updaterKey = '' } = {}) {
  const origin = normalizeSiteOrigin(siteOrigin)
  if (!origin) throw new Error('MATHBOARD_SITE_ORIGIN must be an https:// origin, e.g. https://mathboard-live.example.workers.dev')
  const socketOrigin = origin.replace(/^http/, 'ws')
  const extraModelHost = normalizeSiteOrigin(modelHost)
  // 'self' = the app's own files (the bundled model is fetched by Texify's worker).
  const connect = ["'self'", 'ipc:', 'http://ipc.localhost', origin, socketOrigin, ...(bundleModel ? [] : MODEL_HOSTS), MYSCRIPT_HOST]
  if (!bundleModel && extraModelHost && !connect.includes(extraModelHost)) connect.push(extraModelHost)
  return {
    build: {
      // Drops native commands no capability allows (v2.tauri.app/concept/size).
      removeUnusedCommands: true,
      // The web build, then the model copied next to it (see copyBundledModel).
      ...(bundleModel ? { beforeBuildCommand: 'npm run build && node tools/desktop-fork.mjs copy-model' } : {}),
    },
    bundle: {
      // Signed update files (.sig) next to the installers, when the signing key is set.
      createUpdaterArtifacts: Boolean(signUpdates && updaterKey),
      linux: {
        deb: {
          // Upstream's .desktop file plus %F, so a double-clicked board reaches the app,
          // and the MIME type that maps *.mathboard to it.
          desktopTemplate: join(ROOT, 'tools', 'desktop-fork', 'mathboard.desktop'),
          files: { [`/usr/share/mime/packages/${FORK_IDENTIFIER}.xml`]: join(ROOT, 'tools', 'desktop-fork', 'mathboard-mime.xml') },
        },
      },
      // Double-clicking a .mathboard file opens it in the app (src-tauri/src/fork_desktop.rs).
      fileAssociations: [{
        ext: ['mathboard'],
        name: 'MathBoard board',
        description: 'MathBoard board',
        mimeType: 'application/x-mathboard',
        role: 'Editor',
      }],
    },
    // In-app updates from the fork's own feed (worker/desktopUpdates.js), which
    // finds the newest release, prereleases included. Only with an update key.
    ...(updaterKey ? {
      plugins: {
        updater: {
          pubkey: updaterKey,
          endpoints: [`${origin}/desktop/latest.json`],
          windows: { installMode: 'passive' },
          // Only a local test Worker (http on loopback) is reached without https.
          ...(origin.startsWith('http:') ? { dangerousInsecureTransportProtocol: true } : {}),
        },
      },
    } : {}),
    // Own OS identity and data folder, so it never mixes boards or settings with an
    // upstream MathBoard install. Installer file names stay MathBoard_<version>_*.
    identifier: FORK_IDENTIFIER,
    app: {
      security: {
        // Upstream's list without "desktop-analytics" (the fork sends no usage
        // events), and a narrower main-window capability than upstream's "main".
        capabilities: [FORK_MAIN_CAPABILITY, 'board-bridge', 'mcp-permissions'],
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

/** Downloads the pinned model files once into node_modules/.cache, checking their exact sizes. */
export async function fetchBundledModel({ cacheDir = MODEL_CACHE, fetchImpl = fetch, log = console.log } = {}) {
  for (const file of BUNDLED_MODEL_FILES) {
    const target = join(cacheDir, file)
    const expected = TEXO_MODEL_FILE_SIZES[`${TEXO_MODEL_REVISION}/${file}`]
    if (existsSync(target) && statSync(target).size === expected) continue
    const url = `https://huggingface.co/${MODEL_ID}/resolve/${TEXO_MODEL_REVISION}/${file}`
    log(`Downloading ${file} for Texify…`)
    const response = await fetchImpl(url)
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== expected) throw new Error(`${file}: got ${bytes.length} bytes, expected ${expected}`)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target + '.part', bytes)
    renameSync(target + '.part', target)
  }
  return cacheDir
}

/** Copies the model into dist/ after the web build, where the desktop app serves it. */
export async function copyBundledModel({ distDir = join(ROOT, 'dist'), cacheDir = MODEL_CACHE } = {}) {
  await fetchBundledModel({ cacheDir })
  const dest = join(distDir, BUNDLED_MODEL_HOST, MODEL_ID, 'resolve', TEXO_MODEL_REVISION)
  for (const file of BUNDLED_MODEL_FILES) {
    mkdirSync(dirname(join(dest, file)), { recursive: true })
    copyFileSync(join(cacheDir, file), join(dest, file))
  }
  console.log(`Texify model bundled in ${dest}`)
}

function main(argv) {
  const [mode = 'build', ...rest] = argv
  if (mode === 'copy-model') {
    return copyBundledModel().then(() => 0, (error) => { console.error(error.message); return 1 })
  }
  if (!['build', 'dev'].includes(mode)) {
    console.error('Usage: node tools/desktop-fork.mjs <build|dev|copy-model> [tauri args...]')
    return 2
  }
  // `tauri dev` serves Vite's dev server, which has no bundled model: it downloads it as the website does.
  const bundleModel = mode === 'build' && process.env.MATHBOARD_BUNDLE_MODEL !== '0'
  const args = rest[0] === '--' ? rest.slice(1) : rest
  const site = process.env.MATHBOARD_SITE_ORIGIN || FORK_SITE_ORIGIN
  let config
  try {
    config = forkDesktopConfig(site, {
      modelHost: process.env.VITE_TEXIFY_MODEL_HOST,
      bundleModel,
      signUpdates: mode === 'build' && Boolean(process.env.TAURI_SIGNING_PRIVATE_KEY),
      updaterKey: updaterPubkey(),
    })
  } catch (error) {
    console.error(error.message)
    return 2
  }
  const dir = mkdtempSync(join(tmpdir(), 'mathboard-fork-'))
  const file = join(dir, 'tauri.fork.conf.json')
  writeFileSync(file, JSON.stringify(config, null, 2))
  const origin = normalizeSiteOrigin(site)
  console.log(`Fork desktop ${mode}: site ${origin}, identifier ${FORK_IDENTIFIER}, in-app updates ${config.plugins?.updater ? 'on' : 'off (no MATHBOARD_UPDATER_PUBKEY)'}`)
  const result = spawnSync('npx', ['tauri', mode, '--config', file, ...args], {
    stdio: 'inherit',
    // Read by Vite (beforeBuildCommand / beforeDevCommand) through src/platform/siteOrigin.js.
    env: {
      ...process.env,
      VITE_DESKTOP_SITE_ORIGIN: origin,
      ...(bundleModel ? { VITE_TEXIFY_MODEL_HOST: BUNDLED_MODEL_HOST } : {}),
      // Smaller release binary without editing upstream's Cargo.toml (set any of these to override).
      ...(mode === 'build' ? Object.fromEntries(Object.entries(RELEASE_PROFILE_ENV).filter(([key]) => !process.env[key])) : {}),
    },
    shell: process.platform === 'win32',
  })
  return result.status ?? 1
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  Promise.resolve(main(process.argv.slice(2))).then((code) => process.exit(code))
}

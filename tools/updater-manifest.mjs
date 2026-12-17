#!/usr/bin/env node
/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: writes latest.json, the in-app update manifest read by
// tauri-plugin-updater (through worker/desktopUpdates.js), from the signed
// installers of a release:
//
//   node tools/updater-manifest.mjs <folder with installers and .sig files> <tag> <owner/repo>
//
// Keys follow the updater's lookup order: `{os}-{arch}-{installer}` first, then
// `{os}-{arch}`. An app installed from the .deb updates with the .deb, one from
// the AppImage with the AppImage, and so on.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Installer name ending -> manifest keys (the first is the installer-specific one). */
const PLATFORMS = Object.freeze([
  [/_amd64\.AppImage$/, ['linux-x86_64-appimage', 'linux-x86_64']],
  [/_amd64\.deb$/, ['linux-x86_64-deb']],
  [/_x64-setup\.exe$/, ['windows-x86_64-nsis', 'windows-x86_64']],
  [/_x64_[A-Za-z-]+\.msi$/, ['windows-x86_64-msi']],
  [/_aarch64\.app\.tar\.gz$/, ['darwin-aarch64-app', 'darwin-aarch64']],
  [/_x64\.app\.tar\.gz$/, ['darwin-x86_64-app', 'darwin-x86_64']],
])

/**
 * @param {{ files: { name: string, signature: string }[], tag: string, repo: string, notes?: string, pubDate?: string }} input
 */
export function buildUpdaterManifest({ files, tag, repo, notes = '', pubDate = new Date().toISOString() }) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1]
  if (!version) throw new Error(`Not a release tag: ${tag}`)
  const platforms = {}
  for (const { name, signature } of files) {
    const match = PLATFORMS.find(([pattern]) => pattern.test(name))
    if (!match || !signature?.trim()) continue
    const url = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`
    for (const key of match[1]) {
      // The installer-specific key always wins; a generic key is set by its first installer.
      if (!platforms[key]) platforms[key] = { signature: signature.trim(), url }
    }
  }
  if (!platforms['linux-x86_64-deb'] && !platforms['linux-x86_64-appimage']) {
    throw new Error('No signed Linux installer: is TAURI_SIGNING_PRIVATE_KEY set?')
  }
  return { version, notes, pub_date: pubDate, platforms }
}

/** Every installer in `dir` that has a matching `.sig` file. */
export function signedFilesIn(dir) {
  const names = new Set(readdirSync(dir))
  return [...names]
    .filter(name => !name.endsWith('.sig') && names.has(`${name}.sig`))
    .map(name => ({ name, signature: readFileSync(join(dir, `${name}.sig`), 'utf8') }))
}

function main([dir, tag, repo]) {
  if (!dir || !tag || !repo) {
    console.error('Usage: node tools/updater-manifest.mjs <dir> <vX.Y.Z> <owner/repo>')
    return 2
  }
  const manifest = buildUpdaterManifest({
    files: signedFilesIn(dir),
    tag,
    repo,
    notes: `MathBoard ${tag}: https://github.com/${repo}/releases/tag/${tag}`,
  })
  process.stdout.write(JSON.stringify(manifest, null, 2) + '\n')
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { process.exit(main(process.argv.slice(2))) }
  catch (error) { console.error(error.message); process.exit(1) }
}

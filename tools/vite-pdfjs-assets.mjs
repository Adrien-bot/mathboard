/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// pdf.js loads its image decoders (JBIG2 and JPEG 2000, common in scanned
// homework) and the standard PDF fonts from a folder URL at run time, not
// through imports. Serve them under /pdfjs/ in dev and copy them, unhashed,
// into the build so the PDF page import works offline (desktop) too.

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url))
export const PDFJS_ASSET_DIRS = Object.freeze({
  // QuickJS (PDF scripting) stays out: the app never runs PDF JavaScript.
  wasm: (name) => !/quickjs/i.test(name),
  standard_fonts: () => true,
})

const TYPES = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream' }

function listAssets() {
  const assets = []
  for (const [dir, keep] of Object.entries(PDFJS_ASSET_DIRS)) {
    const folder = join(ROOT, dir)
    if (!existsSync(folder)) continue
    for (const name of readdirSync(folder)) {
      if (keep(name)) assets.push({ dir, name, file: join(folder, name) })
    }
  }
  return assets
}

export function pdfjsAssetsPlugin() {
  return {
    name: 'mathboard-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const match = /^\/pdfjs\/(wasm|standard_fonts)\/([A-Za-z0-9_.-]+)$/.exec((request.url || '').split('?')[0])
        const asset = match && listAssets().find(item => item.dir === match[1] && item.name === match[2])
        if (!asset) return next()
        response.setHeader('Content-Type', TYPES[extname(asset.name)] || 'text/plain')
        response.end(readFileSync(asset.file))
      })
    },
    generateBundle() {
      for (const { dir, name, file } of listAssets()) {
        this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(file) })
      }
    },
  }
}

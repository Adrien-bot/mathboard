/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { defineConfig, transformWithEsbuild } from 'vite'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { localAgentModePlugin } from './agent/tools/local-agent-mode-plugin.mjs'
import { pdfjsAssetsPlugin } from './tools/vite-pdfjs-assets.mjs'

function e2eEntryPlugin() {
  return {
    name: 'mathboard-e2e-entry',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace(
          'src="/src/main.js"',
          'src="/e2e/main.js"',
        )
      },
    },
  }
}

function mcpSdkConsoleRedactionPlugin() {
  const sdkTransportModule = /\/node_modules\/@modelcontextprotocol\/ext-apps\/dist\/src\/(?:app|app-bridge)\.js$/
  return {
    name: 'mathboard-mcp-sdk-console-redaction',
    enforce: 'pre',
    transform(source, id) {
      const moduleId = id.split('?')[0].replaceAll('\\', '/')
      if (!sdkTransportModule.test(moduleId)) return null
      return transformWithEsbuild(source, moduleId, { loader: 'js', drop: ['console'] })
    },
  }
}

const host = process.env.TAURI_DEV_HOST
const tauriPlatform = process.env.TAURI_ENV_PLATFORM
const tauriBuildOptions = tauriPlatform
  ? {
      build: {
        target: tauriPlatform === 'windows' ? 'chrome105' : 'safari13',
        minify: !process.env.TAURI_ENV_DEBUG,
        sourcemap: !!process.env.TAURI_ENV_DEBUG,
        // Native settings have their own entrypoint. The web build includes only index.html.
        rollupOptions: {
          input: {
            main: fileURLToPath(new URL('./index.html', import.meta.url)),
            'mcp-settings': fileURLToPath(new URL('./agent/settings/mcp-settings.html', import.meta.url)),
          },
        },
      },
    }
  : {}

const mcpBuildOptions = mode => mode === 'mcp-local' || mode === 'mcp'
  ? {
      // Resolve dynamically imported chunks against the module URL, not the host iframe.
      ...(mode === 'mcp' ? { publicDir: false, base: './' } : {}),
      build: {
        ...tauriBuildOptions.build,
        rollupOptions: {
          input: {
            'mcp/viewer': fileURLToPath(new URL('./mcp/viewer.html', import.meta.url)),
            ...(mode === 'mcp-local' ? {
              main: fileURLToPath(new URL('./index.html', import.meta.url)),
              'mcp/dev-host': fileURLToPath(new URL('./mcp/dev-host.html', import.meta.url)),
              'mcp/proxy': fileURLToPath(new URL('./mcp/proxy.html', import.meta.url)),
            } : {}),
          },
        },
      },
    }
  : {}

export default defineConfig(({ mode }) => ({
  plugins: [
    vue(),
    // The remote MCP viewer has no PDF import; keep its deployment to the viewer only.
    ...(mode === 'mcp' ? [] : [pdfjsAssetsPlugin()]),
    ...(['mcp-local', 'mcp'].includes(mode) ? [mcpSdkConsoleRedactionPlugin()] : []),
    ...(mode === 'e2e' ? [e2eEntryPlugin()] : []),
    ...(mode === 'agent' ? [localAgentModePlugin()] : []),
  ],
  resolve: {
    alias: {
      // Texify runs ONNX Runtime's CPU (WebAssembly) build. transformers.js 4 imports the WebGPU
      // build, whose 26 MB WebAssembly file is over Cloudflare's 25 MiB static-asset limit;
      // the CPU build's file is 14 MB. MathBoard serves it itself (no CDN).
      'onnxruntime-web/webgpu': fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  ...tauriBuildOptions,
  ...mcpBuildOptions(mode),
}))

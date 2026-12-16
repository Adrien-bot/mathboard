/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: lets the desktop app (served from tauri://localhost or
// http://tauri.localhost) call the live-viewing, MyScript relay and sync routes.
// Web pages on this site are same-origin and get no extra headers. Share routes
// already answer the desktop app themselves (upstream code in index.js).

export const DESKTOP_ORIGINS = Object.freeze(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'])

const ALLOW_METHODS = 'GET, POST, PUT, DELETE, OPTIONS'
// X-Live-Seq: snapshot sequence number sent with live snapshots (worker/liveRoom.js).
const ALLOW_HEADERS = 'Content-Type, Authorization, Accept, X-Live-Seq'
// X-Sync-Etag / X-Sync-Deleted: version and tombstone flag of a synced board (worker/boardSync.js).
const EXPOSE_HEADERS = 'X-Live-Seq, X-Sync-Etag, X-Sync-Deleted'

export const isDesktopOrigin = origin => DESKTOP_ORIGINS.includes(origin)

/** Answers a desktop preflight, or runs the handler and adds CORS headers to its answer. */
export async function withDesktopCors(request, handler) {
  const origin = request.headers.get('Origin')
  if (!isDesktopOrigin(origin)) return handler()
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': ALLOW_METHODS,
        'Access-Control-Allow-Headers': ALLOW_HEADERS,
        'Access-Control-Max-Age': '600',
        'Cache-Control': 'no-store',
        Vary: 'Origin',
      },
    })
  }
  const response = await handler()
  // A WebSocket upgrade (101) carries its socket in the response and must pass through untouched.
  if (response.status === 101 || response.webSocket) return response
  const headers = new Headers(response.headers)
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Expose-Headers', EXPOSE_HEADERS)
  headers.append('Vary', 'Origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

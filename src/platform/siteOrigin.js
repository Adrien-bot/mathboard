/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: which website the desktop app talks to.
//
// The desktop app's pages are served from tauri://localhost (Linux, macOS) or
// http://tauri.localhost (Windows), which has no /api routes. Share links, live
// viewing and the MyScript relay are handled by the fork's Cloudflare Worker, so
// a desktop build made with VITE_DESKTOP_SITE_ORIGIN set (tools/desktop-fork.mjs
// does this) calls that Worker. Without it the desktop app keeps upstream's
// behavior and uses https://mathboard.app, which has no live viewing or relay.

import { isDesktopRuntime } from './runtime.js'

export const UPSTREAM_SITE_ORIGIN = 'https://mathboard.app'
export const FORK_RELEASES_URL = 'https://github.com/Adrien-bot/mathboard/releases'

/** Returns the origin of an https URL (http only for loopback hosts), or '' when invalid. */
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

const configuredOrigin = normalizeSiteOrigin(import.meta.env?.VITE_DESKTOP_SITE_ORIGIN)

/** True in a desktop build made for the fork's own Worker. */
export const DESKTOP_FORK_SITE = Boolean(configuredOrigin)
export const DESKTOP_SITE_ORIGIN = configuredOrigin || UPSTREAM_SITE_ORIGIN

/** Origin that serves /api and the links people open in a browser. */
export function siteOrigin(desktop = isDesktopRuntime()) {
  return desktop ? DESKTOP_SITE_ORIGIN : globalThis.window?.location?.origin || ''
}

/** Absolute in the desktop app, unchanged (same-origin) on the website. */
export function siteApiUrl(path, desktop = isDesktopRuntime()) {
  return desktop ? DESKTOP_SITE_ORIGIN + path : path
}

/** Features that need the fork's Worker (live viewing, MyScript relay). */
export function forkWorkerAvailable(desktop = isDesktopRuntime()) {
  return !desktop || DESKTOP_FORK_SITE
}

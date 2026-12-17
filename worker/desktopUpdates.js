/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: the in-app update feed of the desktop app (tauri-plugin-updater,
// endpoint set in tools/desktop-fork.mjs). GitHub's
// releases/latest/download/latest.json skips prereleases, and the fork
// publishes prereleases, so .github/workflows/release-desktop-fork.yml also
// copies each release's latest.json to the fixed `update-feed` release, and
// this route serves that file. Release downloads aren't counted against
// GitHub's API limit; the API (60 unauthenticated requests an hour per IP,
// shared by every Worker on Cloudflare's outgoing IPs) is only a fallback, and
// the last good feed is kept for a week in case both fail.

export const DESKTOP_UPDATE_FEED_PATH = '/desktop/latest.json'
const DEFAULT_REPO = 'Adrien-bot/mathboard'
const CACHE_SECONDS = 300
const LAST_GOOD_SECONDS = 7 * 24 * 3600
const FEED_RELEASE_TAG = 'update-feed'
const LAST_GOOD_PATH = '/desktop/latest.json?last-good'
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const VERSION_TAG = /^v(\d+)\.(\d+)\.(\d+)$/

function versionOf(tag) {
  const match = VERSION_TAG.exec(tag || '')
  return match ? match.slice(1).map(Number) : null
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

/** The newest published vX.Y.Z release with a latest.json asset, or null. */
export function pickFeedAsset(releases) {
  let best = null
  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || !release.published_at) continue
    const version = versionOf(release.tag_name)
    const asset = (release.assets || []).find(item => item?.name === 'latest.json')
    if (!version || !asset?.browser_download_url) continue
    if (!best || compareVersions(version, best.version) > 0) best = { version, url: asset.browser_download_url }
  }
  return best?.url || null
}

function feedResponse(body, status, maxAge = status === 200 ? CACHE_SECONDS : 60) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${maxAge}`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/** The feed text if `response` is an OK, well-formed update manifest, else null. */
async function manifestText(response) {
  if (!response?.ok) return null
  const text = await response.text()
  try {
    const manifest = JSON.parse(text)
    return typeof manifest?.version === 'string' && manifest.platforms ? text : null
  } catch {
    return null
  }
}

async function fetchFeed(repo, fetchImpl) {
  const userAgent = { 'User-Agent': 'MathBoard-Update-Feed' }
  const fixed = `https://github.com/${repo}/releases/download/${FEED_RELEASE_TAG}/latest.json`
  try {
    const text = await manifestText(await fetchImpl(fixed, { headers: userAgent, redirect: 'follow' }))
    if (text) return { text }
  } catch { /* fall back to the API */ }
  try {
    const list = await fetchImpl(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
      headers: { ...userAgent, Accept: 'application/vnd.github+json' },
    })
    if (!list.ok) return { error: 'releases_unavailable' }
    const url = pickFeedAsset(await list.json())
    if (!url) return { error: 'no_update_feed', status: 404 }
    const text = await manifestText(await fetchImpl(url, { headers: userAgent, redirect: 'follow' }))
    return text ? { text } : { error: 'feed_unavailable' }
  } catch {
    return { error: 'feed_unavailable' }
  }
}

export async function handleDesktopUpdateFeed(request, env = {}, { fetchImpl = fetch, cache = globalThis.caches?.default } = {}) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const cacheKey = new Request(new URL(DESKTOP_UPDATE_FEED_PATH, request.url).toString(), { method: 'GET' })
  const lastGoodKey = new Request(new URL(LAST_GOOD_PATH, request.url).toString(), { method: 'GET' })
  const cached = await cache?.match(cacheKey)
  if (cached) return cached

  const repo = REPO_PATTERN.test(env.DESKTOP_RELEASES_REPO || '') ? env.DESKTOP_RELEASES_REPO : DEFAULT_REPO
  const result = await fetchFeed(repo, fetchImpl)
  if (result.text) {
    const response = feedResponse(result.text, 200)
    await cache?.put(cacheKey, response.clone())
    await cache?.put(lastGoodKey, new Response(result.text, {
      headers: { 'Cache-Control': `public, max-age=${LAST_GOOD_SECONDS}` },
    }))
    return response
  }
  const lastGood = await cache?.match(lastGoodKey)
  if (lastGood) return feedResponse(await lastGood.text(), 200, 60)
  const response = feedResponse(JSON.stringify({ error: result.error }), result.status || 502)
  if (result.status === 404) await cache?.put(cacheKey, response.clone())
  return response
}

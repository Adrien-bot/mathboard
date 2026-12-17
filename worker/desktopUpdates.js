/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: the in-app update feed of the desktop app (tauri-plugin-updater,
// endpoint set in tools/desktop-fork.mjs). GitHub's
// releases/latest/download/latest.json skips prereleases, and the fork
// publishes prereleases, so this route finds the newest published release
// that has a latest.json (written by .github/workflows/release-desktop-fork.yml)
// and serves that file. Cached at the edge for a few minutes, so GitHub's
// unauthenticated API limit is never reached.

export const DESKTOP_UPDATE_FEED_PATH = '/desktop/latest.json'
const DEFAULT_REPO = 'Adrien-bot/mathboard'
const CACHE_SECONDS = 300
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

function feedResponse(body, status) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${status === 200 ? CACHE_SECONDS : 60}`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

export async function handleDesktopUpdateFeed(request, env = {}, { fetchImpl = fetch, cache = globalThis.caches?.default } = {}) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const cacheKey = new Request(new URL(DESKTOP_UPDATE_FEED_PATH, request.url).toString(), { method: 'GET' })
  const cached = await cache?.match(cacheKey)
  if (cached) return cached

  const repo = REPO_PATTERN.test(env.DESKTOP_RELEASES_REPO || '') ? env.DESKTOP_RELEASES_REPO : DEFAULT_REPO
  const headers = { 'User-Agent': 'MathBoard-Update-Feed', Accept: 'application/vnd.github+json' }
  let response
  try {
    const list = await fetchImpl(`https://api.github.com/repos/${repo}/releases?per_page=30`, { headers })
    if (!list.ok) return feedResponse(JSON.stringify({ error: 'releases_unavailable' }), 502)
    const url = pickFeedAsset(await list.json())
    if (!url) {
      response = feedResponse(JSON.stringify({ error: 'no_update_feed' }), 404)
    } else {
      const feed = await fetchImpl(url, { headers: { 'User-Agent': headers['User-Agent'] }, redirect: 'follow' })
      if (!feed.ok) return feedResponse(JSON.stringify({ error: 'feed_unavailable' }), 502)
      const text = await feed.text()
      JSON.parse(text) // a broken file is not served
      response = feedResponse(text, 200)
    }
  } catch {
    return feedResponse(JSON.stringify({ error: 'feed_unavailable' }), 502)
  }
  await cache?.put(cacheKey, response.clone())
  return response
}

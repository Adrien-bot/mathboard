/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only storage cap for Share links. R2 has no per-bucket size quota
// (https://developers.cloudflare.com/r2/platform/limits/), so one Durable
// Object keeps a running byte total for the whole bucket and refuses uploads
// that would pass the limit. Requests to one Durable Object run one at a time,
// so two uploads cannot both slip under the limit.
//
// The total is recounted from the bucket listing every hour (alarm), which picks
// up objects that the 90-day lifecycle rule deleted. Between recounts the total
// only grows, so it can overestimate usage but never underestimate it.

const RECOUNT_INTERVAL_MS = 60 * 60 * 1000
const LIST_PAGE = 1000

export const SHARE_QUOTA_NAME = 'board-shares'

/** Reads the byte limits from Worker vars; null when the cap is not configured. */
export function shareQuotaLimits(env) {
  const limit = Number(env.SHARE_STORAGE_LIMIT_BYTES)
  if (!env.SHARE_QUOTA || !Number.isFinite(limit) || limit <= 0) return null
  const warn = Number(env.SHARE_STORAGE_WARN_BYTES)
  return { limit, warn: Number.isFinite(warn) && warn > 0 && warn < limit ? warn : limit }
}

function quotaStub(env) {
  return env.SHARE_QUOTA.get(env.SHARE_QUOTA.idFromName(SHARE_QUOTA_NAME))
}

async function callQuota(env, path, body) {
  const response = await quotaStub(env).fetch('https://share-quota/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error('share_quota_' + response.status)
  return response.json()
}

/** Reserves bytes before an upload. Returns { ok, usedBytes, limitBytes, warn }. */
export const reserveShareBytes = (env, bytes, limits) => callQuota(env, 'reserve', { bytes, ...limits })

/** Gives back a reservation whose upload failed. */
export const releaseShareBytes = (env, bytes) => callQuota(env, 'release', { bytes })

export class ShareQuota {
  constructor(ctx, env) {
    this.ctx = ctx
    this.env = env
  }

  async _state() {
    return (await this.ctx.storage.get('state')) || { usedBytes: 0, countedAt: 0, warned: false }
  }

  /** Sums the size of every object in the bucket (all prefixes). */
  async _countBucket() {
    let total = 0
    let cursor
    do {
      const page = await this.env.BOARD_SHARES.list({ limit: LIST_PAGE, cursor })
      for (const object of page.objects) total += object.size
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
    return total
  }

  async _recount() {
    // Uploads may be reserved while the listing runs; add them on top so a
    // write that the listing missed is still counted (a double count is safe).
    this.reservedDuringRecount = 0
    this.recounting = true
    let listed
    try { listed = await this._countBucket() }
    finally { this.recounting = false }
    const state = await this._state()
    state.usedBytes = listed + this.reservedDuringRecount
    state.countedAt = Date.now()
    await this.ctx.storage.put('state', state)
    await this.ctx.storage.setAlarm(Date.now() + RECOUNT_INTERVAL_MS)
    return state
  }

  async alarm() {
    await this._recount()
  }

  async fetch(request) {
    const url = new URL(request.url)
    const body = await request.json().catch(() => ({}))
    const bytes = Number(body.bytes)
    if (!Number.isFinite(bytes) || bytes < 0) return Response.json({ error: 'invalid_bytes' }, { status: 400 })

    if (url.pathname === '/reserve') {
      const limit = Number(body.limit)
      const warn = Number(body.warn)
      if (!Number.isFinite(limit) || limit <= 0) return Response.json({ error: 'invalid_limit' }, { status: 400 })
      let state = await this._state()
      if (!state.countedAt) state = await this._recount()
      if (state.usedBytes + bytes > limit) {
        return Response.json({ ok: false, usedBytes: state.usedBytes, limitBytes: limit, warn: true })
      }
      state.usedBytes += bytes
      if (this.recounting) this.reservedDuringRecount += bytes
      const warnNow = state.usedBytes >= warn
      if (warnNow && !state.warned) {
        console.warn(JSON.stringify({ event: 'share_storage_warning', usedBytes: state.usedBytes, limitBytes: limit }))
      }
      state.warned = warnNow
      await this.ctx.storage.put('state', state)
      return Response.json({ ok: true, usedBytes: state.usedBytes, limitBytes: limit, warn: warnNow })
    }

    if (url.pathname === '/release') {
      const state = await this._state()
      state.usedBytes = Math.max(0, state.usedBytes - bytes)
      if (this.recounting) this.reservedDuringRecount = Math.max(0, this.reservedDuringRecount - bytes)
      await this.ctx.storage.put('state', state)
      return Response.json({ ok: true, usedBytes: state.usedBytes })
    }

    return Response.json({ error: 'not_found' }, { status: 404 })
  }
}

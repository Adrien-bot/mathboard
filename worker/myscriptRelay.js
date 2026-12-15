/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only relay for Texify's MyScript engine. The MyScript keys live in Worker
// secrets and never reach a browser; the relay only signs requests that carry the
// site owner's passphrase, so visitors cannot spend the owner's MyScript quota.
import { MYSCRIPT_BATCH_URL, signMyScriptBody } from '../src/texify/engines/MyScriptEngine.js'

export const MYSCRIPT_RELAY_PATH = '/api/myscript/batch'
export const MYSCRIPT_RELAY_STATUS_PATH = '/api/myscript/status'
export const MIN_PASSPHRASE_LENGTH = 16
const MAX_BODY_BYTES = 512 * 1024
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

const json = (body, status) => new Response(JSON.stringify(body), {
  status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
})

/** Compares SHA-256 digests, so timing reveals nothing about the passphrase. */
async function samePassphrase(given, expected) {
  const encoder = new TextEncoder()
  const [a, b] = await Promise.all([given, expected].map((text) => crypto.subtle.digest('SHA-256', encoder.encode(text))))
  const left = new Uint8Array(a)
  const right = new Uint8Array(b)
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index]
  return difference === 0
}

/** Only math batch requests, as Texify builds them, are relayed. */
function isMathBatch(body) {
  try {
    const request = JSON.parse(body)
    return request?.contentType === 'Math' && Array.isArray(request.strokeGroups)
  } catch {
    return false
  }
}

const relayConfigured = (env) => Boolean(env.MYSCRIPT_APP_KEY?.trim() && env.MYSCRIPT_HMAC_KEY?.trim()
  && (env.MYSCRIPT_RELAY_PASSPHRASE?.trim().length || 0) >= MIN_PASSPHRASE_LENGTH)

/** Tells the settings whether to offer this site's keys; reveals nothing else. */
export function handleMyScriptRelayStatus(request, env) {
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
  return json({ configured: relayConfigured(env) }, 200)
}

export async function handleMyScriptRelay(request, env, { allowedOrigin, fetchImpl = fetch } = {}) {
  const url = new URL(request.url)
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  // Same-origin only: the page that holds the passphrase is this site.
  if (!allowedOrigin(request.headers.get('Origin'), url)) return json({ error: 'forbidden' }, 403)

  if (!relayConfigured(env)) return json({ error: 'not_configured' }, 503)
  const applicationKey = env.MYSCRIPT_APP_KEY.trim()
  const hmacKey = env.MYSCRIPT_HMAC_KEY.trim()
  const passphrase = env.MYSCRIPT_RELAY_PASSPHRASE.trim()
  // Checked before the passphrase, so guesses are slowed down as much as real use.
  if (env.MYSCRIPT_RATE_LIMITER) {
    const { success } = await env.MYSCRIPT_RATE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })
    if (!success) return json({ error: 'rate_limited' }, 429)
  }
  const given = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!given || !(await samePassphrase(given, passphrase))) return json({ error: 'wrong_passphrase' }, 401)

  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) return json({ error: 'too_large' }, 413)
  const body = await request.text()
  if (body.length > MAX_BODY_BYTES) return json({ error: 'too_large' }, 413)
  if (!isMathBatch(body)) return json({ error: 'invalid_request' }, 400)

  const upstream = await fetchImpl(MYSCRIPT_BATCH_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json,application/x-latex',
      'Content-Type': 'application/json',
      applicationKey,
      hmac: await signMyScriptBody(body, applicationKey, hmacKey, crypto.subtle),
    },
    body,
  })
  // MyScript refusing the stored keys is the owner's setup problem, not a wrong passphrase.
  if (upstream.status === 401 || upstream.status === 403) return json({ error: 'keys_rejected' }, 502)
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { ...HEADERS, 'Content-Type': upstream.headers.get('Content-Type') || 'text/plain; charset=utf-8' },
  })
}

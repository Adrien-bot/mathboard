/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { handleMyScriptRelay, MYSCRIPT_RELAY_PATH } from '../worker/myscriptRelay.js'
import { MyScriptEngine, MYSCRIPT_BATCH_URL, MYSCRIPT_RELAY_URL, signMyScriptBody } from '../src/texify/engines/MyScriptEngine.js'
import { createTexifySettings, MYSCRIPT_KEY_SOURCES } from '../src/texify/texifySettings.js'

const ORIGIN = 'https://board.example.workers.dev'
const PASSPHRASE = 'correct horse battery staple'
const ENV = { MYSCRIPT_APP_KEY: 'app', MYSCRIPT_HMAC_KEY: 'hmac', MYSCRIPT_RELAY_PASSPHRASE: PASSPHRASE }
const allowedOrigin = (origin, url) => origin === url.origin
const BODY = JSON.stringify({ contentType: 'Math', strokeGroups: [{ strokes: [] }] })

const relayRequest = ({ passphrase = PASSPHRASE, origin = ORIGIN, body = BODY } = {}) => new Request(ORIGIN + MYSCRIPT_RELAY_PATH, {
  method: 'POST', body,
  headers: { Origin: origin, 'Content-Type': 'application/json', ...(passphrase ? { Authorization: `Bearer ${passphrase}` } : {}) },
})

function upstream(status = 200, text = 'x^{2}') {
  const calls = []
  return { calls, fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(text, { status, headers: { 'Content-Type': 'application/x-latex' } }) } }
}

test('the relay signs a math request with the stored keys when the passphrase matches', async () => {
  const mock = upstream()
  const response = await handleMyScriptRelay(relayRequest(), ENV, { allowedOrigin, fetchImpl: mock.fetchImpl })
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'x^{2}')
  assert.equal(mock.calls[0].url, MYSCRIPT_BATCH_URL)
  assert.equal(mock.calls[0].init.headers.applicationKey, 'app')
  assert.equal(mock.calls[0].init.headers.hmac, await signMyScriptBody(BODY, 'app', 'hmac', crypto.subtle))
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
})

test('the relay refuses visitors without the passphrase, other sites, and other requests', async () => {
  const mock = upstream()
  const call = (request, env = ENV) => handleMyScriptRelay(request, env, { allowedOrigin, fetchImpl: mock.fetchImpl })
  assert.equal((await call(relayRequest({ passphrase: '' }))).status, 401)
  assert.equal((await call(relayRequest({ passphrase: PASSPHRASE + 'x' }))).status, 401)
  assert.equal((await call(relayRequest({ origin: 'https://evil.example' }))).status, 403)
  assert.equal((await call(relayRequest({ body: JSON.stringify({ contentType: 'Text', strokeGroups: [] }) }))).status, 400)
  assert.equal((await call(relayRequest({ body: 'not json' }))).status, 400)
  assert.equal((await call(new Request(ORIGIN + MYSCRIPT_RELAY_PATH, { headers: { Origin: ORIGIN } }))).status, 405)
  assert.equal(mock.calls.length, 0, 'nothing reached MyScript')
})

test('the relay is off until keys and a long passphrase are set, and reports rejected keys apart', async () => {
  const mock = upstream()
  const short = { ...ENV, MYSCRIPT_RELAY_PASSPHRASE: 'short' }
  assert.equal((await handleMyScriptRelay(relayRequest({ passphrase: 'short' }), short, { allowedOrigin, fetchImpl: mock.fetchImpl })).status, 503)
  assert.equal((await handleMyScriptRelay(relayRequest(), { MYSCRIPT_RELAY_PASSPHRASE: PASSPHRASE }, { allowedOrigin, fetchImpl: mock.fetchImpl })).status, 503)
  const rejected = upstream(401, 'bad keys')
  const response = await handleMyScriptRelay(relayRequest(), ENV, { allowedOrigin, fetchImpl: rejected.fetchImpl })
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { error: 'keys_rejected' })
})

test('with site keys, the engine sends only the passphrase to this site and explains refusals', async () => {
  const values = new Map()
  const settings = createTexifySettings({ getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
  settings.set({ engine: 'myscript', myscriptKeySource: MYSCRIPT_KEY_SOURCES.SITE, myscriptRelayPassphrase: ` ${PASSPHRASE} `, myscriptApplicationKey: 'ignored' })
  assert.deepEqual(settings.myscriptKeys(), { relayPassphrase: PASSPHRASE })

  const calls = []
  let reply = new Response('y', { status: 200 })
  const engine = new MyScriptEngine({ getKeys: () => settings.myscriptKeys(), fetchImpl: async (url, init) => { calls.push({ url, init }); return reply } })
  assert.equal(engine.available, true)
  const input = { strokes: [[{ x: 0, y: 0 }, { x: 1, y: 1 }]], bounds: { left: 0, top: 0, width: 1, height: 1 } }
  assert.equal(await engine.recognize(input), 'y')
  assert.equal(calls[0].url, MYSCRIPT_RELAY_URL)
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${PASSPHRASE}`)
  assert.equal(calls[0].init.headers.applicationKey, undefined)
  assert.equal(calls[0].init.headers.hmac, undefined)

  reply = new Response(JSON.stringify({ error: 'wrong_passphrase' }), { status: 401 })
  await assert.rejects(engine.recognize(input), /passphrase was not accepted/)
  reply = new Response(JSON.stringify({ error: 'not_configured' }), { status: 503 })
  await assert.rejects(engine.recognize(input), /no MyScript keys set up/)
})

test('the status endpoint tells whether site keys exist, and nothing more', async () => {
  const { handleMyScriptRelayStatus } = await import('../worker/myscriptRelay.js')
  const get = (env) => handleMyScriptRelayStatus(new Request(ORIGIN + '/api/myscript/status'), env).json()
  assert.deepEqual(await get(ENV), { configured: true })
  assert.deepEqual(await get({ ...ENV, MYSCRIPT_RELAY_PASSPHRASE: 'short' }), { configured: false })
  assert.deepEqual(await get({}), { configured: false })
})

test('a failed connection names where it went', async () => {
  const engine = new MyScriptEngine({
    getKeys: () => ({ applicationKey: 'a', hmacKey: 'b' }),
    fetchImpl: async () => { throw new TypeError('NetworkError when attempting to fetch resource.') },
  })
  const input = { strokes: [[{ x: 0, y: 0 }]], bounds: { left: 0, top: 0, width: 1, height: 1 } }
  await assert.rejects(engine.recognize(input), /Couldn't reach MyScript \(cloud\.myscript\.com\) \(NetworkError/)
})

test('passphrase guesses are rate-limited per client before the passphrase is checked', async () => {
  const mock = upstream()
  const keys = []
  let allowed = 2
  const env = { ...ENV, MYSCRIPT_RATE_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: allowed-- > 0 } } } }
  const call = passphrase => {
    const request = relayRequest({ passphrase })
    request.headers.set('CF-Connecting-IP', '203.0.113.7')
    return handleMyScriptRelay(request, env, { allowedOrigin, fetchImpl: mock.fetchImpl })
  }
  assert.equal((await call('wrong guess number one!')).status, 401)
  assert.equal((await call('wrong guess number two!')).status, 401)
  assert.equal((await call(PASSPHRASE)).status, 429, 'even the right passphrase waits once limited')
  assert.deepEqual(keys, ['203.0.113.7', '203.0.113.7', '203.0.113.7'])
  assert.equal(mock.calls.length, 0)
})

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { handleShareRequest } from '../worker/index.js'
import { ShareQuota, shareQuotaLimits } from '../worker/shareQuota.js'
import { storageWarningText } from '../src/share/boardShare.js'

const endpoint = 'https://mathboard.example/api/shares'

function memoryBucket() {
  const objects = new Map()
  return {
    objects,
    failPuts: false,
    async put(key, value) {
      if (this.failPuts) throw new Error('boom')
      if (objects.has(key)) return null
      objects.set(key, new Uint8Array(value))
      return {}
    },
    async get(key) { return objects.has(key) ? { body: objects.get(key), customMetadata: {} } : null },
    async list({ limit = 1000, cursor } = {}) {
      const all = [...objects].map(([key, value]) => ({ key, size: value.byteLength }))
      const start = Number(cursor || 0)
      const page = all.slice(start, start + limit)
      const truncated = start + limit < all.length
      return { objects: page, truncated, cursor: truncated ? String(start + limit) : undefined }
    },
  }
}

function memoryCtx() {
  const map = new Map()
  return {
    alarmAt: null,
    storage: {
      async get(key) { return structuredClone(map.get(key)) },
      async put(key, value) { map.set(key, structuredClone(value)) },
      async setAlarm(at) { this.ctx.alarmAt = at },
    },
  }
}

function quotaEnv({ limit = '1000', warn = '800' } = {}) {
  const env = { BOARD_SHARES: memoryBucket(), SHARE_RATE_LIMITER: { async limit() { return { success: true } } } }
  const ctx = memoryCtx()
  ctx.storage.ctx = ctx
  const object = new ShareQuota(ctx, env)
  env.SHARE_QUOTA = {
    idFromName: name => name,
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
  }
  env.SHARE_STORAGE_LIMIT_BYTES = limit
  env.SHARE_STORAGE_WARN_BYTES = warn
  return { env, object, ctx }
}

const upload = (env, size) => handleShareRequest(new Request(endpoint, {
  method: 'POST',
  headers: { Origin: 'https://mathboard.example', 'Content-Type': 'application/octet-stream' },
  body: new Uint8Array(size),
}), env)

test('quota is off without the binding or a limit', () => {
  assert.equal(shareQuotaLimits({ SHARE_STORAGE_LIMIT_BYTES: '10' }), null)
  assert.equal(shareQuotaLimits({ SHARE_QUOTA: {} }), null)
  assert.deepEqual(shareQuotaLimits({ SHARE_QUOTA: {}, SHARE_STORAGE_LIMIT_BYTES: '10', SHARE_STORAGE_WARN_BYTES: '8' }), { limit: 10, warn: 8 })
})

test('uploads are refused once they would pass the limit, with a warning before that', async () => {
  const { env } = quotaEnv()
  const first = await upload(env, 500)
  assert.equal(first.status, 201)
  assert.equal((await first.json()).storageWarning, undefined)

  const second = await upload(env, 350)
  assert.equal(second.status, 201)
  assert.deepEqual((await second.json()).storageWarning, { usedBytes: 850, limitBytes: 1000 })

  const refused = await upload(env, 200)
  assert.equal(refused.status, 507)
  assert.deepEqual(await refused.json(), { error: 'storage_full', usedBytes: 850, limitBytes: 1000 })
  assert.equal(env.BOARD_SHARES.objects.size, 2, 'refused upload is not stored')

  assert.equal((await upload(env, 150)).status, 201, 'an upload that exactly fits is accepted')
})

test('the first reservation counts what is already in the bucket, including other prefixes', async () => {
  const { env, ctx } = quotaEnv()
  env.BOARD_SHARES.objects.set('permanent/a', new Uint8Array(600))
  env.BOARD_SHARES.objects.set('boards/b', new Uint8Array(300))
  assert.equal((await upload(env, 200)).status, 507)
  assert.ok(ctx.alarmAt > Date.now(), 'an hourly recount is scheduled')
})

test('the hourly recount picks up objects removed by the lifecycle rule', async () => {
  const { env, object } = quotaEnv()
  assert.equal((await upload(env, 900)).status, 201)
  assert.equal((await upload(env, 200)).status, 507)
  env.BOARD_SHARES.objects.clear()
  await object.alarm()
  assert.equal((await upload(env, 200)).status, 201)
})

test('a failed write gives its reservation back', async () => {
  const { env } = quotaEnv()
  env.BOARD_SHARES.failPuts = true
  assert.equal((await upload(env, 900)).status, 503)
  env.BOARD_SHARES.failPuts = false
  assert.equal((await upload(env, 900)).status, 201)
})

test('warning text is in GB and empty without data', () => {
  assert.equal(storageWarningText(undefined), '')
  assert.match(storageWarningText({ usedBytes: 4_100_000_000, limitBytes: 5_000_000_000 }), /4\.1 GB of 5\.0 GB/)
})

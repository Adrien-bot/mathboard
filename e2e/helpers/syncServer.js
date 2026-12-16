/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Runs the real sync and storage routes (worker/boardSync.js) inside the test,
// on an in-memory bucket, for every browser context that installs it. Two
// contexts stand for two devices (site and desktop app) sharing one cloud.

import { handleSyncRequest } from '../../worker/boardSync.js'
import { FakeBucket } from '../../tests/helpers/fakeR2.js'

export function createFakeSyncServer() {
  const env = { BOARD_SHARES: new FakeBucket(), SYNC_ACCESS_HASH: '' }
  const allowedOrigin = (origin, url) => origin === url.origin
  return {
    env,
    async install(context) {
      await context.route(/\/api\/(sync|storage)(\/|\?|$)/, async route => {
        const request = route.request()
        const body = request.postDataBuffer()
        const response = await handleSyncRequest(new Request(request.url(), {
          method: request.method(),
          headers: { ...request.headers(), origin: new URL(request.url()).origin },
          body: body && !['GET', 'HEAD'].includes(request.method()) ? body : undefined,
        }), env, { allowedOrigin })
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          body: Buffer.from(await response.arrayBuffer()),
        })
      })
    },
  }
}

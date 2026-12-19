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

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { once } from 'node:events'
import { localAgentModePlugin } from '../agent/tools/local-agent-mode-plugin.mjs'

async function serve(t, options) {
  let middleware
  localAgentModePlugin(options).configureServer({ middlewares: { use(handler) { middleware = handler } } })
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end() }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  return { port: server.address().port, base: `http://127.0.0.1:${server.address().port}/__mathboard_agent/` }
}

/** Opens the browser's event stream like the dev page does; resolves with the first command it receives. */
function connectBrowser(port) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/__mathboard_agent/events', headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let buffer = ''
      const commands = []
      let onCommand = null
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        buffer += chunk
        const match = buffer.match(/event: command\ndata: (.*)\n\n/)
        if (match) {
          buffer = ''
          commands.push(JSON.parse(match[1]))
          onCommand?.()
        }
      })
      resolve({
        close: () => req.destroy(),
        nextCommand: () => new Promise((done) => {
          if (commands.length) return done(commands.shift())
          onCommand = () => done(commands.shift())
        }),
      })
    })
    req.on('error', (error) => { if (error.code !== 'ECONNRESET') reject(error) })
    req.end()
  })
}

const observe = (base) => fetch(base + 'command', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ method: 'observe', params: {} }),
})

test('a command sent while the page reloads waits for it to reconnect', async t => {
  const { port, base } = await serve(t)
  const first = await connectBrowser(port)
  first.close()
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal((await (await fetch(base + 'health')).json()).browserConnected, false)

  const pendingResponse = observe(base)
  await new Promise((resolve) => setTimeout(resolve, 100))
  const second = await connectBrowser(port)
  const command = await second.nextCommand()
  assert.equal(command.method, 'observe')
  await fetch(base + 'result', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mathboard-command-id': command.id },
    body: JSON.stringify({ id: command.id, ok: true, result: { objects: [] } }),
  })
  const response = await pendingResponse
  assert.equal(response.status, 200)
  second.close()
})

test('the wait is bounded: no reconnect within the grace period still answers board_unavailable', async t => {
  const { port, base } = await serve(t, { reconnectGraceMs: 150 })
  const browser = await connectBrowser(port)
  browser.close()
  await new Promise((resolve) => setTimeout(resolve, 50))
  const started = Date.now()
  const response = await observe(base)
  assert.equal(response.status, 503)
  assert.equal((await response.json()).error.code, 'board_unavailable')
  assert.ok(Date.now() - started < 1000)
})

test('with no browser ever connected, commands fail at once', async t => {
  const { base } = await serve(t)
  const started = Date.now()
  const response = await observe(base)
  assert.equal(response.status, 503)
  assert.ok(Date.now() - started < 500)
})

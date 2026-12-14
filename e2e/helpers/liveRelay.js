/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// In-test stand-in for the Cloudflare live relay (worker/liveRoom.js), same
// protocol, so live viewing runs end to end against `vite preview`. The real
// relay is covered by tests/integration/liveRoomWorkerd.test.js.

const json = (route, status, body, headers = {}) => route.fulfill({
  status, contentType: 'application/json', headers, body: JSON.stringify(body),
})

export async function installFakeLiveRelay(context) {
  const rooms = new Map()
  let counter = 0
  const relay = { rooms, frames: [] }

  const viewersOf = room => [...room.viewers]
  const announce = room => room.tutor?.send(JSON.stringify({ type: 'viewers', count: room.viewers.size }))
  const broadcast = (room, message) => viewersOf(room).forEach(ws => ws.send(message))

  await context.route(/\/api\/live(\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const parts = url.pathname.split('/').filter(Boolean)
    const auth = request.headers().authorization
    if (parts.length === 2 && request.method() === 'POST') {
      counter += 1
      const id = String(counter).padStart(22, 'L')
      const token = String(counter).padStart(43, 'T')
      rooms.set(id, { token, snapshot: null, patches: [], tutor: null, viewers: new Set(), view: null, draw: false })
      return json(route, 201, { id, token })
    }
    const room = rooms.get(parts[2])
    if (!room) return json(route, 410, { error: 'ended' })
    if (parts.length === 3 && request.method() === 'DELETE') {
      if (auth !== `Bearer ${room.token}`) return json(route, 401, { error: 'unauthorized' })
      rooms.delete(parts[2])
      room.tutor?.close({ code: 4001, reason: 'ended' })
      viewersOf(room).forEach(ws => ws.close({ code: 4001, reason: 'ended' }))
      return json(route, 200, { ok: true })
    }
    if (parts[3] === 'snapshot' && request.method() === 'PUT') {
      if (auth !== `Bearer ${room.token}`) return json(route, 401, { error: 'unauthorized' })
      const seq = Number(request.headers()['x-live-seq'])
      room.snapshot = { seq, bytes: request.postDataBuffer() }
      room.patches = room.patches.filter(patch => patch.seq > seq)
      broadcast(room, JSON.stringify({ type: 'snapshot', seq }))
      return json(route, 200, { ok: true, seq })
    }
    if (parts[3] === 'snapshot' && request.method() === 'GET') {
      if (!room.snapshot) return json(route, 404, { error: 'not_ready' })
      return route.fulfill({ status: 200, contentType: 'application/octet-stream',
        headers: { 'X-Live-Seq': String(room.snapshot.seq) }, body: room.snapshot.bytes })
    }
    return json(route, 404, { error: 'not_found' })
  })

  await context.routeWebSocket(/\/api\/live\/[^/]+\/ws/, ws => {
    const url = new URL(ws.url())
    const room = rooms.get(url.pathname.split('/')[3])
    if (!room) {
      ws.close({ code: 4001, reason: 'ended' })
      return
    }
    if (url.searchParams.get('role') === 'tutor') {
      let authed = false
      ws.onMessage(message => {
        if (!authed) {
          const parsed = typeof message === 'string' ? JSON.parse(message) : null
          if (parsed?.type !== 'auth' || parsed.token !== room.token) return ws.close({ code: 4003, reason: 'unauthorized' })
          authed = true
          room.tutor = ws
          room.draw = false
          ws.send(JSON.stringify({ type: 'ready', snapshotSeq: room.snapshot?.seq ?? null, viewers: room.viewers.size }))
          broadcast(room, JSON.stringify({ type: 'tutor', connected: true }))
          return
        }
        if (typeof message === 'string') {
          const control = JSON.parse(message)
          if (control.type === 'allow-draw') {
            room.draw = control.allowed === true
            broadcast(room, JSON.stringify({ type: 'draw', allowed: room.draw }))
          }
          return
        }
        const type = message[0]
        const seq = message.readUInt32BE(1)
        relay.frames.push({ type, seq, bytes: message.byteLength })
        if (type === 1) room.patches.push({ seq, bytes: message })
        if (type === 2) room.view = message
        broadcast(room, message)
      })
      ws.onClose(() => {
        if (room.tutor === ws) room.tutor = null
        broadcast(room, JSON.stringify({ type: 'tutor', connected: false }))
      })
      return
    }
    room.viewers.add(ws)
    ws.onMessage(message => {
      if (message === 'ping') return
      if (typeof message === 'string' || message[0] !== 4) return ws.close({ code: 4003, reason: 'read_only' })
      relay.frames.push({ type: 4, seq: message.readUInt32BE(1), bytes: message.byteLength })
      if (room.draw && room.tutor) room.tutor.send(message)
    })
    ws.onClose(() => {
      room.viewers.delete(ws)
      announce(room)
    })
    ws.send(JSON.stringify({ type: 'hello', snapshotSeq: room.snapshot?.seq ?? null, tutor: Boolean(room.tutor), draw: room.draw }))
    room.patches.forEach(patch => ws.send(patch.bytes))
    if (room.view) ws.send(room.view)
    announce(room)
  })

  return relay
}

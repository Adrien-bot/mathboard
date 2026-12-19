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
import { indexedDB as fakeIndexedDB } from 'fake-indexeddb'
import { openMathBoardDb } from '../src/storage/local/indexedDb.js'
import {
  BOARD_RECORD_KINDS,
  createBoardRecord,
  IndexedDbBoardRepository,
} from '../src/storage/local/IndexedDbBoardRepository.js'

test('createBoardRecord defaults to a retained saved record', () => {
  const record = createBoardRecord({ id: 'mb_default' })
  assert.equal(record.kind, BOARD_RECORD_KINDS.SAVED)
  assert.equal(createBoardRecord({ kind: BOARD_RECORD_KINDS.SCRATCH }).kind, BOARD_RECORD_KINDS.SCRATCH)
})

test('failed conditional transaction leaves the previous record untouched', async () => {
  const repository = new IndexedDbBoardRepository({ openDb: () => openMathBoardDb(fakeIndexedDB) })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  await repository.create(createBoardRecord({ id: boardId, title: 'Before', document: { objects: [] } }))
  await assert.rejects(() => repository.updateIfRevisionMatches(boardId, 1, () => {
    throw new Error('materialization failed')
  }), /materialization failed/)
  assert.equal((await repository.get(boardId)).title, 'Before')
  assert.equal((await repository.get(boardId)).revision, 1)
})

test('two repository instances cannot commit the same board revision twice', async () => {
  const openDb = () => openMathBoardDb(fakeIndexedDB)
  const first = new IndexedDbBoardRepository({ openDb })
  const second = new IndexedDbBoardRepository({ openDb })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  const initial = createBoardRecord({ id: boardId, document: { objects: [] } })
  await first.create(initial)
  assert.equal((await second.get(boardId)).revision, 1)

  const outcomes = await Promise.allSettled([
    first.updateIfRevisionMatches(boardId, 1, current => ({ ...current, title: 'First' })),
    second.updateIfRevisionMatches(boardId, 1, current => ({ ...current, title: 'Second' })),
  ])
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(outcomes.filter(result => result.reason?.code === 'board_conflict').length, 1)
  assert.equal((await first.get(boardId)).revision, 2)
})

test('legacy revision zero is upgraded once and stale delete cannot remove its successor', async () => {
  const repository = new IndexedDbBoardRepository({ openDb: () => openMathBoardDb(fakeIndexedDB) })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  const db = await openMathBoardDb(fakeIndexedDB)
  const transaction = db.transaction('boards', 'readwrite')
  transaction.objectStore('boards').add({ id: boardId, title: 'Legacy', document: { objects: [] } })
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve
    transaction.onabort = reject
  })
  assert.equal((await repository.get(boardId)).revision, 0)
  const updated = await repository.updateIfRevisionMatches(boardId, 0, current => ({ ...current, title: 'Current' }))
  assert.equal(updated.revision, 1)
  await assert.rejects(() => repository.deleteIfRevisionMatches(boardId, 0), { code: 'board_conflict' })
  assert.equal((await repository.get(boardId)).title, 'Current')
})

test('no-op update keeps revision and overflow fails without changing storage', async () => {
  const repository = new IndexedDbBoardRepository({ openDb: () => openMathBoardDb(fakeIndexedDB) })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  await repository.create(createBoardRecord({ id: boardId, title: 'Before', document: { objects: [] } }))
  const unchanged = await repository.updateIfRevisionMatches(boardId, 1, () => null)
  assert.equal(unchanged.revision, 1)
  const db = await openMathBoardDb(fakeIndexedDB)
  const transaction = db.transaction('boards', 'readwrite')
  transaction.objectStore('boards').put({ ...unchanged, revision: Number.MAX_SAFE_INTEGER })
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve
    transaction.onabort = reject
  })
  await assert.rejects(() => repository.updateIfRevisionMatches(boardId, Number.MAX_SAFE_INTEGER,
    current => ({ ...current, title: 'After' })), /revision limit/)
  assert.equal((await repository.get(boardId)).title, 'Before')
  await assert.rejects(() => repository.updateIfRevisionMatches(boardId, -1, current => current), /Invalid board revision/)
})

// ---------- chunked storage ----------

function countingDb() {
  const counts = { chunkPuts: 0, chunkDeletes: 0 }
  const openDb = async () => {
    const db = await openMathBoardDb(fakeIndexedDB)
    return new Proxy(db, {
      get(target, name) {
        if (name !== 'transaction') { const v = target[name]; return typeof v === 'function' ? v.bind(target) : v }
        return (...args) => {
          const tx = target.transaction(...args)
          return new Proxy(tx, {
            get(t, n) {
              if (n === 'objectStore') {
                return (storeName) => {
                  const store = t.objectStore(storeName)
                  if (storeName !== 'boardChunks') return store
                  return new Proxy(store, {
                    get(s, m) {
                      if (m === 'put') return (v) => { counts.chunkPuts++; return s.put(v) }
                      if (m === 'delete') return (k) => { counts.chunkDeletes++; return s.delete(k) }
                      const v = s[m]; return typeof v === 'function' ? v.bind(s) : v
                    },
                  })
                }
              }
              const v = t[n]
              if (typeof v === 'function') return v.bind(t)
              return v
            },
            set(t, n, v) { t[n] = v; return true },
          })
        }
      },
    })
  }
  return { counts, openDb }
}

const strokes = (n, from = 0) => Array.from({ length: n }, (_, k) => ({ id: `obj-${from + k}`, type: 'path', left: k, top: 0 }))

async function rawRows(storeName) {
  const db = await openMathBoardDb(fakeIndexedDB)
  const tx = db.transaction(storeName, 'readonly')
  return new Promise((resolve) => { const r = tx.objectStore(storeName).getAll(); r.onsuccess = () => resolve(r.result) })
}

test('objects are stored in chunks and a save rewrites only the changed ones', async () => {
  const { counts, openDb } = countingDb()
  const repository = new IndexedDbBoardRepository({ openDb })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  const objects = strokes(600)
  await repository.create(createBoardRecord({ id: boardId, title: 'Big', document: { format: 'x', version: 1, objects } }))
  const head = (await rawRows('boards')).find((row) => row.id === boardId)
  assert.ok(head.chunks.length > 4, 'split into chunks')
  assert.equal(head.document.objects, undefined, 'objects not in the head record')
  const firstPuts = counts.chunkPuts
  assert.equal(firstPuts, head.chunks.length)
  // Append one object: one chunk rewritten.
  const appended = [...objects, { id: 'obj-new', type: 'path', left: 1, top: 1 }]
  await repository.updateIfRevisionMatches(boardId, 1, (current) => ({ ...current, document: { format: 'x', version: 1, objects: appended } }))
  assert.equal(counts.chunkPuts - firstPuts, 1)
  // Change one object in the middle: one chunk rewritten.
  const edited = appended.map((o) => (o.id === 'obj-300' ? { ...o, left: 999 } : o))
  const before = counts.chunkPuts
  await repository.updateIfRevisionMatches(boardId, 2, (current) => ({ ...current, document: { format: 'x', version: 1, objects: edited } }))
  assert.equal(counts.chunkPuts - before, 1)
  // Reading gives back the whole document, in order.
  const read = await repository.get(boardId)
  assert.deepEqual(read.document.objects, edited)
  assert.equal(read.document.format, 'x')
  assert.equal(read.revision, 3)
  assert.equal(read.chunks, undefined)
  const listed = (await repository.list()).find((r) => r.id === boardId)
  assert.deepEqual(listed.document.objects, edited)
})

test('metadata updates keep the chunks; reading the kept objects in an update fails loudly', async () => {
  const { counts, openDb } = countingDb()
  const repository = new IndexedDbBoardRepository({ openDb })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  await repository.create(createBoardRecord({ id: boardId, title: 'A', document: { title: 'A', objects: strokes(100) } }))
  const puts = counts.chunkPuts
  const renamed = await repository.updateIfRevisionMatches(boardId, 1, (current) => ({ ...current, title: 'B', document: { ...current.document, title: 'B' } }))
  assert.equal(counts.chunkPuts, puts, 'no chunk written')
  assert.equal(renamed.document.objects.length, 100, 'the returned record is whole')
  assert.equal((await repository.get(boardId)).document.title, 'B')
  await assert.rejects(() => repository.updateIfRevisionMatches(boardId, 2, (current) => ({
    ...current, document: { ...current.document, objects: current.document.objects.filter(Boolean) },
  })), TypeError)
  assert.equal((await repository.get(boardId)).document.objects.length, 100, 'nothing lost')
})

test('another writer, legacy inline records and deletes keep chunks consistent', async () => {
  const repository = new IndexedDbBoardRepository({ openDb: () => openMathBoardDb(fakeIndexedDB) })
  const other = new IndexedDbBoardRepository({ openDb: () => openMathBoardDb(fakeIndexedDB) })
  const boardId = `mb_${globalThis.crypto.randomUUID()}`
  // A record saved by the previous version: objects inline.
  const db = await openMathBoardDb(fakeIndexedDB)
  const tx = db.transaction('boards', 'readwrite')
  tx.objectStore('boards').add({ id: boardId, title: 'Old', revision: 1, document: { objects: strokes(200) } })
  await new Promise((resolve) => { tx.oncomplete = resolve })
  assert.equal((await repository.get(boardId)).document.objects.length, 200)
  await repository.updateIfRevisionMatches(boardId, 1, (current) => ({ ...current, document: { objects: strokes(210) } }))
  // The other writer (no memory of what was written) still produces a correct board.
  await other.updateIfRevisionMatches(boardId, 2, (current) => ({ ...current, document: { objects: strokes(50, 1000) } }))
  await repository.updateIfRevisionMatches(boardId, 3, (current) => ({ ...current, document: { objects: [...strokes(50, 1000), ...strokes(5, 2000)] } }))
  const read = await repository.get(boardId)
  assert.deepEqual(read.document.objects.map((o) => o.id), [...strokes(50, 1000), ...strokes(5, 2000)].map((o) => o.id))
  const keys = (await rawRows('boardChunks')).filter((row) => row.boardId === boardId).map((row) => row.key)
  const head = (await rawRows('boards')).find((row) => row.id === boardId)
  assert.deepEqual(keys.sort(), head.chunks.map((id) => `${boardId}:${id}`).sort(), 'no leftover chunks')
  await repository.deleteIfRevisionMatches(boardId, 4)
  assert.equal((await rawRows('boardChunks')).filter((row) => row.boardId === boardId).length, 0)
})

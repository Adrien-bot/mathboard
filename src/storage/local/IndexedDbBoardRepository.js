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

import { BOARD_CHUNKS_STORE, BOARDS_STORE, idbRequest, idbTransactionDone, openMathBoardDb } from './indexedDb.js'

export const BOARD_RECORD_KINDS = Object.freeze({
  SCRATCH: 'scratch',
  SAVED: 'saved',
})

export function createBoardId() {
  return `mb_${globalThis.crypto.randomUUID()}`
}

export function createBoardRecord({
  id,
  kind = BOARD_RECORD_KINDS.SAVED,
  title,
  document,
  createdAt,
  updatedAt,
} = {}) {
  const now = new Date().toISOString()
  return {
    id: id || createBoardId(),
    kind,
    title: typeof title === 'string' ? title : 'Untitled board',
    createdAt: createdAt || now,
    updatedAt: updatedAt || now,
    document,
    revision: 1,
  }
}

export class BoardRevisionError extends Error {
  constructor(code) {
    super(code === 'board_not_found' ? 'Board no longer exists.' : 'Board changed in another writer.')
    this.name = 'BoardRevisionError'
    this.code = code
  }
}

export function boardRevision(record) {
  const revision = record?.revision ?? 0
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new RangeError('Invalid board revision.')
  }
  return revision
}

function nextRevision(current) {
  const revision = boardRevision(current)
  if (revision === Number.MAX_SAFE_INTEGER) throw new RangeError('Board revision limit reached.')
  return revision + 1
}

// ---------- chunked objects ----------
//
// A stored board record keeps everything but its objects; `chunks` lists, in
// order, the keys of the boardChunks records holding the objects. Chunk
// boundaries depend on object ids (not positions), so adding, erasing or
// moving an object changes one or two chunks, and an autosave rewrites only
// those instead of the whole board. Records saved before (objects inline in
// `document`) are read as they are and converted at their next save.
// Callers always see whole records with `document.objects`.

export const CHUNK_MAX_OBJECTS = 128
const CHUNK_BOUNDARY_MASK = 31 // about 32 objects per chunk on average

function hashString(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Splits objects into chunks whose boundaries follow object ids. */
export function splitIntoChunks(objects) {
  const chunks = []
  let current = []
  const used = new Set()
  const close = () => {
    if (!current.length) return
    const first = current[0]
    let id = typeof first?.id === 'string' && first.id ? first.id : `#${chunks.length}`
    if (used.has(id)) { let k = 1; while (used.has(`${id}~${k}`)) k++; id = `${id}~${k}` }
    used.add(id)
    chunks.push({ id, objects: current })
    current = []
  }
  for (const object of objects) {
    current.push(object)
    const id = typeof object?.id === 'string' ? object.id : ''
    if (current.length >= CHUNK_MAX_OBJECTS || (id && (hashString(id) & CHUNK_BOUNDARY_MASK) === 0)) close()
  }
  close()
  return chunks
}

const chunkKey = (boardId, chunkId) => `${boardId}:${chunkId}`
const isChunked = (stored) => Array.isArray(stored?.chunks)

// Stands in for the objects of a chunked board inside update callbacks that
// only change the record's metadata ({ ...current.document, title }).
// Reading it fails loudly instead of silently showing an empty board.
const KEPT_OBJECTS = new Proxy([], {
  get(target, name) {
    if (name === KEPT_OBJECTS_MARK) return true
    throw new TypeError('Board objects are not loaded in this update; build a new document instead.')
  },
})
const KEPT_OBJECTS_MARK = Symbol('keptObjects')
const keepsObjects = (objects) => {
  try { return objects?.[KEPT_OBJECTS_MARK] === true } catch { return false }
}

function readChunks(store, stored) {
  return Promise.all(stored.chunks.map((id) => idbRequest(store.get(chunkKey(stored.id, id)))))
}

function withoutKey(object, key) {
  const copy = { ...object }
  delete copy[key]
  return copy
}

function assemble(stored, chunkRecords) {
  const record = withoutKey(stored, 'chunks')
  const objects = []
  for (const chunk of chunkRecords) {
    if (!chunk) throw new Error(`Board ${stored.id} is missing part of its objects.`)
    for (const object of chunk.objects) objects.push(object)
  }
  return { ...record, document: { ...record.document, objects } }
}

/**
 * Local board repository backed by IndexedDB.
 * Injectable `openDb` for tests.
 */
export class IndexedDbBoardRepository {
  constructor({ openDb = openMathBoardDb } = {}) {
    this._openDb = openDb
    this._dbPromise = null
    // Per board: what this repository last wrote ({ revision, chunks: Map id -> JSON }),
    // so the next save can skip unchanged chunks.
    this._written = new Map()
  }

  _db() {
    if (!this._dbPromise) {
      this._dbPromise = this._openDb()
    }
    return this._dbPromise
  }

  /**
   * Writes `record` (whole document) as a head record plus changed chunks.
   * `previous` is the stored head being replaced (or null).
   */
  _write(boards, chunksStore, record, previous) {
    const { document } = record
    const boardId = record.id
    if (!document || !Array.isArray(document.objects)) {
      if (isChunked(previous)) for (const id of previous.chunks) chunksStore.delete(chunkKey(boardId, id))
      boards.put(record)
      return () => this._written.delete(boardId)
    }
    const { objects, ...meta } = document
    const chunks = splitIntoChunks(objects)
    const known = this._written.get(boardId)
    const trusted = known && isChunked(previous) && known.revision === boardRevision(previous)
      && known.order.length === previous.chunks.length && known.order.every((id, i) => id === previous.chunks[i])
    const written = new Map()
    for (const chunk of chunks) {
      const json = JSON.stringify(chunk.objects)
      written.set(chunk.id, json)
      if (trusted && known.chunks.get(chunk.id) === json) continue
      chunksStore.put({ key: chunkKey(boardId, chunk.id), boardId, objects: chunk.objects })
    }
    // Chunks of the previous version that are gone (transactions are atomic,
    // so the stored list is complete).
    if (isChunked(previous)) for (const id of previous.chunks) if (!written.has(id)) chunksStore.delete(chunkKey(boardId, id))
    const order = chunks.map((chunk) => chunk.id)
    boards.put({ ...record, document: meta, chunks: order })
    return () => this._written.set(boardId, { revision: boardRevision(record), order, chunks: written })
  }

  async create(record) {
    if (boardRevision(record) !== 1) throw new RangeError('New boards must start at revision 1.')
    const db = await this._db()
    const tx = db.transaction([BOARDS_STORE, BOARD_CHUNKS_STORE], 'readwrite')
    const boards = tx.objectStore(BOARDS_STORE)
    const done = idbTransactionDone(tx)
    // add() keeps "already exists" an error, as before.
    const exists = await idbRequest(boards.getKey(record.id))
    if (exists !== undefined) {
      tx.abort()
      await done.catch(() => {})
      throw new DOMException('A board with this id already exists.', 'ConstraintError')
    }
    const remember = this._write(boards, tx.objectStore(BOARD_CHUNKS_STORE), record, null)
    await done
    remember()
    return record
  }

  async get(boardId) {
    const db = await this._db()
    const tx = db.transaction([BOARDS_STORE, BOARD_CHUNKS_STORE], 'readonly')
    const stored = await idbRequest(tx.objectStore(BOARDS_STORE).get(boardId))
    if (!stored) return null
    const record = isChunked(stored) ? assemble(stored, await readChunks(tx.objectStore(BOARD_CHUNKS_STORE), stored)) : stored
    return { ...record, revision: boardRevision(record) }
  }

  async updateIfRevisionMatches(boardId, expectedRevision, buildNextRecordFromCurrent) {
    boardRevision({ revision: expectedRevision })
    const db = await this._db()
    const tx = db.transaction([BOARDS_STORE, BOARD_CHUNKS_STORE], 'readwrite')
    const store = tx.objectStore(BOARDS_STORE)
    const chunksStore = tx.objectStore(BOARD_CHUNKS_STORE)
    const done = idbTransactionDone(tx)
    let remember = () => {}
    const operation = idbRequest(store.get(boardId)).then(async (stored) => {
      if (!stored) throw new BoardRevisionError('board_not_found')
      if (boardRevision(stored) !== expectedRevision) throw new BoardRevisionError('board_conflict')
      // Only the small head record is read; chunked objects stay where they are.
      let current
      if (isChunked(stored)) {
        const head = withoutKey(stored, 'chunks')
        current = { ...head, document: { ...head.document, objects: KEPT_OBJECTS }, revision: expectedRevision }
      } else {
        current = { ...stored, revision: expectedRevision }
      }
      const loadWhole = async (record) => (isChunked(stored) && keepsObjects(record.document?.objects)
        ? { ...record, document: assemble(stored, await readChunks(chunksStore, stored)).document }
        : record)
      const next = buildNextRecordFromCurrent(current)
      if (next === null) return loadWhole(current)
      if (!next || typeof next !== 'object' || next.id !== boardId || next.then) {
        throw new TypeError('Revision update must return a synchronous record with the same board ID.')
      }
      const record = { ...next, revision: nextRevision(stored) }
      if (isChunked(stored) && keepsObjects(record.document?.objects)) {
        // Metadata change: keep the stored chunks.
        store.put({ ...record, document: withoutKey(record.document, 'objects'), chunks: stored.chunks })
        const known = this._written.get(boardId)
        remember = () => { if (known && known.revision === expectedRevision) known.revision = record.revision }
        return loadWhole(record)
      }
      remember = this._write(store, chunksStore, record, stored)
      return record
    }).catch(error => {
      try { tx.abort() } catch { /* already finished */ }
      throw error
    })
    const [record] = await Promise.all([operation, done])
    remember()
    return record
  }

  async list() {
    const db = await this._db()
    const tx = db.transaction([BOARDS_STORE, BOARD_CHUNKS_STORE], 'readonly')
    const [rows, chunkRows] = await Promise.all([
      idbRequest(tx.objectStore(BOARDS_STORE).getAll()),
      idbRequest(tx.objectStore(BOARD_CHUNKS_STORE).getAll()),
    ])
    const byKey = new Map((chunkRows || []).map((chunk) => [chunk.key, chunk]))
    return (rows || []).map((stored) => {
      const record = isChunked(stored) ? assemble(stored, stored.chunks.map((id) => byKey.get(chunkKey(stored.id, id)))) : stored
      return { ...record, revision: boardRevision(record) }
    }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  }

  async deleteIfRevisionMatches(boardId, expectedRevision) {
    boardRevision({ revision: expectedRevision })
    const db = await this._db()
    const tx = db.transaction([BOARDS_STORE, BOARD_CHUNKS_STORE], 'readwrite')
    const store = tx.objectStore(BOARDS_STORE)
    const done = idbTransactionDone(tx)
    const operation = idbRequest(store.get(boardId)).then(current => {
      if (!current) throw new BoardRevisionError('board_not_found')
      if (boardRevision(current) !== expectedRevision) throw new BoardRevisionError('board_conflict')
      store.delete(boardId)
      if (isChunked(current)) for (const id of current.chunks) tx.objectStore(BOARD_CHUNKS_STORE).delete(chunkKey(boardId, id))
    }).catch(error => {
      try { tx.abort() } catch { /* already finished */ }
      throw error
    })
    await Promise.all([operation, done])
    this._written.delete(boardId)
  }
}

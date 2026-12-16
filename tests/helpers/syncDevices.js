/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// In-memory localStorage and board repository, so tests can run several
// simulated devices against one sync server.

export class MemoryStorage {
  constructor() { this.map = new Map() }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(key, String(value)) }
  removeItem(key) { this.map.delete(key) }
}

export class MemoryRepository {
  constructor() { this.records = new Map() }
  async create(record) {
    if (this.records.has(record.id)) throw new Error('exists')
    this.records.set(record.id, structuredClone(record)); return structuredClone(record)
  }
  async get(id) { const record = this.records.get(id); return record ? structuredClone(record) : null }
  async updateIfRevisionMatches(id, revision, build) {
    const current = this.records.get(id)
    if (!current) throw Object.assign(new Error('missing'), { code: 'board_not_found' })
    if (current.revision !== revision) throw Object.assign(new Error('conflict'), { code: 'board_conflict' })
    const next = { ...build(structuredClone(current)), revision: revision + 1 }
    this.records.set(id, next)
    return structuredClone(next)
  }
  async list() { return [...this.records.values()].map(record => structuredClone(record)) }
  async deleteIfRevisionMatches(id, revision) {
    const current = this.records.get(id)
    if (!current) throw Object.assign(new Error('missing'), { code: 'board_not_found' })
    if (current.revision !== revision) throw Object.assign(new Error('conflict'), { code: 'board_conflict' })
    this.records.delete(id)
  }
}

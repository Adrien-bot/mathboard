/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// In-memory stand-in for an R2 bucket binding, used by the board sync unit and
// browser tests. Conditional puts follow the R2 Workers API: put() returns null
// when its onlyIf condition fails.

export /** Enough of the R2 Workers API for these routes, including conditional puts. */
class FakeBucket {
  constructor() { this.objects = new Map(); this.counter = 0 }
  _meta(key, object) {
    return { key, etag: object.etag, size: object.bytes.byteLength, uploaded: object.uploaded, customMetadata: object.customMetadata }
  }
  async head(key) { const object = this.objects.get(key); return object ? this._meta(key, object) : null }
  async get(key) {
    const object = this.objects.get(key)
    if (!object) return null
    return { ...this._meta(key, object), body: new Blob([object.bytes]).stream(), arrayBuffer: async () => object.bytes.buffer }
  }
  async put(key, bytes, options = {}) {
    const current = this.objects.get(key)
    if (options.onlyIf?.etagDoesNotMatch === '*' && current) return null
    if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null
    const object = { bytes: new Uint8Array(bytes), etag: `etag${++this.counter}`, uploaded: new Date(), customMetadata: options.customMetadata || {} }
    this.objects.set(key, object)
    return this._meta(key, object)
  }
  async delete(key) { this.objects.delete(key) }
  async list({ prefix = '' } = {}) {
    const objects = [...this.objects.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, object]) => this._meta(key, object))
    return { objects, truncated: false }
  }
}

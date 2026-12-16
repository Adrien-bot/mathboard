/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Fork-only: end-to-end encryption for board sync.
//
// The sync passphrase is stretched with PBKDF2-SHA256 (600,000 iterations, the
// OWASP 2023 recommendation for PBKDF2-HMAC-SHA256) into 64 bytes:
//   - bytes 0–31: the AES-256-GCM key that encrypts boards on the device;
//   - bytes 32–63: the access token sent to the Worker.
// The Worker only stores SHA-256(access token) as SYNC_ACCESS_HASH, so neither
// Cloudflare nor the Worker can derive the encryption key.
//
// Blob format: [version 1][12-byte IV][AES-GCM(gzip(JSON record))]. The board
// ID is authenticated as additional data, so a blob cannot be moved to another ID.

import { boundedBytes } from '../share/boardShareCrypto.js'
import { BOARD_DOCUMENT_MAX_BYTES, validateBoardDocument } from '../board/persistence/schema.js'

export const SYNC_PBKDF2_ITERATIONS = 600000
export const SYNC_SALT = 'mathboard-board-sync-v1'
export const SYNC_MIN_PASSPHRASE_LENGTH = 12
export const SYNC_MAX_BLOB_BYTES = 4 * 1024 * 1024
const BLOB_VERSION = 1
const RECORD_FIELDS = ['id', 'kind', 'title', 'createdAt', 'updatedAt', 'archivedAt', 'trashedAt', 'deletedAt']

export class SyncCryptoError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SyncCryptoError'
    this.code = code
  }
}

export function toBase64url(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function fromBase64url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url')
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0))
}

const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')

export function normalizeSyncPassphrase(passphrase) {
  return typeof passphrase === 'string' ? passphrase.normalize('NFKC').trim() : ''
}

/** SHA-256 (hex) of the access token: the value for the SYNC_ACCESS_HASH secret. */
export async function syncAccessHash(token) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
}

/**
 * Derives the encryption key, access token and access code from a passphrase.
 * Slow on purpose (about a second); call once and keep the result.
 */
export async function deriveSyncKeys(passphrase, { iterations = SYNC_PBKDF2_ITERATIONS } = {}) {
  const normalized = normalizeSyncPassphrase(passphrase)
  if (normalized.length < SYNC_MIN_PASSPHRASE_LENGTH) {
    throw new SyncCryptoError('weak_passphrase', `Use a passphrase of at least ${SYNC_MIN_PASSPHRASE_LENGTH} characters.`)
  }
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalized), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(SYNC_SALT), iterations }, material, 512))
  const encryptionKey = toBase64url(bits.slice(0, 32))
  const accessToken = toBase64url(bits.slice(32, 64))
  return { encryptionKey, accessToken, accessHash: await syncAccessHash(accessToken) }
}

async function importKey(encodedKey, usage) {
  const bytes = fromBase64url(encodedKey)
  if (bytes.length !== 32) throw new Error('Invalid key size')
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [usage])
}

function compress(bytes) {
  return new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
}

function decompress(bytes) {
  return new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
}

/** The parts of a local board record that sync; revision and local-only fields stay behind. */
export function syncPayloadFromRecord(record) {
  const payload = { v: 1 }
  for (const field of RECORD_FIELDS) if (record[field] !== undefined && record[field] !== null) payload[field] = record[field]
  payload.document = record.document
  return payload
}

/** Stable text used to compare a local board with a downloaded one. */
export function syncFingerprint(record) {
  return JSON.stringify(syncPayloadFromRecord(record))
}

export async function encryptSyncRecord(record, encodedKey) {
  let raw
  try {
    validateBoardDocument(record.document)
    raw = new TextEncoder().encode(JSON.stringify(syncPayloadFromRecord(record)))
  } catch {
    throw new SyncCryptoError('invalid_board', 'This board could not be prepared for sync.')
  }
  if (raw.byteLength > BOARD_DOCUMENT_MAX_BYTES) throw new SyncCryptoError('too_large', 'This board is too large to sync.')
  let compressed
  try { compressed = await boundedBytes(compress(raw), SYNC_MAX_BLOB_BYTES) }
  catch { throw new SyncCryptoError('too_large', 'This board is too large to sync.') }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await importKey(encodedKey, 'encrypt')
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(record.id) }, key, compressed))
  const blob = new Uint8Array(1 + iv.byteLength + encrypted.byteLength)
  blob[0] = BLOB_VERSION
  blob.set(iv, 1)
  blob.set(encrypted, 1 + iv.byteLength)
  if (blob.byteLength > SYNC_MAX_BLOB_BYTES) throw new SyncCryptoError('too_large', 'This board is too large to sync.')
  return blob
}

export async function decryptSyncRecord(blob, boardId, encodedKey) {
  if (!(blob instanceof Uint8Array) || blob.length < 29 || blob[0] !== BLOB_VERSION) {
    throw new SyncCryptoError('invalid_blob', 'A synced board is damaged.')
  }
  let payload
  try {
    const key = await importKey(encodedKey, 'decrypt')
    const plain = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: blob.slice(1, 13), additionalData: new TextEncoder().encode(boardId) }, key, blob.slice(13)))
    const bytes = await boundedBytes(decompress(plain), BOARD_DOCUMENT_MAX_BYTES)
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new SyncCryptoError('wrong_key', 'A synced board could not be decrypted. Check that every device uses the same sync passphrase.')
  }
  if (payload?.v !== 1 || payload.id !== boardId) throw new SyncCryptoError('invalid_blob', 'A synced board is damaged.')
  const record = { id: boardId }
  for (const field of RECORD_FIELDS) if (typeof payload[field] === 'string') record[field] = payload[field]
  record.document = validateBoardDocument(payload.document)
  return record
}

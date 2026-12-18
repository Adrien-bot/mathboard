/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// End-to-end encryption for live viewing. Same model as Share links: a random
// AES-256-GCM key lives only in the link's #fragment. Each frame is
// [type:1][seq:4][iv:12][ciphertext]; the plaintext header is bound as
// additional authenticated data so the relay cannot reorder types or sequences.

import { SHARE_KEY_PATTERN, boundedBytes } from '../share/boardShareCrypto.js'

export const LIVE_FRAME_TYPES = Object.freeze({ PATCH: 1, VIEW: 2, SNAPSHOT: 3, STROKE: 4, LASER: 5 })
export const LIVE_FRAME_HEADER_BYTES = 5
export const LIVE_KEY_PATTERN = SHARE_KEY_PATTERN
export const LIVE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
export const LIVE_MAX_PLAINTEXT_BYTES = 8 * 1024 * 1024
const AAD_LABEL = new TextEncoder().encode('mathboard-live-v1')
const IV_BYTES = 12

export function toBase64url(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function fromBase64url(value) {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('Invalid base64url')
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0))
}

export function generateLiveKey() {
  return toBase64url(crypto.getRandomValues(new Uint8Array(32)))
}

const keyCache = new Map()
function importKey(encodedKey) {
  if (!keyCache.has(encodedKey)) {
    if (!LIVE_KEY_PATTERN.test(encodedKey || '')) throw new Error('Invalid live key')
    const bytes = fromBase64url(encodedKey)
    if (bytes.length !== 32) throw new Error('Invalid live key')
    keyCache.set(encodedKey, crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']))
  }
  return keyCache.get(encodedKey)
}

function frameHeader(type, seq) {
  const header = new Uint8Array(LIVE_FRAME_HEADER_BYTES)
  header[0] = type
  new DataView(header.buffer).setUint32(1, seq >>> 0)
  return header
}

function aad(header) {
  const out = new Uint8Array(AAD_LABEL.byteLength + header.byteLength)
  out.set(AAD_LABEL)
  out.set(header, AAD_LABEL.byteLength)
  return out
}

export function readLiveFrameHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < LIVE_FRAME_HEADER_BYTES) return null
  return { type: bytes[0], seq: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1) }
}

async function gzip(bytes) {
  return boundedBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')), LIVE_MAX_PLAINTEXT_BYTES)
}

async function gunzip(bytes) {
  return boundedBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')), LIVE_MAX_PLAINTEXT_BYTES)
}

/** Encrypt a JSON value into one live frame. */
export async function encryptLiveFrame(value, encodedKey, { type, seq }) {
  const header = frameHeader(type, seq)
  const plain = await gzip(new TextEncoder().encode(JSON.stringify(value)))
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const key = await importKey(encodedKey)
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(header) }, key, plain))
  const frame = new Uint8Array(header.byteLength + IV_BYTES + encrypted.byteLength)
  frame.set(header)
  frame.set(iv, header.byteLength)
  frame.set(encrypted, header.byteLength + IV_BYTES)
  return frame
}

/** Decrypt one live frame. Throws if it was altered or uses another key. */
export async function decryptLiveFrame(frame, encodedKey) {
  const header = readLiveFrameHeader(frame)
  if (!header || frame.byteLength < LIVE_FRAME_HEADER_BYTES + IV_BYTES + 16) throw new Error('Invalid live frame')
  const key = await importKey(encodedKey)
  const headerBytes = frame.slice(0, LIVE_FRAME_HEADER_BYTES)
  const iv = frame.slice(LIVE_FRAME_HEADER_BYTES, LIVE_FRAME_HEADER_BYTES + IV_BYTES)
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad(headerBytes) }, key, frame.slice(LIVE_FRAME_HEADER_BYTES + IV_BYTES)))
  const bytes = await gunzip(plain)
  return { ...header, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
}

/** `#live=<id>,<key>` in the viewer link. Returns null when the fragment has no live link. */
export function readLiveLinkFromLocation(location = globalThis.location) {
  const hash = location?.hash?.startsWith('#') ? location.hash.slice(1) : location?.hash
  if (!hash) return null
  const params = new URLSearchParams(hash)
  if (!params.has('live')) return null
  const [id, key, extra] = (params.get('live') || '').split(',')
  if (!LIVE_ID_PATTERN.test(id || '') || !LIVE_KEY_PATTERN.test(key || '') || extra !== undefined) {
    return { invalid: true }
  }
  return { id, key }
}

export function buildLiveViewerUrl({ id, key }, { origin, pathname = '/' }) {
  return `${origin}${pathname}#live=${id},${key}`
}

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/**
 * Semantic picture spec. The pixels travel inside the board document as a
 * data URL so boards, sync, live view and share links need no second store.
 * Pictures are shrunk before they reach the board (see preparePicture.js), so
 * these limits only guard against hand-edited or hostile documents.
 */

export const IMAGE_KEYS = ['src', 'width', 'height', 'locked']

/** Formats a picture is stored in once it is on the board. */
export const IMAGE_STORED_MIME_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp'])

export const IMAGE_LIMITS = Object.freeze({
  /** Longest side, in pixels, of a picture prepared for the board. */
  maxPreparedSide: 2000,
  /** Largest pixel size a stored picture may claim. */
  maxSide: 8192,
  /** Encoded length a prepared picture aims to stay under (about 1 MB of pixels). */
  targetSrcLength: 1_400_000,
  /** Hard cap on one stored data URL, in characters. */
  maxSrcLength: 3_000_000,
})

const SRC_PREFIX = /^data:image\/(png|jpeg|webp);base64,/
const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/

export function isStoredImageSrc(src) {
  if (typeof src !== 'string' || src.length > IMAGE_LIMITS.maxSrcLength) return false
  const prefix = SRC_PREFIX.exec(src)
  if (!prefix) return false
  const body = src.slice(prefix[0].length)
  return body.length > 0 && body.length % 4 === 0 && BASE64_BODY.test(body)
}

function validSide(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= IMAGE_LIMITS.maxSide
}

/** Throws an Error with a short reason when the node is not a valid picture. */
export function validateImageSpec(node) {
  if (!node || typeof node !== 'object') throw new Error('Picture must be an object.')
  if (typeof node.src !== 'string' || node.src.length > IMAGE_LIMITS.maxSrcLength) {
    throw new Error('Picture data is missing or too large.')
  }
  if (!isStoredImageSrc(node.src)) throw new Error('Picture data must be a PNG, JPEG or WebP data URL.')
  if (!validSide(node.width) || !validSide(node.height)) throw new Error('Picture size is invalid.')
  if (node.locked !== undefined && typeof node.locked !== 'boolean') throw new Error('Picture lock must be true or false.')
  return node
}

/** Semantic fields of a board picture object (transform is added by the caller). */
export function imageSemanticProps(object) {
  return {
    src: object.mathboardImageSrc,
    width: object.width,
    height: object.height,
    ...(object.mathboardLocked ? { locked: true } : {}),
  }
}

/**
 * Scale that shows a picture centred in the visible board area at a readable
 * size: it fills at most `fill` of the view and is never blown up past 1.5x.
 */
export function fitImageScale({ width, height }, { viewWidth, viewHeight }, { fill = 0.8, maxScale = 1.5 } = {}) {
  if (!(width > 0) || !(height > 0) || !(viewWidth > 0) || !(viewHeight > 0)) return 1
  return Math.min((viewWidth * fill) / width, (viewHeight * fill) / height, maxScale)
}

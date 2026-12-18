/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { IMAGE_LIMITS } from './imageSpec.js'

/**
 * Turns a dropped, pasted or picked file into a picture ready for the board:
 * decoded in the browser, turned upright (photo orientation), shrunk to at most
 * 2000 px on the longest side and re-encoded. Re-encoding also drops the photo
 * metadata (camera, location) that would otherwise travel with the board.
 */

export const PICTURE_FILE_LIMITS = Object.freeze({
  maxImageBytes: 25 * 1024 * 1024,
  maxPdfBytes: 50 * 1024 * 1024,
  /** Decoded pixel count above which a picture is refused before drawing it. */
  maxDecodedPixels: 80_000_000,
})

const IMAGE_TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/webp': 'webp' })
const IMAGE_EXTENSIONS = Object.freeze({ png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp' })

export class PictureImportError extends Error {
  constructor(message) {
    super(message)
    this.name = 'PictureImportError'
  }
}

function megabytes(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

/** 'image', 'pdf' or null, from the MIME type, else the file name. */
export function classifyPictureFile(file) {
  if (!file) return null
  const type = String(file.type || '').toLowerCase()
  if (IMAGE_TYPES[type]) return 'image'
  if (type === 'application/pdf') return 'pdf'
  if (type && type !== 'application/octet-stream') return null
  const extension = String(file.name || '').toLowerCase().split('.').pop()
  if (IMAGE_EXTENSIONS[extension]) return 'image'
  if (extension === 'pdf') return 'pdf'
  return null
}

/** Throws a PictureImportError with a message for the person when the file can't be used. */
export function assertPictureFile(file) {
  const kind = classifyPictureFile(file)
  if (!kind && /\.(mathboard|json)$/i.test(String(file?.name || ''))) {
    throw new PictureImportError('This is a board file. Open it with Import board in the Boards panel.')
  }
  if (!kind) {
    throw new PictureImportError('Only PNG, JPEG or WebP pictures and PDF files can be added to the board.')
  }
  const limit = kind === 'pdf' ? PICTURE_FILE_LIMITS.maxPdfBytes : PICTURE_FILE_LIMITS.maxImageBytes
  if (file.size > limit) {
    throw new PictureImportError(`This ${kind === 'pdf' ? 'PDF' : 'picture'} is too big (${megabytes(file.size)}). The limit is ${megabytes(limit)}.`)
  }
  if (!file.size) throw new PictureImportError('This file is empty.')
  return kind
}

/** Pixel size after shrinking so the longest side is at most maxSide (never enlarged). */
export function preparedSize(width, height, maxSide = IMAGE_LIMITS.maxPreparedSide) {
  const longest = Math.max(width, height)
  const scale = longest > maxSide ? maxSide / longest : 1
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** Steps tried, in order, until the encoded picture fits the target size. */
export const ENCODE_STEPS = Object.freeze([
  { maxSide: 2000, quality: 0.85 },
  { maxSide: 2000, quality: 0.72 },
  { maxSide: 1600, quality: 0.72 },
  { maxSide: 1280, quality: 0.7 },
  { maxSide: 1000, quality: 0.65 },
])

function createCanvas(width, height, doc = globalThis.document) {
  const canvas = doc.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function hasTransparency(context, width, height) {
  const { data } = context.getImageData(0, 0, width, height)
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) return true
  }
  return false
}

/**
 * Draw `source` (an ImageBitmap, image or canvas of sourceWidth x sourceHeight)
 * at board size and encode it. Opaque pictures become JPEG; pictures with
 * transparency stay PNG unless that is too big, then they are flattened on
 * white. With `preferSharp` (PDF pages: text and line drawings) the smaller of
 * PNG and JPEG is kept.
 *
 * @returns {{ src: string, width: number, height: number }}
 */
export function encodePictureForBoard(source, sourceWidth, sourceHeight, {
  mayBeTransparent = false,
  preferSharp = false,
  createCanvasImpl = createCanvas,
} = {}) {
  let keepAlpha = mayBeTransparent
  for (const step of ENCODE_STEPS) {
    const { width, height } = preparedSize(sourceWidth, sourceHeight, step.maxSide)
    const canvas = createCanvasImpl(width, height)
    const context = canvas.getContext('2d')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    if (keepAlpha) {
      context.drawImage(source, 0, 0, width, height)
      keepAlpha = hasTransparency(context, width, height)
    }
    if (!keepAlpha) {
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      context.drawImage(source, 0, 0, width, height)
    }
    const candidates = []
    if (keepAlpha || preferSharp) candidates.push(canvas.toDataURL('image/png'))
    if (!keepAlpha) candidates.push(canvas.toDataURL('image/jpeg', step.quality))
    const fitting = candidates
      .filter((src) => src.startsWith('data:image/') && src.length <= IMAGE_LIMITS.targetSrcLength)
      .sort((a, b) => a.length - b.length)
    if (fitting.length) return { src: fitting[0], width, height }
    // A transparent picture that is too big as PNG is flattened on white next.
    keepAlpha = false
  }
  throw new PictureImportError('This picture is too detailed to add to the board, even after shrinking it.')
}

async function decodeImageFile(file, { createImageBitmapImpl = globalThis.createImageBitmap } = {}) {
  if (typeof createImageBitmapImpl === 'function') {
    try {
      return await createImageBitmapImpl(file, { imageOrientation: 'from-image' })
    } catch {
      // Fall through to an <img> element, which some browsers decode more leniently.
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    await image.decode()
    return image
  } catch {
    throw new PictureImportError('This picture could not be read. It may be damaged or in a format the browser does not support.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Decode, shrink and encode a PNG, JPEG or WebP file for the board. */
export async function prepareImageFile(file, options = {}) {
  assertPictureFile(file)
  const decoded = await decodeImageFile(file, options)
  try {
    const width = decoded.width || decoded.naturalWidth
    const height = decoded.height || decoded.naturalHeight
    if (!width || !height) throw new PictureImportError('This picture could not be read.')
    if (width * height > PICTURE_FILE_LIMITS.maxDecodedPixels) {
      throw new PictureImportError(`This picture is too large (${width} x ${height} pixels).`)
    }
    const type = classifyPictureFile(file) === 'image' ? String(file.type || '').toLowerCase() : ''
    return encodePictureForBoard(decoded, width, height, {
      mayBeTransparent: type !== 'image/jpeg' && type !== 'image/jpg',
    })
  } finally {
    decoded.close?.()
  }
}

/** The first file in a FileList / array that could become a picture, else the first file. */
export function pickPictureFile(files) {
  const list = Array.from(files || [])
  return list.find((file) => classifyPictureFile(file)) || list[0] || null
}

/** Files carried by a paste or drop event (clipboard screenshots arrive as items). */
export function filesFromDataTransfer(dataTransfer) {
  if (!dataTransfer) return []
  const files = Array.from(dataTransfer.files || [])
  if (files.length) return files
  return Array.from(dataTransfer.items || [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(Boolean)
}

export function dataTransferHasFiles(dataTransfer) {
  return Array.from(dataTransfer?.types || []).includes('Files')
}

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { IMAGE_LIMITS } from './imageSpec.js'
import { PictureImportError, assertPictureFile, encodePictureForBoard } from './preparePicture.js'

/**
 * PDF pages are rendered in the browser with pdf.js (Apache-2.0), loaded only
 * when a PDF is opened. Nothing is uploaded. PDF JavaScript, forms scripting
 * and eval are off; only the page drawing is used.
 */

let pdfjsPromise = null

function assetBase() {
  const base = import.meta.env?.BASE_URL || '/'
  return new URL(`${base}pdfjs/`, globalThis.location?.href || 'http://localhost/').href
}

export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default
      return pdfjs
    }).catch((error) => {
      pdfjsPromise = null
      throw error
    })
  }
  return pdfjsPromise
}

/** Open a PDF file. Resolves to a pdf.js document; call `destroy()` when done. */
export async function openPdfFile(file) {
  assertPictureFile(file)
  let pdfjs
  try {
    pdfjs = await loadPdfjs()
  } catch {
    throw new PictureImportError('The PDF reader could not be loaded. Check the connection and try again.')
  }
  const data = new Uint8Array(await file.arrayBuffer())
  const base = assetBase()
  const task = pdfjs.getDocument({
    data,
    wasmUrl: `${base}wasm/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    isEvalSupported: false,
    enableXfa: false,
    stopAtErrors: false,
  })
  try {
    return await task.promise
  } catch (error) {
    if (error?.name === 'PasswordException') {
      throw new PictureImportError('This PDF is password-protected. Save an unprotected copy and try again.')
    }
    throw new PictureImportError('This PDF could not be read. It may be damaged.')
  }
}

/** Render one page (1-based) to a canvas whose longest side is maxSide pixels. */
export async function renderPdfPage(pdf, pageNumber, { maxSide = IMAGE_LIMITS.maxPreparedSide, doc = globalThis.document } = {}) {
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
    throw new PictureImportError(`This PDF has no page ${pageNumber}.`)
  }
  const page = await pdf.getPage(pageNumber)
  try {
    const base = page.getViewport({ scale: 1 })
    const scale = Math.min(maxSide / Math.max(base.width, base.height), 8)
    const viewport = page.getViewport({ scale })
    const canvas = doc.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' }).promise
    return canvas
  } finally {
    page.cleanup()
  }
}

/** A small JPEG of a page for the page picker. */
export async function renderPdfThumbnail(pdf, pageNumber) {
  const canvas = await renderPdfPage(pdf, pageNumber, { maxSide: 220 })
  return canvas.toDataURL('image/jpeg', 0.75)
}

/** Render a page at board size and encode it. */
export async function preparePdfPage(pdf, pageNumber) {
  let canvas
  try {
    canvas = await renderPdfPage(pdf, pageNumber)
  } catch (error) {
    if (error instanceof PictureImportError) throw error
    throw new PictureImportError(`Page ${pageNumber} of this PDF could not be drawn.`)
  }
  return encodePictureForBoard(canvas, canvas.width, canvas.height, { preferSharp: true })
}

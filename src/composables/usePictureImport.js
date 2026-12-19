/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { markRaw, ref } from 'vue'
import { PictureImportError, assertPictureFile, pickPictureFile, prepareImageFile } from '../images/preparePicture.js'

/**
 * Paste, drop and file-picker entry points for pictures and PDF pages. Every
 * path ends in BoardCanvas.insertImage(), so each picture is one Undo step.
 * Failures become a message for the person (boardError), never a silent no-op.
 */
export function usePictureImport({ boardCanvasRef, boardError, selectedTool, canImport = () => true }) {
  const pictureBusy = ref('')
  const pdfPicker = ref(null)
  let openPdf = null

  const fail = (error) => {
    boardError.value = error instanceof PictureImportError
      ? error.message
      : 'This file could not be added to the board.'
    if (!(error instanceof PictureImportError)) console.error('Picture import failed', error)
  }

  const closePdf = () => {
    pdfPicker.value = null
    const pdf = openPdf
    openPdf = null
    pdf?.destroy?.().catch?.(() => {})
  }

  const insert = async (picture) => {
    const result = await boardCanvasRef.value?.insertImage(picture)
    if (!result?.ok) throw new PictureImportError(result?.message || 'The picture could not be added.')
    // The new picture is selected: show its handles and lock button.
    if (selectedTool.value !== 'select') selectedTool.value = 'select'
  }

  const insertPdfPage = async (pageNumber) => {
    const pdf = openPdf
    if (!pdf) return
    pdfPicker.value = null
    pictureBusy.value = `Adding page ${pageNumber}…`
    try {
      const { preparePdfPage } = await import('../images/pdfPages.js')
      await insert(await preparePdfPage(pdf, pageNumber))
    } catch (error) {
      fail(error)
    } finally {
      pictureBusy.value = ''
      closePdf()
    }
  }

  const importFile = async (file) => {
    if (!file || pictureBusy.value || pdfPicker.value || !canImport()) return false
    boardError.value = null
    let kind
    try {
      kind = assertPictureFile(file)
    } catch (error) {
      fail(error)
      return false
    }
    pictureBusy.value = kind === 'pdf' ? 'Opening PDF…' : 'Preparing picture…'
    try {
      if (kind === 'image') {
        await insert(await prepareImageFile(file))
        return true
      }
      const pages = await import('../images/pdfPages.js')
      openPdf = markRaw(await pages.openPdfFile(file))
      if (openPdf.numPages === 1) {
        pictureBusy.value = ''
        await insertPdfPage(1)
        return true
      }
      const pdf = openPdf
      pdfPicker.value = markRaw({
        pageCount: pdf.numPages,
        fileName: file.name || 'This PDF',
        renderThumbnail: (page) => pages.renderPdfThumbnail(pdf, page),
      })
      return true
    } catch (error) {
      fail(error)
      closePdf()
      return false
    } finally {
      pictureBusy.value = ''
    }
  }

  const importFiles = (files) => {
    const list = Array.from(files || [])
    if (!list.length) return Promise.resolve(false)
    return importFile(pickPictureFile(list))
  }

  return { pictureBusy, pdfPicker, importFile, importFiles, insertPdfPage, cancelPdfPicker: closePdf }
}

/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/**
 * Builds a small, valid PDF in memory: each page is a full-page colour block
 * with a thick black frame, so tests can tell pages apart by their pixels.
 */
export function buildTestPdf(colors = [[1, 0, 0], [0, 0.6, 0], [0, 0, 1]], { width = 300, height = 400 } = {}) {
  const objects = []
  const pageIds = colors.map((_, index) => 3 + index * 2)
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${colors.length} >>`
  colors.forEach(([r, g, b], index) => {
    const pageId = pageIds[index]
    const content = `${r} ${g} ${b} rg 20 20 ${width - 40} ${height - 40} re f 0 0 0 RG 8 w 20 20 ${width - 40} ${height - 40} re S`
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${pageId + 1} 0 R /Resources << >> >>`
    objects[pageId + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })
  let body = '%PDF-1.4\n'
  const offsets = []
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = body.length
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id += 1) body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

/**
 * Paste or drop a picture drawn in the page (no files on disk). `how` is
 * 'paste' (a clipboard screenshot) or 'drop' (a file dragged onto the board).
 */
export async function sendPictureToBoard(page, { how, width = 800, height = 600, type = 'image/png', name = 'sheet.png', transparent = false }) {
  await page.evaluate(async ({ how, width, height, type, name, transparent }) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!transparent) {
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
    }
    context.fillStyle = '#d33'
    context.fillRect(width * 0.1, height * 0.1, width * 0.3, height * 0.3)
    context.fillStyle = '#33d'
    context.fillRect(width * 0.6, height * 0.5, width * 0.3, height * 0.4)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9))
    const file = new File([blob], name, { type })
    const transfer = new DataTransfer()
    transfer.items.add(file)
    if (how === 'paste') {
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
      return
    }
    const target = document.querySelector('canvas.upper-canvas')
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }))
    }
  }, { how, width, height, type, name, transparent })
}

/** Drop arbitrary bytes as a file onto the board. */
export async function dropFileOnBoard(page, { name, type, size = 16, bytes = null }) {
  await page.evaluate(({ name, type, size, bytes }) => {
    const data = bytes ? new Uint8Array(bytes) : new Uint8Array(size)
    const transfer = new DataTransfer()
    transfer.items.add(new File([data], name, { type }))
    const target = document.querySelector('canvas.upper-canvas')
    for (const eventType of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(eventType, { dataTransfer: transfer, bubbles: true, cancelable: true }))
    }
  }, { name, type, size, bytes })
}

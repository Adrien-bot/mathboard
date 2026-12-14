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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

/**
 * Renders scene strokes as black ink on white, independent of the board theme,
 * at the scale the recognizers were measured with: about 120 px of ink height.
 */
export const RASTER_DEFAULTS = Object.freeze({
  inkHeight: 120,
  maxWidth: 1600,
  lineWidth: 3,
  margin: 20,
})

export function planRaster(bounds, options = {}) {
  const { inkHeight, maxWidth, margin } = { ...RASTER_DEFAULTS, ...options }
  const width = Math.max(bounds.width, 1)
  const height = Math.max(bounds.height, 1)
  const scale = Math.min(inkHeight / height, maxWidth / width)
  return {
    scale,
    width: Math.ceil(width * scale) + margin * 2,
    height: Math.ceil(height * scale) + margin * 2,
    offsetX: margin - bounds.left * scale,
    offsetY: margin - bounds.top * scale,
  }
}

/** A drawing surface for the current context: OffscreenCanvas when available (also in workers). */
export function createRasterCanvas(width, height) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/**
 * Draws onto a 2D context created by `createCanvas(width, height)`.
 * Returns grayscale pixels: one byte per pixel, 0 = ink, 255 = paper.
 */
export function rasterizeStrokes(strokes, bounds, createCanvas = createRasterCanvas, options = {}) {
  const { lineWidth } = { ...RASTER_DEFAULTS, ...options }
  const plan = planRaster(bounds, options)
  const canvas = createCanvas(plan.width, plan.height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, plan.width, plan.height)
  context.strokeStyle = '#000000'
  context.fillStyle = '#000000'
  context.lineWidth = lineWidth
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const points of strokes) {
    const mapped = points.map(({ x, y }) => [x * plan.scale + plan.offsetX, y * plan.scale + plan.offsetY])
    if (mapped.length === 1) {
      context.beginPath()
      context.arc(mapped[0][0], mapped[0][1], lineWidth / 2, 0, Math.PI * 2)
      context.fill()
      continue
    }
    context.beginPath()
    context.moveTo(...mapped[0])
    for (const point of mapped.slice(1)) context.lineTo(...point)
    context.stroke()
  }
  const rgba = context.getImageData(0, 0, plan.width, plan.height).data
  const gray = new Uint8ClampedArray(plan.width * plan.height)
  for (let index = 0; index < gray.length; index += 1) gray[index] = rgba[index * 4]
  return { width: plan.width, height: plan.height, data: gray }
}

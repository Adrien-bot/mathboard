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
 * Texo input preparation, ported from Texo-web (AGPL-3.0, github.com/alephpi/Texo-web):
 * grayscale → crop to ink → fit into 384×384 on white → normalise.
 */

export const TEXO_INPUT_SIZE = 384
const MEAN = 0.7931
const STD = 0.1738
const INK_THRESHOLD = 200

export function cropToInk({ width, height, data }) {
  let min = 255, max = 0
  for (const value of data) { if (value < min) min = value; if (value > max) max = value }
  if (max === min) return { width, height, data }
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const normalized = ((data[y * width + x] - min) / (max - min)) * 255
      if (normalized < INK_THRESHOLD) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < left || bottom < top) return { width, height, data }
  const cropWidth = right - left + 1
  const cropHeight = bottom - top + 1
  const cropped = new Uint8ClampedArray(cropWidth * cropHeight)
  for (let y = 0; y < cropHeight; y += 1) {
    cropped.set(data.subarray((top + y) * width + left, (top + y) * width + left + cropWidth), y * cropWidth)
  }
  return { width: cropWidth, height: cropHeight, data: cropped }
}

/** Bilinear resize of a one-channel image. */
export function resizeGray({ width, height, data }, targetWidth, targetHeight) {
  const out = new Uint8ClampedArray(targetWidth * targetHeight)
  const scaleX = width / targetWidth
  const scaleY = height / targetHeight
  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5))
    const y0 = Math.floor(sourceY), y1 = Math.min(height - 1, y0 + 1), fy = sourceY - y0
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5))
      const x0 = Math.floor(sourceX), x1 = Math.min(width - 1, x0 + 1), fx = sourceX - x0
      const top = data[y0 * width + x0] * (1 - fx) + data[y0 * width + x1] * fx
      const bottom = data[y1 * width + x0] * (1 - fx) + data[y1 * width + x1] * fx
      out[y * targetWidth + x] = top * (1 - fy) + bottom * fy
    }
  }
  return { width: targetWidth, height: targetHeight, data: out }
}

/** Returns a Float32Array of TEXO_INPUT_SIZE² values, ready for a [1, 1, 384, 384] tensor. */
export function prepareTexoInput(image) {
  const size = TEXO_INPUT_SIZE
  const cropped = cropToInk(image)
  const scale = Math.min(size / cropped.width, size / cropped.height)
  const width = Math.max(1, Math.round(cropped.width * scale))
  const height = Math.max(1, Math.round(cropped.height * scale))
  const resized = resizeGray(cropped, width, height)
  const canvas = new Uint8ClampedArray(size * size).fill(255)
  const padX = Math.floor((size - width) / 2)
  const padY = Math.floor((size - height) / 2)
  for (let y = 0; y < height; y += 1) {
    canvas.set(resized.data.subarray(y * width, (y + 1) * width), (y + padY) * size + padX)
  }
  const input = new Float32Array(size * size)
  for (let index = 0; index < input.length; index += 1) input[index] = (canvas[index] / 255 - MEAN) / STD
  return input
}

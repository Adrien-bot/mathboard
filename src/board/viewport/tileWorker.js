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
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/


/**
 * Worker that paints board tiles off the main thread.
 *
 * It keeps the display list of every object it was sent (see displayList.js)
 * and, for each render request, replays the lists of the objects covering a
 * tile into an OffscreenCanvas, then sends the pixels back as an ImageBitmap.
 *
 * Messages in:  { type: 'upsert', items: [[id, list], ...] }
 *               { type: 'remove', ids: [...] }
 *               { type: 'render', key, version, scale, i, j, size, smoothing, ids: [...] }
 * Messages out: { type: 'tile', key, version, bitmap } (bitmap transferred)
 *               { type: 'error', key, version, message }
 */

import { replay } from './displayList.js'

const lists = new Map()
let surface = null

function paint({ scale, i, j, size, smoothing, ids }) {
  if (!surface || surface.width !== size || surface.height !== size) surface = new OffscreenCanvas(size, size)
  const ctx = surface.getContext('2d')
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, size, size)
  ctx.imageSmoothingEnabled = smoothing !== false
  ctx.setTransform(scale, 0, 0, scale, -i * size, -j * size)
  for (const id of ids) {
    const list = lists.get(id)
    if (!list) continue
    ctx.save()
    try { replay(ctx, list) } finally { ctx.restore() }
  }
  return surface.transferToImageBitmap()
}

self.onmessage = ({ data }) => {
  if (data.type === 'upsert') {
    for (const [id, list] of data.items) lists.set(id, list)
  } else if (data.type === 'remove') {
    for (const id of data.ids) lists.delete(id)
  } else if (data.type === 'render') {
    try {
      const bitmap = paint(data)
      self.postMessage({ type: 'tile', key: data.key, version: data.version, bitmap }, [bitmap])
    } catch (error) {
      self.postMessage({ type: 'error', key: data.key, version: data.version, message: String(error?.message || error) })
    }
  }
}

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
 * Lighter pen strokes. A pen sends a point every frame, many of them on a
 * nearly straight line; every point costs drawing time on each redraw and
 * bytes in every save, share link and sync. When a stroke ends, points that
 * move the line by less than a fraction of a screen pixel are dropped
 * (Ramer-Douglas-Peucker) and coordinates are rounded to 1/100 unit.
 */

/** How far (screen pixels) a dropped point may sit from the kept line. */
export const STROKE_SIMPLIFY_TOLERANCE_PX = 0.35
export const STROKE_COORD_DECIMALS = 2

function segmentDistanceSq(p, a, b) {
  let x = a.x, y = a.y
  let dx = b.x - x, dy = b.y - y
  if (dx !== 0 || dy !== 0) {
    const t = ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy)
    if (t > 1) { x = b.x; y = b.y } else if (t > 0) { x += dx * t; y += dy * t }
  }
  dx = p.x - x; dy = p.y - y
  return dx * dx + dy * dy
}

/**
 * Ramer-Douglas-Peucker on {x, y} points; keeps the first and last point and
 * returns the original objects (in order). Iterative, so long strokes cannot
 * overflow the stack.
 */
export function simplifyStrokePoints(points, tolerance) {
  if (!Array.isArray(points) || points.length <= 2 || !(tolerance > 0)) return points
  const last = points.length - 1
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[last] = 1
  const tolSq = tolerance * tolerance
  const stack = [0, last]
  while (stack.length) {
    const end = stack.pop()
    const start = stack.pop()
    let maxSq = 0, index = -1
    for (let i = start + 1; i < end; i++) {
      const d = segmentDistanceSq(points[i], points[start], points[end])
      if (d > maxSq) { maxSq = d; index = i }
    }
    if (index >= 0 && maxSq > tolSq) {
      keep[index] = 1
      stack.push(start, index, index, end)
    }
  }
  const out = []
  for (let i = 0; i <= last; i++) if (keep[i]) out.push(points[i])
  return out
}

/** Rounds the numbers of SVG path commands ([['M', x, y], ['Q', ...]]). */
export function roundPathData(pathData, decimals = STROKE_COORD_DECIMALS) {
  if (!Array.isArray(pathData)) return pathData
  const f = 10 ** decimals
  return pathData.map((command) => Array.isArray(command)
    ? command.map((v) => (typeof v === 'number' ? Math.round(v * f) / f : v))
    : command)
}

/**
 * Makes a Fabric PencilBrush produce lighter paths. The tolerance follows the
 * zoom so a stroke is simplified by the same amount on screen at any zoom.
 */
export function installStrokeSimplification(brush, {
  tolerancePx = STROKE_SIMPLIFY_TOLERANCE_PX,
  decimals = STROKE_COORD_DECIMALS,
} = {}) {
  if (!brush || typeof brush.convertPointsToSVGPath !== 'function') return brush
  const convert = brush.convertPointsToSVGPath.bind(brush)
  brush.convertPointsToSVGPath = (points) => {
    const zoom = brush.canvas?.getZoom?.() || 1
    return roundPathData(convert(simplifyStrokePoints(points, tolerancePx / zoom)), decimals)
  }
  return brush
}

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

import { util } from 'fabric'
import { BOARD_OBJECT_KINDS } from '../board/BoardObjectPolicy.js'

/**
 * Pen strokes as plain point lists in scene coordinates.
 * Fabric keeps pen paths as quadratic curves without timing; the stroke order
 * is the canvas z-order, which is the order they were drawn in.
 */

const CURVE_STEPS = 6

function pushCurve(points, from, controls, to, steps) {
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps
    const u = 1 - t
    if (controls.length === 1) {
      const [c] = controls
      points.push({ x: u * u * from.x + 2 * u * t * c.x + t * t * to.x, y: u * u * from.y + 2 * u * t * c.y + t * t * to.y })
    } else {
      const [c1, c2] = controls
      points.push({
        x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
        y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y,
      })
    }
  }
}

/** Samples absolute Fabric path commands (M, L, H, V, Q, C, Z) into sub-paths of points. */
export function samplePathCommands(commands, { curveSteps = CURVE_STEPS } = {}) {
  const strokes = []
  let current = null
  let cursor = { x: 0, y: 0 }
  let start = cursor
  for (const command of commands ?? []) {
    const [op, ...args] = command
    switch (op) {
      case 'M':
        current = [{ x: args[0], y: args[1] }]
        strokes.push(current)
        cursor = start = current[0]
        break
      case 'L':
      case 'H':
      case 'V': {
        const to = op === 'L' ? { x: args[0], y: args[1] } : op === 'H' ? { x: args[0], y: cursor.y } : { x: cursor.x, y: args[0] }
        if (!current) { current = [cursor]; strokes.push(current) }
        current.push(to)
        cursor = to
        break
      }
      case 'Q': {
        const to = { x: args[2], y: args[3] }
        if (!current) { current = [cursor]; strokes.push(current) }
        pushCurve(current, cursor, [{ x: args[0], y: args[1] }], to, curveSteps)
        cursor = to
        break
      }
      case 'C': {
        const to = { x: args[4], y: args[5] }
        if (!current) { current = [cursor]; strokes.push(current) }
        pushCurve(current, cursor, [{ x: args[0], y: args[1] }, { x: args[2], y: args[3] }], to, curveSteps)
        cursor = to
        break
      }
      case 'Z':
      case 'z':
        if (current) current.push(start)
        cursor = start
        break
      default:
        break
    }
  }
  return strokes.filter((points) => points.length > 0)
}

/** Scene-space strokes of one Fabric Path, honouring its transform and path offset. */
export function pathToSceneStrokes(path) {
  const matrix = path.calcTransformMatrix()
  const offset = path.pathOffset ?? { x: 0, y: 0 }
  return samplePathCommands(path.path).map((points) => points.map((point) => {
    const scene = util.transformPoint({ x: point.x - offset.x, y: point.y - offset.y }, matrix)
    return { x: scene.x, y: scene.y }
  }))
}

function overlapRatio(bounds, region) {
  const width = Math.max(bounds.width, 1)
  const height = Math.max(bounds.height, 1)
  const left = Math.max(bounds.left, region.left)
  const top = Math.max(bounds.top, region.top)
  const right = Math.min(bounds.left + width, region.left + region.width)
  const bottom = Math.min(bounds.top + height, region.top + region.height)
  if (right <= left || bottom <= top) return 0
  return ((right - left) * (bottom - top)) / (width * height)
}

/**
 * Top-level pen strokes at least `minOverlap` inside `region` (scene coordinates).
 * Text, formulas, shapes, plots and groups are never collected.
 */
export function collectInkStrokes(objects, region, boardObjectPolicy, { minOverlap = 0.5 } = {}) {
  if (!region || !(region.width > 0) || !(region.height > 0)) return []
  return objects.filter((object) => boardObjectPolicy.kindOf(object) === BOARD_OBJECT_KINDS.PATH
    && object.visible !== false
    && overlapRatio(object.getBoundingRect(), region) >= minOverlap)
}

export function strokesBounds(strokes) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const points of strokes) {
    for (const { x, y } of points) {
      left = Math.min(left, x); top = Math.min(top, y)
      right = Math.max(right, x); bottom = Math.max(bottom, y)
    }
  }
  if (!Number.isFinite(left)) return null
  return { left, top, width: right - left, height: bottom - top }
}

/**
 * Texify input for some pen paths: their strokes in drawing order and the
 * box around them, or null when the paths hold no ink.
 * @returns {import('./TexifyService.js').TexifyInput|null}
 */
export function captureInk(paths) {
  const strokes = paths.flatMap((path) => pathToSceneStrokes(path))
  const bounds = strokesBounds(strokes)
  return bounds ? { strokes, bounds } : null
}

export function padBox({ left, top, width, height }, pad) {
  return { left: left - pad, top: top - pad, width: width + pad * 2, height: height + pad * 2 }
}

export const sameBox = (a, b) => Boolean(a && b)
  && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

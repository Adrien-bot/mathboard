/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Student pen strokes. A student sends a finished stroke as scene-space points
// turned into a smoothed path; the tutor validates it strictly and adds it to
// the board as an ordinary, undoable pen stroke. Only the pen and the palette
// colours are allowed.

import { COLOR_PRESETS } from '../config/colors.js'

export const STUDENT_STROKE_WIDTH = 2
export const STUDENT_STROKE_MAX_SEGMENTS = 2000
const MAX_COORDINATE = 1e7
const STROKE_ID_PATTERN = /^[A-Za-z0-9_-]{8,32}$/
const ALLOWED_COLORS = new Set(COLOR_PRESETS.map(preset => preset.value).filter(Boolean))

export const STUDENT_COLOR_PRESETS = COLOR_PRESETS

/** Smooth screen-sampled scene points into a path like Fabric's PencilBrush does. */
export function pointsToPath(points) {
  const kept = []
  for (const point of points) {
    const last = kept[kept.length - 1]
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 0.5) kept.push({ x: point.x, y: point.y })
  }
  if (!kept.length) return null
  const round = value => Math.round(value * 100) / 100
  if (kept.length === 1) {
    const { x, y } = kept[0]
    return [['M', round(x), round(y)], ['L', round(x + 0.01), round(y + 0.01)]]
  }
  const path = [['M', round(kept[0].x), round(kept[0].y)]]
  for (let index = 1; index < kept.length - 1; index += 1) {
    const point = kept[index]
    const next = kept[index + 1]
    path.push(['Q', round(point.x), round(point.y), round((point.x + next.x) / 2), round((point.y + next.y) / 2)])
  }
  const end = kept[kept.length - 1]
  path.push(['L', round(end.x), round(end.y)])
  return path.slice(0, STUDENT_STROKE_MAX_SEGMENTS)
}

/** The payload a student sends for one finished stroke. */
export function buildStudentStroke({ id, points, color = null }) {
  const path = pointsToPath(points)
  if (!path) return null
  return { id, path, color: ALLOWED_COLORS.has(color) ? color : null }
}

/**
 * Validate a stroke received from a student and turn it into a BoardController
 * create spec. Returns null for anything that is not a plain pen stroke.
 */
export function studentStrokeToSpec(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const keys = Object.keys(value)
  if (keys.some(key => !['id', 'path', 'color'].includes(key))) return null
  if (!STROKE_ID_PATTERN.test(value.id || '')) return null
  if (value.color !== null && !ALLOWED_COLORS.has(value.color)) return null
  const { path } = value
  if (!Array.isArray(path) || path.length < 2 || path.length > STUDENT_STROKE_MAX_SEGMENTS) return null
  const arity = { M: 2, L: 2, Q: 4 }
  for (const [index, segment] of path.entries()) {
    if (!Array.isArray(segment)) return null
    const command = segment[0]
    if (arity[command] === undefined || (index === 0) !== (command === 'M')) return null
    if (segment.length !== arity[command] + 1) return null
    for (let i = 1; i < segment.length; i += 1) {
      if (typeof segment[i] !== 'number' || !Number.isFinite(segment[i]) || Math.abs(segment[i]) > MAX_COORDINATE) return null
    }
  }
  return {
    spec: {
      type: 'path',
      path: path.map(segment => segment.slice()),
      fill: null,
      stroke: value.color || '#000000',
      strokeWidth: STUDENT_STROKE_WIDTH,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      mathboardInkMode: value.color ? 'fixed' : 'auto',
    },
    id: value.id,
  }
}

export function newStrokeId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

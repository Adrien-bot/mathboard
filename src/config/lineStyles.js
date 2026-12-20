/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/**
 * Line style picked under the colour selector: a dash pattern and a
 * thickness. It applies to new pen strokes and shapes, and to the current
 * selection when changed. Dash lengths scale with the stroke width so a
 * dashed bold line looks like a dashed fine line, only thicker.
 */
export const LINE_DASHES = Object.freeze([
  Object.freeze({ id: 'solid', label: 'Solid' }),
  Object.freeze({ id: 'dashed', label: 'Dashed' }),
  Object.freeze({ id: 'dotted', label: 'Dotted' }),
])

export const LINE_WIDTHS = Object.freeze([
  Object.freeze({ id: 'fine', label: 'Fine', factor: 1 }),
  Object.freeze({ id: 'medium', label: 'Medium', factor: 2 }),
  Object.freeze({ id: 'bold', label: 'Bold', factor: 3.5 }),
])

export const DEFAULT_LINE_STYLE = Object.freeze({ dash: 'solid', width: 'fine' })

/**
 * The eraser has its own size (one of the LINE_WIDTHS ids), kept apart from
 * the pen thickness: a big eraser never makes the next stroke bold.
 */
export const DEFAULT_ERASER_WIDTH = 'fine'

export function normalizeEraserWidth(widthId) {
  return LINE_WIDTHS.some((entry) => entry.id === widthId) ? widthId : DEFAULT_ERASER_WIDTH
}

/** How much bigger than the base eraser a size is (1, 2 or 3.5). */
export function eraserScaleFor(widthId) {
  return (LINE_WIDTHS.find((entry) => entry.id === widthId) ?? LINE_WIDTHS[0]).factor
}

/** Pen strokes and outlines start at 2 px; straight lines at 3 px. */
export const BASE_STROKE_WIDTH = 2
export const BASE_LINE_WIDTH = 3

const DASH_IDS = new Set(LINE_DASHES.map((entry) => entry.id))
const WIDTH_IDS = new Set(LINE_WIDTHS.map((entry) => entry.id))

export function normalizeLineStyle(style) {
  return {
    dash: DASH_IDS.has(style?.dash) ? style.dash : DEFAULT_LINE_STYLE.dash,
    width: WIDTH_IDS.has(style?.width) ? style.width : DEFAULT_LINE_STYLE.width,
  }
}

export function lineWidthFor(widthId, base = BASE_STROKE_WIDTH) {
  const preset = LINE_WIDTHS.find((entry) => entry.id === widthId) ?? LINE_WIDTHS[0]
  return Math.round(base * preset.factor * 10) / 10
}

/** Dash array for a pattern at a given stroke width (null = solid). */
export function dashArrayFor(dashId, strokeWidth) {
  const w = Math.max(Number(strokeWidth) || BASE_STROKE_WIDTH, 0.5)
  if (dashId === 'dashed') return [4 * w, 4 * w]
  // Zero-length dashes with round caps draw as dots.
  if (dashId === 'dotted') return [0, 3 * w]
  return null
}

/** Which pattern an existing object's dash array looks like. */
export function dashIdOf(dashArray) {
  if (!Array.isArray(dashArray) || dashArray.length === 0) return 'solid'
  return dashArray[0] === 0 ? 'dotted' : 'dashed'
}

/** Fabric props for a new object drawn with this style. */
export function strokeStyleProps(style, base = BASE_STROKE_WIDTH) {
  const { dash, width } = normalizeLineStyle(style)
  const strokeWidth = lineWidthFor(width, base)
  const props = { strokeWidth, strokeDashArray: dashArrayFor(dash, strokeWidth) }
  if (dash === 'dotted') props.strokeLineCap = 'round'
  return props
}

/**
 * Props that restyle an existing object. `change` holds only what the user
 * just picked ({ dash } or { width }); the other half of the object's look is
 * kept, so picking Bold on a dotted stroke keeps it dotted.
 */
export function restyleProps(object, change, base = BASE_STROKE_WIDTH) {
  const dash = change?.dash && DASH_IDS.has(change.dash) ? change.dash : dashIdOf(object.strokeDashArray)
  const strokeWidth = change?.width && WIDTH_IDS.has(change.width)
    ? lineWidthFor(change.width, base)
    : (Number(object.strokeWidth) || base)
  const props = { strokeWidth, strokeDashArray: dashArrayFor(dash, strokeWidth) }
  if (dash === 'dotted') props.strokeLineCap = 'round'
  return props
}

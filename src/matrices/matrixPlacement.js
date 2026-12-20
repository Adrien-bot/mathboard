/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/**
 * Placing a matrix with the Matrix tool. A click inserts the default 2x2
 * matrix; a drag sizes it: the rows and columns follow the dragged area, and
 * the preview is drawn at the exact size of the matrix that will be created,
 * so what you draw is what you get.
 */

import { computeMatrixLayout } from './matrixLayout.js'
import { createMatrixSpec, DEFAULT_MATRIX, MATRIX_LIMITS } from './matrixSpec.js'

/** Screen pixels a press must move before it counts as a drag. */
export const MATRIX_DRAG_THRESHOLD_PX = 6

/** Size of an empty matrix, in scene units. */
export function emptyMatrixSize({ rows, cols, border = DEFAULT_MATRIX.border, fontSize = DEFAULT_MATRIX.fontSize }) {
  const layout = computeMatrixLayout({ rows, cols, border, fontSize }, null)
  return { width: layout.width, height: layout.height, layout }
}

/** Largest count (1..max) whose size stays within `extent` plus half a step, so the grid snaps to the nearest count. */
function fitCount(extent, max, sizeFor) {
  let count = 1
  while (count < max) {
    const next = sizeFor(count + 1)
    const step = next - sizeFor(count)
    if (next > extent + step / 2) break
    count += 1
  }
  return count
}

/**
 * Rows and columns of the empty matrix that best fills a dragged area
 * (scene units), with its exact size.
 */
export function matrixGridForArea(width, height, { border = DEFAULT_MATRIX.border, fontSize = DEFAULT_MATRIX.fontSize } = {}) {
  const sizeOf = (rows, cols) => emptyMatrixSize({ rows, cols, border, fontSize })
  const cols = fitCount(Math.abs(width), MATRIX_LIMITS.maxCols, (c) => sizeOf(1, c).width)
  const rows = fitCount(Math.abs(height), MATRIX_LIMITS.maxRows, (r) => sizeOf(r, 1).height)
  const { width: w, height: h, layout } = sizeOf(rows, cols)
  return { rows, cols, width: w, height: h, layout }
}

/**
 * Where the matrix goes for a drag from `origin` to `point` (scene units):
 * the matrix grows from the press point toward the pointer, in any direction.
 */
export function matrixPlacementForDrag(origin, point, options) {
  const dx = point.x - origin.x
  const dy = point.y - origin.y
  const grid = matrixGridForArea(dx, dy, options)
  return {
    ...grid,
    left: dx < 0 ? origin.x - grid.width : origin.x,
    top: dy < 0 ? origin.y - grid.height : origin.y,
  }
}

/**
 * One press of the Matrix tool on the empty board. Follows the pointer on the
 * canvas, draws the preview on Fabric's top layer and resolves on release with
 * `{ left, top, spec }`, or null when the gesture was cancelled.
 */
export class MatrixPlacementGesture {
  constructor({ canvas, origin, clientX = 0, clientY = 0, options = {} }) {
    this.canvas = canvas
    this.origin = origin
    this.start = { x: clientX, y: clientY }
    this.options = { border: options.border ?? DEFAULT_MATRIX.border, fontSize: options.fontSize ?? DEFAULT_MATRIX.fontSize }
    this.placement = null
    this.done = new Promise((resolve) => { this._resolve = resolve })
    this._move = (opt) => this.move(opt)
    this._up = (opt) => this.finish(opt)
    canvas.on('mouse:move', this._move)
    canvas.on('mouse:up', this._up)
  }

  _isDrag(e) {
    if (!e) return Boolean(this.placement)
    return Math.hypot((e.clientX ?? 0) - this.start.x, (e.clientY ?? 0) - this.start.y) >= MATRIX_DRAG_THRESHOLD_PX
  }

  move(opt) {
    if (!this._isDrag(opt?.e)) {
      if (this.placement) { this.placement = null; this._clearPreview() }
      return
    }
    const point = opt.scenePoint || this.canvas.getScenePoint(opt.e)
    this.placement = matrixPlacementForDrag(this.origin, point, this.options)
    this._drawPreview()
  }

  finish(opt) {
    if (opt) this.move(opt)
    const placement = this.placement
    this._stop()
    const spec = placement
      ? createMatrixSpec({ rows: placement.rows, cols: placement.cols, ...this.options })
      : createMatrixSpec(this.options)
    this._resolve({
      left: placement ? placement.left : this.origin.x,
      top: placement ? placement.top : this.origin.y,
      spec,
    })
  }

  cancel() {
    this._stop()
    this._resolve(null)
  }

  _stop() {
    this.canvas.off('mouse:move', this._move)
    this.canvas.off('mouse:up', this._up)
    this._clearPreview()
  }

  _clearPreview() {
    const ctx = this.canvas.contextTop
    if (ctx) this.canvas.clearContext(ctx)
  }

  /** The outline of the matrix to be created, with its cells, at its real size. */
  _drawPreview() {
    const ctx = this.canvas.contextTop
    const p = this.placement
    if (!ctx || !p) return
    this.canvas.clearContext(ctx)
    const vpt = this.canvas.viewportTransform
    const zoom = Math.max(Math.abs(vpt[0]), 1e-6)
    ctx.save()
    ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5])
    ctx.translate(p.left, p.top)
    ctx.lineWidth = 1 / zoom
    ctx.fillStyle = 'rgba(74, 144, 226, 0.08)'
    ctx.strokeStyle = 'rgba(74, 144, 226, 0.9)'
    ctx.fillRect(0, 0, p.width, p.height)
    ctx.strokeRect(0, 0, p.width, p.height)
    ctx.setLineDash([4 / zoom, 3 / zoom])
    ctx.strokeStyle = 'rgba(74, 144, 226, 0.55)'
    ctx.beginPath()
    for (const column of p.layout.columns.slice(1)) {
      ctx.moveTo(column.x, 0)
      ctx.lineTo(column.x, p.height)
    }
    for (const row of p.layout.rows.slice(1)) {
      ctx.moveTo(p.layout.gutter, row.y)
      ctx.lineTo(p.width - p.layout.gutter, row.y)
    }
    ctx.stroke()
    ctx.restore()
    this.label = `${p.rows} × ${p.cols}`
    ctx.save()
    ctx.font = '12px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(74, 144, 226, 1)'
    const x = vpt[0] * (p.left + p.width) + vpt[4] + 6
    const y = vpt[3] * (p.top + p.height) + vpt[5] + 14
    ctx.fillText(this.label, x, y)
    ctx.restore()
  }
}

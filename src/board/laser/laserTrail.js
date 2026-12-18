/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/**
 * Laser pointer trail (fork feature). The trail lives only in memory: it is
 * never a board object, so it is not saved, not in undo history, and not part
 * of live patches. Points are kept in scene coordinates so the trail stays on
 * the ink it points at while the board is panned or zoomed.
 */

/** A trail point disappears completely this long after it was drawn. */
export const LASER_FADE_MS = 5000
export const LASER_COLOR = '#ff2a2a'
/** Line width in screen pixels, independent of zoom. */
export const LASER_WIDTH_PX = 4
const MAX_POINTS = 6000
const ALPHA_STEPS = 24

/** Opacity of a point of the given age: full at first, gone at LASER_FADE_MS. */
export function laserAlpha(ageMs) {
  if (!(ageMs >= 0)) return 1
  if (ageMs >= LASER_FADE_MS) return 0
  const progress = ageMs / LASER_FADE_MS
  return 1 - progress * progress
}

export class LaserTrail {
  constructor() {
    /** @type {{ x: number, y: number, t: number, start: boolean }[]} */
    this.points = []
  }

  /** Adds a point; `start` begins a new stroke (no segment from the previous point). */
  add(x, y, t, start = false) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(t)) return
    this.points.push({ x, y, t, start: start || this.points.length === 0 })
    if (this.points.length > MAX_POINTS) {
      this.points.splice(0, this.points.length - MAX_POINTS)
      this.points[0].start = true
    }
  }

  /** Drops points that have fully faded. Returns true while something is left to draw. */
  prune(now) {
    let first = 0
    while (first < this.points.length && now - this.points[first].t >= LASER_FADE_MS) first += 1
    if (first > 0) {
      this.points.splice(0, first)
      // The oldest remaining point now has nothing before it to connect to.
      if (this.points.length) this.points[0].start = true
    }
    return this.points.length > 0
  }

  clear() {
    this.points = []
  }

  isEmpty() {
    return this.points.length === 0
  }

  /**
   * Draws the trail. `transform` is the viewport matrix [zoom, 0, 0, zoom, tx, ty]
   * from scene to CSS pixels; `ratio` is the device pixel ratio of the canvas.
   */
  draw(ctx, transform, now, ratio = 1) {
    const [a, b, c, d, e, f] = transform
    const screen = (p) => [(a * p.x + c * p.y + e) * ratio, (b * p.x + d * p.y + f) * ratio]
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = LASER_COLOR
    ctx.fillStyle = LASER_COLOR
    ctx.shadowColor = LASER_COLOR
    ctx.shadowBlur = 8 * ratio
    ctx.lineWidth = LASER_WIDTH_PX * ratio
    // Segments are joined into one path per opacity step, so the round joins of
    // a run never overlap each other (which would show as beads along the line).
    let run = null
    const flush = () => {
      if (run) ctx.stroke()
      run = null
    }
    for (let i = 0; i < this.points.length; i += 1) {
      const point = this.points[i]
      const next = this.points[i + 1]
      const alpha = Math.ceil(laserAlpha(now - point.t) * ALPHA_STEPS) / ALPHA_STEPS
      if (alpha <= 0) {
        flush()
        continue
      }
      const [x, y] = screen(point)
      if (point.start && (!next || next.start)) {
        // A tap with no movement still shows as a dot.
        flush()
        ctx.globalAlpha = alpha
        ctx.beginPath()
        ctx.arc(x, y, (LASER_WIDTH_PX / 2) * ratio, 0, Math.PI * 2)
        ctx.fill()
      }
      if (!next || next.start) {
        flush()
        continue
      }
      if (!run || run.alpha !== alpha) {
        flush()
        ctx.globalAlpha = alpha
        ctx.beginPath()
        ctx.moveTo(x, y)
        run = { alpha }
      }
      const [nx, ny] = screen(next)
      ctx.lineTo(nx, ny)
    }
    flush()
    ctx.restore()
  }
}

/**
 * Owns one overlay <canvas> above a board and redraws the trail every frame
 * while any of it is still visible. The animation stops when the trail is gone.
 */
export class LaserOverlay {
  /**
   * @param {{ canvas: HTMLCanvasElement, getTransform: () => number[],
   *   getSize: () => { width: number, height: number },
   *   now?: () => number, requestFrame?: Function, cancelFrame?: Function }} options
   */
  constructor({ canvas, getTransform, getSize, now, requestFrame, cancelFrame }) {
    this.canvas = canvas
    this.getTransform = getTransform
    this.getSize = getSize
    this.now = now || (() => performance.now())
    const view = canvas.ownerDocument?.defaultView || globalThis
    this.requestFrame = requestFrame || ((fn) => view.requestAnimationFrame(fn))
    this.cancelFrame = cancelFrame || ((id) => view.cancelAnimationFrame(id))
    this.trail = new LaserTrail()
    this.frame = null
    this.painted = false
  }

  /** Adds a point at the given time (defaults to now) and keeps the animation running. */
  addPoint(x, y, { start = false, t = this.now() } = {}) {
    this.trail.add(x, y, t, start)
    this.schedule()
  }

  schedule() {
    if (this.frame !== null) return
    this.frame = this.requestFrame(() => {
      this.frame = null
      this.render()
    })
  }

  render() {
    const canvas = this.canvas
    const ratio = canvas.ownerDocument?.defaultView?.devicePixelRatio || 1
    const { width, height } = this.getSize()
    const pixelWidth = Math.max(1, Math.round(width * ratio))
    const pixelHeight = Math.max(1, Math.round(height * ratio))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const now = this.now()
    const visible = this.trail.prune(now)
    if (!visible && !this.painted) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    this.painted = visible
    if (!visible) return
    this.trail.draw(ctx, this.getTransform(), now, ratio)
    this.schedule()
  }

  /** Redraw now (after a pan or zoom), if anything is visible. */
  refresh() {
    if (this.painted || !this.trail.isEmpty()) this.schedule()
  }

  clear() {
    this.trail.clear()
    this.refresh()
  }

  dispose() {
    if (this.frame !== null) this.cancelFrame(this.frame)
    this.frame = null
    this.trail.clear()
  }
}

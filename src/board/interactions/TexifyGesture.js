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
 * Region selection for Texify. The marquee is drawn by the caller as a DOM
 * overlay, so nothing is added to the canvas and nothing reaches history.
 */
export const TEXIFY_MIN_DRAG_PX = 4

export class TexifyGesture {
  constructor({ canvas, onChange, onComplete }) {
    this.canvas = canvas
    this.onChange = onChange
    this.onComplete = onComplete
    this.active = false
    this.origin = null
    this.originScreen = null
    this._down = (opt) => this.start(opt)
    this._move = (opt) => this.move(opt)
    this._up = (opt) => this.finish(opt)
  }

  activate() {
    if (this.active) return
    this.active = true
    this.canvas.on('mouse:down', this._down)
    this.canvas.on('mouse:move', this._move)
    this.canvas.on('mouse:up', this._up)
  }

  deactivate() {
    if (!this.active) return
    this.cancel()
    this.active = false
    this.canvas.off('mouse:down', this._down)
    this.canvas.off('mouse:move', this._move)
    this.canvas.off('mouse:up', this._up)
  }

  _scene(opt) {
    return opt.scenePoint || this.canvas.getScenePoint(opt.e)
  }

  /** Screen position of a mouse, pen or touch event (touch events carry it in touches). */
  _screen(event) {
    const pointer = event?.touches?.[0] || event?.changedTouches?.[0] || event
    return { x: pointer?.clientX ?? 0, y: pointer?.clientY ?? 0 }
  }

  _box(point) {
    return {
      left: Math.min(this.origin.x, point.x),
      top: Math.min(this.origin.y, point.y),
      width: Math.abs(point.x - this.origin.x),
      height: Math.abs(point.y - this.origin.y),
    }
  }

  start(opt) {
    // Middle and right buttons keep their own meaning (pan, context menu).
    if (!this.active || (opt.e?.button !== undefined && opt.e.button !== 0)) return
    const point = this._scene(opt)
    this.origin = { x: point.x, y: point.y }
    this.originScreen = this._screen(opt.e)
    this.onChange(this._box(point))
  }

  move(opt) {
    if (!this.origin) return
    this.onChange(this._box(this._scene(opt)))
  }

  finish(opt) {
    if (!this.origin) return false
    const box = this._box(this._scene(opt))
    const end = this._screen(opt.e)
    const dragged = Math.hypot(end.x - this.originScreen.x, end.y - this.originScreen.y)
    this.origin = null
    this.originScreen = null
    this.onChange(null)
    if (dragged < TEXIFY_MIN_DRAG_PX) return false
    this.onComplete(box)
    return true
  }

  cancel() {
    if (!this.origin) return false
    this.origin = null
    this.originScreen = null
    this.onChange(null)
    return true
  }

  isActive() {
    return Boolean(this.origin)
  }

  dispose() {
    this.deactivate()
  }
}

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
 *
 * A pen region ends where the pen last moved, not where the release event
 * says: some pen drivers (Firefox on Wayland with a Wacom tablet) report the
 * release at a wrong position. A pen tap that did not drag starts a two-tap
 * region instead: the outline follows the hovering pen and the next tap
 * closes it.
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
    this.last = null
    this.lastScreen = null
    this.awaitingSecondTap = false
    this._swallowUp = false
    // Fabric may hand us compatibility mouse events, which do not say "pen":
    // remember the type of the pointer events that preceded them.
    this._pointerType = null
    this._notePointer = (event) => { this._pointerType = event.pointerType || null }
    this._down = (opt) => this.start(opt)
    this._move = (opt) => this.move(opt)
    this._up = (opt) => this.finish(opt)
  }

  activate() {
    if (this.active) return
    this.active = true
    this._pointerDocument = this.canvas.upperCanvasEl?.ownerDocument || null
    this._pointerDocument?.addEventListener('pointerdown', this._notePointer, true)
    this._pointerDocument?.addEventListener('pointermove', this._notePointer, true)
    this.canvas.on('mouse:down', this._down)
    this.canvas.on('mouse:move', this._move)
    this.canvas.on('mouse:up', this._up)
  }

  deactivate() {
    if (!this.active) return
    this.cancel()
    this.active = false
    this._pointerDocument?.removeEventListener('pointerdown', this._notePointer, true)
    this._pointerDocument?.removeEventListener('pointermove', this._notePointer, true)
    this._pointerDocument = null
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
    if (this.awaitingSecondTap) {
      // Second tap of a two-tap region: close it here, and ignore the release that follows.
      this._track(opt)
      this._swallowUp = true
      this._complete()
      return
    }
    const point = this._scene(opt)
    this.origin = { x: point.x, y: point.y }
    this.originScreen = this._screen(opt.e)
    this.last = this.origin
    this.lastScreen = this.originScreen
    this.onChange(this._box(point))
  }

  move(opt) {
    if (!this.origin) return
    this._track(opt)
    this.onChange(this._box(this.last))
  }

  finish(opt) {
    if (this._swallowUp) { this._swallowUp = false; return false }
    if (!this.origin || this.awaitingSecondTap) return false
    const pen = (opt?.e?.pointerType || this._pointerType) === 'pen'
    // A pen release keeps the last hover point; other pointers end where they are released.
    if (!pen) this._track(opt)
    if (this._dragged() < TEXIFY_MIN_DRAG_PX) {
      if (pen) {
        this.awaitingSecondTap = true
        return false
      }
      this._reset()
      return false
    }
    return this._complete()
  }

  cancel() {
    if (!this.origin) return false
    this._reset()
    return true
  }

  _track(opt) {
    const point = this._scene(opt)
    this.last = { x: point.x, y: point.y }
    this.lastScreen = this._screen(opt.e)
  }

  _dragged() {
    return Math.hypot(this.lastScreen.x - this.originScreen.x, this.lastScreen.y - this.originScreen.y)
  }

  _complete() {
    const dragged = this._dragged()
    const box = this._box(this.last)
    this._reset()
    if (dragged < TEXIFY_MIN_DRAG_PX) return false
    this.onComplete(box)
    return true
  }

  _reset() {
    this.origin = null
    this.originScreen = null
    this.last = null
    this.lastScreen = null
    this.awaitingSecondTap = false
    this.onChange(null)
  }

  isActive() {
    return Boolean(this.origin)
  }

  dispose() {
    this.deactivate()
  }
}

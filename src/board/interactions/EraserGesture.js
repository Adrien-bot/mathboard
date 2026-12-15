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

import { Point } from 'fabric';

/** Screen pixels around the pointer that count as touching an object. */
export const ERASER_RADIUS_PX = 6;
/** Opacity of objects marked for erasing while the drag is in progress. */
export const ERASER_PREVIEW_OPACITY = 0.25;

/**
 * A pen eraser end reports itself as a pen whose eraser button (bit 5, value
 * 32) is pressed. Chromium and Firefox both follow the Pointer Events spec here.
 */
export function isPenEraserEvent(event) {
  return event?.pointerType === 'pen' && (event.button === 5 || (event.buttons & 32) === 32);
}

/**
 * Object eraser: every object the pointer passes over is faded while dragging
 * and removed together on release, as one undoable step. Escape or a tool
 * switch restores everything.
 */
export class EraserGesture {
  constructor({ canvas, isErasable, onErase, radius = ERASER_RADIUS_PX }) {
    this.canvas = canvas;
    this.isErasable = isErasable;
    this.onErase = onErase;
    this.radius = radius;
    this.active = false;
    this.marked = null;
    this.last = null;
    this._down = (opt) => this.start(opt);
    this._move = (opt) => this.move(opt);
    this._up = () => this.finish();
  }

  isActive() {
    return Boolean(this.marked);
  }

  activate() {
    if (this.active) return;
    this.active = true;
    this.canvas.on('mouse:down', this._down);
    this.canvas.on('mouse:move', this._move);
    this.canvas.on('mouse:up', this._up);
  }

  deactivate() {
    if (!this.active) return;
    this.cancel();
    this.active = false;
    this.canvas.off('mouse:down', this._down);
    this.canvas.off('mouse:move', this._move);
    this.canvas.off('mouse:up', this._up);
  }

  _point(opt) {
    return opt.scenePoint || this.canvas.getScenePoint(opt.e);
  }

  start(opt) {
    if (!this.active || this.marked) return;
    if (opt?.e?.button !== undefined && opt.e.button !== 0) return;
    this.begin(this._point(opt));
  }

  move(opt) {
    if (!this.marked) return;
    this.extend(this._point(opt));
  }

  /** Starts erasing at a scene point (also used directly for the pen's eraser end). */
  begin(point) {
    if (this.marked) return;
    this.marked = new Map();
    this.last = point;
    this._eraseAt(point);
    this.canvas.requestRenderAll();
  }

  extend(point) {
    if (!this.marked) return;
    const from = this.last;
    // Sample the segment so a fast stroke cannot jump over thin ink.
    const step = Math.max(this.radius / Math.max(this.canvas.getZoom(), 1e-6), 1e-3);
    const distance = Math.hypot(point.x - from.x, point.y - from.y);
    const samples = Math.min(Math.ceil(distance / step), 256);
    for (let i = 1; i <= samples; i += 1) {
      const t = i / samples;
      this._eraseAt({ x: from.x + (point.x - from.x) * t, y: from.y + (point.y - from.y) * t });
    }
    this.last = point;
    this.canvas.requestRenderAll();
  }

  _eraseAt(point) {
    const canvas = this.canvas;
    const scenePoint = new Point(point.x, point.y);
    const previousTolerance = canvas.targetFindTolerance;
    canvas.targetFindTolerance = this.radius;
    try {
      for (const object of canvas.getObjects()) {
        if (this.marked.has(object) || !object.visible || !this.isErasable(object)) continue;
        if (!this._touches(object, scenePoint)) continue;
        this.marked.set(object, object.opacity);
        object.set('opacity', object.opacity * ERASER_PREVIEW_OPACITY);
      }
    } finally {
      canvas.targetFindTolerance = previousTolerance;
    }
  }

  /** Fabric's own hit test (pixel-exact for ink), whatever the object's `evented` state. */
  _touches(object, point) {
    const evented = object.evented;
    object.evented = true;
    try {
      return this.canvas._checkTarget(object, point);
    } finally {
      object.evented = evented;
    }
  }

  _restoreOpacity() {
    for (const [object, opacity] of this.marked || []) object.set('opacity', opacity);
  }

  finish() {
    if (!this.marked) return [];
    const objects = [...this.marked.keys()];
    this._restoreOpacity();
    this.marked = null;
    this.last = null;
    if (objects.length) this.onErase(objects);
    this.canvas.requestRenderAll();
    return objects;
  }

  cancel() {
    if (!this.marked) return;
    this._restoreOpacity();
    this.marked = null;
    this.last = null;
    this.canvas.requestRenderAll();
  }
}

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
import { StrokeCut } from './strokeErasing.js';

/** Screen pixels around the pointer that count as touching an object. */
export const ERASER_RADIUS_PX = 6;
/** Screen radius of the part of a pen stroke the eraser removes. */
export const STROKE_ERASER_RADIUS_PX = 10;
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
 * Eraser. Pen strokes lose only the part the pointer passes over: the cut
 * strokes are replaced live by their remaining pieces. Other objects (shapes,
 * text, formulas...) are faded while dragging and removed whole. Release
 * commits everything as one undoable step; Escape or a tool switch restores it.
 */
export class EraserGesture {
  constructor({
    canvas, isErasable, onErase, isCuttable = () => false,
    radius = ERASER_RADIUS_PX, strokeRadius = STROKE_ERASER_RADIUS_PX,
    spatialIndex = null,
  }) {
    this.canvas = canvas;
    // Optional BoardSpatialIndex: on big boards, test only objects near the eraser.
    this.spatialIndex = spatialIndex;
    this.isErasable = isErasable;
    this.isCuttable = isCuttable;
    this.onErase = onErase;
    this.radius = radius;
    this.strokeRadius = strokeRadius;
    this.active = false;
    this.marked = null;
    this.cuts = null;
    this.pieces = null;
    this.initialOrder = null;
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
    this.cuts = new Map();
    this.pieces = new Set();
    this.initialOrder = this.canvas.getObjects().slice();
    this.canvas.discardActiveObject();
    // Start from exact positions: the index then follows the cut pieces itself.
    if (this.spatialIndex?.active) this.spatialIndex.rebuild();
    this.last = point;
    this._eraseAt(point);
    this._rebuildCuts();
    this.canvas.requestRenderAll();
  }

  _sceneRadius(radius) {
    return radius / Math.max(this.canvas.getZoom(), 1e-6);
  }

  extend(point) {
    if (!this.marked) return;
    const from = this.last;
    // Sample the segment so a fast stroke cannot jump over thin ink.
    const step = Math.max(this._sceneRadius(Math.min(this.radius, this.strokeRadius)) / 2, 1e-3);
    const distance = Math.hypot(point.x - from.x, point.y - from.y);
    const samples = Math.min(Math.ceil(distance / step), 256);
    for (let i = 1; i <= samples; i += 1) {
      const t = i / samples;
      this._eraseAt({ x: from.x + (point.x - from.x) * t, y: from.y + (point.y - from.y) * t });
    }
    this.last = point;
    this._rebuildCuts();
    this.canvas.requestRenderAll();
  }

  _eraseAt(point) {
    const canvas = this.canvas;
    const scenePoint = new Point(point.x, point.y);
    const previousTolerance = canvas.targetFindTolerance;
    canvas.targetFindTolerance = this.radius;
    try {
      const strokeRadius = this._sceneRadius(this.strokeRadius);
      for (const cut of this.cuts.values()) cut.erase(point, strokeRadius);
      for (const object of this._candidates(point, strokeRadius)) {
        if (this.marked.has(object) || this.pieces.has(object) || this.cuts.has(object)) continue;
        if (!object.visible || !this.isErasable(object)) continue;
        if (this.isCuttable(object)) {
          if (!this._near(object, point, strokeRadius)) continue;
          const cut = new StrokeCut(object, Math.max(strokeRadius / 3, 0.25));
          if (cut.erase(point, strokeRadius)) this.cuts.set(object, cut);
          continue;
        }
        if (!this._touches(object, scenePoint)) continue;
        this.marked.set(object, object.opacity);
        object.set('opacity', object.opacity * ERASER_PREVIEW_OPACITY);
      }
    } finally {
      canvas.targetFindTolerance = previousTolerance;
    }
  }

  /** Objects that can be under the eraser at `point` (every object on small boards). */
  _candidates(point, strokeRadius) {
    const index = this.spatialIndex;
    if (!index) return this.canvas.getObjects();
    const zoom = Math.max(this.canvas.getZoom(), 1e-6);
    const pad = Math.max(strokeRadius, (this.radius + index.maxPadding + 2) / zoom);
    return index.near(point, pad) || this.canvas.getObjects();
  }

  /** Cheap bounding-box test before a stroke is flattened. */
  _near(object, point, radius) {
    const pad = radius + (object.strokeWidth || 0) * Math.max(Math.abs(object.scaleX || 1), Math.abs(object.scaleY || 1));
    const coords = object.getCoords();
    const xs = coords.map((c) => c.x);
    const ys = coords.map((c) => c.y);
    return point.x >= Math.min(...xs) - pad && point.x <= Math.max(...xs) + pad
      && point.y >= Math.min(...ys) - pad && point.y <= Math.max(...ys) + pad;
  }

  /** Swaps each changed stroke (or its previous pieces) for its new pieces. */
  _rebuildCuts() {
    const canvas = this.canvas;
    for (const cut of this.cuts.values()) {
      if (!cut.changed) continue;
      cut.changed = false;
      const objects = canvas.getObjects();
      const anchor = objects.includes(cut.original) ? cut.original : cut.pieces[0];
      if (!anchor) continue;
      const index = objects.indexOf(anchor);
      const next = cut.buildPieces();
      cut.pieces.forEach((piece) => { canvas.remove(piece); this.pieces.delete(piece); });
      canvas.remove(cut.original);
      if (next.length) canvas.insertAt(Math.min(index, canvas.getObjects().length), ...next);
      next.forEach((piece) => this.pieces.add(piece));
      cut.pieces = next;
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

  _reset() {
    this.marked = null;
    this.cuts = null;
    this.pieces = null;
    this.initialOrder = null;
    this.last = null;
  }

  /**
   * Hands the result to onErase({ removed, pieces }): removed objects carry
   * their index before the gesture, added pieces their index now.
   */
  finish() {
    if (!this.marked) return [];
    const wholes = [...this.marked.keys()];
    const cutOriginals = [...this.cuts.keys()];
    const order = this.initialOrder;
    const pieces = [...this.cuts.values()].flatMap((cut) => cut.pieces);
    this._restoreOpacity();
    this._reset();
    const removed = [...wholes, ...cutOriginals]
      .map((object) => ({ object, index: order.indexOf(object) }))
      .filter(({ index }) => index >= 0)
      .sort((a, b) => a.index - b.index);
    if (removed.length) this.onErase({ removed, pieces });
    this.canvas.requestRenderAll();
    return removed.map(({ object }) => object);
  }

  cancel() {
    if (!this.marked) return;
    const canvas = this.canvas;
    const order = this.initialOrder;
    this._restoreOpacity();
    const originals = [];
    for (const cut of this.cuts.values()) {
      cut.pieces.forEach((piece) => canvas.remove(piece));
      originals.push({ object: cut.original, index: order.indexOf(cut.original) });
    }
    originals.sort((a, b) => a.index - b.index).forEach(({ object, index }) => {
      if (!canvas.getObjects().includes(object)) canvas.insertAt(Math.min(index, canvas.getObjects().length), object);
    });
    this._reset();
    canvas.requestRenderAll();
  }
}

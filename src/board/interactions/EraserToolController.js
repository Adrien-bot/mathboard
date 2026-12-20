/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { EraserGesture, isPenEraserEvent, ERASER_RADIUS_PX, STROKE_ERASER_RADIUS_PX } from './EraserGesture.js';
import { isCuttableStroke } from './strokeErasing.js';

// Everything a person draws or places; never the transient ActiveSelection.
const ERASABLE_KINDS = new Set(['path', 'shape', 'text', 'formula', 'plot', 'group', 'matrix']);

/** A ring cursor the size of what the eraser removes from a stroke. */
export function eraserCursor(radius = STROKE_ERASER_RADIUS_PX) {
  const r = Math.round(radius);
  const size = 2 * r + 4;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">`
    + `<circle cx="${r + 2}" cy="${r + 2}" r="${r}" fill="rgba(255,255,255,0.35)" stroke="#555" stroke-width="1.5"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${r + 2} ${r + 2}, crosshair`;
}

export const ERASER_CURSOR = eraserCursor();

/**
 * The eraser tool (E) and the pen's eraser end. Owns the erase gesture, the
 * cursor while the tool is active, and the pointer capture used when the pen
 * is flipped over, so BoardCanvas only switches it on and off.
 */
export class EraserToolController {
  /**
   * @param {{ canvas: object, policy: object, onErase: Function,
   *   setObjectsSelectable: (selectable: boolean) => void, isReady: () => boolean,
   *   spatialIndex?: object }} options
   */
  constructor({ canvas, policy, onErase, setObjectsSelectable, isReady = () => true, spatialIndex = null }) {
    this.canvas = canvas;
    this.setObjectsSelectable = setObjectsSelectable;
    this.isReady = isReady;
    this.gesture = new EraserGesture({
      canvas,
      isErasable: (object) => ERASABLE_KINDS.has(policy.kindOf(object)),
      isCuttable: (object) => policy.isPath(object) && isCuttableStroke(object),
      onErase,
      spatialIndex,
    });
    this.penSession = null;
    this.savedCursors = null;
    this.cursor = ERASER_CURSOR;
    this._onPointerDown = (event) => this._onPenEraserDown(event);
    canvas.upperCanvasEl.addEventListener('pointerdown', this._onPointerDown, true);
  }

  /** True while an erase stroke is in progress (tool or pen end). */
  isErasing() {
    return this.gesture.isActive();
  }

  get toolActive() {
    return this.gesture.active;
  }

  /** The eraser tool was selected. */
  activate() {
    const canvas = this.canvas;
    canvas.isDrawingMode = false;
    canvas.selection = false;
    canvas.discardActiveObject();
    this.setObjectsSelectable(false);
    this.gesture.activate();
    this.savedCursors = { defaultCursor: canvas.defaultCursor, hoverCursor: canvas.hoverCursor };
    canvas.defaultCursor = this.cursor;
    canvas.hoverCursor = this.cursor;
    canvas.setCursor(this.cursor);
  }

  /**
   * Eraser size: `scale` times the base size (1 = fine). Grows both what a
   * stroke loses and how close other objects must be, and the ring cursor.
   */
  setScale(scale) {
    const factor = Number(scale) > 0 ? Number(scale) : 1;
    this.gesture.radius = ERASER_RADIUS_PX * factor;
    this.gesture.strokeRadius = STROKE_ERASER_RADIUS_PX * factor;
    this.cursor = eraserCursor(this.gesture.strokeRadius);
    if (this.gesture.active) {
      this.canvas.defaultCursor = this.cursor;
      this.canvas.hoverCursor = this.cursor;
      this.canvas.setCursor(this.cursor);
    }
  }

  /** Another tool was selected. */
  deactivate() {
    if (!this.gesture.active) return;
    this.gesture.deactivate();
    if (this.savedCursors) {
      Object.assign(this.canvas, this.savedCursors);
      this.canvas.setCursor(this.canvas.defaultCursor);
      this.savedCursors = null;
    }
    this.canvas.selection = true;
    this.setObjectsSelectable(true);
  }

  /** Escape: drop the stroke in progress. Returns true if there was one. */
  cancel() {
    if (!this.gesture.isActive()) return false;
    this.gesture.cancel();
    return true;
  }

  /**
   * Flipping the pen to its eraser end erases for that stroke, whatever the
   * selected tool. The pointer events are taken before Fabric sees them, so
   * the selected tool never starts a stroke or a selection.
   */
  _onPenEraserDown(event) {
    if (!isPenEraserEvent(event) || this.penSession || !this.isReady()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const view = this.canvas.upperCanvasEl.ownerDocument.defaultView;
    const point = (e) => this.canvas.getScenePoint(e);
    const move = (e) => {
      if (e.pointerId !== event.pointerId) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.gesture.extend(point(e));
    };
    const up = (e) => {
      if (e.pointerId !== event.pointerId) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.stopPenEraser(e.type === 'pointerup');
    };
    this.penSession = { view, move, up };
    view.addEventListener('pointermove', move, true);
    view.addEventListener('pointerup', up, true);
    view.addEventListener('pointercancel', up, true);
    this.canvas.discardActiveObject();
    this.gesture.begin(point(event));
  }

  /** Ends a pen-eraser stroke: commit it on pointer up, drop it otherwise. */
  stopPenEraser(commit = false) {
    const session = this.penSession;
    if (!session) return;
    this.penSession = null;
    session.view.removeEventListener('pointermove', session.move, true);
    session.view.removeEventListener('pointerup', session.up, true);
    session.view.removeEventListener('pointercancel', session.up, true);
    if (commit) this.gesture.finish();
    else this.gesture.cancel();
  }

  dispose() {
    this.gesture.deactivate();
    this.canvas?.upperCanvasEl?.removeEventListener('pointerdown', this._onPointerDown, true);
    this.stopPenEraser();
  }
}

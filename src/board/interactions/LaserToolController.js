/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { LaserOverlay, LASER_COLOR } from '../laser/laserTrail.js';
import { isPenEraserEvent } from './EraserGesture.js';

const LASER_CURSOR = (() => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">'
    + `<circle cx="8" cy="8" r="5" fill="${LASER_COLOR}" fill-opacity="0.85" stroke="#fff" stroke-width="1.5"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 8 8, crosshair`;
})();

/**
 * Laser pointer (Shift+P), an extension of the pen. While the primary button
 * or pen tip is down it draws a red trail that fades out over five seconds.
 * The trail is drawn on its own overlay canvas and never touches the board
 * document, so it is not saved, not undoable and not sent in live patches;
 * `onPoint` lets live viewing forward it to students separately.
 *
 * `isQuickLaser` lets the pen borrow the laser for one stroke: holding Shift
 * while drawing with the pen points instead of inking, without switching tool.
 */
export class LaserToolController {
  /**
   * @param {{ canvas: object, onPoint?: (point: { x: number, y: number, start: boolean }) => void,
   *   isReady?: () => boolean, isQuickLaser?: (event: PointerEvent) => boolean }} options
   */
  constructor({ canvas, onPoint = () => {}, isReady = () => true, isQuickLaser = () => false }) {
    this.canvas = canvas;
    this.onPoint = onPoint;
    this.isReady = isReady;
    this.isQuickLaser = isQuickLaser;
    this.active = false;
    this.pointerId = null;
    this.savedCursors = null;
    const doc = canvas.upperCanvasEl.ownerDocument;
    const element = doc.createElement('canvas');
    element.className = 'laser-overlay';
    element.setAttribute('aria-hidden', 'true');
    Object.assign(element.style, {
      position: 'absolute', left: '0', top: '0', pointerEvents: 'none', touchAction: 'none',
    });
    (canvas.wrapperEl || canvas.upperCanvasEl.parentNode).appendChild(element);
    this.overlay = new LaserOverlay({
      canvas: element,
      getTransform: () => canvas.viewportTransform,
      getSize: () => ({ width: canvas.getWidth(), height: canvas.getHeight() }),
    });
    this._onRender = () => this.overlay.refresh();
    canvas.on('after:render', this._onRender);
    this._onDown = (event) => this._pointerDown(event);
    this._onMove = (event) => this._pointerMove(event);
    this._onUp = (event) => this._pointerUp(event);
    canvas.upperCanvasEl.addEventListener('pointerdown', this._onDown, true);
  }

  get element() {
    return this.overlay.canvas;
  }

  isPointing() {
    return this.pointerId !== null;
  }

  activate() {
    if (this.active) return;
    const canvas = this.canvas;
    this.active = true;
    canvas.isDrawingMode = false;
    canvas.selection = false;
    canvas.discardActiveObject();
    this.savedCursors = { defaultCursor: canvas.defaultCursor, hoverCursor: canvas.hoverCursor };
    canvas.defaultCursor = LASER_CURSOR;
    canvas.hoverCursor = LASER_CURSOR;
    canvas.setCursor(LASER_CURSOR);
    canvas.requestRenderAll();
  }

  deactivate() {
    if (!this.active) return;
    this.active = false;
    this._endPointer();
    if (this.savedCursors) {
      Object.assign(this.canvas, this.savedCursors);
      this.canvas.setCursor(this.canvas.defaultCursor);
      this.savedCursors = null;
    }
    this.canvas.selection = true;
  }

  _point(event) {
    return this.canvas.getScenePoint(event);
  }

  _add(event, start) {
    const { x, y } = this._point(event);
    this.overlay.addPoint(x, y, { start });
    this.onPoint({ x, y, start });
  }

  /**
   * Primary button or pen tip only: the middle button keeps panning and the
   * pen's eraser end keeps erasing. Fabric never sees the laser's pointer, so
   * it cannot start a selection or move an object.
   */
  _pointerDown(event) {
    if (this.pointerId !== null || !this.isReady()) return;
    if (event.button !== 0 || isPenEraserEvent(event)) return;
    if (!this.active && !this.isQuickLaser(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.pointerId = event.pointerId;
    const view = this.canvas.upperCanvasEl.ownerDocument.defaultView;
    view.addEventListener('pointermove', this._onMove, true);
    view.addEventListener('pointerup', this._onUp, true);
    view.addEventListener('pointercancel', this._onUp, true);
    this._add(event, true);
  }

  _pointerMove(event) {
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    if (samples.length > 1) samples.forEach((sample) => this._add(sample, false));
    else this._add(event, false);
  }

  _pointerUp(event) {
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this._endPointer();
  }

  _endPointer() {
    if (this.pointerId === null) return;
    this.pointerId = null;
    const view = this.canvas.upperCanvasEl.ownerDocument.defaultView;
    view.removeEventListener('pointermove', this._onMove, true);
    view.removeEventListener('pointerup', this._onUp, true);
    view.removeEventListener('pointercancel', this._onUp, true);
  }

  dispose() {
    this._endPointer();
    this.canvas?.off('after:render', this._onRender);
    this.canvas?.upperCanvasEl?.removeEventListener('pointerdown', this._onDown, true);
    this.overlay.dispose();
    this.overlay.canvas.remove();
  }
}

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

/** Cursor names the board tools use. */
export const CURSOR_TYPES = Object.freeze({
  grab: 'grab',
  grabbing: 'grabbing',
  default: 'default',
  move: 'move',
  crosshair: 'crosshair',
  text: 'text',
});

/**
 * What the canvas does while a tool is selected:
 * - drawing: Fabric free drawing (the pen)
 * - boxSelection: dragging on empty board draws a selection box
 * - objectsSelectable: clicking an object selects it
 * - clearSelection: the current selection is dropped when the tool is picked
 */
const DEFAULT_MODE = Object.freeze({
  drawing: false,
  boxSelection: false,
  objectsSelectable: false,
  clearSelection: false,
});

/**
 * One tool of the board's tool rail. BoardCanvas keeps one instance per tool
 * and switches with `previous.deactivate(); next.activate()`.
 *
 * Subclasses override onActivate/onDeactivate/cancel. The base class sets the
 * canvas mode, so a tool never has to undo what the previous tool did.
 */
export class BoardTool {
  /**
   * @param {object} options
   * @param {string} options.id tool id used by the rail and shortcuts ('pencil', 'select', ...)
   * @param {{ canvas: import('fabric').Canvas, setObjectsSelectable(selectable: boolean): void,
   *   setCursor(cursor: string, hover?: string): void }} options.board
   * @param {Partial<typeof DEFAULT_MODE>|null} [options.mode] null when the tool sets the canvas up itself
   * @param {string|null} [options.cursor] null when the tool sets its own cursor
   * @param {string} [options.hoverCursor] cursor over objects; defaults to `cursor`
   * @param {boolean} [options.findsTargets] false skips Fabric's per-move hit testing
   */
  constructor({ id, board, mode = {}, cursor = CURSOR_TYPES.crosshair, hoverCursor, findsTargets = true }) {
    this.id = id;
    this.board = board;
    this.mode = mode === null ? null : { ...DEFAULT_MODE, ...mode };
    this.cursor = cursor;
    this.hoverCursor = hoverCursor ?? cursor;
    this.findsTargets = findsTargets;
  }

  activate() {
    if (this.mode) this.applyMode();
    this.onActivate();
  }

  deactivate() {
    this.onDeactivate();
  }

  /** Escape: drops a gesture in progress. Returns true when there was one. */
  cancel() {
    return false;
  }

  applyCursor() {
    if (this.cursor) this.board.setCursor(this.cursor, this.hoverCursor);
  }

  applyMode() {
    const { canvas } = this.board;
    canvas.isDrawingMode = this.mode.drawing;
    canvas.selection = this.mode.boxSelection;
    if (this.mode.clearSelection) canvas.discardActiveObject();
    this.board.setObjectsSelectable(this.mode.objectsSelectable);
    if (this.mode.clearSelection) canvas.requestRenderAll();
  }

  onActivate() {}

  onDeactivate() {}
}

/** A tool that does one thing where the board is clicked (insert a formula, a plot, ...). */
export class ClickTool extends BoardTool {
  /** @param {ConstructorParameters<typeof BoardTool>[0] & { onPointerDown(opt: object): void, cancel?: () => boolean }} options
   *   cancel: drops a press in progress (Escape, or another tool picked); default: nothing */
  constructor({ onPointerDown, cancel, ...options }) {
    super(options);
    this.onPointerDown = onPointerDown;
    this._cancel = cancel ?? (() => false);
  }

  onActivate() {
    this.board.canvas.on('mouse:down', this.onPointerDown);
  }

  onDeactivate() {
    this.board.canvas.off('mouse:down', this.onPointerDown);
    this._cancel();
  }

  cancel() {
    return this._cancel();
  }
}

/**
 * A tool whose gestures live in an existing controller (pan, shapes, eraser, ...).
 * The controller keeps its own activate/deactivate/cancel; this only connects it.
 */
export class ControllerTool extends BoardTool {
  /** @param {ConstructorParameters<typeof BoardTool>[0] & { controller: object, cancel?: () => boolean }} options
   *   cancel: what Escape does while the tool is selected (default: nothing) */
  constructor({ controller, cancel, ...options }) {
    super(options);
    this.controller = controller;
    this._cancel = cancel ?? (() => false);
  }

  onActivate() {
    this.controller.activate();
  }

  onDeactivate() {
    this.controller.deactivate();
  }

  cancel() {
    return this._cancel();
  }
}

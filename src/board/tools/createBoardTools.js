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

import { BoardTool, ClickTool, ControllerTool, CURSOR_TYPES } from './BoardTool.js';

const TEXT_TYPES = ['IText', 'Text', 'Textbox'];

/** Select: box selection, everything selectable, text stays editable. */
class SelectTool extends BoardTool {
  onActivate() {
    this.board.canvas.forEachObject((object) => {
      if (object.isType(...TEXT_TYPES)) object.editable = true;
    });
  }
}

/** Pan: shows the open hand, except while a drag is already grabbing. */
class PanTool extends ControllerTool {
  applyCursor() {
    if (!this.controller.isActive()) super.applyCursor();
  }
}

/** Pen: Fabric's free drawing. */
class PencilTool extends BoardTool {
  applyCursor() {
    this.board.canvas.freeDrawingCursor = this.cursor;
    super.applyCursor();
  }
}

/** Texify: pen strokes that were selected when the tool was picked are captured at once. */
class TexifyTool extends ControllerTool {
  activate() {
    const selected = this.board.canvas.getActiveObjects();
    this.applyMode();
    this.controller.activate(selected);
  }
}

/**
 * Builds every tool of the rail, keyed by tool id.
 *
 * @param {object} options
 * @param {ConstructorParameters<typeof BoardTool>[0]['board']} options.board
 * @param {{ pan: object, text: object, shapes: object, texify: object, eraser: object, laser: object }} options.controllers
 * @param {{ formula(opt: object): void, graph(opt: object): void, matrix(opt: object): void, stamps(opt: object): void }} options.clicks
 *   what a click on the board does for the click-to-insert tools
 * @param {{ matrix?: () => boolean }} [options.cancels] what Escape drops for those tools (a matrix being dragged)
 * @returns {Map<string, BoardTool>}
 */
export function createBoardTools({ board, controllers, clicks, cancels = {} }) {
  const tools = [
    new SelectTool({
      id: 'select', board,
      mode: { boxSelection: true, objectsSelectable: true },
      cursor: CURSOR_TYPES.default, hoverCursor: CURSOR_TYPES.move,
    }),
    new PanTool({
      id: 'pan', board, controller: controllers.pan,
      cursor: CURSOR_TYPES.grab, findsTargets: false,
    }),
    new PencilTool({
      id: 'pencil', board,
      mode: { drawing: true, objectsSelectable: true },
      findsTargets: false,
    }),
    new ControllerTool({
      id: 'font', board, controller: controllers.text,
      mode: { boxSelection: true, objectsSelectable: true },
      cursor: CURSOR_TYPES.text,
    }),
    new ClickTool({
      id: 'formula', board, onPointerDown: clicks.formula,
      mode: { boxSelection: true, objectsSelectable: true },
    }),
    new ClickTool({
      id: 'graph', board, onPointerDown: clicks.graph,
      mode: { clearSelection: true }, findsTargets: false,
    }),
    new ClickTool({
      id: 'matrix', board, onPointerDown: clicks.matrix, cancel: cancels.matrix,
      mode: { clearSelection: true },
    }),
    new ClickTool({
      id: 'stamps', board, onPointerDown: clicks.stamps,
      mode: { clearSelection: true }, findsTargets: false,
    }),
    new TexifyTool({
      id: 'texify', board, controller: controllers.texify,
      mode: { clearSelection: true },
      cancel: () => controllers.texify.cancelGesture(),
    }),
    new ControllerTool({
      id: 'shapes', board, controller: controllers.shapes,
      cancel: () => controllers.shapes.cancel(),
    }),
    // The eraser and the laser set up the canvas and their own cursor themselves.
    new ControllerTool({
      id: 'eraser', board, controller: controllers.eraser,
      mode: null, cursor: null, findsTargets: false,
      cancel: () => controllers.eraser.cancel(),
    }),
    new ControllerTool({
      id: 'laser', board, controller: controllers.laser,
      mode: null, cursor: null, findsTargets: false,
    }),
  ];
  return new Map(tools.map((tool) => [tool.id, tool]));
}

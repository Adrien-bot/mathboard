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

import { isFrozenStroke } from '../objects/strokeFreeze.js';
import { Path, Point, util } from 'fabric';
import { ensureMathBoardObjectId } from '../ids.js';

/** Style a stroke piece inherits from the stroke it was cut from. */
const STYLE_PROPS = [
  'stroke', 'strokeWidth', 'strokeLineCap', 'strokeLineJoin', 'strokeMiterLimit',
  'strokeDashArray', 'strokeUniform', 'fill', 'opacity', 'globalCompositeOperation',
  'shadow', 'visible', 'selectable', 'evented', 'lockMovementX', 'lockMovementY',
];

function quadratic(p0, p1, p2, t) {
  const u = 1 - t;
  return { x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y };
}

function cubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u; const b = 3 * u * u * t; const c = 3 * u * t * t; const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

/** Appends `to` after `from`, adding points so no gap is longer than `step`. */
function pushSegment(out, from, to, step) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const count = Math.max(1, Math.ceil(distance / step));
  for (let i = 1; i <= count; i += 1) {
    const t = i / count;
    out.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
  }
}

/**
 * Flattens path commands (path coordinates) into polylines whose points are at
 * most `step` apart. Each subpath ("M") starts a new polyline.
 */
export function flattenPathCommands(commands, step) {
  const lines = [];
  let line = null;
  let current = { x: 0, y: 0 };
  let start = current;
  const curve = (at) => {
    // Coarse pass to size the curve, then fine samples through pushSegment.
    let previous = current;
    for (let i = 1; i <= 8; i += 1) {
      const point = at(i / 8);
      pushSegment(line, previous, point, step);
      previous = point;
    }
    current = previous;
  };
  for (const command of commands || []) {
    const [op, ...args] = command;
    if (op === 'M') {
      current = { x: args[0], y: args[1] };
      start = current;
      line = [current];
      lines.push(line);
    } else if (!line) {
      continue;
    } else if (op === 'L') {
      const to = { x: args[0], y: args[1] };
      pushSegment(line, current, to, step);
      current = to;
    } else if (op === 'Q') {
      const p0 = current; const p1 = { x: args[0], y: args[1] }; const p2 = { x: args[2], y: args[3] };
      curve((t) => quadratic(p0, p1, p2, t));
    } else if (op === 'C') {
      const p0 = current; const p1 = { x: args[0], y: args[1] };
      const p2 = { x: args[2], y: args[3] }; const p3 = { x: args[4], y: args[5] };
      curve((t) => cubic(p0, p1, p2, p3, t));
    } else if (op === 'Z' || op === 'z') {
      pushSegment(line, current, start, step);
      current = start;
    }
  }
  return lines.filter((points) => points.length > 0);
}

/** Only plain pen strokes in absolute, simple commands can be cut. */
export function isCuttableStroke(object) {
  if (!object?.isType?.('Path')) return false;
  if (object.fill && object.fill !== 'transparent') return false;
  // Frozen strokes only ever hold M, L, Q, C and Z: no need to unfreeze to check.
  if (isFrozenStroke(object)) return true;
  if (!Array.isArray(object.path)) return false;
  return object.path.every((command) => ['M', 'L', 'Q', 'C', 'Z'].includes(command[0]));
}

/**
 * Cut state of one stroke: its points in path and scene coordinates and which
 * of them are still inked.
 */
export class StrokeCut {
  constructor(path, sceneStep) {
    this.original = path;
    const matrix = path.calcTransformMatrix();
    const offset = path.pathOffset;
    const scale = Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]), 1e-6);
    this.matrix = matrix;
    this.halfWidth = ((path.strokeWidth || 0) * (path.strokeUniform ? 1 : scale)) / 2;
    this.lines = flattenPathCommands(path.path, Math.max(sceneStep / scale, 1e-3)).map((local) => ({
      local,
      scene: local.map((point) => util.transformPoint(new Point(point.x - offset.x, point.y - offset.y), matrix)),
      keep: local.map(() => true),
    }));
    this.pieces = [];
    this.changed = false;
  }

  /** Clears the ink under a circle; returns true when anything was erased. */
  erase(center, radius) {
    const reach = radius + this.halfWidth;
    const reach2 = reach * reach;
    let changed = false;
    for (const line of this.lines) {
      for (let i = 0; i < line.scene.length; i += 1) {
        if (!line.keep[i]) continue;
        const dx = line.scene[i].x - center.x;
        const dy = line.scene[i].y - center.y;
        if (dx * dx + dy * dy <= reach2) {
          line.keep[i] = false;
          changed = true;
        }
      }
    }
    if (changed) this.changed = true;
    return changed;
  }

  /** Runs of inked points, in path coordinates. */
  runs() {
    const runs = [];
    for (const line of this.lines) {
      let run = [];
      line.local.forEach((point, i) => {
        if (line.keep[i]) {
          run.push(point);
        } else {
          if (run.length > 1) runs.push(run);
          run = [];
        }
      });
      if (run.length > 1) runs.push(run);
    }
    return runs;
  }

  /** New Path objects for what is left of the stroke, placed exactly over it. */
  buildPieces() {
    const source = this.original;
    const offset = source.pathOffset;
    return this.runs().map((run) => {
      const data = util.getSmoothPathFromPoints(run.map((point) => new Point(point.x, point.y)), 0);
      const piece = new Path(data);
      // Same transform as the source, shifted by the difference between the two
      // path offsets, so every point lands where it was drawn.
      const shift = [1, 0, 0, 1, piece.pathOffset.x - offset.x, piece.pathOffset.y - offset.y];
      util.applyTransformToObject(piece, util.multiplyTransformMatrices(this.matrix, shift));
      for (const key of STYLE_PROPS) {
        if (source[key] !== undefined) piece.set(key, source[key]);
      }
      for (const key of Object.keys(source)) {
        if (key.startsWith('mathboard') && key !== 'mathboardId') piece[key] = source[key];
      }
      ensureMathBoardObjectId(piece);
      piece.setCoords();
      return piece;
    });
  }
}

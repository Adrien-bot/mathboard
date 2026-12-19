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

import { Circle, Ellipse, Line, Polygon, Rect } from 'fabric'
import { defineKind } from '../kinds/defineKind.js'
import { isFabricType } from '../kinds/fabricType.js'
import { pickDefined } from '../kinds/pick.js'
import { DRAWABLE_CAPABILITIES } from '../capabilities.js'
import { ACTION_DELETE, ACTION_DUPLICATE } from '../../config/selectionActionIds.js'
import { ArrowObject } from './ArrowObject.js'

const ARROW_KEYS = ['x1', 'y1', 'x2', 'y2', 'headLength', 'headWidth']
const LINE_KEYS = ['x1', 'y1', 'x2', 'y2']

function isArrow(object) {
  return object.mathboardShapeType === 'arrow'
}

/** A polygon a `create` call may draw: three or more points, not all on one line. */
function isPaintablePolygon(points) {
  if (!Array.isArray(points) || points.length < 3 || !Array.from(points).every((point) =>
    point && Number.isFinite(point.x) && Number.isFinite(point.y))) return false
  const first = points[0]
  const second = points.find((point) => point.x !== first.x || point.y !== first.y)
  return Boolean(second) && points.some((point) => {
    const cross = (second.x - first.x) * (point.y - first.y) - (second.y - first.y) * (point.x - first.x)
    return Number.isFinite(cross) && cross !== 0
  })
}

/** Rectangles, circles, ellipses, polygons, lines and arrows from the Shapes tool. */
export const shapeKind = defineKind({
  kind: 'shape',
  matches: (object) => isArrow(object)
    || isFabricType(object, 'Rect', 'Circle', 'Ellipse', 'Line', 'Triangle', 'Polyline', 'Polygon'),
  capabilities: DRAWABLE_CAPABILITIES,
  selectionActions: [ACTION_DUPLICATE, ACTION_DELETE],
  read(object, ctx) {
    if (isArrow(object)) return { type: 'arrow', ...pickDefined(object, ARROW_KEYS), ...ctx.common(object) }
    if (isFabricType(object, 'Rect', 'rect')) {
      return { type: 'rect', width: object.width, height: object.height, rx: object.rx, ry: object.ry, ...ctx.common(object) }
    }
    if (isFabricType(object, 'Circle', 'circle')) {
      return { type: 'circle', radius: object.radius, ...(object.strokeUniform && { strokeUniform: true }), ...ctx.common(object) }
    }
    if (isFabricType(object, 'Polygon')) {
      return { type: 'polygon', points: object.points.map(({ x, y }) => ({ x, y })), ...ctx.common(object) }
    }
    if (isFabricType(object, 'Ellipse')) {
      return { type: 'ellipse', rx: object.rx, ry: object.ry, ...(object.strokeUniform && { strokeUniform: true }), ...ctx.common(object) }
    }
    if (isFabricType(object, 'Line', 'line')) {
      return { type: 'line', x1: object.x1, y1: object.y1, x2: object.x2, y2: object.y2, ...ctx.common(object) }
    }
    throw new Error(`Cannot export object type "${object.type}".`)
  },
  nodeTypes: {
    rect: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['width', 'height', 'rx', 'ry'],
      validate(node, check, path) {
        for (const key of ['width', 'height', 'rx', 'ry']) check.optionalNumber(node, key, path)
        if (check.positiveSizes) {
          check.positive(node.width, `${path}.width`)
          check.positive(node.height, `${path}.height`)
        }
      },
      materialize(node, { transform, style, applyInk }) {
        const object = new Rect({ ...style, ...transform, width: node.width ?? 0, height: node.height ?? 0, ...pickDefined(node, ['rx', 'ry']) })
        applyInk(object)
        return object
      },
    },
    circle: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['radius'],
      validate(node, check, path) {
        check.optionalNumber(node, 'radius', path)
        if (check.positiveSizes) check.positive(node.radius, `${path}.radius`)
      },
      materialize(node, { transform, style, applyInk }) {
        const object = new Circle({ ...style, ...transform, radius: node.radius ?? 0, strokeUniform: node.strokeUniform === true })
        applyInk(object)
        return object
      },
    },
    ellipse: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['rx', 'ry'],
      validate(node, check, path) {
        if (check.positiveSizes && (node.rx <= 0 || node.ry <= 0)) check.fail(`Expected positive radii at ${path}.`)
      },
      materialize(node, { transform, style, applyInk }) {
        const object = new Ellipse({ ...style, ...transform, rx: node.rx, ry: node.ry, strokeUniform: node.strokeUniform === true })
        applyInk(object)
        return object
      },
    },
    polygon: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['points'],
      validate(node, check, path) {
        if (check.isCreate && !isPaintablePolygon(node.points)) check.fail(`Invalid polygon at ${path}.points.`)
      },
      materialize(node, { transform, style, applyInk }) {
        const object = new Polygon(node.points.map(({ x, y }) => ({ x, y })), { ...style, ...transform })
        applyInk(object)
        return object
      },
    },
    line: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: LINE_KEYS,
      validate(node, check, path) {
        for (const key of LINE_KEYS) check.number(node[key], `${path}.${key}`)
      },
      materialize(node, { transform, style, applyInk }) {
        const object = new Line([node.x1, node.y1, node.x2, node.y2], { ...style, ...transform })
        applyInk(object)
        return object
      },
    },
    arrow: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ARROW_KEYS,
      validate() {},
      materialize(node, { transform, style, applyInk }) {
        const object = new ArrowObject([], { ...style, ...transform, ...pickDefined(node, ARROW_KEYS) })
        applyInk(object)
        return object
      },
    },
  },
})

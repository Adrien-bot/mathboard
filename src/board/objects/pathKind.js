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

import { Path } from 'fabric'
import { defineKind } from '../kinds/defineKind.js'
import { isFabricType } from '../kinds/fabricType.js'
import { DRAWABLE_CAPABILITIES } from '../capabilities.js'
import { ACTION_DELETE, ACTION_DUPLICATE } from '../../config/selectionActionIds.js'
import { invalidPathField } from './shapeGeometry.js'
import { strokePathData } from './strokeFreeze.js'

/** Pen stroke. */
export const pathKind = defineKind({
  kind: 'path',
  matches: (object) => isFabricType(object, 'Path'),
  capabilities: DRAWABLE_CAPABILITIES,
  selectionActions: [ACTION_DUPLICATE, ACTION_DELETE],
  read: (object, ctx) => ({ type: 'path', path: strokePathData(object), ...ctx.common(object) }),
  nodeTypes: {
    path: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['path'],
      validate(node, check, path) {
        // A point array already checked (same array, same length) is skipped.
        const cache = check.pathCache
        const cached = cache && Array.isArray(node.path) ? cache.get(node.path) : null
        if (cached?.valid && cached.length === node.path.length) return
        const invalidField = invalidPathField(node.path)
        if (invalidField) check.fail(`Invalid path at ${path}.${invalidField}.`)
        if (cache) {
          const entry = cached && cached.length === node.path.length ? cached : { length: node.path.length }
          entry.valid = true
          cache.set(node.path, entry)
        }
      },
      materialize(node, { transform, style, applyInk, dispose }) {
        // Pen strokes omit fill historically; Fabric Path would otherwise paint solid black.
        const object = new Path(node.path, { ...style, ...(style.fill === undefined && { fill: null }), ...transform })
        // Finite input coordinates may still overflow Fabric's bounds calculation.
        if (['left', 'top', 'width', 'height'].some((key) => !Number.isFinite(object[key]))) {
          dispose(object)
          throw new Error('Path bounds must be finite.')
        }
        applyInk(object)
        return object
      },
    },
  },
})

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

import { Group } from 'fabric'
import { defineKind } from '../kinds/defineKind.js'
import { isFabricType } from '../kinds/fabricType.js'
import { GROUP_CAPABILITIES } from '../capabilities.js'
import { ACTION_DELETE, ACTION_DUPLICATE, ACTION_UNGROUP } from '../../config/selectionActionIds.js'

/**
 * Objects grouped by the user. Formula, plot and matrix objects are Fabric
 * groups too; they come earlier in the inventory, so they never reach here.
 */
export const groupKind = defineKind({
  kind: 'group',
  matches: (object) => isFabricType(object, 'Group', 'group'),
  capabilities: GROUP_CAPABILITIES,
  selectionActions: [ACTION_UNGROUP, ACTION_DUPLICATE, ACTION_DELETE],
  read: (object, ctx) => ({
    type: 'group',
    objects: (typeof object.getObjects === 'function' ? object.getObjects() : []).map(ctx.readChild),
    ...ctx.common(object),
  }),
  nodeTypes: {
    group: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['objects'],
      // Children are validated by the caller, which tracks depth, ids and cycles.
      validate(node, check, path) {
        if (!Array.isArray(node.objects)) check.fail(`Expected objects array at ${path}.objects.`)
      },
      async materialize(node, { transform, style, applyInk, materializeChild, dispose }) {
        const children = []
        let object
        try {
          for (const child of node.objects || []) children.push(await materializeChild(child))
          object = new Group(children, { ...transform, ...style, subTargetCheck: false, interactive: false })
        } catch (error) {
          children.forEach((child) => dispose(child))
          throw error
        }
        applyInk(object)
        return object
      },
    },
  },
})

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

import { defineKind } from '../board/kinds/defineKind.js'
import { IMAGE_CAPABILITIES } from '../board/capabilities.js'
import { STYLE_KEYS } from '../board/objects/constants.js'
import { ACTION_DELETE, ACTION_DUPLICATE, ACTION_IMAGE_LOCK } from '../config/selectionActionIds.js'
import { imageSemanticProps, validateImageSpec } from './imageSpec.js'

/** Picture or PDF page, kept as a data URL in a BoardImage. Not in stamps, not creatable by agents. */
export const imageKind = defineKind({
  kind: 'image',
  matches: (object) => object.objectKind === 'image' && typeof object.mathboardImageSrc === 'string',
  capabilities: IMAGE_CAPABILITIES,
  selectionActions: [ACTION_IMAGE_LOCK, ACTION_DUPLICATE, ACTION_DELETE],
  read(object, ctx) {
    // A picture has no ink: keep placement and opacity, not Fabric's paint defaults.
    const { opacity, ...placement } = ctx.placement(object)
    for (const key of STYLE_KEYS) delete placement[key]
    return {
      type: 'image', ...imageSemanticProps(object), ...placement,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    }
  },
  nodeTypes: {
    image: {
      since: { document: 4, stamp: null },
      label: 'Pictures',
      agentCreatable: false,
      validate: (node, check, path) => check.spec(validateImageSpec, node, ` At ${path}.`),
      async materialize(node, { options }) {
        const { buildImageObject } = await import('./BoardImage.js')
        return buildImageObject(node, options.loadImage ? { loadImage: options.loadImage } : undefined)
      },
    },
  },
})

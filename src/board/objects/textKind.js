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

import { IText, Textbox } from 'fabric'
import { defineKind } from '../kinds/defineKind.js'
import { isFabricType } from '../kinds/fabricType.js'
import { pickDefined } from '../kinds/pick.js'
import { TEXT_CAPABILITIES } from '../capabilities.js'
import { ACTION_DELETE, ACTION_DUPLICATE } from '../../config/selectionActionIds.js'
import { TEXT_KEYS } from './constants.js'

const TEXT_TYPES = ['IText', 'Text', 'Textbox', 'i-text', 'text', 'textbox']

/** Text typed with the Text tool: IText, or a Textbox when it has a width. */
export const textKind = defineKind({
  kind: 'text',
  matches: (object) => isFabricType(object, ...TEXT_TYPES),
  capabilities: TEXT_CAPABILITIES,
  selectionActions: [ACTION_DUPLICATE, ACTION_DELETE],
  read: (object, ctx) => ({
    type: 'text',
    text: object.text ?? '',
    ...pickDefined(object, TEXT_KEYS),
    ...(isFabricType(object, 'Textbox', 'textbox') ? { width: object.width } : {}),
    ...ctx.common(object),
  }),
  nodeTypes: {
    text: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['text', 'width', ...TEXT_KEYS],
      validate(node, check, path) {
        if (typeof node.text !== 'string') check.fail(`Expected text string at ${path}.text.`)
        check.maxLength(node.text, check.limits.text, `${path}.text`)
        if (check.positiveTextWidth) {
          if (node.width !== undefined) check.positive(node.width, `${path}.width`)
        } else {
          check.optionalNumber(node, 'width', path)
        }
        // 'create' checks these fields in its own key whitelist (validateCreateSpec.js).
        if (check.isCreate) return
        for (const key of ['fontSize', 'lineHeight', 'charSpacing']) check.optionalNumber(node, key, path)
        for (const key of ['fontFamily', 'fontWeight', 'fontStyle', 'textAlign']) check.optionalString(node, key, path)
        for (const key of ['underline', 'linethrough', 'overline']) check.optionalBoolean(node, key, path)
      },
      materialize(node, { transform, style, applyInk }) {
        const props = { ...style, ...transform, fontFamily: 'Arial', ...pickDefined(node, TEXT_KEYS) }
        const object = node.width === undefined ? new IText(node.text, props) : new Textbox(node.text, { ...props, width: node.width })
        applyInk(object)
        return object
      },
    },
  },
})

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
import { FORMULA_CAPABILITIES } from '../board/capabilities.js'
import { ACTION_DELETE, ACTION_DUPLICATE, ACTION_EDIT } from '../config/selectionActionIds.js'
import { FORMULA_TYPE } from './constants.js'

/** LaTeX formula, rendered by MathJax into a FormulaObject. */
export const formulaKind = defineKind({
  kind: 'formula',
  matches: (object) => object.formulaType === FORMULA_TYPE
    || (object.objectKind === 'formula' && typeof object.latex === 'string'),
  capabilities: FORMULA_CAPABILITIES,
  selectionActions: [ACTION_EDIT, ACTION_DUPLICATE, ACTION_DELETE],
  read(object, ctx) {
    if (typeof object.latex !== 'string' || !object.latex.trim()) throw new Error('Formula is missing latex.')
    return { type: 'formula', latex: object.latex, ...ctx.common(object) }
  },
  nodeTypes: {
    formula: {
      since: { document: 1, stamp: 1 },
      agentCreatable: true,
      createKeys: ['latex'],
      validate(node, check, path) {
        if (typeof node.latex !== 'string' || !node.latex.trim()) check.fail(`Expected non-empty latex at ${path}.latex.`)
        check.maxLength(node.latex, check.limits.latex, `${path}.latex`)
      },
      async materialize(node, { transform, style, options }) {
        const object = await options.buildFormula({
          latex: node.latex,
          ...transform,
          ...style,
          mathboardInkMode: node.mathboardInkMode,
        })
        if (!object) throw new Error('Formula render failed.')
        // Keep AUTO/FIXED ink mode, but never restore `mathboardRenderedInkIsLight`:
        // it describes the bitmap the current renderer just produced, and a stale
        // stamp value would make syncInk() invert a correct image on cross-theme import.
        if (node.mathboardInkMode !== undefined) object.mathboardInkMode = node.mathboardInkMode
        return object
      },
    },
  },
})

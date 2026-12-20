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
import {
  ACTION_DELETE, ACTION_DUPLICATE, ACTION_MATRIX_ADD_COLUMN, ACTION_MATRIX_ADD_ROW, ACTION_MATRIX_BORDER,
  ACTION_MATRIX_REMOVE_COLUMN, ACTION_MATRIX_REMOVE_ROW, ACTION_MATRIX_TO_FORMULA,
} from '../config/selectionActionIds.js'
import { MATRIX_KEYS, matrixSemanticProps, validateMatrixSpec } from './matrixSpec.js'

/** Matrix or table, drawn from its matrixSpec into a MatrixObject. */
export const matrixKind = defineKind({
  kind: 'matrix',
  matches: (object) => object.objectKind === 'matrix' && Boolean(object.matrixSpec),
  capabilities: FORMULA_CAPABILITIES,
  selectionActions: [
    ACTION_MATRIX_BORDER, ACTION_MATRIX_TO_FORMULA,
    ACTION_MATRIX_ADD_ROW, ACTION_MATRIX_REMOVE_ROW,
    ACTION_MATRIX_ADD_COLUMN, ACTION_MATRIX_REMOVE_COLUMN,
    ACTION_DUPLICATE, ACTION_DELETE,
  ],
  read(object, ctx) {
    const node = { type: 'matrix', ...matrixSemanticProps(object.matrixSpec), ...ctx.common(object) }
    // The group itself is unpainted; a FIXED matrix keeps its colour as `stroke`.
    if (object.mathboardInkMode === 'fixed' && object.matrixBoardInk) node.stroke = object.matrixBoardInk
    return node
  },
  nodeTypes: {
    matrix: {
      since: { document: 3, stamp: 3 },
      label: 'Matrices',
      agentCreatable: true,
      createKeys: MATRIX_KEYS,
      validate: (node, check) => check.spec(validateMatrixSpec, node),
      async materialize(node) {
        const [{ buildMatrixObject }, { whenMatrixFontsReady }, { renderMatrixCellFormulas }] = await Promise.all([
          import('./MatrixObject.js'),
          import('./matrixFontRegistry.js'),
          import('./matrixCellFormulas.js'),
        ])
        const [cellFormulas] = await Promise.all([
          renderMatrixCellFormulas(matrixSemanticProps(node)),
          whenMatrixFontsReady(),
        ])
        return buildMatrixObject(node, { cellFormulas })
      },
    },
  },
})

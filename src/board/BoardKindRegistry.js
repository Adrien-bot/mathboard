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

import { UNKNOWN_CAPABILITIES } from './capabilities.js'
import { kindDefinition, kindOfObject } from './kinds/index.js'
import { isActiveSelection } from './kinds/fabricType.js'
import { formulaKind } from '../formulas/formulaKind.js'
import { plotKind } from '../plots/plotKind.js'
import { matrixKind } from '../matrices/matrixKind.js'
import { imageKind } from '../images/imageKind.js'
import { shapeKind } from './objects/shapeKind.js'
import { textKind } from './objects/textKind.js'
import { pathKind } from './objects/pathKind.js'

/**
 * MathBoard semantic kinds. Distinct from Fabric runtime types: a Formula is
 * a Fabric Group while remaining kind `formula`. Each kind (except
 * activeSelection and unknown) is defined in the inventory board/kinds/index.js.
 */
export const BOARD_OBJECT_KINDS = Object.freeze({
  FORMULA: 'formula',
  PLOT: 'plot',
  MATRIX: 'matrix',
  IMAGE: 'image',
  GROUP: 'group',
  ACTIVE_SELECTION: 'activeSelection',
  TEXT: 'text',
  PATH: 'path',
  SHAPE: 'shape',
  UNKNOWN: 'unknown',
})

/**
 * Answers "what kind of board object is this?" (formula, plot, matrix,
 * group, shape...) for a Fabric object. The answers come from the kind
 * definitions in kinds/index.js; never infer a kind from the Fabric class.
 */
export class BoardKindRegistry {
  isActiveSelection(object) {
    return isActiveSelection(object)
  }

  isFormula(object) {
    return Boolean(object) && !isActiveSelection(object) && formulaKind.matches(object)
  }

  isPlot(object) { return Boolean(object) && plotKind.matches(object) }

  isMatrix(object) { return Boolean(object) && matrixKind.matches(object) }

  isImage(object) { return Boolean(object) && imageKind.matches(object) }

  isArrow(object) {
    return Boolean(object && object.mathboardShapeType === 'arrow')
  }

  isBoardGroup(object) {
    return this.kindOf(object) === BOARD_OBJECT_KINDS.GROUP
  }

  isText(object) {
    return Boolean(object) && textKind.matches(object)
  }

  isPath(object) {
    return Boolean(object) && pathKind.matches(object)
  }

  isShape(object) {
    return Boolean(object) && shapeKind.matches(object)
  }

  /** Kind id of the object; order of the inventory decides ties (Formula before Group). */
  kindOf(object) {
    if (!object) return null
    if (isActiveSelection(object)) return BOARD_OBJECT_KINDS.ACTIVE_SELECTION
    return kindOfObject(object)?.kind ?? BOARD_OBJECT_KINDS.UNKNOWN
  }

  capabilitiesOf(object) {
    return kindDefinition(this.kindOf(object))?.capabilities ?? UNKNOWN_CAPABILITIES
  }
}

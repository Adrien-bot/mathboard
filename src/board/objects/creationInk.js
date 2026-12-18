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

import { normalizeHexColor } from '../../config/colors.js'
import { INK_MODE_FIXED } from '../../config/themes.js'

/**
 * Rule for new elements (docs/element-colour.md): anything the user creates
 * takes the colour selected in the toolbar, like pen strokes and text. With no
 * colour selected it keeps the automatic board ink that follows the theme.
 *
 * Element types opt OUT here, explicitly. Everything else follows the rule,
 * so a new element type gets it by default.
 *  - group: stamps keep the colours stored in the stamp.
 *  - image: pictures have pixels, not ink.
 *  - plot: graphs use the theme palette for axes, grid and curves.
 */
export const CREATION_INK_OPT_OUT = Object.freeze(['group', 'image', 'plot'])

/** Where each semantic type keeps its ink. Unlisted types use `stroke`. */
const INK_FIELD = Object.freeze({ text: 'fill', formula: 'fill' })

/**
 * Paint props to merge into a create spec for `type`, given the toolbar colour
 * (null = automatic board ink). Returns {} when the type opts out or no colour
 * is selected, so the object stays AUTO.
 *
 * @param {string} type semantic board type (`formula`, `matrix`, `rect`, ...)
 * @param {string|null|undefined} selectedColor
 */
export function creationInkProps(type, selectedColor) {
  if (CREATION_INK_OPT_OUT.includes(type)) return {}
  const color = normalizeHexColor(selectedColor)
  if (!color) return {}
  return { [INK_FIELD[type] || 'stroke']: color, mathboardInkMode: INK_MODE_FIXED }
}

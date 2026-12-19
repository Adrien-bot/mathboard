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

/**
 * Inventory of every object kind on the board.
 *
 * This is the one place that lists what exists. Each kind is defined next to
 * its feature (see defineKind.js for what a kind contains):
 *
 *   kind      node types                                       defined in
 *   formula   formula                                          src/formulas/formulaKind.js
 *   plot      plot                                             src/plots/plotKind.js
 *   matrix    matrix                                           src/matrices/matrixKind.js
 *   image     image                                            src/images/imageKind.js
 *   shape     rect, circle, ellipse, polygon, line, arrow      src/board/objects/shapeKind.js
 *   group     group                                            src/board/objects/groupKind.js
 *   text      text                                             src/board/objects/textKind.js
 *   path      path                                             src/board/objects/pathKind.js
 *
 * To add a kind: write its file with defineKind(), add it to BOARD_KINDS
 * below, and add a row to the table above.
 */

import { formulaKind } from '../../formulas/formulaKind.js'
import { plotKind } from '../../plots/plotKind.js'
import { matrixKind } from '../../matrices/matrixKind.js'
import { imageKind } from '../../images/imageKind.js'
import { shapeKind } from '../objects/shapeKind.js'
import { groupKind } from '../objects/groupKind.js'
import { textKind } from '../objects/textKind.js'
import { pathKind } from '../objects/pathKind.js'

/**
 * Every kind, in matching order. The order is binding: formula, plot and
 * matrix objects are Fabric groups, so they must match before `group`; an
 * arrow is a Fabric path, so `shape` must match before `path`.
 */
export const BOARD_KINDS = Object.freeze([
  formulaKind,
  plotKind,
  matrixKind,
  imageKind,
  shapeKind,
  groupKind,
  textKind,
  pathKind,
])

const KINDS_BY_ID = new Map(BOARD_KINDS.map((definition) => [definition.kind, definition]))

/** node type -> { kind, type, ...NodeTypeDefinition } */
const NODE_TYPES = new Map(BOARD_KINDS.flatMap((definition) =>
  Object.entries(definition.nodeTypes).map(([type, nodeType]) => [type, Object.freeze({ ...nodeType, type, kind: definition.kind })])))

/** Every node type a saved board may contain. */
export const DOCUMENT_NODE_TYPES = Object.freeze([...NODE_TYPES.keys()])

/** Node types a stamp may contain. */
export const STAMP_NODE_TYPES = Object.freeze(DOCUMENT_NODE_TYPES.filter((type) => NODE_TYPES.get(type).since.stamp !== null))

/** Node types an agent `create` call may use (must equal the public BOARD_OBJECT_TYPES list). */
export const AGENT_NODE_TYPES = Object.freeze(DOCUMENT_NODE_TYPES.filter((type) => NODE_TYPES.get(type).agentCreatable))

/** The kind definition for a kind id ('formula', 'shape', ...), or null. */
export function kindDefinition(kind) {
  return KINDS_BY_ID.get(kind) ?? null
}

/**
 * The kind definition this Fabric object belongs to, or null.
 * ActiveSelection is not a kind: callers handle it first (BoardObjectPolicy).
 */
export function kindOfObject(object) {
  if (!object) return null
  return BOARD_KINDS.find((definition) => definition.matches(object)) ?? null
}

/** The definition of a node type ('rect', 'matrix', ...), or null. */
export function nodeTypeDefinition(type) {
  return NODE_TYPES.get(type) ?? null
}

/**
 * Lowest format version able to describe these nodes, groups included.
 * @param {object[]} nodes
 * @param {'document'|'stamp'} format
 * @param {number} base version when no node needs more
 */
export function formatVersionFor(nodes, format, base) {
  let version = base
  for (const node of nodes) {
    version = Math.max(version, NODE_TYPES.get(node?.type)?.since[format] || base)
    if (node?.type === 'group') version = Math.max(version, formatVersionFor(node.objects || [], format, base))
  }
  return version
}

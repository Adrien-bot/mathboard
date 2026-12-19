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
 * A *kind* is one family of board objects that behave the same in the app
 * (formula, plot, matrix, picture, shape, text, path, group). Each kind is
 * defined once, next to its feature, with defineKind(). The full list is the
 * inventory in ./index.js.
 *
 * A kind owns one or more *node types*: the format of one object in a saved
 * board, a stamp, the live view or an agent `create` call. The shape kind,
 * for example, owns rect, circle, ellipse, polygon, line and arrow.
 *
 * @typedef {object} ReadContext
 * @property {(object: object) => object} common position, style and ink mode
 * @property {(object: object) => object} placement position and style only, no ink mode
 * @property {(child: object) => object} readChild reads a child of a group
 *
 * @typedef {object} MaterializeContext
 * @property {object} transform position keys from the node
 * @property {object} style style keys from the node (null paint kept)
 * @property {object} options options given to materializeBoardObject (buildFormula, buildPlot, loadImage...)
 * @property {(object: object) => void} applyInk copies the node's ink mode onto the object
 * @property {(child: object) => Promise<object>} materializeChild builds a child of a group
 * @property {(object: object) => void} dispose disposes a half-built object
 *
 * @typedef {object} NodeTypeDefinition
 * @property {{ document: number, stamp: number|null }} since first format version
 *   that knows this type; stamp null = never allowed in stamps
 * @property {string} [label] plural name used in "<label> require Stamp vN." messages
 * @property {boolean} agentCreatable part of the public agent/MCP `create` contract
 * @property {readonly string[]} [createKeys] type-specific keys a `create` call may set
 * @property {(node: object, check: ReturnType<import('./check.js').createCheck>, path: string) => void} validate
 * @property {(node: object, ctx: MaterializeContext) => object|Promise<object>} materialize
 *
 * @typedef {object} KindDefinition
 * @property {string} kind id, one of BOARD_OBJECT_KINDS
 * @property {(object: object) => boolean} matches is this Fabric object of my kind?
 *   Tried in inventory order, so it may assume earlier kinds did not match.
 * @property {Readonly<Record<string, boolean>>} capabilities see board/capabilities.js
 * @property {readonly string[]} selectionActions selection panel buttons, before "Save as stamp"
 * @property {(object: object, ctx: ReadContext) => object} read Fabric object -> node (without id)
 * @property {Record<string, NodeTypeDefinition>} nodeTypes
 */

const KIND_MEMBERS = ['kind', 'matches', 'capabilities', 'selectionActions', 'read', 'nodeTypes']
const NODE_TYPE_MEMBERS = ['since', 'agentCreatable', 'validate', 'materialize']

/**
 * Checks a kind definition is complete and freezes it.
 * @param {KindDefinition} definition
 * @returns {Readonly<KindDefinition>}
 */
export function defineKind(definition) {
  for (const member of KIND_MEMBERS) {
    if (definition[member] === undefined) throw new Error(`Kind "${definition.kind}" is missing "${member}".`)
  }
  for (const [type, nodeType] of Object.entries(definition.nodeTypes)) {
    for (const member of NODE_TYPE_MEMBERS) {
      if (nodeType[member] === undefined) throw new Error(`Node type "${type}" of kind "${definition.kind}" is missing "${member}".`)
    }
    if (nodeType.agentCreatable && !nodeType.createKeys) throw new Error(`Node type "${type}" can be created but lists no createKeys.`)
    Object.freeze(nodeType)
  }
  Object.freeze(definition.nodeTypes)
  return Object.freeze(definition)
}

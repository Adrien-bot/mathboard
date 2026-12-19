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

import { ensureMathBoardObjectId } from '../ids.js'
import { nodeTypeDefinition } from '../kinds/index.js'
import { STYLE_KEYS, TRANSFORM_KEYS } from './constants.js'

function pickDefined(source, keys) {
  const out = {}
  keys.forEach((key) => {
    if (source[key] !== undefined && source[key] !== null) {
      out[key] = source[key]
    }
  })
  return out
}

/** Keep `null` fill/stroke — Fabric Path defaults fill to solid black otherwise. */
function pickStyle(source) {
  const out = {}
  STYLE_KEYS.forEach((key) => {
    if (source[key] !== undefined) {
      out[key] = source[key]
    }
  })
  return out
}

function applyInkMetadata(object, node) {
  if (node.mathboardInkMode !== undefined) {
    object.mathboardInkMode = node.mathboardInkMode
  }
  if (node.mathboardRenderedInkIsLight !== undefined) {
    object.mathboardRenderedInkIsLight = node.mathboardRenderedInkIsLight
  }
}

function applyIdentity(object, node, { restoreIds = false } = {}) {
  if (restoreIds && typeof node.id === 'string' && node.id.length > 0) {
    ensureMathBoardObjectId(object, node.id)
  } else if (restoreIds) {
    ensureMathBoardObjectId(object)
  }
}

export function disposeMaterializedObject(object, seen = new Set()) {
  if (!object || seen.has(object)) return
  seen.add(object)
  object.getObjects?.().forEach(child => disposeMaterializedObject(child, seen))
  try { object.dispose?.() } catch { /* Preserve the original materialization failure. */ }
}

/**
 * Materialize one semantic node into a Fabric object (off-canvas).
 *
 * @param {object} node
 * @param {{ buildFormula: Function, restoreIds?: boolean }} options
 * @returns {Promise<object>}
 */
export async function materializeBoardObject(node, options = {}) {
  options.beforeNode?.()
  const buildFormula = options.buildFormula
  if (typeof buildFormula !== 'function') {
    throw new Error('Formula builder is required.')
  }

  const nodeType = nodeTypeDefinition(node.type)
  if (!nodeType) throw new Error(`Cannot materialize type "${node.type}".`)
  // Each node type builds its own Fabric object (see board/kinds/index.js).
  let object = nodeType.materialize(node, {
    transform: pickDefined(node, TRANSFORM_KEYS),
    style: pickStyle(node),
    options,
    applyInk: (target) => applyInkMetadata(target, node),
    materializeChild: (child) => materializeBoardObject(child, options),
    dispose: (target) => disposeMaterializedObject(target),
  })
  // Synchronous builders (shapes, text, paths) add no extra microtask, as before.
  if (typeof object?.then === 'function') object = await object

  applyIdentity(object, node, options)
  return object
}

/**
 * @param {object[]} specs
 * @param {{ buildFormula: Function, restoreIds?: boolean }} options
 * @returns {Promise<object[]>}
 */
export async function materializeBoardObjects(specs, options = {}) {
  const objects = []
  try {
    for (const node of specs) {
      objects.push(await materializeBoardObject(node, options))
    }
  } catch (error) {
    objects.forEach(object => disposeMaterializedObject(object))
    throw error
  }
  return objects
}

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

import { util } from 'fabric'
import { BoardObjectPolicy } from '../BoardObjectPolicy.js'
import { ensureMathBoardObjectId, getMathBoardObjectId } from '../ids.js'
import { kindDefinition } from '../kinds/index.js'
import { isActiveSelection } from '../kinds/fabricType.js'
import { STYLE_KEYS, TRANSFORM_KEYS } from './constants.js'

const defaultPolicy = new BoardObjectPolicy()

const PLANE_RESTORE_KEYS = [
  'left',
  'top',
  'scaleX',
  'scaleY',
  'skewX',
  'skewY',
  'angle',
  'flipX',
  'flipY',
]

function pickDefined(source, keys) {
  const out = {}
  keys.forEach((key) => {
    if (source[key] !== undefined && source[key] !== null) {
      out[key] = Array.isArray(source[key]) ? source[key].slice() : source[key]
    }
  })
  return out
}

/** Style props where `null` is meaningful (no paint). */
function pickStyle(source) {
  const out = {}
  STYLE_KEYS.forEach((key) => {
    const value = source[key]
    if (value === undefined) return
    out[key] = Array.isArray(value) ? value.slice() : value
  })
  return out
}

/**
 * Canvas-plane transform/style snapshot. Mirrors history/commandLog.snapshotObject
 * for ActiveSelection members without permanently mutating runtime.
 */
function canvasPlaneProps(object) {
  const group = object.group
  if (!isActiveSelection(group)) {
    return {
      ...pickDefined(object, TRANSFORM_KEYS),
      ...pickStyle(object),
    }
  }

  const saved = {}
  PLANE_RESTORE_KEYS.forEach((key) => {
    saved[key] = object[key]
  })
  try {
    util.sendObjectToPlane(object, group.calcTransformMatrix())
    return {
      ...pickDefined(object, TRANSFORM_KEYS),
      ...pickStyle(object),
    }
  } finally {
    object.set(saved)
    object.setCoords()
  }
}

function commonProps(object) {
  const props = canvasPlaneProps(object)
  if (object.mathboardInkMode !== undefined) {
    props.mathboardInkMode = object.mathboardInkMode
  }
  if (object.mathboardRenderedInkIsLight !== undefined) {
    props.mathboardRenderedInkIsLight = object.mathboardRenderedInkIsLight
  }
  return props
}

/**
 * Read one Fabric object as an internal semantic board object.
 * ActiveSelection is rejected — callers must pass members.
 *
 * @param {object} object
 * @param {{ boardObjectPolicy?: BoardObjectPolicy, includeId?: boolean, ensureId?: boolean }} [options]
 * @returns {object}
 */
export function readSemanticBoardObject(object, options = {}) {
  if (!object) {
    throw new Error('Missing object.')
  }

  if (isActiveSelection(object)) {
    throw new Error('ActiveSelection cannot be serialized; export its members.')
  }

  const policy = options.boardObjectPolicy || defaultPolicy
  const includeId = options.includeId !== false
  const ensureId = options.ensureId !== false

  let id = null
  if (includeId) {
    id = ensureId ? ensureMathBoardObjectId(object) : getMathBoardObjectId(object)
  }

  const definition = kindDefinition(policy.kindOf(object))
  if (!definition) throw new Error(`Cannot export object type "${object.type}".`)
  // Each kind reads its own fields (see board/kinds/index.js).
  const node = definition.read(object, {
    common: commonProps,
    placement: canvasPlaneProps,
    readChild: (child) => readSemanticBoardObject(child, options),
  })
  return includeId && id ? { id, ...node } : node
}

/**
 * Stamp adapter: semantic node without identity.
 */
export function toStampNode(semantic) {
  if (!semantic || typeof semantic !== 'object') return semantic
  const { id, objects, ...rest } = semantic
  void id
  if (semantic.type === 'group' && Array.isArray(objects)) {
    return { ...rest, type: 'group', objects: objects.map(toStampNode) }
  }
  return { ...rest, type: semantic.type }
}

/** BoardDocument deliberately excludes renderer-only legacy polarity. */
export function toBoardDocumentNode(semantic) {
  if (!semantic || typeof semantic !== 'object') return semantic
  const { mathboardRenderedInkIsLight, objects, ...rest } = semantic
  void mathboardRenderedInkIsLight
  return objects ? { ...rest, objects: objects.map(toBoardDocumentNode) } : rest
}

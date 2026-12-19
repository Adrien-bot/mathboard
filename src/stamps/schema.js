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

import { hasValidShapeGeometry } from '../board/objects/shapeGeometry.js'
import { STAMP_NODE_TYPES, nodeTypeDefinition } from '../board/kinds/index.js'
import { CHECK_PROFILES, createCheck, validateCommonProps } from '../board/kinds/check.js'
import { BOARD_LATEX_MAX_LENGTH, BOARD_TEXT_MAX_LENGTH } from '../board/persistence/schema.js'

/** Legacy Stamp wire version; keep emitting it for plot-free selections. */
export const STAMP_VERSION = 1
/** Semantic plots require a new version so older readers reject them safely. */
export const STAMP_PLOT_VERSION = 2
/** Matrices are unknown to v2 readers. */
export const STAMP_MATRIX_VERSION = 3

/** Max UTF-8 byte length of the decoded JSON document. */
export const STAMP_MAX_BYTES = 256 * 1024

/** Node types a stamp may contain (every kind whose `since.stamp` is set). */
export { STAMP_NODE_TYPES }

export const STAMP_ERROR_CODES = Object.freeze({
  EMPTY: 'stamp_empty',
  INVALID_ENCODING: 'stamp_invalid_encoding',
  TOO_LARGE: 'stamp_too_large',
  INVALID_JSON: 'stamp_invalid_json',
  UNSUPPORTED_VERSION: 'stamp_unsupported_version',
  INVALID_SHAPE: 'stamp_invalid_shape',
  UNKNOWN_TYPE: 'stamp_unknown_type',
  MATERIALIZE_FAILED: 'stamp_materialize_failed',
  FORMULA_RENDER_FAILED: 'stamp_formula_render_failed',
})

const ERROR_MESSAGES = Object.freeze({
  [STAMP_ERROR_CODES.EMPTY]: 'Stamp payload is empty.',
  [STAMP_ERROR_CODES.INVALID_ENCODING]: 'Stamp link is corrupted or not valid base64url.',
  [STAMP_ERROR_CODES.TOO_LARGE]: `Stamp payload exceeds the ${STAMP_MAX_BYTES} byte limit.`,
  [STAMP_ERROR_CODES.INVALID_JSON]: 'Stamp payload is not valid JSON.',
  [STAMP_ERROR_CODES.UNSUPPORTED_VERSION]: 'This stamp version is not supported.',
  [STAMP_ERROR_CODES.INVALID_SHAPE]: 'Stamp payload has an invalid structure.',
  [STAMP_ERROR_CODES.UNKNOWN_TYPE]: 'Stamp contains an unsupported object type.',
  [STAMP_ERROR_CODES.MATERIALIZE_FAILED]: 'Could not recreate stamp objects.',
  [STAMP_ERROR_CODES.FORMULA_RENDER_FAILED]: 'A formula in the stamp could not be rendered.',
})

export class StampError extends Error {
  constructor(code, detail) {
    const base = ERROR_MESSAGES[code] || 'Stamp error.'
    super(detail ? `${base} ${detail}` : base)
    this.name = 'StampError'
    this.code = code
  }
}

export function stampErrorMessage(code, detail) {
  return new StampError(code, detail).message
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Stamps get the same rules as saved boards (full path check, text and LaTeX
 * caps), plus a positive text width. See board/kinds/check.js.
 */
const stampCheck = createCheck({
  profile: CHECK_PROFILES.STAMP,
  invalid: (detail) => new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, detail),
  tooLarge: (detail) => new StampError(STAMP_ERROR_CODES.TOO_LARGE, detail),
  limits: { text: BOARD_TEXT_MAX_LENGTH, latex: BOARD_LATEX_MAX_LENGTH },
})

function validateNode(node, path, depth, version) {
  if (depth > 32) {
    throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, 'Stamp nesting is too deep.')
  }
  if (!isPlainObject(node)) {
    throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, `Expected an object at ${path}.`)
  }
  if (typeof node.type !== 'string' || !STAMP_NODE_TYPES.includes(node.type)) {
    throw new StampError(
      STAMP_ERROR_CODES.UNKNOWN_TYPE,
      `Unsupported type "${node.type}" at ${path}.`,
    )
  }
  const nodeType = nodeTypeDefinition(node.type)
  if (version < nodeType.since.stamp) {
    throw new StampError(STAMP_ERROR_CODES.UNSUPPORTED_VERSION, `${nodeType.label} require Stamp v${nodeType.since.stamp}.`)
  }

  validateCommonProps(node, path, stampCheck)
  if (!hasValidShapeGeometry(node)) stampCheck.fail(`Invalid shape geometry at ${path}.`)
  nodeType.validate(node, stampCheck, path)
  if (node.type === 'group') {
    node.objects.forEach((child, index) => {
      validateNode(child, `${path}.objects[${index}]`, depth + 1, version)
    })
  }
}

export function validateStampDocument(doc) {
  if (!isPlainObject(doc)) {
    throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, 'Root must be an object.')
  }
  if (![STAMP_VERSION, STAMP_PLOT_VERSION, STAMP_MATRIX_VERSION].includes(doc.version)) {
    throw new StampError(
      STAMP_ERROR_CODES.UNSUPPORTED_VERSION,
      `Got version ${JSON.stringify(doc.version)}.`,
    )
  }
  if (!Array.isArray(doc.objects)) {
    throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, 'Root.objects must be an array.')
  }
  if (doc.objects.length < 1) {
    throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, 'Stamp must contain at least one object.')
  }
  doc.objects.forEach((node, index) => {
    validateNode(node, `objects[${index}]`, 0, doc.version)
  })
  return doc
}

export function utf8ByteLength(text) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length
  }
  // Fallback for unusual environments.
  return unescape(encodeURIComponent(text)).length
}

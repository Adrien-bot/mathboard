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

import { hasValidShapeGeometry } from '../objects/shapeGeometry.js'

import { DOCUMENT_NODE_TYPES, formatVersionFor, nodeTypeDefinition } from '../kinds/index.js'
import { CHECK_PROFILES, createCheck, validateCommonProps } from '../kinds/check.js'

export const BOARD_DOCUMENT_FORMAT = 'mathboard-board'
export const BOARD_DOCUMENT_VERSION = 1
export const BOARD_DOCUMENT_PLOT_VERSION = 2
/** Matrices are unknown to v2 readers, so documents containing one are v3. */
export const BOARD_DOCUMENT_MATRIX_VERSION = 3
/** Pictures are unknown to v3 readers, so documents containing one are v4. */
export const BOARD_DOCUMENT_IMAGE_VERSION = 4
export const BOARD_DOCUMENT_SUPPORTED_VERSIONS = [1, 2, 3, 4]

/** Lowest document version able to describe these objects (from each kind's `since.document`). */
export function boardDocumentVersionForObjects(objects) {
  return formatVersionFor(objects, 'document', BOARD_DOCUMENT_VERSION)
}

export const BOARD_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024
export const BOARD_DOCUMENT_MAX_OBJECTS = 10000
export const BOARD_DOCUMENT_MAX_DEPTH = 32
export const BOARD_TEXT_MAX_LENGTH = 100000
export const BOARD_LATEX_MAX_LENGTH = 50000

export const BOARD_DOCUMENT_ERROR_CODES = Object.freeze({
  INVALID: 'board_document_invalid',
  UNSUPPORTED_VERSION: 'board_document_unsupported_version',
  UNKNOWN_TYPE: 'board_document_unknown_type',
  DUPLICATE_ID: 'board_document_duplicate_id',
  TOO_LARGE: 'board_document_too_large',
  MATERIALIZE_FAILED: 'board_document_materialize_failed',
  FORMULA_RENDER_FAILED: 'board_document_formula_render_failed',
})

const ERROR_MESSAGES = Object.freeze({
  [BOARD_DOCUMENT_ERROR_CODES.INVALID]: 'Board document is invalid.',
  [BOARD_DOCUMENT_ERROR_CODES.UNSUPPORTED_VERSION]: 'This board document version is not supported.',
  [BOARD_DOCUMENT_ERROR_CODES.UNKNOWN_TYPE]: 'Board document contains an unsupported object type.',
  [BOARD_DOCUMENT_ERROR_CODES.DUPLICATE_ID]: 'Board document contains duplicate object IDs.',
  [BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE]: 'Board document exceeds size limits.',
  [BOARD_DOCUMENT_ERROR_CODES.MATERIALIZE_FAILED]: 'Could not recreate board objects.',
  [BOARD_DOCUMENT_ERROR_CODES.FORMULA_RENDER_FAILED]: 'A formula in the board document could not be rendered.',
})

export class BoardDocumentError extends Error {
  constructor(code, detail, { cause } = {}) {
    const base = ERROR_MESSAGES[code] || 'Board document error.'
    super(detail ? `${base} ${detail}` : base, cause ? { cause } : undefined)
    this.name = 'BoardDocumentError'
    this.code = code
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validateNode(node, path, depth, seenIds, counters, check) {
  if (depth > BOARD_DOCUMENT_MAX_DEPTH) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      'Board document nesting is too deep.',
    )
  }
  if (!isPlainObject(node)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      `Expected an object at ${path}.`,
    )
  }
  if (typeof node.id !== 'string' || !node.id.length) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      `Expected non-empty id at ${path}.id.`,
    )
  }
  if (seenIds.has(node.id)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.DUPLICATE_ID,
      `Duplicate id "${node.id}" at ${path}.`,
    )
  }
  seenIds.add(node.id)
  counters.objects += 1
  if (counters.objects > BOARD_DOCUMENT_MAX_OBJECTS) {
    throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE)
  }

  const nodeType = typeof node.type === 'string' ? nodeTypeDefinition(node.type) : null
  if (!nodeType) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.UNKNOWN_TYPE,
      `Unsupported type "${node.type}" at ${path}.`,
    )
  }

  validateCommonProps(node, path, check)
  if (!hasValidShapeGeometry(node)) check.fail(`Invalid shape geometry at ${path}.`)
  nodeType.validate(node, check, path)
  if (node.type === 'group') {
    node.objects.forEach((child, index) => {
      validateNode(child, `${path}.objects[${index}]`, depth + 1, seenIds, counters, check)
    })
  }
}

export function utf8ByteLength(text) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length
  }
  return unescape(encodeURIComponent(text)).length
}

const PATH_KEY_BYTES = utf8ByteLength(',"path":')

/**
 * UTF-8 size of JSON.stringify(doc), without stringifying every stroke again.
 *
 * Pen strokes are most of a big board and their point arrays never change
 * after the stroke ends (Fabric replaces the array instead of editing it).
 * With `pathCache` (a WeakMap keyed by those arrays) the size of each
 * point array is computed once; the other properties are measured every
 * time. JSON.stringify adds no whitespace, so the total is exact.
 */
export function boardDocumentByteLength(doc, pathCache = null) {
  if (!pathCache || !Array.isArray(doc?.objects)) return utf8ByteLength(JSON.stringify(doc))
  let bytes = utf8ByteLength(JSON.stringify({ ...doc, objects: [] }))
  doc.objects.forEach((node, index) => {
    if (index > 0) bytes += 1
    const path = node?.type === 'path' && !node.objects ? node.path : null
    if (!Array.isArray(path) || !Object.prototype.hasOwnProperty.call(node, 'id')) {
      bytes += utf8ByteLength(JSON.stringify(node))
      return
    }
    let cached = pathCache.get(path)
    if (!cached || cached.length !== path.length) {
      cached = { length: path.length }
      pathCache.set(path, cached)
    }
    if (cached.bytes === undefined) cached.bytes = utf8ByteLength(JSON.stringify(path))
    const { path: _path, ...rest } = node
    void _path
    bytes += utf8ByteLength(JSON.stringify(rest)) + PATH_KEY_BYTES + cached.bytes
  })
  return bytes
}

/**
 * Validate a BoardDocument. Throws BoardDocumentError on failure.
 * `options.pathCache` speeds up the size check for documents built from
 * the live canvas (see boardDocumentByteLength); leave it out for documents
 * from files, links or the network.
 * @returns {object} the same document when valid
 */
export function validateBoardDocument(doc, options = {}) {
  if (!isPlainObject(doc)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      'Root must be an object.',
    )
  }
  if (doc.format !== BOARD_DOCUMENT_FORMAT) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      `Expected format "${BOARD_DOCUMENT_FORMAT}".`,
    )
  }
  if (!BOARD_DOCUMENT_SUPPORTED_VERSIONS.includes(doc.version)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.UNSUPPORTED_VERSION,
      `Got version ${JSON.stringify(doc.version)}.`,
    )
  }
  if (typeof doc.title !== 'string') {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      'Root.title must be a string.',
    )
  }
  if (!Array.isArray(doc.objects)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      'Root.objects must be an array.',
    )
  }

  if (boardDocumentByteLength(doc, options.pathCache || null) > BOARD_DOCUMENT_MAX_BYTES) {
    throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE)
  }

  const seenIds = new Set()
  const counters = { objects: 0 }
  const check = createCheck({
    profile: CHECK_PROFILES.DOCUMENT,
    invalid: (detail) => new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.INVALID, detail),
    tooLarge: () => new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE),
    limits: { text: BOARD_TEXT_MAX_LENGTH, latex: BOARD_LATEX_MAX_LENGTH },
    pathCache: options.pathCache || null,
  })
  doc.objects.forEach((node, index) => {
    validateNode(node, `objects[${index}]`, 0, seenIds, counters, check)
  })
  const required = boardDocumentVersionForObjects(doc.objects)
  if (doc.version < required) {
    const label = DOCUMENT_NODE_TYPES.map(nodeTypeDefinition).find((type) => type.since.document === required)?.label
    throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.UNSUPPORTED_VERSION,
      `${label} require BoardDocument v${required}.`)
  }
  return doc
}

export function createEmptyBoardDocument(title = 'Untitled board') {
  return {
    format: BOARD_DOCUMENT_FORMAT,
    version: BOARD_DOCUMENT_VERSION,
    title,
    objects: [],
  }
}

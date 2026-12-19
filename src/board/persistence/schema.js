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

import { validatePlotSpec } from '../../plots/plotSpec.js'
import { validateMatrixSpec } from '../../matrices/matrixSpec.js'
import { validateImageSpec } from '../../images/imageSpec.js'
import { hasValidShapeGeometry, invalidPathField } from '../objects/shapeGeometry.js'

import { BOARD_SEMANTIC_TYPES as BOARD_OBJECT_TYPES, STYLE_KEYS, TRANSFORM_KEYS } from '../objects/constants.js'

export const BOARD_DOCUMENT_FORMAT = 'mathboard-board'
export const BOARD_DOCUMENT_VERSION = 1
export const BOARD_DOCUMENT_PLOT_VERSION = 2
/** Matrices are unknown to v2 readers, so documents containing one are v3. */
export const BOARD_DOCUMENT_MATRIX_VERSION = 3
/** Pictures are unknown to v3 readers, so documents containing one are v4. */
export const BOARD_DOCUMENT_IMAGE_VERSION = 4
export const BOARD_DOCUMENT_SUPPORTED_VERSIONS = [1, 2, 3, 4]

const VERSION_FOR_TYPE = Object.freeze({
  plot: BOARD_DOCUMENT_PLOT_VERSION,
  matrix: BOARD_DOCUMENT_MATRIX_VERSION,
  image: BOARD_DOCUMENT_IMAGE_VERSION,
})

/** Lowest document version able to describe these objects. */
export function boardDocumentVersionForObjects(objects) {
  let version = BOARD_DOCUMENT_VERSION
  for (const node of objects) {
    version = Math.max(version, VERSION_FOR_TYPE[node?.type] || BOARD_DOCUMENT_VERSION)
    if (node?.type === 'group') version = Math.max(version, boardDocumentVersionForObjects(node.objects || []))
    if (version === BOARD_DOCUMENT_IMAGE_VERSION) return version
  }
  return version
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

function assertFiniteNumber(value, path) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      `Expected a finite number at ${path}.`,
    )
  }
}

function assertOptionalFiniteNumber(node, key, path) {
  if (node[key] === undefined || node[key] === null) return
  assertFiniteNumber(node[key], `${path}.${key}`)
}

function assertOptionalString(node, key, path) {
  if (node[key] === undefined || node[key] === null) return
  if (typeof node[key] !== 'string') {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      `Expected a string at ${path}.${key}.`,
    )
  }
}

function assertOptionalBoolean(node, key, path) {
  if (node[key] === undefined || node[key] === null) return
  if (typeof node[key] !== 'boolean') {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.INVALID,
      `Expected a boolean at ${path}.${key}.`,
    )
  }
}

function validateCommonProps(node, path) {
  TRANSFORM_KEYS.forEach((key) => {
    if (key === 'originX' || key === 'originY') {
      const origin = node[key]
      const names = key === 'originX' ? ['left', 'center', 'right'] : ['top', 'center', 'bottom']
      if (origin !== undefined && origin !== null && !names.includes(origin) && !Number.isFinite(origin)) {
        throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.INVALID, `Invalid origin at ${path}.${key}.`)
      }
      return
    }
    if (key === 'flipX' || key === 'flipY') {
      assertOptionalBoolean(node, key, path)
      return
    }
    assertOptionalFiniteNumber(node, key, path)
  })
  STYLE_KEYS.forEach((key) => {
    if (key === 'stroke' || key === 'fill' || key === 'strokeLineCap' || key === 'strokeLineJoin') {
      if (node[key] === undefined) return
      if (node[key] !== null && typeof node[key] !== 'string') {
        throw new BoardDocumentError(
          BOARD_DOCUMENT_ERROR_CODES.INVALID,
          `Expected a string or null at ${path}.${key}.`,
        )
      }
      return
    }
    if (key === 'strokeDashArray') {
      if (node[key] === undefined || node[key] === null) return
      if (!Array.isArray(node[key]) || node[key].some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
        throw new BoardDocumentError(
          BOARD_DOCUMENT_ERROR_CODES.INVALID,
          `Invalid strokeDashArray at ${path}.`,
        )
      }
      return
    }
    assertOptionalFiniteNumber(node, key, path)
  })
  assertOptionalString(node, 'mathboardInkMode', path)
}

function validateNode(node, path, depth, seenIds, counters) {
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

  if (typeof node.type !== 'string' || !BOARD_OBJECT_TYPES.includes(node.type)) {
    throw new BoardDocumentError(
      BOARD_DOCUMENT_ERROR_CODES.UNKNOWN_TYPE,
      `Unsupported type "${node.type}" at ${path}.`,
    )
  }

  validateCommonProps(node, path)
  if (!hasValidShapeGeometry(node)) throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.INVALID, `Invalid shape geometry at ${path}.`)

  switch (node.type) {
    case 'rect':
      assertOptionalFiniteNumber(node, 'width', path)
      assertOptionalFiniteNumber(node, 'height', path)
      assertOptionalFiniteNumber(node, 'rx', path)
      assertOptionalFiniteNumber(node, 'ry', path)
      break
    case 'arrow':
    case 'polygon':
    case 'ellipse':
      break
    case 'circle':
      assertOptionalFiniteNumber(node, 'radius', path)
      break
    case 'line':
      assertFiniteNumber(node.x1, `${path}.x1`)
      assertFiniteNumber(node.y1, `${path}.y1`)
      assertFiniteNumber(node.x2, `${path}.x2`)
      assertFiniteNumber(node.y2, `${path}.y2`)
      break
    case 'path': {
      // A point array already checked (same array, same length) is skipped.
      const cached = counters.pathCache && Array.isArray(node.path) ? counters.pathCache.get(node.path) : null
      if (cached?.valid && cached.length === node.path.length) break
      const invalidField = invalidPathField(node.path)
      if (invalidField) {
        throw new BoardDocumentError(
          BOARD_DOCUMENT_ERROR_CODES.INVALID,
          `Invalid path at ${path}.${invalidField}.`,
        )
      }
      if (counters.pathCache) {
        const entry = cached && cached.length === node.path.length ? cached : { length: node.path.length }
        entry.valid = true
        counters.pathCache.set(node.path, entry)
      }
      break
    }
    case 'text':
      if (typeof node.text !== 'string') {
        throw new BoardDocumentError(
          BOARD_DOCUMENT_ERROR_CODES.INVALID,
          `Expected text string at ${path}.text.`,
        )
      }
      if (node.text.length > BOARD_TEXT_MAX_LENGTH) {
        throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE)
      }
      assertOptionalFiniteNumber(node, 'width', path)
      assertOptionalFiniteNumber(node, 'fontSize', path)
      assertOptionalString(node, 'fontFamily', path)
      assertOptionalString(node, 'fontWeight', path)
      assertOptionalString(node, 'fontStyle', path)
      assertOptionalString(node, 'textAlign', path)
      assertOptionalFiniteNumber(node, 'lineHeight', path)
      assertOptionalFiniteNumber(node, 'charSpacing', path)
      assertOptionalBoolean(node, 'underline', path)
      assertOptionalBoolean(node, 'linethrough', path)
      assertOptionalBoolean(node, 'overline', path)
      break
    case 'plot':
      try { validatePlotSpec(node) } catch (error) { throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.INVALID, error.message) }
      break
    case 'matrix':
      try { validateMatrixSpec(node) } catch (error) { throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.INVALID, error.message) }
      break
    case 'image':
      try { validateImageSpec(node) } catch (error) { throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.INVALID, `${error.message} At ${path}.`) }
      break
    case 'formula':
      if (typeof node.latex !== 'string' || !node.latex.trim()) {
        throw new BoardDocumentError(
          BOARD_DOCUMENT_ERROR_CODES.INVALID,
          `Expected non-empty latex at ${path}.latex.`,
        )
      }
      if (node.latex.length > BOARD_LATEX_MAX_LENGTH) {
        throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.TOO_LARGE)
      }
      break
    case 'group':
      if (!Array.isArray(node.objects)) {
        throw new BoardDocumentError(
          BOARD_DOCUMENT_ERROR_CODES.INVALID,
          `Expected objects array at ${path}.objects.`,
        )
      }
      node.objects.forEach((child, index) => {
        validateNode(child, `${path}.objects[${index}]`, depth + 1, seenIds, counters)
      })
      break
    default:
      throw new BoardDocumentError(
        BOARD_DOCUMENT_ERROR_CODES.UNKNOWN_TYPE,
        `Unsupported type at ${path}.`,
      )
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
  const counters = { objects: 0, pathCache: options.pathCache || null }
  doc.objects.forEach((node, index) => {
    validateNode(node, `objects[${index}]`, 0, seenIds, counters)
  })
  const required = boardDocumentVersionForObjects(doc.objects)
  if (doc.version < required) {
    throw new BoardDocumentError(BOARD_DOCUMENT_ERROR_CODES.UNSUPPORTED_VERSION,
      required === BOARD_DOCUMENT_IMAGE_VERSION ? 'Pictures require BoardDocument v4.'
        : required === BOARD_DOCUMENT_MATRIX_VERSION ? 'Matrices require BoardDocument v3.' : 'Graphs require BoardDocument v2.')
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

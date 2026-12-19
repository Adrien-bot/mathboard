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
 * The checks a node type's `validate(node, check)` uses.
 *
 * One validator per node type serves three callers. The `profile` says which
 * one is asking:
 * - 'document': a saved board (files, sync, share links, live view)
 * - 'stamp': a stamp link or a custom stamp
 * - 'create': a `create` call from the agent/MCP or the UI
 *
 * Profile rules (decided 2026-12-19, docs/object-kinds-concept.md section 5):
 * - stamps get the same rules as saved boards (full path check, text and
 *   LaTeX length caps);
 * - sizes must be > 0 only for 'create': old files may hold zero sizes;
 * - text width must be > 0 for 'stamp' and 'create'.
 */

import { STYLE_KEYS, TRANSFORM_KEYS } from '../objects/constants.js'

export const CHECK_PROFILES = Object.freeze({
  DOCUMENT: 'document',
  STAMP: 'stamp',
  CREATE: 'create',
})

/**
 * @param {object} options
 * @param {'document'|'stamp'|'create'} options.profile
 * @param {(detail: string) => Error} options.invalid error for a malformed node
 * @param {(detail: string) => Error} [options.tooLarge] error for a field over its cap
 * @param {{ text?: number, latex?: number }} [options.limits] max lengths; none when omitted
 * @param {Map<unknown[], { length: number, valid?: boolean }>|null} [options.pathCache]
 *   point arrays already checked (documents re-validated on every autosave)
 */
export function createCheck({ profile, invalid, tooLarge = invalid, limits = {}, pathCache = null }) {
  const check = {
    profile,
    isCreate: profile === CHECK_PROFILES.CREATE,
    /** Sizes (rect, circle, ellipse) must be > 0. */
    positiveSizes: profile === CHECK_PROFILES.CREATE,
    /** A text box width must be > 0. */
    positiveTextWidth: profile !== CHECK_PROFILES.DOCUMENT,
    limits: { text: Infinity, latex: Infinity, ...limits },
    pathCache,

    fail(detail) {
      throw invalid(detail)
    },
    number(value, path) {
      if (typeof value !== 'number' || !Number.isFinite(value)) check.fail(`Expected a finite number at ${path}.`)
    },
    positive(value, path) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) check.fail(`Expected a positive number at ${path}.`)
    },
    optionalNumber(node, key, path) {
      if (node[key] === undefined || node[key] === null) return
      check.number(node[key], `${path}.${key}`)
    },
    optionalString(node, key, path) {
      if (node[key] === undefined || node[key] === null) return
      if (typeof node[key] !== 'string') check.fail(`Expected a string at ${path}.${key}.`)
    },
    optionalBoolean(node, key, path) {
      if (node[key] === undefined || node[key] === null) return
      if (typeof node[key] !== 'boolean') check.fail(`Expected a boolean at ${path}.${key}.`)
    },
    maxLength(text, max, path) {
      if (text.length > max) throw tooLarge(`Too long at ${path}.`)
    },
    /** Runs a feature's own spec validator (plot, matrix, picture) and reports its message. */
    spec(validate, node, suffix = '') {
      try {
        validate(node)
      } catch (error) {
        check.fail(`${error.message}${suffix}`)
      }
    },
  }
  return check
}

/**
 * Position, style and ink mode, shared by every node of a saved board or stamp.
 * ('create' has its own stricter key whitelist in validateCreateSpec.js.)
 */
export function validateCommonProps(node, path, check) {
  TRANSFORM_KEYS.forEach((key) => {
    if (key === 'originX' || key === 'originY') {
      const origin = node[key]
      const names = key === 'originX' ? ['left', 'center', 'right'] : ['top', 'center', 'bottom']
      if (origin !== undefined && origin !== null && !names.includes(origin) && !Number.isFinite(origin)) {
        check.fail(`Invalid origin at ${path}.${key}.`)
      }
      return
    }
    if (key === 'flipX' || key === 'flipY') {
      check.optionalBoolean(node, key, path)
      return
    }
    check.optionalNumber(node, key, path)
  })
  STYLE_KEYS.forEach((key) => {
    if (key === 'stroke' || key === 'fill' || key === 'strokeLineCap' || key === 'strokeLineJoin') {
      if (node[key] === undefined) return
      if (node[key] !== null && typeof node[key] !== 'string') check.fail(`Expected a string or null at ${path}.${key}.`)
      return
    }
    if (key === 'strokeDashArray') {
      if (node[key] === undefined || node[key] === null) return
      if (!Array.isArray(node[key]) || node[key].some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
        check.fail(`Invalid strokeDashArray at ${path}.`)
      }
      return
    }
    check.optionalNumber(node, key, path)
  })
  check.optionalString(node, 'mathboardInkMode', path)
  // Stamps may carry the formula renderer's polarity; documents strip it.
  if (check.profile === CHECK_PROFILES.STAMP) check.optionalBoolean(node, 'mathboardRenderedInkIsLight', path)
}

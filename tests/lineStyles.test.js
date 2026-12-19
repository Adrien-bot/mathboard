/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dashArrayFor, dashIdOf, normalizeLineStyle, restyleProps, strokeStyleProps,
} from '../src/config/lineStyles.js'

test('default style is solid and fine, same as before the menu existed', () => {
  assert.deepEqual(strokeStyleProps(undefined), { strokeWidth: 2, strokeDashArray: null })
  assert.deepEqual(strokeStyleProps({}, 3), { strokeWidth: 3, strokeDashArray: null })
})

test('dash lengths scale with the stroke width; dotted uses round caps', () => {
  assert.deepEqual(strokeStyleProps({ dash: 'dashed', width: 'bold' }), { strokeWidth: 7, strokeDashArray: [28, 28] })
  assert.deepEqual(strokeStyleProps({ dash: 'dotted', width: 'medium' }),
    { strokeWidth: 4, strokeDashArray: [0, 12], strokeLineCap: 'round' })
  assert.equal(dashArrayFor('solid', 5), null)
})

test('unknown values fall back to the default', () => {
  assert.deepEqual(normalizeLineStyle({ dash: 'wavy', width: 'huge' }), { dash: 'solid', width: 'fine' })
})

test('restyling keeps the half of the look that was not changed', () => {
  const dottedBold = { strokeWidth: 7, strokeDashArray: [0, 21] }
  assert.equal(dashIdOf(dottedBold.strokeDashArray), 'dotted')
  assert.deepEqual(restyleProps(dottedBold, { width: 'fine' }),
    { strokeWidth: 2, strokeDashArray: [0, 6], strokeLineCap: 'round' })
  assert.deepEqual(restyleProps({ strokeWidth: 3, strokeDashArray: null }, { dash: 'dashed' }),
    { strokeWidth: 3, strokeDashArray: [12, 12] })
  assert.deepEqual(restyleProps({ strokeWidth: 9, strokeDashArray: [5, 5] }, { dash: 'solid' }),
    { strokeWidth: 9, strokeDashArray: null })
})

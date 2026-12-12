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

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeRecognizedLatex,
  collapseTokenSpacing,
  arraysToMatrices,
  MAX_RECOGNIZED_LATEX_LENGTH,
} from '../src/texify/normalizeRecognizedLatex.js'

test('token spacing is removed except after a control word before a letter', () => {
  assert.equal(collapseTokenSpacing('\\frac { 1 } { 2 }'), '\\frac{1}{2}')
  assert.equal(collapseTokenSpacing('\\alpha x + \\beta'), '\\alpha x+\\beta')
  assert.equal(collapseTokenSpacing('\\int _ { 0 } ^ { 1 } f ( x ) d x'), '\\int_{0}^{1}f(x)dx')
  assert.equal(collapseTokenSpacing('a \\, b'), 'a\\,b')
})

test('recognizer aliases become commands the board renderer knows', () => {
  assert.equal(normalizeRecognizedLatex('\\lim _ { x \\rarr \\infin } f ( x )'), '\\lim_{x\\rightarrow\\infty}f(x)')
  assert.equal(normalizeRecognizedLatex('x \\isin A'), 'x\\in A')
  assert.equal(normalizeRecognizedLatex('\\infinity'), '\\infinity')
})

test('bracketed arrays become matrix environments', () => {
  assert.equal(arraysToMatrices('\\left( \\begin{array}{cc} 1 & 2 \\\\ 3 & 4 \\end{array} \\right)'),
    '\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}')
  assert.equal(arraysToMatrices('\\left[ \\begin{array}{c} a \\\\ b \\end{array} \\right]'),
    '\\begin{bmatrix} a \\\\ b \\end{bmatrix}')
  assert.equal(arraysToMatrices('\\left| \\begin{array}{cc} a & b \\\\ c & d \\end{array} \\right|'),
    '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}')
  assert.equal(arraysToMatrices('x=\\begin{array}{l} 1 \\end{array}'), 'x=\\begin{matrix} 1 \\end{matrix}')
})

test('display wrappers are stripped', () => {
  assert.equal(normalizeRecognizedLatex('\\[ v ^ { 2 } \\]'), 'v^{2}')
  assert.equal(normalizeRecognizedLatex('$x$'), 'x')
})

test('unusable output is rejected', () => {
  assert.equal(normalizeRecognizedLatex(''), null)
  assert.equal(normalizeRecognizedLatex('   '), null)
  assert.equal(normalizeRecognizedLatex(null), null)
  assert.equal(normalizeRecognizedLatex('\\frac { 1 } { 2'), null)
  assert.equal(normalizeRecognizedLatex('x'.repeat(MAX_RECOGNIZED_LATEX_LENGTH + 1).split('').join(' ')), null)
  assert.equal(normalizeRecognizedLatex('( ) \\( ) \\( ) \\( ) \\( ) \\( ) \\( ) \\( ) \\( ) \\( )'), null)
})

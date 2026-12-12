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

/**
 * Turns raw recognizer output into LaTeX that the board renderer accepts.
 * Pure: no DOM, no KaTeX. Returns null when the output is not usable.
 */

export const MAX_RECOGNIZED_LATEX_LENGTH = 400

// MathBoard's MathJax setup renders unknown commands as text (`noundefined`),
// so recognizer-only aliases are rewritten to standard commands.
const COMMAND_ALIASES = Object.freeze({
  infin: 'infty',
  rarr: 'rightarrow',
  larr: 'leftarrow',
  harr: 'leftrightarrow',
  Rarr: 'Rightarrow',
  Larr: 'Leftarrow',
  Harr: 'Leftrightarrow',
  rArr: 'Rightarrow',
  lArr: 'Leftarrow',
  hArr: 'Leftrightarrow',
  isin: 'in',
  empty: 'emptyset',
  real: 'Re',
  image: 'Im',
  dArr: 'Downarrow',
  uArr: 'Uparrow',
})

const MATRIX_DELIMITERS = [
  { open: /^\\left\s*\(\s*$/, close: /^\\right\s*\)\s*$/, env: 'pmatrix' },
  { open: /^\\left\s*\[\s*$/, close: /^\\right\s*\]\s*$/, env: 'bmatrix' },
  { open: /^\\left\s*\|\s*$/, close: /^\\right\s*\|\s*$/, env: 'vmatrix' },
  { open: /^\(\s*$/, close: /^\)\s*$/, env: 'pmatrix' },
  { open: /^\[\s*$/, close: /^\]\s*$/, env: 'bmatrix' },
]

function stripDisplayWrappers(latex) {
  let text = latex.trim()
  const pairs = [['\\[', '\\]'], ['\\(', '\\)'], ['$$', '$$'], ['$', '$']]
  for (const [open, close] of pairs) {
    if (text.length > open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      text = text.slice(open.length, text.length - close.length).trim()
    }
  }
  return text
}

/**
 * Removes spaces between tokens. A space survives only where TeX needs it:
 * after a control word and before a letter (`\alpha x`).
 */
export function collapseTokenSpacing(latex) {
  let out = ''
  let index = 0
  while (index < latex.length) {
    const char = latex[index]
    if (char === '\\') {
      const word = /^\\([A-Za-z]+|.)/.exec(latex.slice(index))
      const token = word ? word[0] : '\\'
      out += token
      index += token.length
      continue
    }
    if (/\s/.test(char)) {
      let end = index
      while (end < latex.length && /\s/.test(latex[end])) end += 1
      const next = latex[end] ?? ''
      if (/\\[A-Za-z]+$/.test(out) && /[A-Za-z]/.test(next)) out += ' '
      index = end
      continue
    }
    out += char
    index += 1
  }
  return out
}

function replaceAliases(latex) {
  return latex.replace(/\\([A-Za-z]+)/g, (match, name) => (
    Object.hasOwn(COMMAND_ALIASES, name) ? `\\${COMMAND_ALIASES[name]}` : match
  ))
}

/**
 * `\left( \begin{array}{cc} … \end{array} \right)` → `\begin{pmatrix} … \end{pmatrix}`.
 * Brackets without `\left` are handled the same way.
 */
export function arraysToMatrices(latex) {
  const arrayPattern = /\\begin\{array\}\{[^{}]*\}([\s\S]*?)\\end\{array\}/g
  let result = ''
  let cursor = 0
  for (const match of latex.matchAll(arrayPattern)) {
    const before = latex.slice(cursor, match.index)
    const afterStart = match.index + match[0].length
    const rest = latex.slice(afterStart)
    let replaced = false
    for (const { open, close, env } of MATRIX_DELIMITERS) {
      const openMatch = /(\\left\s*[([|]|[([])\s*$/.exec(before)
      const closeMatch = /^\s*(\\right\s*[)\]|]|[)\]])/.exec(rest)
      if (!openMatch || !closeMatch) break
      if (!open.test(openMatch[1]) || !close.test(closeMatch[1])) continue
      result += before.slice(0, openMatch.index) + `\\begin{${env}}${match[1]}\\end{${env}}`
      cursor = afterStart + closeMatch[0].length
      replaced = true
      break
    }
    if (!replaced) {
      result += before + `\\begin{matrix}${match[1]}\\end{matrix}`
      cursor = afterStart
    }
  }
  return result + latex.slice(cursor)
}

function hasRunawayRepetition(latex) {
  return /(.{2,16}?)\1{7,}/.test(latex)
}

function hasBalancedBraces(latex) {
  let depth = 0
  for (let index = 0; index < latex.length; index += 1) {
    const char = latex[index]
    if (char === '\\') { index += 1; continue }
    if (char === '{') depth += 1
    if (char === '}') depth -= 1
    if (depth < 0) return false
  }
  return depth === 0
}

export function normalizeRecognizedLatex(raw) {
  if (typeof raw !== 'string') return null
  let latex = stripDisplayWrappers(raw)
  if (!latex) return null
  latex = replaceAliases(latex)
  latex = arraysToMatrices(latex)
  latex = collapseTokenSpacing(latex)
  if (!latex || latex.length > MAX_RECOGNIZED_LATEX_LENGTH) return null
  if (hasRunawayRepetition(latex) || !hasBalancedBraces(latex)) return null
  return latex
}

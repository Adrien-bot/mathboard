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

import { Text } from 'fabric'
import { renderFieldFormula } from '../formulas/fieldFormulas.js'
import { FORMULA_EM_PX } from '../matrices/matrixSpec.js'
import { MATRIX_MAIN_FAMILY } from '../matrices/matrixFontRegistry.js'

/**
 * The legend written below a graph. It is part of the graph: it moves,
 * scales, saves and undoes with it. Text between dollar signs is math:
 * "Graph of $f(x) = x^2$" shows the words as text and f(x) = x^2 as a formula.
 */

export const PLOT_LEGEND_FONT_SIZE = 16

/** Space between the bottom of the frame and the legend. */
const GAP = 8
/** Space between two lines of a long legend. */
const LINE_GAP = 2

/** Splits a legend into text and math parts. `\$` is a literal dollar sign. */
export function splitLegend(legend) {
  const parts = []
  let current = ''
  let math = false
  const flush = () => {
    if (current.trim()) parts.push(math ? { latex: current.trim() } : { text: current })
    current = ''
  }
  for (let i = 0; i < legend.length; i += 1) {
    const char = legend[i]
    if (char === '\\' && legend[i + 1] === '$') {
      current += math ? '\\$' : '$'
      i += 1
    } else if (char === '$') {
      flush()
      math = !math
    } else {
      current += char
    }
  }
  // An unclosed dollar sign is shown as written.
  if (math) current = `$${current}`
  math = false
  flush()
  return parts
}

/**
 * The legend as words and formulas, the pieces a line may break between.
 * `spaceBefore` says whether the legend has a space before the piece, so
 * "$f$'s graph" keeps "'s" against the formula.
 * @returns {({ text: string } | { latex: string }) & { spaceBefore: boolean }}[]
 */
export function legendPieces(parts) {
  const pieces = []
  let space = false
  for (const part of parts) {
    if (part.latex !== undefined) {
      pieces.push({ latex: part.latex, spaceBefore: space })
      space = false
      continue
    }
    for (const [, before, word] of part.text.matchAll(/(\s*)(\S+)/g)) {
      pieces.push({ text: word, spaceBefore: space || before.length > 0 })
      space = false
    }
    space = /\s$/.test(part.text)
  }
  return pieces
}

/**
 * Fills lines no wider than `maxWidth` (a piece wider than that gets a line
 * of its own).
 * @param {{ width: number, spaceBefore: boolean }[]} pieces
 * @returns {number[][]} the indexes of the pieces on each line
 */
export function breakLegendLines(pieces, maxWidth, spaceWidth) {
  const lines = []
  let line = []
  let width = 0
  pieces.forEach((piece, index) => {
    const gap = line.length && piece.spaceBefore ? spaceWidth : 0
    if (line.length && width + gap + piece.width > maxWidth) {
      lines.push(line)
      line = []
      width = 0
    }
    width += (line.length ? gap : 0) + piece.width
    line.push(index)
  })
  if (line.length) lines.push(line)
  return lines
}

/**
 * Draws the legend under a frame of `frameWidth` x `frameHeight`, each line
 * centred, wrapping to the frame width.
 * @returns {Promise<import('fabric').FabricObject[]>} empty for an empty legend
 */
export async function buildPlotLegend(legend, { frameWidth, frameHeight, ink }) {
  const pieces = legendPieces(splitLegend(String(legend ?? '')))
  if (!pieces.length) return []
  const scale = PLOT_LEGEND_FONT_SIZE / FORMULA_EM_PX
  const text = (value) => new Text(value, {
    fontSize: PLOT_LEGEND_FONT_SIZE, fontFamily: MATRIX_MAIN_FAMILY, fill: ink, originX: 'center', originY: 'center',
  })
  const objects = await Promise.all(pieces.map(async (piece) => {
    if (piece.text !== undefined) return text(piece.text)
    // A formula MathJax cannot draw is shown as its LaTeX.
    return (await renderFieldFormula(piece.latex, scale)) || text(piece.latex)
  }))
  objects.forEach((object) => {
    object.plotLegend = true
    if (object.fieldFormula) object.applyInk(ink)
  })
  const sized = objects.map((object, index) => ({
    width: object.getScaledWidth(), height: object.getScaledHeight(), spaceBefore: pieces[index].spaceBefore,
  }))
  const spaceWidth = PLOT_LEGEND_FONT_SIZE * 0.25
  let top = frameHeight + GAP
  for (const line of breakLegendLines(sized, frameWidth, spaceWidth)) {
    const gaps = line.map((index, at) => (at && sized[index].spaceBefore ? spaceWidth : 0))
    const lineWidth = line.reduce((sum, index, at) => sum + gaps[at] + sized[index].width, 0)
    const lineHeight = Math.max(PLOT_LEGEND_FONT_SIZE * 1.2, ...line.map((index) => sized[index].height))
    let x = (frameWidth - lineWidth) / 2
    line.forEach((index, at) => {
      x += gaps[at]
      objects[index].set({ left: x + sized[index].width / 2, top: top + lineHeight / 2 })
      x += sized[index].width
    })
    top += lineHeight + LINE_GAP
  }
  return objects
}

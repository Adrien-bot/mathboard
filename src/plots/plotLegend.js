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
 * Draws the legend centred under a frame of `frameWidth` x `frameHeight`.
 * @returns {Promise<import('fabric').FabricObject[]>} empty for an empty legend
 */
export async function buildPlotLegend(legend, { frameWidth, frameHeight, ink }) {
  const parts = splitLegend(String(legend ?? ''))
  if (!parts.length) return []
  const scale = PLOT_LEGEND_FONT_SIZE / FORMULA_EM_PX
  const text = (value) => new Text(value, {
    fontSize: PLOT_LEGEND_FONT_SIZE, fontFamily: MATRIX_MAIN_FAMILY, fill: ink, originX: 'center', originY: 'center',
  })
  const objects = await Promise.all(parts.map(async (part) => {
    if (part.text !== undefined) return text(part.text)
    // A formula MathJax cannot draw is shown as its LaTeX.
    return (await renderFieldFormula(part.latex, scale)) || text(part.latex)
  }))
  objects.forEach((object) => {
    object.plotLegend = true
    if (object.fieldFormula) object.applyInk(ink)
  })
  const widths = objects.map((object) => object.getScaledWidth())
  const lineHeight = Math.max(...objects.map((object) => object.getScaledHeight()))
  const centreY = frameHeight + GAP + lineHeight / 2
  let x = (frameWidth - widths.reduce((sum, width) => sum + width, 0)) / 2
  objects.forEach((object, index) => {
    object.set({ left: x + widths[index] / 2, top: centreY })
    x += widths[index]
  })
  return objects
}

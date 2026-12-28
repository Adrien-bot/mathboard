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

import test from 'node:test'
import assert from 'node:assert/strict'
import { Rect } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { setFieldFormulaRenderer } from '../src/formulas/fieldFormulas.js'
import { breakLegendLines, legendPieces, splitLegend } from '../src/plots/plotLegend.js'
import { buildPlotObject } from '../src/plots/buildPlotObject.js'
import { PlotObject } from '../src/plots/PlotObject.js'
import { DEFAULT_PLOT, validatePlotSpec } from '../src/plots/plotSpec.js'
import { readSemanticBoardObject } from '../src/board/objects/serialize.js'

installFabricDomStub()

async function fakeRender(latex) {
  return new FormulaObject([new Rect({ width: 30, height: 20, fill: '#000000' })], { latex })
}

test.afterEach(() => setFieldFormulaRenderer(null))

test('a legend splits into text and math at dollar signs', () => {
  assert.deepEqual(splitLegend('Graph of $f(x) = x^2$'), [{ text: 'Graph of ' }, { latex: 'f(x) = x^2' }])
  assert.deepEqual(splitLegend('$a$ and $b$'), [{ latex: 'a' }, { text: ' and ' }, { latex: 'b' }])
  assert.deepEqual(splitLegend('costs \\$5'), [{ text: 'costs $5' }])
  assert.deepEqual(splitLegend('open $x'), [{ text: 'open ' }, { text: '$x' }])
  assert.deepEqual(splitLegend(''), [])
})

test('the legend is validated as optional short text', () => {
  assert.doesNotThrow(() => validatePlotSpec({ ...DEFAULT_PLOT, legend: 'Speed $v(t)$' }))
  assert.throws(() => validatePlotSpec({ ...DEFAULT_PLOT, legend: 3 }))
  assert.throws(() => validatePlotSpec({ ...DEFAULT_PLOT, legend: 'x'.repeat(257) }))
})

test('a graph draws its legend below the frame and keeps it in its spec', async () => {
  setFieldFormulaRenderer(fakeRender)
  const plain = await buildPlotObject({ ...DEFAULT_PLOT })
  const plot = await buildPlotObject({ ...DEFAULT_PLOT, legend: 'Graph of $f(x)$', left: 10, top: 20 })
  const legend = plot.getObjects().filter((child) => child.plotLegend)
  assert.equal(legend.length, 3, 'two words and a formula')
  assert.ok(legend.some((child) => child.fieldFormula))
  assert.ok(plot.height > plain.height, 'the legend adds height below the frame')
  assert.ok(legend.every((child) => child.top > 0), 'the legend sits below the frame')
  const node = readSemanticBoardObject(plot, { includeId: false })
  assert.equal(node.legend, 'Graph of $f(x)$')
  const again = await PlotObject.fromObject(plot.toObject())
  assert.equal(again.getObjects().filter((child) => child.plotLegend).length, 3)
})

test('graph ink reaches the legend formula', async () => {
  setFieldFormulaRenderer(fakeRender)
  const plot = await buildPlotObject({ ...DEFAULT_PLOT, legend: '$x$' })
  plot.applyInk('#ff0000')
  const formula = plot.getObjects().find((child) => child.fieldFormula)
  assert.equal(formula.getObjects()[0].fill, '#ff0000')
})

test('a legend breaks between words and formulas, keeping what touches together', () => {
  const pieces = legendPieces(splitLegend("Graph of $f$'s curve"))
  assert.deepEqual(pieces, [
    { text: 'Graph', spaceBefore: false },
    { text: 'of', spaceBefore: true },
    { latex: 'f', spaceBefore: true },
    { text: "'s", spaceBefore: false },
    { text: 'curve', spaceBefore: true },
  ])
  const sized = (widths) => widths.map((width, index) => ({ width, spaceBefore: index > 0 }))
  assert.deepEqual(breakLegendLines(sized([40, 40, 40]), 100, 5), [[0, 1], [2]])
  assert.deepEqual(breakLegendLines(sized([150, 10]), 100, 5), [[0], [1]])
  assert.deepEqual(breakLegendLines(sized([30, 30, 30]), 100, 5), [[0, 1, 2]])
})

// Wrapping needs real text measurement: see e2e/composable-objects.spec.js.

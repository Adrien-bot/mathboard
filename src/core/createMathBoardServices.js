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

import { BoardKindRegistry } from '../board/BoardKindRegistry.js'
import { MathJaxRuntime } from '../formulas/MathJaxRuntime.js'
import { MathJaxSvgFormulaRenderer } from '../formulas/MathJaxSvgFormulaRenderer.js'
import { setFieldFormulaRenderer } from '../formulas/fieldFormulas.js'
import { createPlotRenderCoordinator } from '../plots/PlotRenderCoordinator.js'
import { TexifyService } from '../texify/TexifyService.js'
import { TexoEngine } from '../texify/engines/TexoEngine.js'
import { MyScriptEngine } from '../texify/engines/MyScriptEngine.js'
import { createTexifySettings } from '../texify/texifySettings.js'
import { createTexifyCorrectionStore } from '../texify/texifyCorrections.js'

// KaTeX loads on first use, like the Formula editor, to keep it out of first paint.
async function katexAccepts(latex) {
  try {
    const { default: katex } = await import('katex')
    katex.renderToString(latex, { throwOnError: true, displayMode: true })
    return true
  } catch {
    return false
  }
}

/** Texify engines are created lazily: the worker and model load on first use. */
export function createTexifyService() {
  const settings = createTexifySettings()
  return new TexifyService({
    engines: [
      new TexoEngine({
        devicePreference: {
          get: () => settings.get().texoDevice,
          set: (texoDevice) => settings.set({ texoDevice }),
        },
      }),
      new MyScriptEngine({ getKeys: () => settings.myscriptKeys() }),
    ],
    settings,
    validateLatex: katexAccepts,
  })
}

/**
 * Application services composed at bootstrap. Callers should receive these
 * via provide/inject — do not import a production singleton from here.
 */
export function createMathBoardServices() {
  const boardKindRegistry = new BoardKindRegistry()
  const mathJaxRuntime = new MathJaxRuntime()
  const formulaRenderer = new MathJaxSvgFormulaRenderer(mathJaxRuntime)
  // Formulas inside matrix cells and graph legends are drawn by the same renderer; the owning object sets their ink.
  setFieldFormulaRenderer((latex) => formulaRenderer.render({ latex, position: { x: 0, y: 0 }, ink: '#333333' }))
  const plotRenderCoordinator = createPlotRenderCoordinator()
  const texifyService = createTexifyService()
  const texifyCorrections = createTexifyCorrectionStore()

  return {
    boardKindRegistry,
    formulaRenderer,
    plotRenderCoordinator,
    texifyService,
    texifyCorrections,
  }
}

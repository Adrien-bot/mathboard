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

import { classRegistry } from 'fabric'
import { SpecObject } from '../board/objects/SpecObject.js'
import { plotSemanticProps } from './plotSpec.js'

/** Function graph drawn from its plotSpec. */
export class PlotObject extends SpecObject {
  static objectKind = 'plot'
  static specKeys = ['plotSpec', 'plotBoardInk', 'plotBoardBackground']
  static savedKeys = ['objectKind', 'plotSpec', 'mathboardInkMode', 'plotBoardInk', 'plotBoardBackground']

  constructor(objects, options = {}) {
    super(objects, options)
    this.plotSpec = plotSemanticProps(options.plotSpec)
    this.plotBoardInk = options.plotBoardInk || '#333333'
    this.plotBoardBackground = options.plotBoardBackground
  }
  applyInk(color) {
    this.plotBoardInk = color
    // The surface keeps the board background; a coloured curve keeps its colour.
    this.recolorChildren(color, (o) => o.plotBackground || o.fieldFormula || (o.plotCurve && this.plotSpec.color !== 'auto'))
    this.getObjects().filter((o) => o.fieldFormula).forEach((formula) => formula.applyInk(color))
  }
  applyTheme(config) {
    this.applyInk(config.defaultInk)
    this.plotBoardBackground = config.background
    const surface = this.getObjects().find(o => o.plotBackground)
    if (surface) {
      surface.set({ fill: this.plotSpec.transparentBackground ? 'transparent' : config.background, opacity: 1 })
      surface.dirty = true
    }
    this.dirty = true
  }
  static async fromSpec({ plotSpec, ...options }) {
    const { buildPlotObject } = await import('./buildPlotObject.js')
    return buildPlotObject({ ...plotSpec, ...options, type: 'plot' })
  }
}
PlotObject.type = 'MathBoardPlot'
classRegistry.setClass(PlotObject, PlotObject.type)

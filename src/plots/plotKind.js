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

import { defineKind } from '../board/kinds/defineKind.js'
import { FORMULA_CAPABILITIES } from '../board/capabilities.js'
import { ACTION_DELETE, ACTION_DUPLICATE, ACTION_EDIT } from '../config/selectionActionIds.js'
import { PLOT_KEYS, plotSemanticProps, validatePlotSpec } from './plotSpec.js'

/** Function graph, drawn from its plotSpec into a PlotObject. */
export const plotKind = defineKind({
  kind: 'plot',
  matches: (object) => object.objectKind === 'plot' && Boolean(object.plotSpec),
  capabilities: FORMULA_CAPABILITIES,
  selectionActions: [ACTION_EDIT, ACTION_DUPLICATE, ACTION_DELETE],
  read: (object, ctx) => ({ type: 'plot', ...plotSemanticProps(object.plotSpec), ...ctx.common(object) }),
  nodeTypes: {
    plot: {
      since: { document: 2, stamp: 2 },
      label: 'Graphs',
      agentCreatable: true,
      createKeys: PLOT_KEYS,
      validate: (node, check) => check.spec(validatePlotSpec, node),
      async materialize(node, { options }) {
        const buildPlot = options.buildPlot || (await import('./buildPlotObject.js')).buildPlotObject
        return buildPlot(node)
      },
    },
  },
})

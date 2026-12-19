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

import { BoardCommandApi } from '../BoardCommandApi.js'
import { BoardStoredCommandApi } from '../BoardStoredCommandApi.js'
import { buildFormulaFromSemanticSpec } from '../../formulas/buildFormulaFromSemanticSpec.js'

/**
 * Hands out the board's command APIs: one BoardCommandApi per interaction
 * channel ('ui' for dialogs, 'local_agent' for the agent bridge), short-lived
 * ones for agent requests with a deadline, and the BoardStoredCommandApi for
 * saved boards. Every API shares the board's history, ink and readiness, and
 * reports analytics under its own channel.
 */
export class BoardCommandApiRegistry {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {import('../BoardKindRegistry.js').BoardKindRegistry} options.kindRegistry
   * @param {import('../BoardReadiness.js').BoardReadiness} options.readiness
   * @param {import('../../history/BoardHistory.js').BoardHistory} options.history
   * @param {import('../presentation/BoardInkService.js').BoardInkService} options.ink
   * @param {import('../session/BoardSessionService.js').BoardSessionService} options.session
   * @param {object} options.formulaRenderer
   * @param {object} options.plotRenderCoordinator
   * @param {() => string} options.getDefaultInk
   * @param {(spec: object) => Promise<object>} options.buildFormula formula builder that counts pending renders
   * @param {() => boolean} options.isMutationStable false while the user is mid-gesture
   * @param {() => {width: number, height: number}} options.getLayoutSafeArea
   * @param {() => void} options.afterMutation refreshes the selection panel
   * @param {(effect: object, channel: string) => void} options.recordAnalytics
   */
  constructor(options) {
    this._o = options
    this._byChannel = new Map()
    this._stored = null
  }

  /** The command API for a channel, created on first use. */
  forChannel(channel = 'local_agent') {
    if (!this._byChannel.has(channel)) this._byChannel.set(channel, this._create(channel, {}))
    return this._byChannel.get(channel)
  }

  /**
   * A one-off agent API for a request with a deadline or abort signal: graph
   * rendering and commits stop once the request has expired.
   */
  forAgentRequest(context) {
    if (!context) return this.forChannel('local_agent')
    const guard = context.guard || (() => {
      if (context.signal?.aborted || Date.now() >= context.expiresAtMs) {
        throw Object.assign(new Error('Plot request expired.'), { code: 'command_timeout' })
      }
    })
    const buildPlot = this._o.plotRenderCoordinator.forRequest({ ...context, guard })
    return this._create('local_agent', { commitGuard: guard, buildPlot })
  }

  /** The command API for saved boards by id (desktop and MCP transports). */
  stored() {
    if (this._stored) return this._stored
    const o = this._o
    this._stored = new BoardStoredCommandApi({
      repository: o.session.repository,
      boardKindRegistry: o.kindRegistry,
      lifecycle: o.readiness,
      getActiveBoardId: () => o.session.boardId,
      getActiveRevision: () => o.session.revision,
      getActiveChangeVersion: () => o.session.changeVersion,
      getActiveCommitSequence: () => o.history.committedSequence(),
      flushActiveThrough: (version) => o.session.flushThrough(version),
      getActiveController: (commitGuard, buildFormula, channel, buildPlot) => (commitGuard
        ? this._create(channel, { commitGuard, buildFormula, buildPlot })
        : this.forChannel(channel)),
      plotRenderCoordinator: o.plotRenderCoordinator,
      buildFormula: (spec) => buildFormulaFromSemanticSpec(spec, {
        defaultInk: o.getDefaultInk(),
        render: (args) => o.formulaRenderer.render(args),
      }),
      prepareCreatedObject: (object) => o.ink.applyAutoInkToTree(object),
      prepareUpdatedObject: (object) => o.ink.repaintObject(object),
      onCommittedOperation: (effect, channel) => o.recordAnalytics(effect, channel),
    })
    return this._stored
  }

  _create(channel, { commitGuard, buildFormula, buildPlot }) {
    const o = this._o
    return new BoardCommandApi({
      getCanvas: o.getCanvas,
      boardKindRegistry: o.kindRegistry,
      buildFormula: buildFormula || o.buildFormula,
      buildPlot,
      pushHistoryCommand: (command) => o.history.record(command),
      runWithoutHistory: (callback) => o.history.runSuspended(callback),
      prepareCreatedObject: (object) => {
        o.ink.applyAutoInkToTree(object)
        o.ink.applyObjectChrome(object)
      },
      prepareUpdatedObject: (object) => o.ink.repaintObject(object),
      afterMutation: o.afterMutation,
      isMutationStable: o.isMutationStable,
      getBoardId: () => o.session.boardId,
      getLayoutSafeArea: o.getLayoutSafeArea,
      onCommittedOperation: (effect) => o.recordAnalytics(effect, channel),
      lifecycle: o.readiness,
      commitGuard,
    })
  }
}

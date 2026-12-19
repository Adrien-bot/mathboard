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

import { Group } from 'fabric'
import { regenerateMathBoardObjectIds } from '../ids.js'
import { StampError, decodeStampString, materializeStampDocument } from '../../stamps/index.js'
import { resolveStampRoot } from '../../stamps/resolveStampRoot.js'
import { buildImageObject } from '../../images/BoardImage.js'
import { fitImageScale } from '../../images/imageSpec.js'
import { plotSemanticProps } from '../../plots/plotSpec.js'
import { getMathBoardObjectId } from '../ids.js'
import { BOARD_COMMAND_API_ERROR_CODES } from '../BoardCommandApiError.js'

const NOT_READY = Object.freeze({ ok: false, message: 'Board is not ready.' })

/**
 * Puts finished content on the board as one undo step each: stamps (built-in
 * kits, custom stamps, shared links), pictures, and formulas and graphs from
 * their dialogs (those go through BoardCommandApi).
 *
 * Every insertion is asynchronous (decoding, formula rendering, image
 * loading), so each one checks the board is still the same before adding.
 * Results are `{ ok: true, ... }` or `{ ok: false, message }` for the UI.
 */
export class BoardInsertionEditor {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {import('../BoardReadiness.js').BoardReadiness} options.readiness
   * @param {import('../BoardKindRegistry.js').BoardKindRegistry} options.kindRegistry
   * @param {import('../presentation/BoardInkService.js').BoardInkService} options.ink
   * @param {() => {x: number, y: number}} options.viewCenter scene point at the centre of the view
   * @param {(spec: object) => Promise<object>} options.buildFormula
   * @param {() => boolean} options.isSelectionTool true when new objects should be selectable
   * @param {() => void} options.clearBoard removes everything and resets history
   * @param {(object: object, options: object) => boolean} options.commitAdded records an added object
   * @param {() => void} options.refreshSelectionPanel
   * @param {() => import('../BoardCommandApi.js').BoardCommandApi} options.getCommandApi the UI's command API
   * @param {() => {width: number, height: number}} options.getLayoutSafeArea visible board area not covered by toolbars
   * @param {(type: string) => object} options.getCreationInk toolbar colour props for a new element
   * @param {(mode: 'create'|'edit') => void} options.onFormulaRenderFailed analytics
   */
  constructor({ getCanvas, readiness, kindRegistry, ink, viewCenter, buildFormula, isSelectionTool, clearBoard, commitAdded, refreshSelectionPanel,
    getCommandApi, getLayoutSafeArea, getCreationInk, onFormulaRenderFailed }) {
    this._getCanvas = getCanvas
    this._readiness = readiness
    this._kinds = kindRegistry
    this._ink = ink
    this._viewCenter = viewCenter
    this._buildFormula = buildFormula
    this._isSelectionTool = isSelectionTool
    this._clearBoard = clearBoard
    this._commitAdded = commitAdded
    this._refreshSelectionPanel = refreshSelectionPanel
    this._getCommandApi = getCommandApi
    this._getLayoutSafeArea = getLayoutSafeArea
    this._getCreationInk = getCreationInk
    this._onFormulaRenderFailed = onFormulaRenderFailed
  }

  /** A formula from the formula dialog, in the toolbar colour. Returns false if it could not be rendered. */
  async insertFormula(latex, position) {
    const spec = { type: 'formula', latex, left: position.x, top: position.y, ...this._getCreationInk('formula') }
    return this._renderFormula('create', () => this._getCommandApi().create(spec, { select: true }))
  }

  /** New LaTeX for a formula already on the board. Returns false if it could not be rendered. */
  async replaceFormula(formula, latex) {
    if (!formula || !this._getCanvas()) return false
    return this._renderFormula('edit', () => this._getCommandApi().update(getMathBoardObjectId(formula), { latex }))
  }

  /**
   * A graph from the graph dialog: updates graph `id`, or inserts a new one
   * at `position`, scaled down to fit the visible board.
   */
  async savePlot(spec, id, position) {
    const api = this._getCommandApi()
    const props = plotSemanticProps(spec)
    if (id) return api.update(id, props, { select: true })
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      throw new Error('Choose a point on the board before inserting a graph.')
    }
    const safe = this._getLayoutSafeArea()
    const zoom = this._getCanvas().getZoom()
    const scale = Math.min(1,
      Math.max(0.05, (safe.width - 32) / (spec.frame.width * zoom)),
      Math.max(0.05, (safe.height - 32) / (spec.frame.height * zoom)))
    return api.create({ type: 'plot', ...props, scaleX: scale, scaleY: scale, left: position.x, top: position.y }, { select: true })
  }

  async _renderFormula(mode, run) {
    try {
      await run()
      return true
    } catch (error) {
      if (error.code === BOARD_COMMAND_API_ERROR_CODES.FORMULA_RENDER_FAILED) this._onFormulaRenderFailed(mode)
      return false
    }
  }

  /** Adds a stamp as one group, at `at` or the view centre. */
  async insertStamp(encoded, { at = null } = {}) {
    const canvas = this._getCanvas()
    if (!canvas || !this._readiness.isReady()) return NOT_READY
    const lease = this._readiness.capture()
    const built = await this._buildStampGroup(encoded, 'insertStamp')
    if (!built.ok) return built
    if (this._getCanvas() !== canvas || !this._readiness.assertCurrent(lease)) return NOT_READY

    const { group } = built
    this._placeCentredAt(group, at ?? this._viewCenter())
    canvas.add(group)
    canvas.setActiveObject(group)
    const added = this._commitAdded(group, {
      effect: { kind: 'create', objectKinds: ['stamp'] },
      present: () => this._refreshSelectionPanel(),
    })
    return added ? { ok: true, group } : { ok: false, message: 'Stamp could not be committed.' }
  }

  /**
   * Replaces the whole board with a stamp (templates, `#s=` links) and starts
   * a fresh history. The stamp is built first, so a broken one leaves the
   * board untouched.
   */
  async replaceBoardWithStamp(encoded) {
    if (!this._getCanvas() || !this._readiness.isReady()) return NOT_READY
    return this._readiness.transition(async (token) => {
      const canvas = this._getCanvas()
      const built = await this._buildStampGroup(encoded, 'bootstrapFromStamp')
      if (!built.ok) return built
      if (this._getCanvas() !== canvas || !this._readiness.assertTransition(token)) return NOT_READY

      const { group } = built
      this._clearBoard()
      this._placeCentredAt(group, this._viewCenter())
      canvas.add(group)
      canvas.setActiveObject(group)
      const added = this._commitAdded(group, {
        transitionToken: token,
        effect: { kind: 'create', objectKinds: ['stamp_template'] },
        present: () => this._refreshSelectionPanel(),
      })
      return added ? { ok: true, group } : { ok: false, message: 'Stamp could not be committed.' }
    })
  }

  /** Adds a picture at the view centre, scaled to fit the view. */
  async insertImage(picture) {
    const canvas = this._getCanvas()
    if (!canvas || !this._readiness.isReady()) return NOT_READY
    const lease = this._readiness.capture()
    let object
    try {
      object = await buildImageObject({ type: 'image', src: picture.src, width: picture.width, height: picture.height })
    } catch (error) {
      console.error('insertImage failed', error)
      return { ok: false, message: 'This picture could not be shown on the board.' }
    }
    if (this._getCanvas() !== canvas || !this._readiness.assertCurrent(lease)) return NOT_READY

    const zoom = canvas.getZoom() || 1
    const scale = fitImageScale(picture, { viewWidth: canvas.getWidth() / zoom, viewHeight: canvas.getHeight() / zoom })
    object.set({ scaleX: scale, scaleY: scale })
    this._placeCentredAt(object, this._viewCenter())
    this._ink.applyObjectChrome(object)
    object.selectable = this._isSelectionTool()
    canvas.add(object)
    const added = this._commitAdded(object, {
      present: () => {
        if (object.selectable) canvas.setActiveObject(object)
        this._refreshSelectionPanel()
      },
    })
    return added ? { ok: true, object } : { ok: false, message: 'The picture could not be added.' }
  }

  /** Decodes a stamp into one group with fresh ids and board ink. */
  async _buildStampGroup(encoded, operation) {
    let objects
    try {
      objects = await this._materializeStamp(encoded)
    } catch (error) {
      console.error(`${operation} failed`, error)
      const message = error instanceof StampError ? error.message : 'Could not recreate stamp objects.'
      return { ok: false, message }
    }
    const group = this._wrapAsStampGroup(objects)
    regenerateMathBoardObjectIds(group)
    this._ink.applyAutoInkToTree(group)
    return { ok: true, group }
  }

  /** The stamp's objects, not yet on the board. */
  _materializeStamp(encoded) {
    return materializeStampDocument(decodeStampString(encoded), { buildFormula: this._buildFormula })
  }

  _wrapAsStampGroup(objects) {
    // A Formula may be implemented as a Fabric Group; only semantic Board
    // Groups count as an existing stamp wrapper.
    const root = resolveStampRoot(objects, {
      isBoardGroup: (object) => this._kinds.isBoardGroup(object),
      wrap: (members) => new Group(members, { subTargetCheck: false, interactive: false }),
    })
    // A formula-only stamp gets a technical wrapper group. Fabric leaves child
    // padding out of the parent's selection box, so copy the formula's padding
    // onto the wrapper (it is not saved in the stamp).
    if (this._kinds.isBoardGroup(root)) {
      const members = root.getObjects?.() ?? []
      if (members.length === 1 && this._kinds.isFormula(members[0])) {
        root.set('padding', members[0].padding ?? 0)
      }
    }
    return root
  }

  _placeCentredAt(object, point) {
    object.set({ left: point.x, top: point.y, originX: 'center', originY: 'center' })
    object.setCoords()
  }
}

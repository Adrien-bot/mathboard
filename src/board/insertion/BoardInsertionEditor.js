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

const NOT_READY = Object.freeze({ ok: false, message: 'Board is not ready.' })

/**
 * Puts finished content on the board as one undo step each: stamps (built-in
 * kits, custom stamps, shared links) and pictures.
 *
 * Every insertion is asynchronous (decoding, formula rendering, image
 * loading), so each one checks the board is still the same before adding.
 * Results are `{ ok: true, ... }` or `{ ok: false, message }` for the UI.
 */
export class BoardInsertionEditor {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {import('../BoardLifecycle.js').BoardLifecycle} options.readiness
   * @param {import('../BoardObjectPolicy.js').BoardObjectPolicy} options.objectPolicy
   * @param {import('../presentation/BoardInkService.js').BoardInkService} options.ink
   * @param {() => {x: number, y: number}} options.viewCenter scene point at the centre of the view
   * @param {(spec: object) => Promise<object>} options.buildFormula
   * @param {() => boolean} options.isSelectionTool true when new objects should be selectable
   * @param {() => void} options.clearBoard removes everything and resets history
   * @param {(object: object, options: object) => boolean} options.commitAdded records an added object
   * @param {() => void} options.refreshSelectionPanel
   */
  constructor({ getCanvas, readiness, objectPolicy, ink, viewCenter, buildFormula, isSelectionTool, clearBoard, commitAdded, refreshSelectionPanel }) {
    this._getCanvas = getCanvas
    this._readiness = readiness
    this._policy = objectPolicy
    this._ink = ink
    this._viewCenter = viewCenter
    this._buildFormula = buildFormula
    this._isSelectionTool = isSelectionTool
    this._clearBoard = clearBoard
    this._commitAdded = commitAdded
    this._refreshSelectionPanel = refreshSelectionPanel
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
      isBoardGroup: (object) => this._policy.isBoardGroup(object),
      wrap: (members) => new Group(members, { subTargetCheck: false, interactive: false }),
    })
    // A formula-only stamp gets a technical wrapper group. Fabric leaves child
    // padding out of the parent's selection box, so copy the formula's padding
    // onto the wrapper (it is not saved in the stamp).
    if (this._policy.isBoardGroup(root)) {
      const members = root.getObjects?.() ?? []
      if (members.length === 1 && this._policy.isFormula(members[0])) {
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

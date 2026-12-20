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

import { applySnapshot, gestureObjects, snapshotObject, snapshotsEqual } from '../../history/commandLog.js'
import { isGeometryHandleTransform } from '../geometry/geometryHandles.js'

/**
 * Turns the user's direct edits into undo steps: dragging, resizing or
 * rotating objects (and line endpoints), and editing existing text.
 *
 * Fabric changes the objects itself while the pointer moves. This class
 * snapshots them when the gesture starts and records one `modify` step when
 * Fabric reports the gesture finished, if anything actually changed.
 */
export class BoardModifyController {
  /**
   * @param {object} options
   * @param {() => import('fabric').Canvas|null} options.getCanvas
   * @param {import('../../history/BoardHistory.js').BoardHistory} options.history
   * @param {import('../BoardCommitter.js').BoardCommitter} options.committer
   * @param {(text: object) => boolean} options.isNewText true for text still being typed for the first time
   * @param {() => void} options.hidePanel hides the selection panel while a gesture runs
   * @param {() => void} options.refreshPanel
   * @param {() => void} options.onTextEditStarted analytics
   */
  constructor({ getCanvas, history, committer, isNewText, hidePanel, refreshPanel, onTextEditStarted }) {
    this._getCanvas = getCanvas
    this._history = history
    this._committer = committer
    this._isNewText = isNewText
    this._hidePanel = hidePanel
    this._refreshPanel = refreshPanel
    this._onTextEditStarted = onTextEditStarted
    this._dragging = false
    this._transform = null
    this._text = null
  }

  /** A drag, resize or rotate is in progress (the selection panel stays hidden). */
  isDragging() { return this._dragging }
  hasPendingTransform() { return Boolean(this._transform) }
  hasPendingTextEdit() { return Boolean(this._text) }

  /** Forgets unfinished snapshots (undo, redo, a board reset). */
  reset() {
    this._transform = null
    this._text = null
  }

  /** Fabric's `before:transform`: snapshot what the gesture will move. */
  onBeforeTransform({ transform }) {
    if (!this._dragging) {
      this._dragging = true
      this._hidePanel()
    }
    if (this._history.isSuspended() || !transform?.target) return
    // Text editing can start on mouse-down before Fabric announces the same
    // click as a transform. Keep the edit's snapshot.
    if (transform.target.isEditing) return
    // A text edit commits when it ends, before a later drag can start. Drop a
    // snapshot left by an edit that changed nothing.
    this._text = null
    const includeGeometry = isGeometryHandleTransform(transform)
    this._transform = gestureObjects(transform.target).map((object) => ({
      object,
      includeGeometry,
      before: snapshotObject(object, { includeGeometry }),
    }))
  }

  onTextEditingEntered({ target }) {
    this._hidePanel()
    if (!target || this._isNewText(target)) return
    this._text = { object: target, before: snapshotObject(target) }
    this._onTextEditStarted()
  }

  onTextEditingExited({ target }) {
    // Fabric sends no object:modified when an edit leaves the text unchanged.
    if (this._text?.object === target && snapshotsEqual(this._text.before, snapshotObject(target))) {
      this._text = null
    }
    this._refreshPanel()
  }

  /** Fabric's `object:modified`: the gesture or text edit finished. */
  onObjectModified(event) {
    this._dragging = false
    try {
      if (this._history.isSuspended() || !event) return
      if (event.transform) this._recordTransform()
      else this._recordTextEdit(event.target)
    } finally {
      this._refreshPanel()
    }
  }

  /**
   * Pointer released. A plain click starts a transform without finishing
   * one (no object:modified), so its snapshot is dropped here.
   */
  onPointerUp() {
    this._transform = null
    if (!this._dragging) return
    this._dragging = false
    this._refreshPanel()
  }

  /**
   * The finished drag will be replaced by another change (a formula dropped
   * into a matrix cell): put the dragged objects back, with no undo step.
   */
  discardFinishedTransform() {
    this._transform?.forEach(({ object, before }) => applySnapshot(object, before))
    this._transform = null
    this._dragging = false
    this._getCanvas()?.requestRenderAll()
  }

  /**
   * Escape or a tool switch during a line/arrow endpoint drag: put the
   * object back as it was, with no undo step. Returns whether a drag was cancelled.
   */
  cancelEndpointDrag() {
    const canvas = this._getCanvas()
    const transform = canvas?._currentTransform
    if (!transform || !isGeometryHandleTransform(transform)) return false
    transform.mathboardCancelled = true
    const pending = this._transform?.find(({ object }) => object === transform.target)
    if (pending) applySnapshot(pending.object, pending.before)
    this._transform = null
    this._dragging = false
    // End Fabric's transform without a spurious object:modified (which would
    // record history and save) after the rollback.
    transform.actionPerformed = false
    canvas.endCurrentTransform()
    canvas.requestRenderAll()
    this._refreshPanel()
    return true
  }

  _recordTransform() {
    const pending = this._transform
    this._transform = null
    if (!pending) return
    const entries = pending
      .map(({ object, before, includeGeometry }) => ({ object, before, after: snapshotObject(object, { includeGeometry }) }))
      .filter((entry) => !snapshotsEqual(entry.before, entry.after))
    if (entries.length) this._committer.commitApplied(this._getCanvas(), { type: 'modify', entries })
  }

  _recordTextEdit(target) {
    const pending = this._text
    if (!pending || pending.object !== target) return
    this._text = null
    const after = snapshotObject(target)
    if (snapshotsEqual(pending.before, after)) return
    this._committer.commitApplied(this._getCanvas(),
      { type: 'modify', entries: [{ object: target, before: pending.before, after }] },
      { effect: { kind: 'text_edit' } })
  }
}

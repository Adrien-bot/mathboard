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

/** History declined the command (for example while it is suspended). */
export class HistoryRefusedError extends Error {
  constructor() {
    super('History refused the command.')
    this.name = 'HistoryRefusedError'
  }
}

/**
 * The one place where a change to the open board becomes an undo step.
 *
 * Every change goes through here, whoever makes it:
 * - the UI: selection actions (BoardSelectionEditor), objects drawn by a
 *   gesture or inserted by the app (BoardCanvas: pen, shapes, text, stamps, pictures)
 * - the agent/MCP API (BoardCommandApi)
 *
 * A commit is: apply the change with history listening off, record the
 * history command it produced, and roll the canvas back if any of that
 * fails. After a successful commit it refreshes the view and reports the
 * operation for analytics. Callers keep their own rules about *whether* a
 * change is allowed (selection, lifecycle, the agent's stricter checks).
 */
export class BoardCommitter {
  /**
   * @param {object} options
   * @param {(command: object, options?: object) => unknown} options.recordCommand adds a command
   *   to history; returning `false` means history refused it
   * @param {(change: () => void) => void} [options.runWithoutHistory] runs canvas edits
   *   without history recording them on its own
   * @param {(effect: object) => void} [options.onCommitted] analytics for a committed operation
   */
  constructor({ recordCommand, runWithoutHistory = (change) => change(), onCommitted = () => {} }) {
    this._recordCommand = recordCommand
    this._runWithoutHistory = runWithoutHistory
    this._onCommitted = onCommitted
  }

  /**
   * Applies a change and records it as one undo step.
   *
   * @param {object} step
   * @param {import('fabric').Canvas} step.canvas
   * @param {() => void} step.change edits the canvas
   * @param {object|(() => object|null)} step.command the history command, or a function that
   *   builds it after the change (it may need new indexes); null means nothing changed
   * @param {() => void} step.rollback puts the canvas back as it was before `change`
   * @param {object} [step.recordOptions] passed to history (e.g. `{ coalesce: true }`)
   * @param {object} [step.effect] analytics effect reported once the step is recorded
   * @param {() => void} [step.present] refreshes selection or panels after a successful commit
   * @returns {boolean} true when a command was recorded, false when nothing changed
   * @throws the original error after rolling back, when the change or the record fails
   */
  commit({ canvas, change, command, rollback, recordOptions, effect, present }) {
    const renderOnAddRemove = canvas.renderOnAddRemove
    canvas.renderOnAddRemove = false
    let recorded = false
    try {
      this._runWithoutHistory(change)
      const entry = typeof command === 'function' ? command() : command
      if (entry) {
        if (this._recordCommand(entry, recordOptions) === false) throw new HistoryRefusedError()
        recorded = true
      }
    } catch (error) {
      try {
        this._runWithoutHistory(rollback)
      } catch (rollbackError) {
        console.error('Board rollback failed.', rollbackError)
      }
      throw error
    } finally {
      canvas.renderOnAddRemove = renderOnAddRemove
      runSafely(() => canvas.requestRenderAll(), 'Board refresh failed.')
    }
    if (present) runSafely(present, 'Board presentation failed after commit.')
    if (recorded && effect) runSafely(() => this._onCommitted(effect), 'Board analytics callback failed.')
    return recorded
  }

  /**
   * Records an object that is already on the canvas: a pen stroke, shape or
   * text drawn by a gesture, or a stamp or picture the app just added.
   * If history refuses it, the object is taken off the canvas again.
   *
   * @param {import('fabric').Canvas} canvas
   * @param {object} object
   * @param {{ effect?: object, present?: () => void }} [options]
   * @returns {boolean} whether the object stays on the board
   */
  commitAdded(canvas, object, { effect, present } = {}) {
    const index = canvas.getObjects().indexOf(object)
    if (index < 0) return false
    try {
      return this.commit({
        canvas,
        change: () => {},
        command: { type: 'add', object, index },
        rollback: () => {
          if (canvas.getActiveObjects().includes(object)) canvas.discardActiveObject()
          canvas.remove(object)
        },
        effect,
        present,
      })
    } catch (error) {
      if (!(error instanceof HistoryRefusedError)) console.error('Board object could not be recorded.', error)
      return false
    }
  }

  /**
   * Records a change Fabric already made on screen (a drag, resize or text
   * edit) as one undo step. Nothing to apply or roll back.
   *
   * @returns {boolean} whether the step was recorded
   */
  commitApplied(canvas, command, { effect } = {}) {
    try {
      return this.commit({ canvas, change: () => {}, command, rollback: () => {}, effect })
    } catch (error) {
      if (!(error instanceof HistoryRefusedError)) console.error('Board edit could not be recorded.', error)
      return false
    }
  }
}

function runSafely(callback, message) {
  try {
    callback()
  } catch (error) {
    console.error(message, error)
  }
}

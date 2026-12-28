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

import { ensureMathBoardObjectId, getMathBoardObjectId } from '../board/ids.js'
import {
  ACTION_MATRIX_ADD_COLUMN,
  ACTION_MATRIX_ADD_ROW,
  ACTION_MATRIX_BORDER,
  ACTION_MATRIX_REMOVE_COLUMN,
  ACTION_MATRIX_REMOVE_ROW,
  ACTION_MATRIX_TO_FORMULA,
  sceneBoxToViewport,
} from '../config/selectionActions.js'
import {
  applyMatrixStructureEdit,
  matrixToLatex,
  nextMatrixBorder,
  nextMatrixCell,
  setMatrixCell,
} from './matrixSpec.js'
import { MatrixPlacementGesture } from './matrixPlacement.js'

const STRUCTURE_ACTIONS = Object.freeze({
  [ACTION_MATRIX_ADD_ROW]: 'add-row',
  [ACTION_MATRIX_REMOVE_ROW]: 'remove-row',
  [ACTION_MATRIX_ADD_COLUMN]: 'add-column',
  [ACTION_MATRIX_REMOVE_COLUMN]: 'remove-column',
})

export const CLOSED_MATRIX_CELL_EDITOR = Object.freeze({
  visible: false,
  left: 0,
  top: 0,
  width: 0,
  height: 0,
  fontSize: 16,
  value: '',
  color: '#333333',
  background: '#ffffff',
})

/**
 * Matrix tool and in-place cell editing, kept out of BoardCanvas.
 *
 * Owns: inserting a matrix with the Matrix tool, opening the HTML cell input
 * over a cell (click on a selected matrix, double-click, Tab/Enter moves),
 * committing cells one at a time, the selected cell that the panel's row and
 * column actions use, the panel actions themselves and Matrix -> Formula.
 * The view state (`editor`) is a plain object the host renders; the host keeps
 * it reactive through `getEditor` / `setEditor`.
 */
export class MatrixCellController {
  constructor({
    getCanvas,
    boardKindRegistry,
    getBoardCommandApi,
    isBoardReady,
    getSelectedTool,
    getCreationInk = () => ({}),
    getBoardBackground,
    getEditor,
    setEditor,
    focusEditor,
    focusBoard,
    afterRender,
    onInsertCompleted = () => {},
  }) {
    this._getCanvas = getCanvas
    this._policy = boardKindRegistry
    this._getCommandApi = getBoardCommandApi
    this._isBoardReady = isBoardReady
    this._getSelectedTool = getSelectedTool
    this._getCreationInk = getCreationInk
    this._getBoardBackground = getBoardBackground
    this._getEditor = getEditor
    this._setEditor = setEditor
    this._focusEditor = focusEditor
    this._focusBoard = focusBoard
    this._afterRender = afterRender
    this._onInsertCompleted = onInsertCompleted
    /** The cell whose input is open: { id, row, col }. */
    this._edit = null
    /** Serializes asynchronous cell commits and panel actions. */
    this._pending = null
    /** A click on the already selected matrix, kept from mouse:down:before to mouse:up. */
    this._click = null
    /** The cell that row/column actions apply to: the one being edited or last edited. */
    this._cell = null
    /**
     * The cell being typed in, kept when the editor loses focus to the tool
     * rail, dropped when the user leaves it (Escape, Enter past the end, a
     * click elsewhere). Picking the Formula tool edits this cell's formula.
     */
    this._typingCell = null
    /** A Matrix tool press on the empty board, until release (see matrixPlacement.js). */
    this._placement = null
  }

  /** Drops a matrix placement in progress (tool switch, Escape). Returns true if there was one. */
  cancelPlacement() {
    if (!this._placement) return false
    this._placement.cancel()
    this._placement = null
    return true
  }

  isEditing() {
    return Boolean(this._edit)
  }

  _findTopLevelObject(id) {
    const canvas = this._getCanvas()
    if (!id || !canvas) return null
    return canvas.getObjects().find((object) => getMathBoardObjectId(object) === id) || null
  }

  /**
   * Matrix tool: a click on the board inserts a 2x2 matrix, a drag inserts a
   * matrix whose rows and columns fill the dragged area (the preview shows its
   * exact size), and a click on a matrix edits that cell.
   */
  async onToolPointerDown(opt) {
    if (this._getSelectedTool() !== 'matrix' || (opt.e?.button !== undefined && opt.e.button !== 0)) return
    if (!this._isBoardReady()) return
    const canvas = this._getCanvas()
    const point = opt.scenePoint || canvas.getScenePoint(opt.e)
    const target = opt.target
    if (target && !this._policy.isMatrix(target)) return
    let id
    let cell = { row: 0, col: 0 }
    if (target) {
      id = ensureMathBoardObjectId(target)
      cell = target.cellAtScenePoint(point) || cell
    } else {
      if (this._placement) return
      const placement = new MatrixPlacementGesture({
        canvas, origin: point, clientX: opt.e?.clientX, clientY: opt.e?.clientY,
      })
      this._placement = placement
      const placed = await placement.done
      if (this._placement === placement) this._placement = null
      if (!placed || this._getSelectedTool() !== 'matrix') return
      try {
        const created = await this._getCommandApi().create({
          type: 'matrix', ...placed.spec, left: placed.left, top: placed.top, ...this._getCreationInk('matrix'),
        }, { select: true })
        id = created.id
      } catch (error) {
        console.error('Matrix insertion failed.', error)
        return
      }
    }
    this._onInsertCompleted()
    await this._afterRender()
    const object = this._findTopLevelObject(id)
    if (!object) return
    if (canvas.getActiveObject() !== object) {
      canvas.setActiveObject(object)
      canvas.requestRenderAll()
    }
    this.openCell(object, cell.row, cell.col)
  }

  onPointerDownBefore(opt) {
    const target = opt.target
    this._click = null
    // Clicking anything other than the matrix forgets its selected cell.
    if (this._cell && (!target || getMathBoardObjectId(target) !== this._cell.id)) {
      this._cell = null
    }
    this._typingCell = null
    if (this._getSelectedTool() !== 'select' || !this._policy.isMatrix(target)) return
    if (this._getCanvas().getActiveObject() !== target || opt.e?.button) return
    this._click = { target, x: opt.e?.clientX ?? 0, y: opt.e?.clientY ?? 0 }
  }

  /** Select tool: a click on a cell of the already selected matrix edits that cell. */
  onPointerUp(opt) {
    const click = this._click
    this._click = null
    if (!click || this._getSelectedTool() !== 'select' || opt.target !== click.target) return
    if (Math.hypot((opt.e?.clientX ?? 0) - click.x, (opt.e?.clientY ?? 0) - click.y) > 3) return
    const canvas = this._getCanvas()
    const cell = click.target.cellAtScenePoint(opt.scenePoint || canvas.getScenePoint(opt.e))
    if (cell) this.openCell(click.target, cell.row, cell.col)
  }

  /**
   * Double-click: edit the cell under the pointer. (With the Formula tool a
   * single click already opens the cell's formula; converting the whole
   * matrix is the selection panel's "Convert to formula".)
   */
  onDoubleClick(target, opt) {
    if (!this._policy.isMatrix(target)) return false
    if (this._getSelectedTool() === 'formula') return true
    const canvas = this._getCanvas()
    const cell = target.cellAtScenePoint(opt.scenePoint || canvas.getScenePoint(opt.e))
    if (cell) this.openCell(target, cell.row, cell.col)
    return true
  }

  _cellViewportBox(object, row, col) {
    const corners = object?.cellSceneCorners?.(row, col)
    if (!corners) return null
    const xs = corners.map((point) => point.x)
    const ys = corners.map((point) => point.y)
    const left = Math.min(...xs)
    const top = Math.min(...ys)
    return sceneBoxToViewport(
      { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top },
      this._getCanvas().viewportTransform,
    )
  }

  openCell(object, row, col) {
    if (!object || !this._policy.isMatrix(object)) return false
    const id = ensureMathBoardObjectId(object)
    const current = this._edit
    if (current && current.id === id && current.row === row && current.col === col) return true
    const box = this._cellViewportBox(object, row, col)
    if (!box) return false
    this._edit = { id, row, col }
    this._cell = { id, row, col }
    this._typingCell = { id, row, col }
    const scale = Math.abs(object.scaleY ?? 1) * this._getCanvas().getZoom()
    this._setEditor({
      visible: true,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      fontSize: Math.max(10, object.matrixSpec.fontSize * scale),
      value: object.matrixSpec.cells[row][col],
      color: object.matrixBoardInk,
      background: this._getBoardBackground(),
    })
    this._focusEditor()
    return true
  }

  /** Keeps the input over its cell while the board pans, zooms or re-renders. */
  positionEditor() {
    const edit = this._edit
    const editor = this._getEditor()
    if (!edit || !editor.visible) return
    const box = this._cellViewportBox(this._findTopLevelObject(edit.id), edit.row, edit.col)
    if (!box) return
    if (['left', 'top', 'width', 'height'].every((key) => Math.abs(editor[key] - box[key]) < 0.5)) return
    Object.assign(editor, { left: box.left, top: box.top, width: box.width, height: box.height })
  }

  _closeEditor() {
    this._edit = null
    const editor = this._getEditor()
    if (editor.visible) this._setEditor({ ...editor, visible: false })
  }

  cancelCell() {
    if (!this._edit) return
    this._typingCell = null
    this._closeEditor()
    this._focusBoard()
  }

  /** Commit the open cell, then optionally move to a neighbour (`next`, `prev`, `down`, `up`). */
  commitCell(direction) {
    const edit = this._edit
    if (!edit) return this._pending || Promise.resolve(false)
    const value = this._getEditor().value
    this._closeEditor()
    // Matrix replacements are asynchronous; run them one at a time so a
    // panel action never races the cell commit that its click triggered.
    const run = (this._pending || Promise.resolve())
      .then(() => this._commitCellNow(edit, value, direction))
    this._pending = run.catch(() => false)
    return run
  }

  async _commitCellNow(edit, value, direction) {
    let object = this._findTopLevelObject(edit.id)
    if (!object || !this._policy.isMatrix(object)) return false
    if (value !== object.matrixSpec.cells[edit.row]?.[edit.col]) {
      const props = setMatrixCell(object.matrixSpec, edit.row, edit.col, value)
      if (!props) return false
      try {
        await this._getCommandApi().update(edit.id, props, { select: true })
      } catch (error) {
        console.error('Matrix cell update failed.', error)
        return false
      }
      object = this._findTopLevelObject(edit.id)
    }
    const next = direction && object ? nextMatrixCell(object.matrixSpec, edit.row, edit.col, direction) : null
    if (next) this.openCell(object, next.row, next.col)
    else if (direction) {
      this._typingCell = null
      this._focusBoard()
    }
    return true
  }

  onCellKeydown(event) {
    // Keep board shortcuts (Escape, Delete, tool keys) away from the cell text.
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      this.cancelCell()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      this.commitCell(event.shiftKey ? 'up' : 'down')
    } else if (event.key === 'Tab') {
      event.preventDefault()
      this.commitCell(event.shiftKey ? 'prev' : 'next')
    }
  }

  onCellBlur() {
    this.commitCell(null)
  }

  _selectedCell(object) {
    const cell = this._cell
    if (!cell || !object || cell.id !== getMathBoardObjectId(object)) return null
    return { row: cell.row, col: cell.col }
  }

  /**
   * The cell being typed in (or just left for the tool rail), with its text,
   * or null. Switching to the Formula tool edits this cell's formula.
   * @returns {{ id: string, row: number, col: number, text: string } | null}
   */
  activeCell() {
    const active = this._getCanvas()?.getActiveObject()
    const typing = this._typingCell
    if (!this._policy.isMatrix(active) || !typing || typing.id !== getMathBoardObjectId(active)) return null
    const cell = { row: typing.row, col: typing.col }
    const text = this._edit ? this._getEditor().value : active.matrixSpec.cells[cell.row][cell.col]
    return { id: getMathBoardObjectId(active), ...cell, text }
  }

  /** The cell of `object` under a scene point, with its text, or null. */
  cellAt(object, scenePoint) {
    if (!this._policy.isMatrix(object)) return null
    const cell = object.cellAtScenePoint(scenePoint)
    if (!cell) return null
    return { id: ensureMathBoardObjectId(object), ...cell, text: object.matrixSpec.cells[cell.row][cell.col] }
  }

  /** Replaces one cell's text (the Formula tool's LaTeX), as one undo step. */
  async setCellText({ id, row, col }, text) {
    // Let a cell commit started by the tool switch land first.
    await this.commitCell(null)
    this._closeEditor()
    const object = this._findTopLevelObject(id)
    if (!object || !this._policy.isMatrix(object)) return false
    if (object.matrixSpec.cells[row]?.[col] === text) return true
    const props = setMatrixCell(object.matrixSpec, row, col, text)
    if (!props) return false
    try {
      await this._getCommandApi().update(id, props, { select: true })
    } catch (error) {
      console.error('Matrix cell update failed.', error)
      return false
    }
    this._cell = { id, row, col }
    return true
  }

  /** The cell the selection panel's row/column actions will use, for its labels. */
  selectedCell(object) {
    return this._selectedCell(object)
  }

  async _updateActiveMatrix(change) {
    const active = this._getCanvas()?.getActiveObject()
    if (!this._policy.isMatrix(active)) return false
    const id = ensureMathBoardObjectId(active)
    const wasEditing = Boolean(this._edit)
    await this.commitCell(null)
    const object = this._findTopLevelObject(id)
    if (!object || !this._policy.isMatrix(object)) return false
    const result = change(object.matrixSpec, this._selectedCell(object))
    if (!result) return false
    const { props, cell } = result.props ? result : { props: result, cell: this._selectedCell(object) }
    try {
      await this._getCommandApi().update(id, props, { select: true })
    } catch (error) {
      console.error('Matrix update failed.', error)
      return false
    }
    this._cell = cell ? { id, ...cell } : null
    const updated = this._findTopLevelObject(id)
    if (wasEditing && cell && updated) this.openCell(updated, cell.row, cell.col)
    return true
  }

  /** Selection panel actions for a selected matrix. Returns false for other actions. */
  onAction(actionId) {
    const structure = STRUCTURE_ACTIONS[actionId]
    if (structure) {
      return this._updateActiveMatrix((spec, cell) => applyMatrixStructureEdit(spec, structure, cell))
    }
    switch (actionId) {
      case ACTION_MATRIX_BORDER:
        return this._updateActiveMatrix((spec) => ({ border: nextMatrixBorder(spec.border) }))
      case ACTION_MATRIX_TO_FORMULA: {
        const active = this._getCanvas()?.getActiveObject()
        return this._policy.isMatrix(active) ? this.convertToFormula(active) : false
      }
      default:
        return false
    }
  }

  /** Replace a matrix with the equivalent LaTeX formula (one undo step). */
  async convertToFormula(object) {
    if (!this._policy.isMatrix(object)) return false
    const id = ensureMathBoardObjectId(object)
    await this.commitCell(null)
    const current = this._findTopLevelObject(id)
    if (!current) return false
    try {
      await this._getCommandApi().convertMatrixToFormula(id, matrixToLatex(current.matrixSpec), { select: true })
      return true
    } catch (error) {
      console.error('Matrix conversion failed.', error)
      return false
    }
  }
}

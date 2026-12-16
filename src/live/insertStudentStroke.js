/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { materializeBoardObject, disposeMaterializedObject } from '../board/objects/materialize.js'
import { validateCreateSpec } from '../board/objects/validateCreateSpec.js'
import { normalizeCreateOrigins } from '../board/objects/normalizeCreateOrigins.js'

const busy = () => Object.assign(new Error('Board is busy.'), { code: 'board_busy' })

/**
 * Live viewing (fork): add a student's pen stroke to the tutor's board as a normal
 * object the tutor can select and delete, but outside the tutor's undo history.
 * Throws an error with code 'board_busy' while the tutor is mid-gesture; the
 * caller retries.
 *
 * @param {object} spec Create spec from studentStrokeToSpec().
 * @param {{ getCanvas: () => object, isStable: () => boolean, policy: object,
 *   prepare: (object: object) => void, runOutsideHistory: (fn: Function) => void,
 *   assignIds: (object: object) => void, getId: (object: object) => string,
 *   onAdded: () => void }} board
 */
export async function insertStudentStroke(spec, board) {
  const canvas = board.getCanvas()
  if (!canvas || !board.isStable()) throw busy()
  validateCreateSpec(spec)
  const object = await materializeBoardObject(normalizeCreateOrigins(spec), {
    buildFormula: () => { throw new Error('Student strokes cannot contain formulas.') },
  })
  if (board.getCanvas() !== canvas || !board.isStable()) {
    disposeMaterializedObject(object)
    throw busy()
  }
  board.assignIds(object)
  board.prepare(object)
  // Follow the active tool: other objects already carry its selectable flag.
  const peer = canvas.getObjects().find(other => !board.policy.isActiveSelection(other))
  if (peer) object.selectable = peer.selectable
  board.runOutsideHistory(() => canvas.add(object))
  canvas.requestRenderAll()
  board.onAdded()
  return board.getId(object)
}

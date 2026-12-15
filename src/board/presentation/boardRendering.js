/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Display setup shared by every page that draws board objects: the editor
// (DrawBoard) and the read-only live viewer. Keeping it in one place means a
// new object type or font only has to be wired once to look the same in both.

import { syncObjectAutoInk } from '../../config/colors.js'
import { installMatrixFonts } from '../../matrices/matrixFonts.js'
import { configureStrokeRendering } from '../objects/strokeRendering.js'

/** Page-wide setup (fonts used to measure objects). Safe to call more than once. */
export function installBoardRendering() {
  return installMatrixFonts()
}

/**
 * Recolor objects drawn with the board default ink for the given theme, walking
 * into permanent Groups and ActiveSelections (stamp kits) but not into formulas.
 */
export function applyBoardTheme(object, theme, { formulaRenderer, boardObjectPolicy }) {
  if (!object) return
  if (boardObjectPolicy.isBoardGroup(object) || boardObjectPolicy.isActiveSelection(object)) {
    object.getObjects().forEach(child => applyBoardTheme(child, theme, { formulaRenderer, boardObjectPolicy }))
    return
  }
  syncObjectAutoInk(object, theme, { formulaRenderer, objectPolicy: boardObjectPolicy })
}

/** Theme and rendering settings for an object about to be shown. */
export function prepareObjectForDisplay(object, theme, services) {
  applyBoardTheme(object, theme, services)
  configureStrokeRendering(object, services.boardObjectPolicy)
  return object
}

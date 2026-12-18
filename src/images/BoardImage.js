/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { FabricImage, util } from 'fabric'
import { validateImageSpec } from './imageSpec.js'
import { TRANSFORM_KEYS } from '../board/objects/constants.js'

/**
 * A picture on the board. `mathboardLocked` pins it while the tutor writes on
 * top: it is then left out of click and marquee selection and cannot be moved,
 * resized or rotated. The flags are derived from the lock so the tool code that
 * switches `selectable` on and off for every object never unlocks a picture.
 */
export class BoardImage extends FabricImage {
  get selectable() { return this._toolSelectable !== false && !this.mathboardLocked }
  set selectable(value) { this._toolSelectable = value }

  get lockMovementX() { return Boolean(this.mathboardLocked || this._lockMovementX) }
  set lockMovementX(value) { this._lockMovementX = value }
  get lockMovementY() { return Boolean(this.mathboardLocked || this._lockMovementY) }
  set lockMovementY(value) { this._lockMovementY = value }
  get lockScalingX() { return Boolean(this.mathboardLocked || this._lockScalingX) }
  set lockScalingX(value) { this._lockScalingX = value }
  get lockScalingY() { return Boolean(this.mathboardLocked || this._lockScalingY) }
  set lockScalingY(value) { this._lockScalingY = value }
  get lockRotation() { return Boolean(this.mathboardLocked || this._lockRotation) }
  set lockRotation(value) { this._lockRotation = value }
  get hasControls() { return !this.mathboardLocked && this._hasControls !== false }
  set hasControls(value) { this._hasControls = value }
  get hoverCursor() { return this.mathboardLocked ? 'default' : this._hoverCursor }
  set hoverCursor(value) { this._hoverCursor = value }

  toObject(propertiesToInclude = []) {
    return super.toObject([...propertiesToInclude, 'mathboardImageSrc', 'mathboardLocked'])
  }
}

BoardImage.prototype.objectKind = 'image'

/** Corner handles keep the aspect ratio by default; Shift frees it (Fabric's uniScaleKey). */
const IMAGE_DEFAULTS = Object.freeze({
  lockUniScaling: false,
  centeredScaling: false,
  objectCaching: true,
})

export function setImageLocked(object, locked) {
  object.set({ mathboardLocked: Boolean(locked) })
  object.setCoords()
  object.dirty = true
}

/**
 * Build a picture from its semantic node. Side handles are hidden so every
 * resize keeps the aspect ratio; corner handles scale both axes together.
 */
export async function buildImageObject(node, { loadImage = (src) => util.loadImage(src) } = {}) {
  validateImageSpec(node)
  const element = await loadImage(node.src)
  const { src, width, height, locked } = node
  const rest = {}
  for (const key of [...TRANSFORM_KEYS, 'opacity']) {
    if (node[key] !== undefined && node[key] !== null) rest[key] = node[key]
  }
  const object = new BoardImage(element, {
    ...IMAGE_DEFAULTS,
    ...rest,
    width,
    height,
    mathboardImageSrc: src,
    mathboardLocked: locked === true,
  })
  object.setControlsVisibility({ mt: false, mb: false, ml: false, mr: false })
  return object
}

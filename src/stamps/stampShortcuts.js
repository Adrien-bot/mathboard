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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

/**
 * Keyboard shortcuts for custom stamps. A shortcut is stored by physical key
 * (`event.code`) plus modifiers, so it works whatever the keyboard layout.
 */

import {
  isDeleteShortcut, isDuplicateShortcut, isEscapeShortcut, isGroupShortcut, isLaserShortcut,
  isPlainColorDigit, isPlainShapeKey, isPlainToolKey, isRedoShortcut, isSelectAllShortcut,
  isShareStampLinkShortcut, isSpacePanKey, isUndoShortcut, isUngroupShortcut, isZoomInShortcut,
  isZoomOutShortcut, isZoomResetShortcut,
} from '../config/shortcuts.js'

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS'])

/** Keys a stamp may use: letters, digits and F1–F12. */
function keyFromCode(code) {
  let match = /^Key([A-Z])$/.exec(code)
  if (match) return match[1].toLowerCase()
  match = /^Digit([0-9])$/.exec(code)
  if (match) return match[1]
  match = /^F([1-9]|1[0-2])$/.exec(code)
  if (match) return code
  return null
}

/** Read a shortcut from a keydown. Returns null for a lone modifier or an unsupported key. */
export function shortcutFromEvent(event) {
  if (!event || MODIFIER_KEYS.has(event.key)) return null
  if (!keyFromCode(event.code)) return null
  return { code: event.code, ctrl: Boolean(event.ctrlKey || event.metaKey), alt: Boolean(event.altKey), shift: Boolean(event.shiftKey) }
}

export function sameShortcut(a, b) {
  return Boolean(a && b && a.code === b.code && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift)
}

export function matchesShortcut(event, shortcut) {
  if (!shortcut || !event || event.repeat) return false
  return sameShortcut(shortcutFromEvent(event), shortcut)
}

export function formatShortcut(shortcut) {
  if (!shortcut) return ''
  const key = keyFromCode(shortcut.code) ?? shortcut.code
  return [shortcut.ctrl && 'Ctrl', shortcut.alt && 'Alt', shortcut.shift && 'Shift', key.length === 1 ? key.toUpperCase() : key]
    .filter(Boolean).join('+')
}

/** The keydown the built-in classifiers would see for this shortcut. */
function syntheticEvent(shortcut) {
  const key = keyFromCode(shortcut.code) ?? ''
  return {
    key: shortcut.shift && key.length === 1 ? key.toUpperCase() : key,
    code: shortcut.code,
    ctrlKey: shortcut.ctrl,
    metaKey: false,
    altKey: shortcut.alt,
    shiftKey: shortcut.shift,
    repeat: false,
  }
}

const BUILT_IN = [
  isSpacePanKey, isEscapeShortcut, isLaserShortcut, isPlainToolKey, isPlainShapeKey, isPlainColorDigit,
  isZoomInShortcut, isZoomOutShortcut, isZoomResetShortcut, isDuplicateShortcut, isSelectAllShortcut,
  isDeleteShortcut, isGroupShortcut, isUngroupShortcut, isShareStampLinkShortcut, isUndoShortcut, isRedoShortcut,
]

/**
 * Why a shortcut cannot be used, or null when it is free.
 * Refuses MathBoard's own shortcuts (which include the Wacom pad and pen keys
 * Ctrl+Z, Ctrl+Shift+Z, T and P), Ctrl/Cmd+key alone (the browser's), and
 * keys another custom stamp already uses.
 */
export function shortcutConflict(shortcut, { stamps = [], exceptId = null } = {}) {
  if (!shortcut || !keyFromCode(shortcut.code)) return 'Use a letter, a digit or F1–F12.'
  const event = syntheticEvent(shortcut)
  if (BUILT_IN.some((test) => Boolean(test(event)))) {
    return `${formatShortcut(shortcut)} is already a MathBoard shortcut.`
  }
  if (shortcut.ctrl && !shortcut.alt && !shortcut.shift) {
    return `${formatShortcut(shortcut)} is used by the browser. Add Shift or Alt.`
  }
  const other = stamps.find((entry) => entry.id !== exceptId && sameShortcut(entry.shortcut, shortcut))
  if (other) return `${formatShortcut(shortcut)} already inserts "${other.label}".`
  return null
}

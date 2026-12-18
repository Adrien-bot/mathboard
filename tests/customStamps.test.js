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

import test from 'node:test'
import assert from 'node:assert/strict'
import { Rect } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { CUSTOM_STAMP_STORAGE_KEY, CustomStampLibrary, isCustomStampId } from '../src/stamps/customStamps.js'
import { formatShortcut, matchesShortcut, shortcutConflict, shortcutFromEvent } from '../src/stamps/stampShortcuts.js'
import { encodeObjectsAsStamp } from '../src/stamps/serialize.js'
import { decodeStampString } from '../src/stamps/decode.js'

installFabricDomStub()

function memoryStorage() {
  const data = new Map()
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)) },
    removeItem: (key) => { data.delete(key) },
    data,
  }
}

const encoded = () => encodeObjectsAsStamp([new Rect({ left: 0, top: 0, width: 40, height: 20, stroke: '#d32f2f', fill: 'transparent' })])
const key = (code, mods = {}) => ({
  code,
  key: /^Key/.test(code) ? (mods.shiftKey ? code.slice(3) : code.slice(3).toLowerCase()) : code.replace('Digit', ''),
  ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...mods,
})

test('a saved stamp is kept outside any board and survives a reload of the app', () => {
  const storage = memoryStorage()
  const library = new CustomStampLibrary({ storage })
  const entry = library.add('  Labelled   triangle ', encoded())
  assert.ok(isCustomStampId(entry.id))
  assert.equal(entry.label, 'Labelled triangle')
  assert.ok(storage.data.has(CUSTOM_STAMP_STORAGE_KEY))

  const again = new CustomStampLibrary({ storage })
  assert.equal(again.list().length, 1)
  assert.equal(again.get(entry.id).label, 'Labelled triangle')
  assert.equal(decodeStampString(again.get(entry.id).encoded).objects.length, 1)
})

test('stamps can be renamed, deleted and given or cleared a shortcut', () => {
  const library = new CustomStampLibrary({ storage: memoryStorage() })
  const a = library.add('A', encoded())
  const b = library.add('B', encoded())
  library.rename(a.id, 'Number line')
  assert.equal(library.get(a.id).label, 'Number line')
  assert.throws(() => library.rename(a.id, '   '), /name/)
  library.setShortcut(a.id, { code: 'KeyQ', ctrl: false, alt: false, shift: false })
  assert.equal(library.get(a.id).shortcut.code, 'KeyQ')
  library.setShortcut(a.id, null)
  assert.equal(library.get(a.id).shortcut, null)
  library.remove(b.id)
  assert.deepEqual(library.list().map((entry) => entry.id), [a.id])
})

test('a stamp needs a name and a valid payload; broken storage is ignored', () => {
  const storage = memoryStorage()
  const library = new CustomStampLibrary({ storage })
  assert.throws(() => library.add('', encoded()), /name/)
  assert.throws(() => library.add('X', 'not a stamp!'))
  storage.setItem(CUSTOM_STAMP_STORAGE_KEY, '{oops')
  assert.deepEqual(new CustomStampLibrary({ storage }).list(), [])
  storage.setItem(CUSTOM_STAMP_STORAGE_KEY, JSON.stringify({ stamps: [{ id: 'evil', label: 'x', encoded: 'y' }] }))
  assert.deepEqual(new CustomStampLibrary({ storage }).list(), [])
})

test('a full storage refuses the save with a clear message and keeps the library unchanged', () => {
  const storage = memoryStorage()
  const library = new CustomStampLibrary({ storage })
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  assert.throws(() => library.add('Big', encoded()), /storage/)
  assert.equal(library.list().length, 0)
})

test('shortcuts are read by physical key and formatted for people', () => {
  const shortcut = shortcutFromEvent(key('KeyQ', { shiftKey: true }))
  assert.deepEqual(shortcut, { code: 'KeyQ', ctrl: false, alt: false, shift: true })
  assert.equal(formatShortcut(shortcut), 'Shift+Q')
  assert.equal(formatShortcut({ code: 'Digit7', ctrl: true, alt: true, shift: false }), 'Ctrl+Alt+7')
  assert.equal(shortcutFromEvent({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), null)
  assert.equal(shortcutFromEvent({ key: 'ArrowUp', code: 'ArrowUp' }), null)
  assert.ok(matchesShortcut(key('KeyQ', { shiftKey: true }), shortcut))
  assert.ok(!matchesShortcut(key('KeyQ'), shortcut))
  assert.ok(!matchesShortcut(key('KeyQ', { shiftKey: true, repeat: true }), shortcut))
  // Cmd on macOS counts as Ctrl.
  assert.ok(matchesShortcut(key('KeyB', { metaKey: true, altKey: true }), { code: 'KeyB', ctrl: true, alt: true, shift: false }))
})

test('built-in shortcuts, the Wacom keys and browser keys are refused', () => {
  const plain = (code) => ({ code, ctrl: false, alt: false, shift: false })
  // Wacom pad/pen: Ctrl+Z, Ctrl+Shift+Z, T, P.
  assert.match(shortcutConflict({ code: 'KeyZ', ctrl: true, alt: false, shift: false }), /MathBoard shortcut/)
  assert.match(shortcutConflict({ code: 'KeyZ', ctrl: true, alt: false, shift: true }), /MathBoard shortcut/)
  assert.match(shortcutConflict(plain('KeyT')), /MathBoard shortcut/)
  assert.match(shortcutConflict(plain('KeyP')), /MathBoard shortcut/)
  assert.match(shortcutConflict({ code: 'KeyP', ctrl: false, alt: false, shift: true }), /MathBoard shortcut/) // laser
  assert.match(shortcutConflict(plain('Digit2')), /MathBoard shortcut/) // colour preset
  assert.match(shortcutConflict(plain('KeyR')), /MathBoard shortcut/) // rectangle
  assert.match(shortcutConflict({ code: 'KeyG', ctrl: true, alt: false, shift: false }), /MathBoard shortcut/)
  assert.match(shortcutConflict({ code: 'KeyC', ctrl: true, alt: false, shift: false }), /browser/)
  assert.match(shortcutConflict(plain('ArrowUp')), /letter/)
  assert.equal(shortcutConflict(plain('KeyQ')), null)
  assert.equal(shortcutConflict({ code: 'KeyT', ctrl: false, alt: false, shift: true }), null)
  assert.equal(shortcutConflict({ code: 'KeyC', ctrl: true, alt: false, shift: true }), null)
})

test('two stamps cannot share a shortcut, but a stamp may keep its own', () => {
  const shortcut = { code: 'KeyQ', ctrl: false, alt: false, shift: false }
  const stamps = [{ id: 'custom:a', label: 'Triangle', shortcut }]
  assert.match(shortcutConflict(shortcut, { stamps, exceptId: 'custom:b' }), /Triangle/)
  assert.equal(shortcutConflict(shortcut, { stamps, exceptId: 'custom:a' }), null)
})

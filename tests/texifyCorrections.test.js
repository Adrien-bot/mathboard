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

import test from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { createTexifyCorrectionStore, TEXIFY_CORRECTIONS_FORMAT } from '../src/texify/texifyCorrections.js'
import { createTexifySettings } from '../src/texify/texifySettings.js'

const strokes = [[{ x: 1.234, y: 2.0 }, { x: 3, y: 4.56 }]]

function makeStore(options = {}) {
  let tick = 0
  return createTexifyCorrectionStore({
    indexedDB: new IDBFactory(),
    now: () => new Date(Date.UTC(2026, 11, 14, 12, 0, tick++)),
    ...options,
  })
}

test('accepted Texify formulas are not exported until the user edits them', async () => {
  const store = makeStore()
  assert.equal(await store.recordAccepted({ formulaId: 'f1', strokes, recognizedLatex: 'x^2', latex: 'x^2', engineId: 'texo' }), true)
  assert.equal(await store.countEdited(), 0)
  assert.deepEqual((await store.exportEdited()).samples, [])
})

test('only the final edit is kept, with the original strokes and recognizer output', async () => {
  const store = makeStore()
  await store.recordAccepted({ formulaId: 'f1', strokes, recognizedLatex: 'x^2', latex: 'x^2', engineId: 'texo' })
  assert.equal(await store.recordEdit('f1', 'x^3'), true)
  assert.equal(await store.recordEdit('f1', 'x^{3}+1'), true)
  const data = await store.exportEdited()
  assert.equal(data.format, TEXIFY_CORRECTIONS_FORMAT)
  assert.equal(data.samples.length, 1)
  const [sample] = data.samples
  assert.equal(sample.recognizedLatex, 'x^2')
  assert.equal(sample.latex, 'x^{3}+1')
  assert.equal(sample.engine, 'texo')
  assert.deepEqual(sample.strokes, [[[1.2, 2], [3, 4.6]]])
  assert.ok(sample.updatedAt > sample.createdAt)
  assert.equal('formulaId' in sample, false)
})

test('Edit before Accept counts as a correction; editing back to the recognizer output removes it', async () => {
  const store = makeStore()
  await store.recordAccepted({ formulaId: 'f1', strokes, recognizedLatex: '\\alpha', latex: 'a', engineId: 'texo' })
  assert.equal(await store.countEdited(), 1)
  await store.recordEdit('f1', '\\alpha')
  assert.equal(await store.countEdited(), 0)
})

test('edits of formulas that did not come from Texify are ignored', async () => {
  const store = makeStore()
  assert.equal(await store.recordEdit('typed-formula', 'y'), false)
  assert.equal(await store.recordAccepted({ formulaId: 'f2', strokes: [], latex: 'y' }), false)
  assert.equal(await store.countEdited(), 0)
})

test('the store keeps corrections over unedited records when it is full, and clear empties it', async () => {
  const store = makeStore({ limit: 2 })
  await store.recordAccepted({ formulaId: 'edited', strokes, recognizedLatex: 'a', latex: 'b' })
  await store.recordAccepted({ formulaId: 'plain-1', strokes, recognizedLatex: 'c', latex: 'c' })
  await store.recordAccepted({ formulaId: 'plain-2', strokes, recognizedLatex: 'd', latex: 'd' })
  assert.equal(await store.recordEdit('plain-1', 'e'), false)
  assert.equal(await store.recordEdit('plain-2', 'f'), true)
  assert.equal(await store.countEdited(), 2)
  await store.clear()
  assert.equal(await store.countEdited(), 0)
})

test('saving corrections is off by default, and an opt-in is kept', () => {
  const values = new Map()
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  const settings = createTexifySettings(storage)
  assert.equal(settings.get().saveCorrections, false, 'off by default')
  assert.equal(settings.set({ saveCorrections: true }).saveCorrections, true)
  assert.equal(settings.set({ engine: 'texo' }).saveCorrections, true, 'an opt-in survives other changes')
  assert.equal(settings.set({ saveCorrections: false }).saveCorrections, false)
})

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
import { createHmac } from 'node:crypto'
import { Path, Rect, Group, IText } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { BoardKindRegistry } from '../src/board/BoardKindRegistry.js'
import { samplePathCommands, pathToSceneStrokes, collectInkStrokes, strokesBounds, captureInk, padBox, sameBox } from '../src/texify/inkStrokes.js'
import { planRaster } from '../src/texify/rasterizeStrokes.js'
import { prepareTexoInput, cropToInk, TEXO_INPUT_SIZE } from '../src/texify/texoPreprocess.js'
import { buildMyScriptRequest, signMyScriptBody, MyScriptEngine } from '../src/texify/engines/MyScriptEngine.js'

installFabricDomStub()
const policy = new BoardKindRegistry()
const close = (a, b) => Math.abs(a - b) < 1e-6

test('path commands are sampled into sub-paths, including curves and closes', () => {
  const strokes = samplePathCommands([['M', 0, 0], ['Q', 10, 10, 20, 0], ['L', 30, 0], ['M', 5, 5], ['L', 6, 6], ['Z']], { curveSteps: 2 })
  assert.equal(strokes.length, 2)
  assert.deepEqual(strokes[0], [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 0 }, { x: 30, y: 0 }])
  assert.deepEqual(strokes[1], [{ x: 5, y: 5 }, { x: 6, y: 6 }, { x: 5, y: 5 }])
})

test('scene strokes follow the path transform', () => {
  const path = new Path('M 0 0 L 10 0', { left: 100, top: 50, scaleX: 2, scaleY: 2, originX: 'left', originY: 'top', strokeWidth: 0 })
  const [points] = pathToSceneStrokes(path)
  assert.ok(close(points[0].x, 100) && close(points[0].y, 50))
  assert.ok(close(points[1].x, 120) && close(points[1].y, 50))
})

test('only top-level pen paths mostly inside the region are collected', () => {
  const inside = new Path('M 10 10 L 40 40', { strokeWidth: 0 })
  const half = new Path('M 90 10 L 130 40', { strokeWidth: 0 })
  const outside = new Path('M 300 300 L 320 320', { strokeWidth: 0 })
  const rect = new Rect({ left: 10, top: 10, width: 20, height: 20 })
  const text = new IText('x', { left: 10, top: 10 })
  const group = new Group([new Path('M 10 10 L 20 20')])
  const region = { left: 0, top: 0, width: 110, height: 100 }
  assert.deepEqual(collectInkStrokes([inside, half, outside, rect, text, group], region, policy), [inside, half])
  assert.deepEqual(collectInkStrokes([half], region, policy, { minOverlap: 0.6 }), [])
  assert.deepEqual(collectInkStrokes([inside], { left: 0, top: 0, width: 0, height: 10 }, policy), [])
})

test('captured ink keeps drawing order and its bounds; empty paths capture nothing', () => {
  const first = new Path('M 0 0 L 10 0', { left: 0, top: 0, originX: 'left', originY: 'top', strokeWidth: 0 })
  const second = new Path('M 0 0 L 0 10', { left: 20, top: 5, originX: 'left', originY: 'top', strokeWidth: 0 })
  const ink = captureInk([first, second])
  assert.equal(ink.strokes.length, 2)
  assert.ok(close(ink.strokes[1][0].x, 20))
  assert.ok(close(ink.bounds.width, 20) && close(ink.bounds.height, 15))
  assert.equal(captureInk([]), null)
  assert.deepEqual(padBox({ left: 1, top: 2, width: 3, height: 4 }, 1), { left: 0, top: 1, width: 5, height: 6 })
  assert.equal(sameBox({ left: 0, top: 1, width: 5, height: 6 }, padBox({ left: 1, top: 2, width: 3, height: 4 }, 1)), true)
  assert.equal(sameBox(null, { left: 0, top: 0, width: 0, height: 0 }), false)
})

test('bounds and raster plan scale ink to about 120 px with a margin', () => {
  const bounds = strokesBounds([[{ x: 10, y: 20 }, { x: 70, y: 50 }]])
  assert.deepEqual(bounds, { left: 10, top: 20, width: 60, height: 30 })
  const plan = planRaster(bounds)
  assert.equal(plan.scale, 4)
  assert.equal(plan.width, 280)
  assert.equal(plan.height, 160)
  assert.equal(strokesBounds([]), null)
})

test('Texo input is cropped to the ink, fitted into 384² on white and normalised', () => {
  const width = 100, height = 50
  const data = new Uint8ClampedArray(width * height).fill(255)
  for (let x = 20; x < 80; x += 1) data[25 * width + x] = 0
  const cropped = cropToInk({ width, height, data })
  assert.equal(cropped.width, 60)
  assert.equal(cropped.height, 1)
  const input = prepareTexoInput({ width, height, data })
  assert.equal(input.length, TEXO_INPUT_SIZE * TEXO_INPUT_SIZE)
  const paper = (1 - 0.7931) / 0.1738
  assert.ok(close(input[0], paper))
  assert.ok(input.reduce((min, value) => Math.min(min, value), Infinity) < 0)
})

test('MyScript requests are relative to the ink, timed in drawing order, and HMAC-signed', async () => {
  const request = buildMyScriptRequest([[{ x: 10, y: 20 }, { x: 12, y: 22 }], [{ x: 30, y: 20 }]], { left: 10, top: 20, width: 20, height: 2 })
  const [first, second] = request.strokeGroups[0].strokes
  assert.deepEqual(first.x, [0, 2])
  assert.deepEqual(second.y, [0])
  assert.ok(second.t[0] > first.t[1])
  assert.equal(request.contentType, 'Math')
  assert.deepEqual(request.configuration.math.mimeTypes, ['application/x-latex'])
  const body = JSON.stringify(request)
  const expected = createHmac('sha512', 'appKEY' + 'hmacKEY').update(body).digest('hex')
  assert.equal(await signMyScriptBody(body, 'appKEY', 'hmacKEY'), expected)
})

test('MyScript engine posts signed strokes and maps quota errors', async () => {
  const sent = []
  const engine = new MyScriptEngine({
    getKeys: () => ({ applicationKey: 'a', hmacKey: 'b' }),
    fetchImpl: async (url, init) => { sent.push({ url, init }); return { ok: true, text: async () => 'x^{2}' } },
  })
  assert.equal(engine.available, true)
  assert.equal(await engine.recognize({ strokes: [[{ x: 0, y: 0 }]], bounds: { left: 0, top: 0, width: 1, height: 1 } }), 'x^{2}')
  assert.equal(sent[0].init.headers.applicationKey, 'a')
  assert.match(sent[0].init.headers.hmac, /^[0-9a-f]{128}$/)
  assert.equal(sent[0].init.credentials, 'omit')
  const limited = new MyScriptEngine({
    getKeys: () => ({ applicationKey: 'a', hmacKey: 'b' }),
    fetchImpl: async () => ({ ok: false, status: 429, text: async () => 'quota' }),
  })
  await assert.rejects(limited.recognize({ strokes: [[{ x: 0, y: 0 }]], bounds: { left: 0, top: 0, width: 1, height: 1 } }), /quota/)
  assert.equal(new MyScriptEngine({ getKeys: () => ({}) }).available, false)
})

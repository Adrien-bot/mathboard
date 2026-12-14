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
import { Path, Rect } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { BoardObjectPolicy } from '../src/board/BoardObjectPolicy.js'
import { TexifyRegionController } from '../src/board/interactions/TexifyRegionController.js'

installFabricDomStub()

function setup(objects) {
  const handlers = {}
  const canvas = {
    viewportTransform: [2, 0, 0, 2, 10, 0],
    on: (name, handler) => { handlers[name] = handler },
    off: (name) => { delete handlers[name] },
    getObjects: () => objects,
    getZoom: () => 2,
  }
  const events = { overlays: [], regions: [], empty: 0 }
  const controller = new TexifyRegionController({
    canvas,
    policy: new BoardObjectPolicy(),
    onOverlay: (overlay) => events.overlays.push(overlay),
    onRegion: (region) => events.regions.push(region),
    onEmpty: () => { events.empty += 1 },
  })
  return { canvas, handlers, controller, events }
}

const pen = (d, left, top) => new Path(d, { left, top, originX: 'left', originY: 'top', strokeWidth: 0 })

test('a region captures the pen strokes inside it and outlines the ink in viewport pixels', () => {
  const ink = pen('M 0 0 L 10 10', 20, 20)
  const { controller, events } = setup([ink, new Rect({ left: 20, top: 20, width: 5, height: 5 })])
  controller.captureRegion({ left: 0, top: 0, width: 100, height: 100 })
  assert.equal(events.regions.length, 1)
  assert.equal(events.regions[0].ids.length, 1)
  assert.equal(events.regions[0].strokes.length, 1)
  // 3 scene units of padding = 6 screen pixels at zoom 2.
  assert.deepEqual(events.overlays.at(-1), { left: 44, top: 34, width: 32, height: 32, busy: true })
  controller.setBusy(false)
  assert.equal(controller.overlay.busy, false)
  controller.clear()
  assert.equal(events.overlays.at(-1), null)
})

test('an empty region or a selection without ink reports empty', () => {
  const { controller, events } = setup([new Rect({ left: 0, top: 0, width: 5, height: 5 })])
  controller.captureRegion({ left: 0, top: 0, width: 100, height: 100 })
  assert.equal(events.empty, 1)
  controller.activate([new Rect({ left: 0, top: 0, width: 5, height: 5 })])
  assert.equal(events.empty, 1, 'non-path selections are not captured')
})

test('selected pen paths are captured on activation; the outline follows pan and zoom', () => {
  const ink = pen('M 0 0 L 10 10', 20, 20)
  const { canvas, handlers, controller, events } = setup([ink])
  controller.activate([ink])
  assert.equal(events.regions.length, 1)
  const before = events.overlays.length
  canvas.viewportTransform = [2, 0, 0, 2, 50, 0]
  handlers['after:render']()
  assert.equal(events.overlays.length, before + 1)
  assert.equal(events.overlays.at(-1).left, 84)
  handlers['after:render']()
  assert.equal(events.overlays.length, before + 1, 'unchanged boxes are not re-emitted')
  controller.dispose()
  assert.equal(handlers['after:render'], undefined)
})

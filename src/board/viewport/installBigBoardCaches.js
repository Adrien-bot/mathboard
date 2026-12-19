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

import { FabricObject } from 'fabric'
import { TiledBoardRenderer, createTileWorker, tileWorkerDisabledByUser, tilesDisabledByUser } from './tiledRenderer.js'
import { BoardSpatialIndex, spatialIndexDisabledByUser } from './spatialIndex.js'
import { installMutationFeed } from '../objects/mutationFeed.js'
import { StrokeFreezer, freezeDisabledByUser } from '../objects/strokeFreeze.js'

/**
 * Speed-ups for big boards, installed on a new canvas:
 * - tiles: objects not being edited are drawn from cached tiles, painted in
 *   a worker where the browser allows it;
 * - spatial index: the eraser and Select hit tests only look at nearby objects;
 * - stroke freezer: pen strokes untouched for a while move to compact storage.
 *
 * Each can be turned off for troubleshooting with a localStorage key set to
 * 'off': mathboard.tiles, mathboard.tileWorker, mathboard.spatialIndex,
 * mathboard.freeze. Read-only counters for mbperf are published on
 * globalThis.__MATHBOARD_PERF__.
 *
 * @param {import('fabric').Canvas} canvas
 * @param {{ isStroke: (object: object) => boolean }} options
 * @returns {{ spatialIndex: BoardSpatialIndex|null, dispose: () => void }}
 */
export function installBigBoardCaches(canvas, { isStroke }) {
  installMutationFeed(FabricObject)
  const tiles = tilesDisabledByUser()
    ? null
    : new TiledBoardRenderer(canvas, { worker: tileWorkerDisabledByUser() ? null : createTileWorker() }).install()
  const spatialIndex = spatialIndexDisabledByUser() ? null : new BoardSpatialIndex(canvas).install()
  const strokeFreezer = freezeDisabledByUser() ? null : new StrokeFreezer(canvas, { isStroke }).install()

  globalThis.__MATHBOARD_PERF__ = {
    get tiles() {
      if (!tiles) return null
      const waiting = [...tiles.tiles.values()].filter((tile) => tile.overlay).length
      return { ...tiles.stats, worker: Boolean(tiles.worker), tileCount: tiles.tiles.size, waiting }
    },
    get spatialIndex() { return spatialIndex ? { ...spatialIndex.stats } : null },
  }

  return {
    spatialIndex,
    dispose() {
      tiles?.uninstall()
      strokeFreezer?.dispose()
      spatialIndex?.dispose()
    },
  }
}

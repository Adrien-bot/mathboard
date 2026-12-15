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

/**
 * Freehand strokes render without Fabric's per-object cache.
 *
 * Fabric caches each object in an offscreen canvas of at least 256x256 device
 * pixels (about 256 KB, or 1 MB on a 2x screen), even for a short pen stroke.
 * A board with a few hundred strokes then holds hundreds of MB of cache images
 * and blits them all on every frame: with 300 strokes a pan frame took 20 ms
 * at 1x and 85 ms at 2x in Chromium, against 1–2 ms when the strokes are drawn
 * directly. A stroke is a single short path, so drawing it directly is cheap.
 * Groups keep caching (their children then draw into the group's cache).
 */
export function configureStrokeRendering(object, boardObjectPolicy) {
  if (!object || !boardObjectPolicy.isPath(object)) return false
  if (object.objectCaching !== false) {
    object.objectCaching = false
    object.dirty = true
  }
  return true
}

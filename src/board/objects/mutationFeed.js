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
 * Tells caches which board objects changed.
 *
 * Every property change made through Fabric's `set()`/`_set()` (including an
 * object joining or leaving a canvas) bumps a counter and is reported to the
 * listeners with the object that changed. Big-board caches (tiles, spatial
 * index) use it to avoid re-examining every object on every frame.
 * Properties assigned directly (`object.left = 3`) are not seen, so callers
 * keep a slower full check for the cases where that matters.
 */

const PATCHED = Symbol.for('mathboard.mutationFeed')
const listeners = new Set()
let mutationCount = 0

/** Number of `_set()` calls seen since installMutationFeed(). */
export function mutationCounter() {
  return mutationCount
}

/** Calls `listener(object, key)` after each `_set()`. Returns an unsubscribe function. */
export function onObjectMutation(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Wraps the first `_set` found on the prototype chain of `FabricObjectClass`
 * (subclasses reach it through `super._set`). Safe to call more than once.
 */
export function installMutationFeed(FabricObjectClass) {
  let proto = FabricObjectClass?.prototype
  while (proto && !Object.prototype.hasOwnProperty.call(proto, '_set')) proto = Object.getPrototypeOf(proto)
  if (!proto || proto._set[PATCHED]) return false
  const original = proto._set
  const counted = function (key, value) {
    mutationCount++
    const result = original.call(this, key, value)
    if (listeners.size) for (const listener of listeners) listener(this, key)
    return result
  }
  counted[PATCHED] = true
  proto._set = counted
  return true
}

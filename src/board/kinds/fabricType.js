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
 * Fabric runtime type test that also works on plain objects (tests, JSON).
 * Plain objects compare case-insensitively.
 */
export function isFabricType(object, ...types) {
  if (!object) return false
  if (typeof object.isType === 'function') return object.isType(...types)
  const actual = String(object.type || '').toLowerCase()
  return types.some((type) => type.toLowerCase() === actual)
}

export function isActiveSelection(object) {
  return isFabricType(object, 'ActiveSelection', 'activeselection')
}

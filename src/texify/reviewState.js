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

/** States of the Texify review panel, shared by useTexify and its components. */
export const TEXIFY_STATUS = Object.freeze({
  LOADING: 'loading',
  WORKING: 'working',
  READY: 'ready',
  EXHAUSTED: 'exhausted',
  ERROR: 'error',
  EMPTY_REGION: 'empty-region',
})

/** Overall share downloaded across model files, or null while sizes are unknown. */
export function downloadFraction(progressByFile) {
  let loaded = 0
  let total = 0
  for (const part of Object.values(progressByFile)) {
    loaded += part.loaded || 0
    total += part.total || 0
  }
  return total ? Math.min(1, loaded / total) : null
}

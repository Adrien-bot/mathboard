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

import { TexifyService } from '../../src/texify/TexifyService.js'
import { createTexifySettings } from '../../src/texify/texifySettings.js'

/**
 * Deterministic Texify engine for E2E: no model download, no network.
 * Tests may set window.__MATHBOARD_E2E_TEXIFY__ = { candidates: [...] }.
 */
export function createFakeTexifyService() {
  const engine = {
    id: 'texo',
    label: 'E2E',
    ready: true,
    available: true,
    onProgress: () => () => {},
    preload: async () => {},
    async recognize(input, { attempt }) {
      const config = (window.__MATHBOARD_E2E_TEXIFY__ ??= {})
      const calls = (config.calls ??= [])
      calls.push({ attempt, strokes: input.strokes.length, width: input.bounds.width, height: input.bounds.height })
      const candidates = config.candidates ?? ['x^{2}+1', 'y']
      return candidates[attempt] ?? null
    },
  }
  return new TexifyService({ engines: [engine], settings: createTexifySettings(), validateLatex: () => true })
}

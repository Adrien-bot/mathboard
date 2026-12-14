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

/**
 * Decoding limits for Texo, kept free of the ML runtime so they can be tested.
 * A typical formula needs about 20 tokens; the limits only stop runaway output.
 */

export const TEXO_MAX_NEW_TOKENS = 300
const BASE_TOKENS = 40
const TOKENS_PER_STROKE = 12

/** Upper bound on generated tokens, proportional to the amount of ink. */
export function maxTokensForInk(strokeCount) {
  const strokes = Math.max(1, Number(strokeCount) || 1)
  return Math.min(TEXO_MAX_NEW_TOKENS, BASE_TOKENS + TOKENS_PER_STROKE * strokes)
}

/**
 * True when the sequence ends with the same short block of tokens repeated
 * `minRepeats` times or more (e.g. "1 1 1 1 1 1 1 1"), which never ends well.
 */
export function endsInRunawayRepetition(tokens, { maxPeriod = 8, minRepeats = 6 } = {}) {
  for (let period = 1; period <= maxPeriod; period += 1) {
    const span = period * minRepeats
    if (tokens.length < span) break
    const start = tokens.length - span
    let repeating = true
    for (let index = start + period; index < tokens.length && repeating; index += 1) {
      repeating = tokens[index] === tokens[index - period]
    }
    if (repeating) return true
  }
  return false
}

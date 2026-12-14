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
 * Browser-only: registers the KaTeX Computer Modern faces that matrix cells
 * use, so a matrix looks like the formula it converts into. Fonts ship with
 * the katex dependency and are served same-origin by Vite.
 */
import mainRegular from 'katex/dist/fonts/KaTeX_Main-Regular.woff2?url'
import mathItalic from 'katex/dist/fonts/KaTeX_Math-Italic.woff2?url'
import {
  MATRIX_MAIN_FONT,
  MATRIX_MATH_FONT,
  setMatrixFontLoader,
} from './matrixFontRegistry.js'

let loading = null

export function loadMatrixFonts() {
  if (loading) return loading
  if (typeof FontFace !== 'function' || typeof document === 'undefined' || !document.fonts) {
    loading = Promise.resolve(false)
    return loading
  }
  const faces = [
    new FontFace(MATRIX_MAIN_FONT, `url(${mainRegular}) format('woff2')`),
    new FontFace(MATRIX_MATH_FONT, `url(${mathItalic}) format('woff2')`, { style: 'italic' }),
  ]
  loading = Promise.all(faces.map(face => face.load().then(loaded => document.fonts.add(loaded))))
    .then(() => true)
    .catch((error) => {
      // Matrices still render with the serif fallback.
      console.warn('Matrix fonts could not be loaded.', error)
      return false
    })
  return loading
}

export function installMatrixFonts() {
  setMatrixFontLoader(loadMatrixFonts)
  return loadMatrixFonts()
}

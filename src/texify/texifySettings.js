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

/** Texify preferences kept in this browser only. */

const STORAGE_KEY = 'mathboard.texify'

export const TEXIFY_ENGINE_IDS = Object.freeze({ TEXO: 'texo', MYSCRIPT: 'myscript' })

/** Where the on-device recognizer computes: 'auto' times both once and remembers the faster. */
export const TEXO_DEVICES = Object.freeze({ AUTO: 'auto', WASM: 'wasm', WEBGPU: 'webgpu' })

/** Where recognition happens, as the settings show it. */
export const TEXIFY_ENGINE_LABELS = Object.freeze({
  [TEXIFY_ENGINE_IDS.TEXO]: 'on this device',
  [TEXIFY_ENGINE_IDS.MYSCRIPT]: 'MyScript Cloud',
})

export function createTexifySettings(storage = globalThis.localStorage) {
  const read = () => {
    try { return JSON.parse(storage?.getItem(STORAGE_KEY) || '{}') || {} } catch { return {} }
  }
  const write = (value) => {
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(value)) } catch { /* Private mode: keep defaults. */ }
  }
  return {
    get() {
      const value = read()
      return {
        engine: value.engine === TEXIFY_ENGINE_IDS.MYSCRIPT ? TEXIFY_ENGINE_IDS.MYSCRIPT : TEXIFY_ENGINE_IDS.TEXO,
        myscriptApplicationKey: typeof value.myscriptApplicationKey === 'string' ? value.myscriptApplicationKey : '',
        myscriptHmacKey: typeof value.myscriptHmacKey === 'string' ? value.myscriptHmacKey : '',
        // On by default: corrections never leave this browser unless the user exports them.
        saveCorrections: value.saveCorrections !== false,
        texoDevice: Object.values(TEXO_DEVICES).includes(value.texoDevice) ? value.texoDevice : TEXO_DEVICES.AUTO,
      }
    },
    set(patch) {
      write({ ...this.get(), ...patch })
      return this.get()
    },
    myscriptKeys() {
      const value = this.get()
      return { applicationKey: value.myscriptApplicationKey.trim(), hmacKey: value.myscriptHmacKey.trim() }
    },
  }
}

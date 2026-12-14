<!--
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
-->
<template>
  <details class="texify-settings" @toggle="onToggle">
    <summary>Recognizer: {{ engineLabel }}</summary>
    <fieldset>
      <legend class="texify-visually-hidden">Recognizer</legend>
      <label><input v-model="draft.engine" type="radio" :value="ENGINES.TEXO"> On this device (free, private)</label>
      <label><input v-model="draft.engine" type="radio" :value="ENGINES.MYSCRIPT"> MyScript Cloud (your free key; strokes are sent to MyScript)</label>
    </fieldset>
    <template v-if="draft.engine === ENGINES.MYSCRIPT">
      <fieldset>
        <legend class="texify-visually-hidden">Where the MyScript keys are</legend>
        <label><input v-model="draft.myscriptKeySource" type="radio" :value="KEY_SOURCES.BROWSER"> Keys in this browser</label>
        <label><input v-model="draft.myscriptKeySource" type="radio" :value="KEY_SOURCES.SITE"> Keys stored on this site (passphrase)</label>
      </fieldset>
    </template>
    <template v-if="draft.engine === ENGINES.MYSCRIPT && draft.myscriptKeySource === KEY_SOURCES.SITE">
      <label class="texify-settings-key">Site passphrase
        <input v-model="draft.myscriptRelayPassphrase" type="password" autocomplete="off" spellcheck="false">
      </label>
      <small>The site owner's MyScript keys stay on the server; the passphrase unlocks them for this browser.</small>
    </template>
    <template v-else-if="draft.engine === ENGINES.MYSCRIPT">
      <label class="texify-settings-key">Application key
        <input v-model="draft.myscriptApplicationKey" type="password" autocomplete="off" spellcheck="false">
      </label>
      <label class="texify-settings-key">HMAC key
        <input v-model="draft.myscriptHmacKey" type="password" autocomplete="off" spellcheck="false">
      </label>
      <small>Keys stay in this browser. Get free keys at developer.myscript.com.</small>
    </template>
    <p v-if="saved.engine === ENGINES.TEXO" class="texify-settings-device">
      <small>{{ deviceLabel }}</small>
      <button type="button" class="texify-settings-link" @click="recheckDevice">Check again</button>
    </p>
    <label v-if="corrections" class="texify-settings-check">
      <input v-model="draft.saveCorrections" type="checkbox">
      Keep my corrected formulas on this device to improve recognition
    </label>
    <button type="button" @click="save">Save</button>
    <div v-if="corrections" class="texify-settings-corrections">
      <small>{{ correctionsLabel }}</small>
      <div class="texify-settings-row">
        <button type="button" :disabled="!correctionCount" @click="exportCorrections">Export</button>
        <button type="button" :disabled="!correctionCount" @click="clearCorrections">{{ confirmClear ? 'Confirm delete' : 'Clear' }}</button>
      </div>
    </div>
  </details>
</template>

<script>
import { downloadTextFile } from '../platform/downloadFile.js'
import { MYSCRIPT_KEY_SOURCES, TEXIFY_ENGINE_IDS, TEXIFY_ENGINE_LABELS, TEXO_DEVICES } from '../texify/texifySettings.js'

const DEVICE_LABELS = Object.freeze({
  [TEXO_DEVICES.AUTO]: 'Runs on the processor or graphics card, whichever is faster here.',
  [TEXO_DEVICES.WASM]: 'Runs on the processor.',
  [TEXO_DEVICES.WEBGPU]: 'Runs on the graphics card (WebGPU).',
})

/** Texify recognizer choice, MyScript keys and the locally saved corrections. */
export default {
  name: 'TexifySettingsForm',
  props: {
    settings: { type: Object, required: true },
    corrections: { type: Object, default: null },
  },
  emits: ['recheck-device'],
  setup() {
    return { ENGINES: TEXIFY_ENGINE_IDS, KEY_SOURCES: MYSCRIPT_KEY_SOURCES }
  },
  data() {
    return {
      saved: { ...this.settings.get() },
      draft: { ...this.settings.get() },
      correctionCount: 0,
      confirmClear: false,
    }
  },
  computed: {
    deviceLabel() { return DEVICE_LABELS[this.saved.texoDevice] },
    // The summary names the engine in use, not an unsaved choice.
    engineLabel() { return TEXIFY_ENGINE_LABELS[this.saved.engine] },
    correctionsLabel() {
      const n = this.correctionCount
      return n === 1 ? '1 corrected formula saved on this device.' : `${n} corrected formulas saved on this device.`
    },
  },
  methods: {
    onToggle(event) {
      this.confirmClear = false
      if (event.target.open) this.refreshCorrections()
      else this.draft = { ...this.saved }
    },
    save() {
      this.saved = this.settings.set(this.draft)
      this.$el.open = false
    },
    recheckDevice() {
      this.$emit('recheck-device')
      this.saved = { ...this.settings.get() }
    },
    async refreshCorrections() {
      try { this.correctionCount = this.corrections ? await this.corrections.countEdited() : 0 } catch { this.correctionCount = 0 }
    },
    async exportCorrections() {
      try {
        const data = await this.corrections.exportEdited()
        downloadTextFile(JSON.stringify(data), `mathboard-texify-corrections-${data.exportedAt.slice(0, 10)}.json`, { revokeAfterMs: 1000 })
      } catch (error) {
        console.error('Texify corrections export failed', error)
      }
    },
    async clearCorrections() {
      // Two clicks: deleting saved corrections cannot be undone.
      if (!this.confirmClear) { this.confirmClear = true; return }
      this.confirmClear = false
      try { await this.corrections.clear() } catch (error) { console.error('Texify corrections clear failed', error) }
      await this.refreshCorrections()
    },
  },
}
</script>

<style scoped>
.texify-settings { margin-top: 8px; font-size: 12px; color: var(--text-secondary); }
.texify-settings summary { cursor: pointer; }
.texify-settings fieldset { border: 0; margin: 6px 0; padding: 0; display: grid; gap: 4px; }
.texify-settings button { flex: 1; width: 100%; min-height: 36px; margin-top: 4px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--border-color); background: var(--surface-tertiary); color: var(--text-primary); font: inherit; }
.texify-settings button:disabled { opacity: .55; cursor: default; }
.texify-settings small { display: block; margin: 4px 0; color: var(--text-muted); }
.texify-settings-key { display: grid; gap: 2px; margin: 4px 0; }
.texify-settings-key input { border: 1px solid var(--border-color); border-radius: 6px; padding: 4px 6px;
  background: var(--surface-tertiary); color: var(--text-primary); }
.texify-settings-device { display: flex; gap: 6px; align-items: baseline; margin: 6px 0; }
.texify-settings .texify-settings-link { flex: none; width: auto; min-height: 0; margin: 0; padding: 0; border: 0;
  background: none; color: var(--selected-bg); text-decoration: underline; }
.texify-settings-check { display: flex; gap: 6px; align-items: flex-start; margin: 6px 0; }
.texify-settings-corrections { margin-top: 8px; border-top: 1px solid var(--border-color); padding-top: 6px; }
.texify-settings-row { display: flex; gap: 6px; }
.texify-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>

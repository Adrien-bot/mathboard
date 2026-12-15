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
  <div class="texify-settings">
    <fieldset class="texify-settings-engines">
      <legend>Recognizer</legend>
      <label class="texify-settings-choice">
        <input v-model="draft.engine" type="radio" :value="ENGINES.TEXO">
        <span>On this device <small>free, private</small></span>
      </label>
      <p v-if="draft.engine === ENGINES.TEXO" class="texify-settings-note">
        {{ deviceLabel }}
        <button type="button" class="texify-settings-link" @click="recheckDevice">Check again</button>
      </p>
      <label class="texify-settings-choice">
        <input v-model="draft.engine" type="radio" :value="ENGINES.MYSCRIPT">
        <span>MyScript Cloud <small>strokes are sent to MyScript</small></span>
      </label>
    </fieldset>
    <div v-if="draft.engine === ENGINES.MYSCRIPT" class="texify-settings-myscript">
      <template v-if="usesSiteKeys">
        <label class="texify-settings-key">Site passphrase
          <input v-model="draft.myscriptRelayPassphrase" type="password" autocomplete="current-password" spellcheck="false">
        </label>
        <p class="texify-settings-note">
          Uses the MyScript keys stored on this site.
          <button type="button" class="texify-settings-link" @click="draft.myscriptKeySource = KEY_SOURCES.BROWSER">Use my own keys</button>
        </p>
      </template>
      <template v-else>
        <label class="texify-settings-key">Application key
          <input v-model="draft.myscriptApplicationKey" type="password" autocomplete="off" spellcheck="false">
        </label>
        <label class="texify-settings-key">HMAC key
          <input v-model="draft.myscriptHmacKey" type="password" autocomplete="off" spellcheck="false">
        </label>
        <p class="texify-settings-note">
          Keys stay in this browser. Free keys at developer.myscript.com.
          <button v-if="relayAvailable" type="button" class="texify-settings-link" @click="draft.myscriptKeySource = KEY_SOURCES.SITE">Use this site's keys</button>
        </p>
      </template>
    </div>
    <div v-if="corrections" class="texify-settings-corrections">
      <label class="texify-settings-choice">
        <input v-model="draft.saveCorrections" type="checkbox">
        <span>Keep my corrected formulas on this device <small>to improve recognition later</small></span>
      </label>
      <p class="texify-settings-note">
        {{ correctionsLabel }}
        <button type="button" class="texify-settings-link" :disabled="!correctionCount" @click="exportCorrections">Export</button>
        <button type="button" class="texify-settings-link" :disabled="!correctionCount" @click="clearCorrections">{{ confirmClear ? 'Confirm delete' : 'Clear' }}</button>
      </p>
    </div>
  </div>
</template>

<script>
import { downloadTextFile } from '../platform/downloadFile.js'
import { MYSCRIPT_KEY_SOURCES, TEXIFY_ENGINE_IDS, TEXO_DEVICES } from '../texify/texifySettings.js'
import { hasSiteMyScriptKeys } from '../texify/engines/MyScriptEngine.js'

const DEVICE_LABELS = Object.freeze({
  [TEXO_DEVICES.AUTO]: 'Runs on the processor or graphics card, whichever is faster here.',
  [TEXO_DEVICES.WASM]: 'Runs on the processor.',
  [TEXO_DEVICES.WEBGPU]: 'Runs on the graphics card (WebGPU).',
})

const EDITABLE = Object.freeze(['engine', 'myscriptKeySource', 'myscriptRelayPassphrase',
  'myscriptApplicationKey', 'myscriptHmacKey', 'saveCorrections'])

/** Texify recognizer choice, MyScript keys and the locally saved corrections. Every change is saved at once. */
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
      draft: { ...this.settings.get() },
      relayAvailable: false,
      correctionCount: 0,
      confirmClear: false,
    }
  },
  computed: {
    deviceLabel() { return DEVICE_LABELS[this.draft.texoDevice] },
    usesSiteKeys() { return this.draft.myscriptKeySource === MYSCRIPT_KEY_SOURCES.SITE },
    correctionsLabel() {
      const n = this.correctionCount
      return n === 1 ? '1 corrected formula saved on this device.' : `${n} corrected formulas saved on this device.`
    },
  },
  watch: {
    draft: {
      deep: true,
      // Only what this form edits: the recognizer may update texoDevice meanwhile.
      handler(value) { this.settings.set(Object.fromEntries(EDITABLE.map((key) => [key, value[key]]))) },
    },
  },
  async mounted() {
    this.refreshCorrections()
    this.relayAvailable = await hasSiteMyScriptKeys()
    // A site with stored keys offers them first, unless this browser already has its own.
    if (this.relayAvailable && !this.usesSiteKeys && !this.draft.myscriptApplicationKey && !this.draft.myscriptHmacKey) {
      this.draft.myscriptKeySource = MYSCRIPT_KEY_SOURCES.SITE
    }
  },
  methods: {
    recheckDevice() {
      this.$emit('recheck-device')
      this.draft = { ...this.settings.get() }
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
.texify-settings { display: grid; gap: 10px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border-color);
  font-size: 13px; color: var(--text-primary); }
.texify-settings fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: 6px; }
.texify-settings legend { padding: 0; margin-bottom: 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em;
  text-transform: uppercase; color: var(--text-muted); }
.texify-settings-choice { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; }
.texify-settings-choice input { margin: 2px 0 0; accent-color: var(--selected-bg); }
.texify-settings-choice small { display: block; color: var(--text-muted); font-size: 12px; }
.texify-settings-note { margin: 0 0 0 22px; font-size: 12px; color: var(--text-muted); }
.texify-settings-myscript { display: grid; gap: 6px; }
.texify-settings-myscript .texify-settings-note { margin-left: 0; }
.texify-settings-key { display: grid; gap: 3px; font-size: 12px; color: var(--text-secondary); }
.texify-settings-key input { box-sizing: border-box; width: 100%; min-height: 32px; border: 1px solid var(--border-color);
  border-radius: 8px; padding: 4px 8px; background: var(--surface-tertiary); color: var(--text-primary); font: inherit; }
.texify-settings-key input:focus-visible { outline: 2px solid var(--selected-bg); outline-offset: 1px; }
.texify-settings-corrections { display: grid; gap: 4px; }
.texify-settings-link { margin-left: 6px; padding: 0; border: 0; background: none; font: inherit; cursor: pointer;
  color: var(--text-secondary); text-decoration: underline; text-underline-offset: 2px; }
.texify-settings-link:hover { color: var(--text-primary); }
.texify-settings-link:disabled { opacity: .45; cursor: default; text-decoration: none; }
</style>

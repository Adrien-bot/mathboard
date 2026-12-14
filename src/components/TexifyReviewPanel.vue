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
  <section
    v-if="review"
    ref="panel"
    class="texify-review"
    :class="{ 'texify-review--notice': isNotice }"
    :style="panelStyle"
    role="dialog"
    aria-modal="false"
    aria-label="Texify suggestion"
    @keydown.stop="onKeydown"
  >
    <p v-if="isNotice" class="texify-review-message" role="status">{{ review.message }}</p>
    <template v-else>
      <div class="texify-review-body" aria-live="polite">
        <template v-if="review.status === 'loading'">
          <p class="texify-review-message">Loading the handwriting recognizer (once, about 80 MB)…</p>
          <progress :value="review.progress ?? undefined" max="1" aria-label="Recognizer download"></progress>
        </template>
        <p v-else-if="review.status === 'working'" class="texify-review-message">Recognizing…</p>
        <template v-else>
          <div v-if="previewHtml" class="texify-review-preview" v-html="previewHtml"></div>
          <code v-if="review.latex" class="texify-review-latex">{{ review.latex }}</code>
          <p v-if="review.message" class="texify-review-message" :role="review.status === 'error' ? 'alert' : 'status'">{{ review.message }}</p>
        </template>
      </div>
      <div class="texify-review-actions">
        <button ref="accept" type="button" class="texify-review-primary" :disabled="!canAccept" @click="$emit('accept')">Accept</button>
        <button type="button" :disabled="!review.canRetry || busy" @click="$emit('retry')">{{ retryLabel }}</button>
        <button type="button" :disabled="!review.latex || busy" @click="$emit('edit')">Edit</button>
        <button type="button" @click="$emit('cancel')">Cancel</button>
      </div>
      <details class="texify-review-settings" @toggle="onSettingsToggle">
        <summary>Recognizer: {{ engineLabel }}</summary>
        <fieldset>
          <legend class="texify-visually-hidden">Recognizer</legend>
          <label><input v-model="draft.engine" type="radio" value="texo"> On this device (free, private)</label>
          <label><input v-model="draft.engine" type="radio" value="myscript"> MyScript Cloud (your free key; strokes are sent to MyScript)</label>
        </fieldset>
        <template v-if="draft.engine === 'myscript'">
          <label class="texify-review-key">Application key
            <input v-model="draft.myscriptApplicationKey" type="password" autocomplete="off" spellcheck="false">
          </label>
          <label class="texify-review-key">HMAC key
            <input v-model="draft.myscriptHmacKey" type="password" autocomplete="off" spellcheck="false">
          </label>
          <small>Keys stay in this browser. Get free keys at developer.myscript.com.</small>
        </template>
        <label v-if="corrections" class="texify-review-check">
          <input v-model="draft.saveCorrections" type="checkbox">
          Keep my corrected formulas on this device to improve recognition
        </label>
        <button type="button" @click="saveSettings">Save</button>
        <div v-if="corrections" class="texify-review-corrections">
          <small>{{ correctionsLabel }}</small>
          <div class="texify-review-corrections-actions">
            <button type="button" :disabled="!correctionCount" @click="exportCorrections">Export</button>
            <button type="button" :disabled="!correctionCount" @click="clearCorrections">{{ confirmClear ? 'Confirm delete' : 'Clear' }}</button>
          </div>
        </div>
      </details>
    </template>
  </section>
</template>

<script>
const PANEL_WIDTH = 320
const GAP = 10

export default {
  name: 'TexifyReviewPanel',
  props: {
    review: { type: Object, default: null },
    settings: { type: Object, default: null },
    corrections: { type: Object, default: null },
  },
  emits: ['accept', 'retry', 'edit', 'cancel', 'settings-saved'],
  setup() {
    return { PANEL_WIDTH }
  },
  data() {
    return {
      previewHtml: '',
      settingsOpen: false,
      draft: { engine: 'texo', myscriptApplicationKey: '', myscriptHmacKey: '', saveCorrections: true },
      correctionCount: 0,
      confirmClear: false,
    }
  },
  computed: {
    isNotice() { return this.review?.status === 'empty-region' },
    busy() { return ['loading', 'working'].includes(this.review?.status) },
    canAccept() { return this.review?.status === 'ready' && Boolean(this.review.latex) },
    retryLabel() { return this.review?.attempt > 1 ? `Retry (${this.review.attempt})` : 'Retry' },
    correctionsLabel() {
      const n = this.correctionCount
      return n === 1 ? '1 corrected formula saved on this device.' : `${n} corrected formulas saved on this device.`
    },
    engineLabel() { return this.draft.engine === 'myscript' ? 'MyScript Cloud' : 'on this device' },
    panelStyle() {
      const anchor = this.review?.anchor
      const width = Math.min(PANEL_WIDTH, window.innerWidth - 2 * GAP)
      if (!anchor) return { width: `${width}px`, left: `${Math.max(GAP, (window.innerWidth - width) / 2)}px`, top: '76px' }
      const left = Math.min(Math.max(GAP, anchor.left), window.innerWidth - width - GAP)
      const below = anchor.top + anchor.height + GAP
      const style = { width: `${width}px`, left: `${left}px` }
      if (below + 180 < window.innerHeight) style.top = `${below}px`
      else style.bottom = `${Math.max(GAP, window.innerHeight - anchor.top + GAP)}px`
      return style
    },
  },
  watch: {
    'review.latex': { immediate: true, handler() { this.renderPreview() } },
    'review.status'(status) {
      if (status === 'ready') this.$nextTick(() => this.$refs.accept?.focus({ preventScroll: true }))
    },
  },
  mounted() {
    if (this.settings) this.draft = { ...this.settings.get() }
  },
  methods: {
    onSettingsToggle(event) {
      this.settingsOpen = event.target.open
      this.confirmClear = false
      if (this.settingsOpen) this.refreshCorrections()
    },
    async renderPreview() {
      const latex = this.review?.latex
      if (!latex) { this.previewHtml = ''; return }
      try {
        const { default: katex } = await import('katex')
        await import('katex/dist/katex.min.css')
        if (latex !== this.review?.latex) return
        this.previewHtml = katex.renderToString(latex, { throwOnError: false, displayMode: true })
      } catch {
        this.previewHtml = ''
      }
    },
    saveSettings(event) {
      if (!this.settings) return
      this.draft = { ...this.settings.set(this.draft) }
      event.target.closest('details').open = false
      this.$emit('settings-saved')
    },
    async refreshCorrections() {
      try { this.correctionCount = this.corrections ? await this.corrections.countEdited() : 0 } catch { this.correctionCount = 0 }
    },
    async exportCorrections() {
      const data = await this.corrections.exportEdited()
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `mathboard-texify-corrections-${data.exportedAt.slice(0, 10)}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
    async clearCorrections() {
      // Two clicks: deleting saved corrections cannot be undone.
      if (!this.confirmClear) { this.confirmClear = true; return }
      this.confirmClear = false
      await this.corrections.clear()
      await this.refreshCorrections()
    },
    onKeydown(event) {
      if (event.key === 'Escape') { event.preventDefault(); this.$emit('cancel') }
    },
  },
}
</script>

<style scoped>
.texify-review { position: fixed; z-index: 2100; box-sizing: border-box; padding: 12px; text-align: left;
  border: 1px solid var(--border-color); border-radius: 12px; background: var(--surface-secondary);
  color: var(--text-primary); box-shadow: var(--panel-shadow); font-size: 14px; }
.texify-review--notice { padding: 8px 12px; }
.texify-review-body { min-height: 40px; }
.texify-review-preview { overflow-x: auto; max-height: 160px; }
.texify-review-preview :deep(.katex-display) { margin: 4px 0; }
.texify-review-latex { display: block; margin-top: 4px; font-size: 12px; color: var(--text-secondary);
  white-space: pre-wrap; word-break: break-all; }
.texify-review-message { margin: 4px 0; color: var(--text-secondary); }
.texify-review progress { width: 100%; }
.texify-review-actions { display: flex; gap: 6px; margin-top: 10px; }
.texify-review-actions button, .texify-review-settings button { flex: 1; min-height: 36px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--border-color); background: var(--surface-tertiary); color: var(--text-primary); font: inherit; }
.texify-review-actions .texify-review-primary { border: 0; background: var(--selected-bg); color: var(--selected-text); font-weight: 600; }
.texify-review-actions button:disabled { opacity: .55; cursor: default; }
.texify-review-settings { margin-top: 8px; font-size: 12px; color: var(--text-secondary); }
.texify-review-settings summary { cursor: pointer; }
.texify-review-settings fieldset { border: 0; margin: 6px 0; padding: 0; display: grid; gap: 4px; }
.texify-review-key { display: grid; gap: 2px; margin: 4px 0; }
.texify-review-key input { border: 1px solid var(--border-color); border-radius: 6px; padding: 4px 6px;
  background: var(--surface-tertiary); color: var(--text-primary); }
.texify-review-settings small { display: block; margin: 4px 0; color: var(--text-muted); }
.texify-review-settings button { margin-top: 4px; width: 100%; }
.texify-review-check { display: flex; gap: 6px; align-items: flex-start; margin: 6px 0; }
.texify-review-corrections { margin-top: 8px; border-top: 1px solid var(--border-color); padding-top: 6px; }
.texify-review-corrections-actions { display: flex; gap: 6px; }
.texify-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>

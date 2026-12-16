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
        <template v-if="review.status === STATUS.LOADING">
          <p class="texify-review-message">{{ modelBundled ? 'Starting the handwriting recognizer…' : 'Loading the handwriting recognizer (once, about 80 MB)…' }}</p>
          <progress :value="review.progress ?? undefined" max="1" aria-label="Recognizer download"></progress>
        </template>
        <p v-else-if="review.status === STATUS.WORKING" class="texify-review-message texify-review-working">
          <span class="texify-review-spinner" aria-hidden="true"></span>Recognizing…
        </p>
        <template v-else>
          <button
            v-if="previewHtml"
            type="button"
            class="texify-review-preview"
            title="Edit the LaTeX"
            :aria-label="`Suggestion ${review.latex}`"
            :disabled="busy"
            @click="$emit('edit')"
            v-html="previewHtml"
          ></button>
          <p v-if="review.message" class="texify-review-message" :class="{ 'texify-review-error': isError }"
            :role="isError ? 'alert' : 'status'">{{ review.message }}</p>
        </template>
      </div>
      <div class="texify-review-actions">
        <button ref="accept" type="button" class="texify-review-primary" :disabled="!canAccept" title="Replace the handwriting (Enter)" @click="$emit('accept')">
          <font-awesome-icon :icon="icons.accept" aria-hidden="true" /> Accept
        </button>
        <button type="button" class="texify-review-icon" aria-label="Retry" :title="retryTitle" :disabled="!review.canRetry || busy" @click="$emit('retry')">
          <font-awesome-icon :icon="icons.retry" aria-hidden="true" />
          <span v-if="review.attempt > 1" class="texify-review-badge">{{ review.attempt }}</span>
        </button>
        <button type="button" class="texify-review-icon" aria-label="Edit" title="Edit the LaTeX" :disabled="!review.latex || busy" @click="$emit('edit')">
          <font-awesome-icon :icon="icons.edit" aria-hidden="true" />
        </button>
        <button v-if="settings" type="button" class="texify-review-icon" :class="{ 'is-active': settingsOpen }" aria-label="Recognizer settings"
          :aria-expanded="String(settingsOpen)" :title="`Recognizer: ${engineLabel}`" @click="settingsOpen = !settingsOpen">
          <font-awesome-icon :icon="icons.settings" aria-hidden="true" />
        </button>
        <button type="button" class="texify-review-icon" aria-label="Cancel" title="Cancel (Esc)" @click="$emit('cancel')">
          <font-awesome-icon :icon="icons.cancel" aria-hidden="true" />
        </button>
      </div>
      <TexifySettingsForm v-if="settings && settingsOpen" :settings="settings" :corrections="corrections" @recheck-device="$emit('recheck-device')" />
    </template>
  </section>
</template>

<script>
import { faCheck, faGear, faPenToSquare, faRotateRight, faXmark } from '@fortawesome/free-solid-svg-icons'
import TexifySettingsForm from './TexifySettingsForm.vue'
import { TEXIFY_STATUS } from '../texify/reviewState.js'
import { TEXIFY_ENGINE_LABELS } from '../texify/texifySettings.js'
import { TEXO_MODEL_BUNDLED } from '../texify/engines/TexoEngine.js'

const PANEL_WIDTH = 300
const GAP = 10
const ICONS = Object.freeze({ accept: faCheck, retry: faRotateRight, edit: faPenToSquare, settings: faGear, cancel: faXmark })

export default {
  name: 'TexifyReviewPanel',
  components: { TexifySettingsForm },
  props: {
    review: { type: Object, default: null },
    settings: { type: Object, default: null },
    corrections: { type: Object, default: null },
  },
  emits: ['accept', 'retry', 'edit', 'cancel', 'recheck-device'],
  setup() {
    return { PANEL_WIDTH, STATUS: TEXIFY_STATUS, icons: ICONS, modelBundled: TEXO_MODEL_BUNDLED }
  },
  data() {
    return {
      previewHtml: '',
      settingsOpen: false,
    }
  },
  computed: {
    isNotice() { return this.review?.status === TEXIFY_STATUS.EMPTY_REGION },
    isError() { return this.review?.status === TEXIFY_STATUS.ERROR || Boolean(this.review?.failed) },
    busy() { return [TEXIFY_STATUS.LOADING, TEXIFY_STATUS.WORKING].includes(this.review?.status) },
    canAccept() { return this.review?.status === TEXIFY_STATUS.READY && Boolean(this.review.latex) },
    retryTitle() { return this.review?.attempt > 1 ? `Another suggestion (this is number ${this.review.attempt})` : 'Another suggestion' },
    engineLabel() { return TEXIFY_ENGINE_LABELS[this.settings?.get().engine] || '' },
    panelStyle() {
      const anchor = this.review?.anchor
      const width = Math.min(PANEL_WIDTH, window.innerWidth - 2 * GAP)
      const maxHeight = (px) => `${Math.max(120, px)}px`
      if (!anchor) {
        return { width: `${width}px`, left: `${Math.max(GAP, (window.innerWidth - width) / 2)}px`, top: '76px',
          maxHeight: maxHeight(window.innerHeight - 76 - GAP) }
      }
      const left = Math.min(Math.max(GAP, anchor.left), window.innerWidth - width - GAP)
      const below = anchor.top + anchor.height + GAP
      const spaceBelow = window.innerHeight - below - GAP
      const spaceAbove = anchor.top - 2 * GAP
      const style = { width: `${width}px`, left: `${left}px` }
      // Below the selection when there is room, else on the side with more space; the panel scrolls inside.
      if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
        style.top = `${Math.min(below, window.innerHeight - 120 - GAP)}px`
        style.maxHeight = maxHeight(spaceBelow)
      } else {
        style.bottom = `${Math.max(GAP, window.innerHeight - anchor.top + GAP)}px`
        style.maxHeight = maxHeight(spaceAbove)
      }
      return style
    },
  },
  watch: {
    'review.latex': { immediate: true, handler() { this.renderPreview() } },
    'review.status'(status) {
      if (status === TEXIFY_STATUS.READY) this.$nextTick(() => this.$refs.accept?.focus({ preventScroll: true }))
    },
  },
  methods: {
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
    onKeydown(event) {
      if (event.key === 'Escape') { event.preventDefault(); this.$emit('cancel') }
    },
  },
}
</script>

<style scoped>
.texify-review { position: fixed; z-index: 2100; box-sizing: border-box; overflow-y: auto; padding: 10px; text-align: left;
  border: 1px solid var(--border-color); border-radius: 12px; background: var(--surface-secondary);
  color: var(--text-primary); box-shadow: var(--panel-shadow); font-size: 14px; }
.texify-review--notice { padding: 8px 12px; }
.texify-review-body { min-height: 44px; display: grid; align-content: center; }
.texify-review-preview { display: block; width: 100%; max-height: 180px; overflow: auto; margin: 0; padding: 6px 8px;
  border: 1px solid transparent; border-radius: 8px; background: none; color: inherit; font: inherit; font-size: 24px;
  cursor: text; text-align: center; }
.texify-review-preview:hover:not(:disabled) { border-color: var(--border-color); background: var(--surface-tertiary); }
.texify-review-preview :deep(.katex-display) { margin: 2px 0; }
.texify-review-message { margin: 4px 2px; color: var(--text-secondary); font-size: 13px; }
.texify-review-error { color: var(--text-primary); overflow-wrap: anywhere; }
.texify-review-working { display: flex; align-items: center; gap: 8px; }
.texify-review-spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--border-color);
  border-top-color: var(--selected-bg); animation: texify-spin .8s linear infinite; }
@keyframes texify-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .texify-review-spinner { animation: none; } }
.texify-review progress { width: 100%; accent-color: var(--selected-bg); }
.texify-review-actions { display: flex; gap: 4px; margin-top: 8px; }
.texify-review-actions button { position: relative; min-height: 36px; border-radius: 8px; cursor: pointer; font: inherit;
  border: 1px solid transparent; background: none; color: var(--text-secondary); }
.texify-review-actions button:hover:not(:disabled), .texify-review-actions .is-active { background: var(--surface-tertiary); color: var(--text-primary); }
.texify-review-actions button:focus-visible { outline: 2px solid var(--selected-bg); outline-offset: 1px; }
.texify-review-actions button:disabled { opacity: .4; cursor: default; }
.texify-review-actions .texify-review-primary { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  background: var(--selected-bg); color: var(--selected-text); font-weight: 600; }
.texify-review-actions .texify-review-primary:hover:not(:disabled) { background: var(--selected-bg); color: var(--selected-text); filter: brightness(.96); }
.texify-review-icon { width: 36px; flex: none; }
.texify-review-badge { position: absolute; top: 2px; right: 2px; min-width: 14px; height: 14px; border-radius: 7px;
  background: var(--surface-tertiary); color: var(--text-secondary); font-size: 10px; line-height: 14px; text-align: center; }
</style>

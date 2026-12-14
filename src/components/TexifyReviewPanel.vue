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
          <p class="texify-review-message">Loading the handwriting recognizer (once, about 80 MB)…</p>
          <progress :value="review.progress ?? undefined" max="1" aria-label="Recognizer download"></progress>
        </template>
        <p v-else-if="review.status === STATUS.WORKING" class="texify-review-message">Recognizing…</p>
        <template v-else>
          <div v-if="previewHtml" class="texify-review-preview" v-html="previewHtml"></div>
          <code v-if="review.latex" class="texify-review-latex">{{ review.latex }}</code>
          <p v-if="review.message" class="texify-review-message" :role="review.status === STATUS.ERROR ? 'alert' : 'status'">{{ review.message }}</p>
        </template>
      </div>
      <div class="texify-review-actions">
        <button ref="accept" type="button" class="texify-review-primary" :disabled="!canAccept" @click="$emit('accept')">Accept</button>
        <button type="button" :disabled="!review.canRetry || busy" @click="$emit('retry')">{{ retryLabel }}</button>
        <button type="button" :disabled="!review.latex || busy" @click="$emit('edit')">Edit</button>
        <button type="button" @click="$emit('cancel')">Cancel</button>
      </div>
      <TexifySettingsForm v-if="settings" :settings="settings" :corrections="corrections" @recheck-device="$emit('recheck-device')" />
    </template>
  </section>
</template>

<script>
import TexifySettingsForm from './TexifySettingsForm.vue'
import { TEXIFY_STATUS } from '../texify/reviewState.js'

const PANEL_WIDTH = 320
const GAP = 10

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
    return { PANEL_WIDTH, STATUS: TEXIFY_STATUS }
  },
  data() {
    return {
      previewHtml: '',
    }
  },
  computed: {
    isNotice() { return this.review?.status === TEXIFY_STATUS.EMPTY_REGION },
    busy() { return [TEXIFY_STATUS.LOADING, TEXIFY_STATUS.WORKING].includes(this.review?.status) },
    canAccept() { return this.review?.status === TEXIFY_STATUS.READY && Boolean(this.review.latex) },
    retryLabel() { return this.review?.attempt > 1 ? `Retry (${this.review.attempt})` : 'Retry' },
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
.texify-review-actions button { flex: 1; min-height: 36px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--border-color); background: var(--surface-tertiary); color: var(--text-primary); font: inherit; }
.texify-review-actions .texify-review-primary { border: 0; background: var(--selected-bg); color: var(--selected-text); font-weight: 600; }
.texify-review-actions button:disabled { opacity: .55; cursor: default; }
</style>

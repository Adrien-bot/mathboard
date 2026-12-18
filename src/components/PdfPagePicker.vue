<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
  <div class="modal-overlay" @click="$emit('cancel')" @keydown.esc.stop="$emit('cancel')">
    <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="pdf-page-picker-title" @click.stop>
      <div class="modal-header">
        <h3 id="pdf-page-picker-title">Choose a PDF page</h3>
        <button type="button" class="close-button" aria-label="Close" @click="$emit('cancel')">&times;</button>
      </div>
      <div class="modal-body">
        <p class="picker-hint">{{ fileName }} has {{ pageCount }} pages. Pick the one to put on the board.</p>
        <div class="page-grid" role="listbox" aria-label="PDF pages">
          <button v-for="page in shownPages" :key="page" type="button" role="option" class="page-tile"
            :class="{ selected: page === selectedPage }" :aria-selected="page === selectedPage"
            :aria-label="`Page ${page}`" @click="selectedPage = page" @dblclick="choose(page)">
            <img v-if="thumbnails[page]" :src="thumbnails[page]" alt="" />
            <span v-else class="page-placeholder" aria-hidden="true"></span>
            <span class="page-number">{{ page }}</span>
          </button>
        </div>
        <p v-if="pageCount > shownPages.length" class="picker-hint">
          Only the first {{ shownPages.length }} pages are shown. Type another page number below.
        </p>
        <label class="page-input">
          Page
          <input ref="pageInput" v-model.number="selectedPage" type="number" min="1" :max="pageCount" step="1"
            @keydown.enter.prevent="choose(selectedPage)" />
          of {{ pageCount }}
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn-cancel" @click="$emit('cancel')">Cancel</button>
        <button type="button" class="btn-copy" :disabled="!validPage" @click="choose(selectedPage)">Add page {{ validPage ? selectedPage : '' }}</button>
      </div>
    </div>
  </div>
</template>

<script>
/** Thumbnails are drawn one at a time so a long PDF never blocks the page. */
const MAX_THUMBNAIL_PAGES = 60

export default {
  name: 'PdfPagePicker',
  props: {
    pageCount: { type: Number, required: true },
    fileName: { type: String, default: 'This PDF' },
    renderThumbnail: { type: Function, required: true },
  },
  emits: ['pick', 'cancel'],
  data() {
    return { selectedPage: 1, thumbnails: {}, cancelled: false }
  },
  computed: {
    shownPages() {
      return Array.from({ length: Math.min(this.pageCount, MAX_THUMBNAIL_PAGES) }, (_, index) => index + 1)
    },
    validPage() {
      return Number.isInteger(this.selectedPage) && this.selectedPage >= 1 && this.selectedPage <= this.pageCount
    },
  },
  mounted() {
    this.$nextTick(() => this.$el.querySelector('.page-tile')?.focus())
    this.drawThumbnails()
  },
  beforeUnmount() {
    this.cancelled = true
  },
  methods: {
    async drawThumbnails() {
      for (const page of this.shownPages) {
        if (this.cancelled) return
        try {
          const src = await this.renderThumbnail(page)
          if (!this.cancelled) this.thumbnails = { ...this.thumbnails, [page]: src }
        } catch {
          // A page that can't be previewed can still be picked by number.
        }
      }
    },
    choose(page) {
      if (Number.isInteger(page) && page >= 1 && page <= this.pageCount) this.$emit('pick', page)
    },
  },
}
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.6);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
  backdrop-filter: blur(2px);
}

.modal-content {
  background: var(--surface-secondary);
  border-radius: 12px;
  width: 90%;
  max-width: 720px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
  display: flex;
  flex-direction: column;
  max-height: 90vh;
}

.modal-header {
  padding: 16px 24px;
  border-bottom: 1px solid var(--border-color);
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.modal-header h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 20px;
  font-weight: 600;
}

.close-button {
  background: none;
  border: none;
  font-size: 32px;
  color: var(--text-muted);
  cursor: pointer;
  width: 32px;
  height: 32px;
  border-radius: 50%;
}

.close-button:hover {
  background-color: var(--hover-bg);
  color: var(--text-primary);
}

.modal-body {
  padding: 16px 24px;
  overflow-y: auto;
  flex: 1;
  text-align: left;
  color: var(--text-secondary);
}

.picker-hint {
  margin: 0 0 12px;
  font-size: 14px;
}

.page-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}

.page-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px;
  border: 2px solid var(--border-color);
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--text-primary);
  cursor: pointer;
}

.page-tile.selected {
  border-color: #4a90e2;
  box-shadow: 0 0 0 2px rgba(74, 144, 226, 0.35);
}

.page-tile img,
.page-placeholder {
  width: 100%;
  aspect-ratio: 0.75;
  object-fit: contain;
  background: #ffffff;
  border-radius: 4px;
}

.page-number {
  font-size: 13px;
}

.page-input {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.page-input input {
  width: 80px;
  padding: 6px 8px;
  border: 2px solid var(--border-color);
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-primary);
}

.modal-footer {
  padding: 12px 24px;
  border-top: 1px solid var(--border-color);
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}

.btn-cancel,
.btn-copy {
  padding: 10px 24px;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.btn-cancel {
  background: var(--surface-muted);
  color: var(--text-secondary);
}

.btn-copy {
  background: linear-gradient(135deg, #4a90e2 0%, #357abd 100%);
  color: white;
}

.btn-copy:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>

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
  <div
    v-show="visible"
    class="selection-actions"
    role="toolbar"
    :aria-label="toolbarLabel"
    :data-placement="placement"
    :data-selection-type="selectionType"
    :style="metricsStyle"
    @pointerdown.stop
    @mousedown="onMouseDown"
    @click.stop
  >
    <button
      v-for="action in resolvedActions"
      :key="action.id"
      type="button"
      :class="{ 'is-danger': action.id === 'delete' }"
      :title="action.title"
      :aria-label="action.label"
      :disabled="action.disabled"
      @click.stop="onAction(action.id)"
    >
      <svg v-if="action.svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="action.svg" /></svg>
      <font-awesome-icon v-else :icon="action.icon" />
    </button>
  </div>
</template>

<script>
import { PANEL_ACTION_GAP, PANEL_BUTTON, PANEL_PAD, panelColumns } from '../config/selectionActions'
import { MATRIX_BORDER_LABELS, MATRIX_LIMITS, nextMatrixBorder } from '../matrices/matrixSpec.js'

const MATRIX_BORDER_ICONS = {
  parens: 'M8 4c-3 4-3 12 0 16M16 4c3 4 3 12 0 16',
  brackets: 'M9 4H6v16h3M15 4h3v16h-3',
  bars: 'M7 4v16M17 4v16',
  box: 'M4 5h16v14H4z',
  grid: 'M4 5h16v14H4zM12 5v14M4 12h16',
  none: 'M8 9h.01M16 9h.01M8 15h.01M16 15h.01',
}

const ACTION_CATALOG = {
  'save-stamp': {
    label: 'Save as stamp',
    title: 'Save as a stamp for every board',
    icon: ['fas', 'stamp'],
  },
  edit: {
    label: 'Edit formula',
    title: 'Edit formula',
    icon: ['fas', 'pen-to-square'],
  },
  group: {
    label: 'Group',
    title: 'Group (Ctrl+G)',
    icon: ['fas', 'object-group'],
  },
  ungroup: {
    label: 'Ungroup',
    title: 'Ungroup (Ctrl+Shift+G)',
    icon: ['fas', 'object-ungroup'],
  },
  duplicate: {
    label: 'Duplicate',
    title: 'Duplicate (Ctrl+D)',
    icon: ['fas', 'copy'],
  },
  delete: {
    label: 'Delete selection',
    title: 'Delete selection',
    icon: ['fas', 'trash'],
  },
  'matrix-border': {
    label: 'Change border',
    title: 'Change border',
    svg: MATRIX_BORDER_ICONS.brackets,
  },
  'matrix-to-formula': {
    label: 'Convert to formula',
    title: 'Convert to formula (or double-click with the Formula tool)',
    icon: ['fas', 'square-root-alt'],
  },
  'image-lock': {
    label: 'Lock picture',
    title: 'Lock picture (write on top without moving it)',
    svg: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  },
  'image-unlock': {
    label: 'Unlock picture',
    title: 'Unlock picture',
    svg: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 7.5-2',
  },
  'matrix-add-row': { label: 'Add row', title: 'Add row below the selected cell (or at the end)', svg: 'M4 5h16v6H4zM12 15v6M9 18h6' },
  'matrix-remove-row': { label: 'Remove row', title: 'Remove the selected cell\'s row (or the last row)', svg: 'M4 5h16v6H4zM9 18h6' },
  'matrix-add-column': { label: 'Add column', title: 'Add column right of the selected cell (or at the end)', svg: 'M4 4h6v16H4zM17 9v6M14 12h6' },
  'matrix-remove-column': { label: 'Remove column', title: 'Remove the selected cell\'s column (or the last column)', svg: 'M4 4h6v16H4zM14 12h6' },
}

export default {
  name: 'SelectionActionsPanel',
  props: {
    visible: { type: Boolean, default: false },
    x: { type: Number, default: 0 },
    y: { type: Number, default: 0 },
    placement: { type: String, default: 'top' },
    selectionType: { type: String, default: null },
    selectionCount: { type: Number, default: 0 },
    actions: { type: Array, default: () => [] },
    matrix: { type: Object, default: null },
  },
  emits: ['action'],
  computed: {
    toolbarLabel() {
      if (this.selectionCount > 1) {
        return `Selection actions, ${this.selectionCount} objects`
      }
      return 'Selection actions'
    },
    resolvedActions() {
      return this.actions
        .map((id) => (ACTION_CATALOG[id] ? { id, ...ACTION_CATALOG[id], ...(id === 'edit' && this.selectionType === 'plot' ? {label:'Edit graph',title:'Edit graph'} : {}), ...this.matrixOverrides(id) } : null))
        .filter(Boolean)
    },
    columns() {
      return panelColumns(this.actions.length)
    },
    metricsStyle() {
      return {
        left: `${this.x}px`,
        top: `${this.y}px`,
        '--selection-action-size': `${PANEL_BUTTON}px`,
        '--selection-panel-pad': `${PANEL_PAD}px`,
        '--selection-action-gap': `${PANEL_ACTION_GAP}px`,
        '--selection-panel-columns': this.columns,
      }
    },
  },
  methods: {
    onMouseDown(event) {
      event.stopPropagation()
      // Keep focus in an open matrix cell so row/column actions know the cell.
      if (this.matrix) event.preventDefault()
    },
    matrixOverrides(id) {
      const matrix = this.matrix
      if (!matrix) return {}
      if (id === 'matrix-border') {
        // The icon previews the style a click switches to.
        const next = nextMatrixBorder(matrix.border)
        const text = `Switch border to ${MATRIX_BORDER_LABELS[next].toLowerCase()}`
        return { label: text, title: text, svg: MATRIX_BORDER_ICONS[next] }
      }
      if (id === 'matrix-add-row') return { disabled: matrix.rows >= MATRIX_LIMITS.maxRows }
      if (id === 'matrix-remove-row') return { disabled: matrix.rows <= 1 }
      if (id === 'matrix-add-column') return { disabled: matrix.cols >= MATRIX_LIMITS.maxCols }
      if (id === 'matrix-remove-column') return { disabled: matrix.cols <= 1 }
      return {}
    },
    onAction(actionId) {
      this.$emit('action', actionId)
    },
  },
}
</script>

<style scoped>
.selection-actions {
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(var(--selection-panel-columns, 1), var(--selection-action-size));
  gap: var(--selection-action-gap);
  padding: var(--selection-panel-pad);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--surface-secondary);
  box-shadow: var(--panel-shadow);
  pointer-events: auto;
}

.selection-actions button {
  appearance: none;
  box-sizing: border-box;
  width: var(--selection-action-size);
  height: var(--selection-action-size);
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--icon-color);
  cursor: pointer;
  touch-action: manipulation;
}

.selection-actions button:hover:not(:disabled) {
  background: var(--hover-bg);
}

.selection-actions button:disabled {
  cursor: default;
  opacity: 0.35;
}

.selection-actions button svg {
  display: block;
  margin: auto;
}

.selection-actions button.is-danger:hover,
.selection-actions button.is-danger:focus-visible {
  background: var(--danger-hover);
  color: var(--danger);
}

.selection-actions button:focus {
  outline: none;
}

.selection-actions button:focus-visible {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}
</style>

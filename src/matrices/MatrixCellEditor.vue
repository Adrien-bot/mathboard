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
  <input
    ref="input"
    :value="editor.value"
    class="matrix-cell-editor"
    type="text"
    aria-label="Matrix cell"
    autocomplete="off"
    spellcheck="false"
    :maxlength="maxLength"
    :style="style"
    @input="$emit('update:value', $event.target.value)"
    @keydown="$emit('keydown', $event)"
    @blur="$emit('blur', $event)"
    @pointerdown.stop
    @mousedown.stop
  />
</template>

<script>
import { MATRIX_LIMITS } from './matrixSpec.js';

/** The HTML input laid over a matrix cell while it is edited (see MatrixEditingController). */
export default {
  name: 'MatrixCellEditor',
  props: {
    editor: { type: Object, required: true },
  },
  emits: ['update:value', 'keydown', 'blur'],
  data() {
    return { maxLength: MATRIX_LIMITS.maxCellLength };
  },
  computed: {
    style() {
      const editor = this.editor;
      return {
        left: `${editor.left}px`,
        top: `${editor.top}px`,
        width: `${editor.width}px`,
        height: `${editor.height}px`,
        fontSize: `${editor.fontSize}px`,
        color: editor.color,
        background: editor.background,
      };
    },
  },
  methods: {
    focus() {
      const input = this.$refs.input;
      input?.focus({ preventScroll: true });
      input?.select();
    },
  },
};
</script>

<style scoped>
.matrix-cell-editor {
  position: absolute;
  box-sizing: border-box;
  margin: 0;
  padding: 0 4px;
  border: 1px solid var(--text-primary, #333333);
  border-radius: 3px;
  font-family: "MathBoard Matrix Main", "Latin Modern Roman", "Times New Roman", serif;
  text-align: center;
  outline: none;
  pointer-events: auto;
}
</style>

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
  <div class="modal-overlay" @click="$emit('close')" @keydown.esc.stop="onEscape">
    <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="stamp-library-title" @click.stop>
      <div class="modal-header">
        <h3 id="stamp-library-title">{{ mode === 'save' ? 'Save as stamp' : 'Stamp settings' }}</h3>
        <button type="button" class="close-button" aria-label="Close" @click="$emit('close')">&times;</button>
      </div>

      <form v-if="mode === 'save'" class="modal-body" @submit.prevent="save">
        <label for="stamp-name">Name (shown in the Stamps menu on every board)</label>
        <input id="stamp-name" ref="nameField" v-model="name" type="text" :maxlength="nameMax"
          placeholder="e.g. Labelled triangle" autocomplete="off" />
        <p v-if="error" class="stamp-library-error" role="alert">{{ error }}</p>
        <div class="modal-actions">
          <button type="button" class="btn-cancel" @click="$emit('close')">Cancel</button>
          <button type="submit" class="btn-primary" :disabled="!name.trim()">Save stamp</button>
        </div>
      </form>

      <div v-else class="modal-body">
        <p v-if="!stamps.length" class="stamp-library-empty">
          No custom stamps yet. Select something on the board and choose <strong>Save as stamp</strong>.
        </p>
        <ul v-else class="stamp-library-list" aria-label="Custom stamps">
          <li v-for="stamp in stamps" :key="stamp.id" class="stamp-library-row">
            <input class="stamp-library-name" type="text" :value="stamp.label" :maxlength="nameMax"
              :aria-label="`Name of ${stamp.label}`" @change="rename(stamp, $event)" @keydown.enter.prevent="$event.target.blur()" />
            <button type="button" class="stamp-library-shortcut" :class="{ recording: recordingId === stamp.id }"
              :aria-label="recordingId === stamp.id ? 'Press the new shortcut' : `Shortcut for ${stamp.label}`"
              :title="recordingId === stamp.id ? 'Press a key, or Escape to cancel' : 'Set a keyboard shortcut'"
              @click="startRecording(stamp)" @keydown="onShortcutKey(stamp, $event)" @blur="stopRecording(stamp)">
              {{ recordingId === stamp.id ? 'Press a key…' : (stamp.shortcut ? formatShortcut(stamp.shortcut) : 'Set shortcut') }}
            </button>
            <button v-if="stamp.shortcut" type="button" class="stamp-library-icon" :aria-label="`Remove shortcut of ${stamp.label}`"
              title="Remove shortcut" @click="clearShortcut(stamp)">⌫</button>
            <button type="button" class="stamp-library-icon danger" :aria-label="`Delete ${stamp.label}`" title="Delete stamp"
              @click="remove(stamp)">
              <font-awesome-icon :icon="['fas', 'trash']" />
            </button>
          </li>
        </ul>
        <p v-if="error" class="stamp-library-error" role="alert">{{ error }}</p>
        <p class="stamp-library-hint">Stamps are kept by this browser or desktop app and appear on every board.
          Shortcuts insert the stamp under the pointer.</p>
      </div>
    </div>
  </div>
</template>

<script>
import { CUSTOM_STAMP_NAME_MAX } from '../stamps/customStamps.js'
import { customStampLibrary } from '../stamps/customStampStore.js'
import { formatShortcut, shortcutConflict, shortcutFromEvent } from '../stamps/stampShortcuts.js'

/** Save a selection as a custom stamp, or manage the saved stamps (rename, delete, shortcut). */
export default {
  name: 'StampLibraryModal',
  emits: ['close', 'save'],
  props: {
    mode: { type: String, default: 'manage' }, // 'save' | 'manage'
    saveError: { type: String, default: '' },
  },
  data() {
    return {
      name: '',
      nameMax: CUSTOM_STAMP_NAME_MAX,
      stamps: customStampLibrary.items,
      recordingId: null,
      localError: '',
    }
  },
  computed: {
    error() {
      return this.localError || this.saveError
    },
  },
  mounted() {
    this.$nextTick(() => this.$refs.nameField?.focus())
  },
  methods: {
    formatShortcut,
    save() {
      if (!this.name.trim()) return
      this.$emit('save', this.name)
    },
    run(action) {
      try {
        action()
        this.localError = ''
      } catch (error) {
        this.localError = error?.message || 'Could not update the stamp.'
      }
    },
    rename(stamp, event) {
      const value = event.target.value
      if (!value.trim()) {
        event.target.value = stamp.label
        this.localError = 'A stamp needs a name.'
        return
      }
      this.run(() => customStampLibrary.rename(stamp.id, value))
    },
    remove(stamp) {
      this.run(() => customStampLibrary.remove(stamp.id))
    },
    clearShortcut(stamp) {
      this.run(() => customStampLibrary.setShortcut(stamp.id, null))
    },
    startRecording(stamp) {
      this.recordingId = this.recordingId === stamp.id ? null : stamp.id
      this.localError = ''
    },
    stopRecording(stamp) {
      if (this.recordingId === stamp.id) this.recordingId = null
    },
    onShortcutKey(stamp, event) {
      if (this.recordingId !== stamp.id) return
      if (event.key === 'Tab') { this.recordingId = null; return }
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') { this.recordingId = null; return }
      const shortcut = shortcutFromEvent(event)
      if (!shortcut) {
        if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) this.localError = 'Use a letter, a digit or F1–F12.'
        return
      }
      const conflict = shortcutConflict(shortcut, { stamps: this.stamps, exceptId: stamp.id })
      if (conflict) {
        this.localError = conflict
        return
      }
      this.recordingId = null
      this.run(() => customStampLibrary.setShortcut(stamp.id, shortcut))
    },
    onEscape() {
      if (this.recordingId) { this.recordingId = null; return }
      this.$emit('close')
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
  max-width: 520px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
  display: flex;
  flex-direction: column;
  max-height: 90vh;
}

.modal-header {
  padding: 18px 24px;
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
  padding: 20px 24px;
  overflow-y: auto;
  text-align: left;
  color: var(--text-primary);
}

.modal-body label {
  display: block;
  margin-bottom: 8px;
  font-size: 14px;
  color: var(--text-secondary);
}

input[type="text"] {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 2px solid var(--border-color);
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--text-primary);
  font-size: 14px;
}

input[type="text"]:focus {
  outline: none;
  border-color: #4a90e2;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 16px;
}

.btn-cancel,
.btn-primary {
  padding: 10px 22px;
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

.btn-primary {
  background: linear-gradient(135deg, #4a90e2 0%, #357abd 100%);
  color: white;
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: default;
}

.stamp-library-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.stamp-library-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.stamp-library-name {
  flex: 1;
  min-width: 0;
}

.stamp-library-shortcut {
  min-width: 112px;
  padding: 9px 10px;
  border: 2px solid var(--border-color);
  border-radius: 8px;
  background: var(--surface-primary);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.stamp-library-shortcut.recording {
  border-color: #4a90e2;
}

.stamp-library-icon {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  cursor: pointer;
}

.stamp-library-icon.danger:hover {
  color: #d32f2f;
}

.stamp-library-error {
  margin: 12px 0 0;
  color: #d32f2f;
  font-size: 14px;
}

.stamp-library-empty,
.stamp-library-hint {
  font-size: 14px;
  color: var(--text-secondary);
}

.stamp-library-hint {
  margin: 16px 0 0;
}
</style>

<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
  <section class="live-controls" aria-labelledby="live-controls-title">
    <h3 id="live-controls-title">Live view for students</h3>
    <template v-if="!active">
      <p>Students watch your board live and can pan and zoom on their own. They cannot draw.</p>
      <button class="live-controls__primary" type="button" :disabled="state.status === 'starting'" @click="$emit('start')">
        {{ state.status === 'starting' ? 'Starting…' : 'Start live session' }}
      </button>
    </template>
    <template v-else>
      <p class="live-controls__status" role="status" aria-live="polite">{{ statusText }}</p>
      <label class="live-controls__toggle">
        <input type="checkbox" role="switch" :checked="state.allowDrawing" @change="$emit('allow-drawing', $event.target.checked)">
        Let students draw (pen only)
      </label>
      <p v-if="state.allowDrawing" class="live-controls__hint">Their strokes appear on your board. Select and delete any you don't want. They are not added to your Undo.</p>
      <label for="live-controls-url">Student link</label>
      <textarea id="live-controls-url" :value="state.url" rows="3" readonly @focus="$event.target.select()"></textarea>
      <div class="live-controls__row">
        <button class="live-controls__primary" type="button" @click="copyLink">{{ copied ? 'Copied!' : 'Copy student link' }}</button>
        <button class="live-controls__stop" type="button" @click="$emit('stop')">Stop</button>
      </div>
    </template>
    <p v-if="state.error" class="live-controls__error" role="alert">{{ state.error }}</p>
    <small>End-to-end encrypted. Anyone with the link can watch until you stop. Stop deletes the relayed board.</small>
  </section>
</template>

<script>
import { isLiveActive } from './LiveTutorSession.js'
export default {
  name: 'LiveSessionControls',
  props: {
    state: { type: Object, required: true },
  },
  emits: ['start', 'stop', 'allow-drawing'],
  data() { return { copied: false } },
  computed: {
    active() { return isLiveActive(this.state.status) },
    statusText() {
      if (this.state.status === 'connecting') return 'Connecting…'
      if (this.state.status === 'reconnecting') return 'Connection lost. Reconnecting…'
      const count = this.state.viewers
      return `Live · ${count} ${count === 1 ? 'viewer' : 'viewers'}`
    },
  },
  methods: {
    async copyLink() {
      try {
        await navigator.clipboard.writeText(this.state.url)
        this.copied = true
      } catch {
        this.$el.querySelector('textarea')?.select()
      }
    },
  },
}
</script>

<style scoped>
.live-controls { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border-color); }
.live-controls h3 { margin: 0 0 4px; font-size: 15px; }
.live-controls p { font-size: 14px; line-height: 1.5; color: var(--text-secondary); margin: 6px 0; }
.live-controls label { display: block; font-size: 13px; margin-bottom: 5px; }
.live-controls textarea { resize: none; width: 100%; box-sizing: border-box; border: 1px solid var(--border-color);
  background: var(--surface-tertiary); color: var(--text-primary); border-radius: 6px; padding: 8px; }
.live-controls__row { display: flex; gap: 8px; }
.live-controls__primary, .live-controls__stop { min-height: 44px; margin: 12px 0; cursor: pointer; border-radius: 8px; font: inherit; font-weight: 600; }
.live-controls__primary { flex: 1; width: 100%; border: 0; background: var(--selected-bg); color: var(--selected-text); }
.live-controls__primary:disabled { opacity: .65; cursor: wait; }
.live-controls__stop { padding: 0 16px; border: 1px solid var(--danger); background: transparent; color: var(--danger); }
.live-controls .live-controls__status { color: var(--text-primary); font-weight: 600; }
.live-controls .live-controls__error { color: var(--danger); }
.live-controls .live-controls__toggle { display: flex; align-items: center; gap: 8px; margin: 10px 0; font-size: 14px; cursor: pointer; }
.live-controls .live-controls__hint { font-size: 12px; margin-top: -4px; }
.live-controls small { display: block; font-size: 12px; color: var(--text-muted); }
</style>

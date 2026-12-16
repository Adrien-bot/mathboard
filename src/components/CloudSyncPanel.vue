<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<!-- Fork-only: board sync setup, sync status and the cloud storage manager. -->
<template>
  <div class="cloud-sync-backdrop" @click="close">
    <section class="cloud-sync-panel" role="dialog" aria-modal="true" aria-labelledby="cloud-sync-title"
      @click.stop @keydown.esc.stop.prevent="close">
      <header class="cloud-sync-header">
        <h2 id="cloud-sync-title">Cloud sync</h2>
        <button class="cloud-sync-close" type="button" aria-label="Close cloud sync" @click="close">×</button>
      </header>

      <template v-if="!enabled">
        <p>Keep your boards the same on this site and in the desktop app. Boards are encrypted on this device
          with your passphrase before upload; the server only stores encrypted data.</p>
        <form class="cloud-sync-setup" @submit.prevent="submitPassphrase">
          <label for="cloud-sync-passphrase">Sync passphrase</label>
          <input id="cloud-sync-passphrase" ref="passphraseInput" v-model="passphrase" type="password"
            autocomplete="new-password" minlength="12" required :disabled="setupBusy">
          <small>At least 12 characters, for example five random words. Use the same passphrase on every
            device. It cannot be recovered.</small>
          <button class="cloud-sync-primary" type="submit" :disabled="setupBusy || passphrase.trim().length < 12">
            {{ setupBusy ? 'Preparing keys…' : 'Turn on sync' }}
          </button>
        </form>
        <p v-if="setupError" class="cloud-sync-error" role="alert">{{ setupError }}</p>
      </template>

      <template v-else>
        <div class="cloud-sync-status" role="status">
          <span :class="'cloud-sync-dot is-' + status.state" aria-hidden="true"></span>
          <span>{{ statusText }}</span>
          <button class="cloud-sync-secondary" type="button" :disabled="status.state === 'syncing'" @click="$emit('sync-now')">
            Sync now
          </button>
        </div>
        <p v-if="status.error" class="cloud-sync-error" role="alert">{{ status.error }}</p>
        <p v-if="status.conflicts" class="cloud-sync-note">
          {{ status.conflicts }} board{{ status.conflicts === 1 ? ' was' : 's were' }} edited on two devices at once.
          Both versions were kept; look for "(from other device)" in your boards.
        </p>

        <details class="cloud-sync-access" :open="needsAccessCode">
          <summary>Access code for Cloudflare</summary>
          <p>In the Cloudflare dashboard, open Workers &amp; Pages › mathboard-live › Settings › Variables and Secrets,
            add a <strong>Secret</strong> named <code>SYNC_ACCESS_HASH</code> with this value, then deploy.
            It lets this passphrase in but cannot decrypt your boards.</p>
          <div class="cloud-sync-code">
            <code aria-label="Access code">{{ accessHash }}</code>
            <button class="cloud-sync-secondary" type="button" @click="copyAccessCode">{{ copied ? 'Copied' : 'Copy' }}</button>
          </div>
          <p v-if="siteConfigured === false" class="cloud-sync-note">The site has no access code yet.</p>
        </details>

        <section class="cloud-sync-storage" aria-labelledby="cloud-storage-title">
          <div class="cloud-sync-storage-heading">
            <h3 id="cloud-storage-title">Cloud storage</h3>
            <button class="cloud-sync-link" type="button" :disabled="storageBusy" @click="$emit('refresh-storage')">Refresh</button>
          </div>
          <p v-if="storageError && storageError !== status.error" class="cloud-sync-error" role="alert">{{ storageError }}</p>
          <template v-if="storage">
            <div class="cloud-sync-meter" role="meter" :aria-valuenow="storage.usedBytes" aria-valuemin="0"
              :aria-valuemax="storage.limitBytes || storage.usedBytes" :aria-label="usageText">
              <span :class="{ 'is-warning': overWarning }" :style="{ width: usagePercent + '%' }"></span>
            </div>
            <p class="cloud-sync-usage" :class="{ 'is-warning': overWarning }">{{ usageText }}</p>
            <p class="cloud-sync-breakdown">
              Synced boards {{ formatBytes(storage.totals.sync) }} · Share links {{ formatBytes(storage.totals.shares) }}
              <template v-if="otherBytes"> · Other {{ formatBytes(otherBytes) }}</template>
            </p>

            <h4>Synced boards ({{ storage.boards.length }})</h4>
            <p class="cloud-sync-note">Deleting a synced board removes it from the cloud and from every device.</p>
            <ul v-if="storage.boards.length" class="cloud-sync-list" aria-label="Synced boards">
              <li v-for="board in storage.boards" :key="board.id">
                <div class="cloud-sync-item">
                  <span class="cloud-sync-item-title">{{ board.title || 'Board not on this device yet' }}</span>
                  <span class="cloud-sync-item-meta">
                    {{ formatBytes(board.size) }} · updated {{ formatDate(board.uploadedAt) }}
                    <template v-if="board.trashed"> · in Trash</template>
                    <template v-else-if="board.archived"> · archived</template>
                  </span>
                </div>
                <button class="cloud-sync-delete" type="button" :disabled="storageBusy"
                  :aria-label="(pendingDelete === 'board:' + board.id ? 'Confirm delete ' : 'Delete ') + (board.title || 'board')"
                  @click="confirmDelete('board', board.id)">
                  {{ pendingDelete === 'board:' + board.id ? 'Confirm' : 'Delete' }}
                </button>
              </li>
            </ul>
            <p v-else class="cloud-sync-empty">No synced boards yet.</p>

            <h4>Share links ({{ storage.shares.length }})</h4>
            <p class="cloud-sync-note">Deleting a link stops it from opening. Copies people already opened stay with them.</p>
            <ul v-if="storage.shares.length" class="cloud-sync-list" aria-label="Share links">
              <li v-for="share in storage.shares" :key="share.id">
                <div class="cloud-sync-item">
                  <span class="cloud-sync-item-title">{{ share.title || (share.source === 'mcp' ? 'Link made by an AI assistant' : 'Link made on another device') }}</span>
                  <span class="cloud-sync-item-meta">
                    {{ formatBytes(share.size) }} · made {{ formatDate(share.uploadedAt) }}
                    <template v-if="share.expiresAt"> · expires {{ formatDate(share.expiresAt) }}</template>
                  </span>
                </div>
                <button class="cloud-sync-delete" type="button" :disabled="storageBusy"
                  :aria-label="(pendingDelete === 'share:' + share.id ? 'Confirm delete link ' : 'Delete link ') + (share.title || share.id)"
                  @click="confirmDelete('share', share.id)">
                  {{ pendingDelete === 'share:' + share.id ? 'Confirm' : 'Delete' }}
                </button>
              </li>
            </ul>
            <p v-else class="cloud-sync-empty">No share links.</p>
          </template>
          <p v-else-if="storageBusy" class="cloud-sync-note">Loading…</p>
        </section>

        <button class="cloud-sync-link cloud-sync-off" type="button" @click="$emit('disable')">Turn off sync on this device</button>
      </template>
    </section>
  </div>
</template>

<script>
const GB = 1e9
const MB = 1e6

export default {
  name: 'CloudSyncPanel',
  props: {
    enabled: { type: Boolean, default: false },
    status: { type: Object, required: true },
    accessHash: { type: String, default: '' },
    setupBusy: { type: Boolean, default: false },
    setupError: { type: String, default: '' },
    siteConfigured: { type: Boolean, default: null },
    storage: { type: Object, default: null },
    storageBusy: { type: Boolean, default: false },
    storageError: { type: String, default: '' },
  },
  emits: ['close', 'enable', 'disable', 'sync-now', 'refresh-storage', 'delete-board', 'delete-share'],
  data() { return { passphrase: '', copied: false, pendingDelete: null } },
  computed: {
    needsAccessCode() {
      return this.siteConfigured === false || ['wrong_passphrase', 'not_configured'].includes(this.status.errorCode)
    },
    statusText() {
      if (this.status.state === 'syncing') return 'Syncing…'
      if (this.status.state === 'error') return 'Sync paused'
      if (this.status.lastSyncedAt) return `Synced ${this.formatDate(this.status.lastSyncedAt)}`
      return 'Sync is on'
    },
    usagePercent() {
      const limit = this.storage?.limitBytes
      if (!limit) return 0
      return Math.min(100, Math.round(this.storage.usedBytes / limit * 1000) / 10)
    },
    overWarning() {
      return Boolean(this.storage?.warnBytes) && this.storage.usedBytes >= this.storage.warnBytes
    },
    usageText() {
      if (!this.storage) return ''
      const used = this.formatBytes(this.storage.usedBytes)
      return this.storage.limitBytes ? `${used} of ${this.formatBytes(this.storage.limitBytes)} used` : `${used} used`
    },
    otherBytes() {
      const totals = this.storage?.totals || {}
      return (totals.permanent || 0) + (totals.mcp || 0) + (totals.other || 0)
    },
  },
  watch: {
    enabled(value) { if (!value) this.$nextTick(() => this.$refs.passphraseInput?.focus()) },
    storage() { this.pendingDelete = null },
  },
  mounted() { this.$nextTick(() => this.$refs.passphraseInput?.focus()) },
  methods: {
    close() { this.$emit('close') },
    submitPassphrase() {
      const passphrase = this.passphrase
      this.passphrase = ''
      this.$emit('enable', passphrase)
    },
    confirmDelete(kind, id) {
      const key = `${kind}:${id}`
      if (this.pendingDelete !== key) {
        this.pendingDelete = key
        return
      }
      this.pendingDelete = null
      this.$emit(kind === 'board' ? 'delete-board' : 'delete-share', id)
    },
    async copyAccessCode() {
      try {
        await navigator.clipboard.writeText(this.accessHash)
        this.copied = true
        setTimeout(() => { this.copied = false }, 2000)
      } catch { /* the code stays visible to copy by hand */ }
    },
    formatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value >= GB / 10) return `${(value / GB).toFixed(2)} GB`
      if (value >= MB / 10) return `${(value / MB).toFixed(1)} MB`
      return `${Math.max(1, Math.round(value / 1000))} KB`
    },
    formatDate(value) {
      const date = new Date(value)
      if (!value || Number.isNaN(date.getTime())) return 'unknown'
      const minutes = Math.round((Date.now() - date.getTime()) / 60000)
      if (minutes >= 0 && minutes < 1) return 'just now'
      if (minutes > 0 && minutes < 60) return `${minutes} min ago`
      return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    },
  },
}
</script>

<style scoped>
.cloud-sync-backdrop { position: fixed; inset: 0; z-index: 2200; background: rgba(0, 0, 0, .15); }
.cloud-sync-panel { position: absolute; top: 68px; right: max(12px, env(safe-area-inset-right)); width: min(420px, calc(100vw - 24px));
  max-height: calc(100vh - 88px); overflow-y: auto; box-sizing: border-box; padding: 18px; text-align: left;
  border: 1px solid var(--border-color); border-radius: 12px; background: var(--surface-secondary);
  color: var(--text-primary); box-shadow: var(--panel-shadow); }
.cloud-sync-header { display: flex; align-items: center; justify-content: space-between; }
.cloud-sync-header h2 { font-size: 17px; margin: 0; }
.cloud-sync-close { background: none; border: 0; color: var(--text-primary); cursor: pointer; font-size: 24px; }
.cloud-sync-panel p { font-size: 14px; line-height: 1.5; color: var(--text-secondary); }
.cloud-sync-panel small { display: block; font-size: 12px; color: var(--text-muted); margin-top: 4px; }
.cloud-sync-panel h3 { font-size: 15px; margin: 0; }
.cloud-sync-panel h4 { font-size: 14px; margin: 16px 0 2px; }
.cloud-sync-setup label { display: block; font-size: 13px; margin-bottom: 5px; }
.cloud-sync-setup input { width: 100%; box-sizing: border-box; border: 1px solid var(--border-color); border-radius: 6px;
  padding: 8px; background: var(--surface-tertiary); color: var(--text-primary); font: inherit; }
.cloud-sync-primary { display: block; width: 100%; min-height: 44px; margin: 12px 0; cursor: pointer; border-radius: 8px;
  border: 0; background: var(--selected-bg); color: var(--selected-text); font: inherit; font-weight: 600; }
.cloud-sync-primary:disabled { opacity: .65; cursor: default; }
.cloud-sync-secondary, .cloud-sync-delete { cursor: pointer; border-radius: 6px; border: 1px solid var(--border-color);
  background: var(--surface-tertiary); color: var(--text-primary); font: inherit; font-size: 13px; padding: 4px 10px; }
.cloud-sync-delete { color: var(--danger); flex: none; }
.cloud-sync-link { background: none; border: 0; padding: 0; cursor: pointer; color: var(--text-secondary);
  font: inherit; font-size: 13px; text-decoration: underline; }
.cloud-sync-status { display: flex; align-items: center; gap: 8px; margin: 12px 0; font-size: 14px; }
.cloud-sync-status .cloud-sync-secondary { margin-left: auto; }
.cloud-sync-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--text-muted); flex: none; }
.cloud-sync-dot.is-idle { background: #2e9d57; }
.cloud-sync-dot.is-syncing { background: #d9a21b; }
.cloud-sync-dot.is-error { background: var(--danger); }
.cloud-sync-panel .cloud-sync-error { color: var(--danger); }
.cloud-sync-panel .cloud-sync-note { font-size: 12px; color: var(--text-muted); margin: 2px 0 6px; }
.cloud-sync-access { margin: 8px 0 12px; font-size: 14px; }
.cloud-sync-access summary { cursor: pointer; }
.cloud-sync-code { display: flex; gap: 8px; align-items: center; }
.cloud-sync-code code { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 12px; padding: 6px;
  border-radius: 6px; background: var(--surface-tertiary); user-select: all; }
.cloud-sync-storage { border-top: 1px solid var(--border-color); padding-top: 12px; }
.cloud-sync-storage-heading { display: flex; justify-content: space-between; align-items: center; }
.cloud-sync-meter { height: 8px; border-radius: 4px; background: var(--surface-tertiary); overflow: hidden; margin-top: 10px; }
.cloud-sync-meter span { display: block; height: 100%; background: var(--selected-bg); }
.cloud-sync-meter span.is-warning { background: var(--danger); }
.cloud-sync-panel .cloud-sync-usage { margin: 4px 0 0; }
.cloud-sync-panel .cloud-sync-usage.is-warning { color: var(--danger); font-weight: 600; }
.cloud-sync-panel .cloud-sync-breakdown { font-size: 12px; margin: 0; color: var(--text-muted); }
.cloud-sync-list { list-style: none; margin: 0; padding: 0; }
.cloud-sync-list li { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--border-color); }
.cloud-sync-item { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.cloud-sync-item-title { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cloud-sync-item-meta { font-size: 12px; color: var(--text-muted); }
.cloud-sync-panel .cloud-sync-empty { font-size: 13px; color: var(--text-muted); margin: 4px 0; }
.cloud-sync-off { display: block; margin-top: 16px; }
</style>

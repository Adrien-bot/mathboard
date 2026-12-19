<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
  <main class="live" :data-theme="chromeTheme">
    <section ref="viewport" class="live__viewport" :class="{ 'live__viewport--panning': pan, 'live__viewport--pen': penActive }"
      aria-label="Live board" aria-describedby="live-board-summary"
      @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp"
      @pointercancel="onPointerUp" @wheel.prevent="onWheel">
      <canvas ref="boardCanvas" role="img" :aria-label="`${title || 'Live board'} (read-only)`"></canvas>
      <canvas ref="inkCanvas" class="live__ink" aria-hidden="true"></canvas>
      <canvas ref="laserCanvas" class="live__ink" aria-hidden="true"></canvas>
      <p id="live-board-summary" class="live__sr-only">{{ objectCount }} objects on the board.</p>
      <div v-if="tutorFrame" class="live__tutor-frame" aria-hidden="true" :style="tutorFrame"></div>
      <div v-if="notice" class="live__notice" role="status">{{ notice }}</div>
      <div v-if="message" class="live__message" :role="messageIsError ? 'alert' : 'status'">{{ message }}</div>
    </section>

    <header class="live__header">
      <div class="live__identity">
        <span class="live__badge" :class="`live__badge--${badge.kind}`" role="status" aria-live="polite">{{ badge.text }}</span>
        <h1 class="live__title">{{ title || 'Live board' }}</h1>
      </div>
      <div class="live__actions" role="group" aria-label="Live board actions">
        <div v-if="canDraw" class="live__pen" role="group" aria-label="Student pen">
          <button type="button" class="live__pen-toggle" :aria-pressed="penActive ? 'true' : 'false'"
            @click="setPen(!penActive)">Pen</button>
          <div class="live__swatches" role="radiogroup" aria-label="Pen colour">
            <button v-for="preset in colorPresets" :key="preset.id" type="button" role="radio" class="live__swatch"
              :aria-checked="penColor === preset.value ? 'true' : 'false'" :aria-label="preset.label"
              :title="preset.label" :style="{ background: preset.value || mainInk }"
              @click="choosePenColor(preset.value)"></button>
          </div>
        </div>
        <button type="button" class="live__primary" :disabled="!tutorView" @click="goToTutor">Go to tutor</button>
        <label class="live__follow">
          <input type="checkbox" role="switch" :checked="follow" :disabled="!tutorView" @change="setFollow($event.target.checked)">
          Follow
        </label>
        <button type="button" :disabled="!ready || saving" @click="saveCopy">{{ saveLabel }}</button>
      </div>
    </header>

    <ZoomPanel ref="zoomPanel" :zoom-level="zoom" :board-theme="themeName" :show-history="false" :show-fit="true"
      :show-shortcuts="false" :is-fullscreen="fullscreen" :fullscreen-supported="fullscreenSupported" :disabled="!ready"
      @zoom-out="zoomBy(1 / 1.2)" @reset-zoom="zoomBy(1 / zoom)" @zoom-in="zoomBy(1.2)" @fit="fitFromControl"
      @cycle-theme="cycleTheme" @toggle-fullscreen="toggleFullscreen" />
  </main>
</template>

<script>
import { markRaw } from 'vue'
import { StaticCanvas } from 'fabric'
import ZoomPanel from '../components/ZoomPanel.vue'
import { MATHBOARD_SERVICES } from '../core/serviceKeys.js'
import { materializeBoardObject, disposeMaterializedObject } from '../board/objects/materialize.js'
import { migrateBoardDocument } from '../board/persistence/migrateBoardDocument.js'
import { validateBoardDocument, boardDocumentVersionForObjects, BOARD_DOCUMENT_FORMAT } from '../board/persistence/schema.js'
import { createBoardGridPattern } from '../board/presentation/createBoardGridPattern.js'
import { applyBoardTheme, prepareObjectForDisplay } from '../board/presentation/boardRendering.js'
import { BOARD_THEMES, applyPageBackground, cycleBoardTheme, loadThemePreferences, uiThemeForBoardTheme } from '../config/themes.js'
import { buildFormulaFromSemanticSpec } from '../formulas/buildFormulaFromSemanticSpec.js'
import { MIN_BOARD_ZOOM, MAX_BOARD_ZOOM, wheelZoomLevel } from '../board/viewport/wheelZoom.js'
import { applyBoardPatch } from './liveDiff.js'
import { LiveViewerSession } from './LiveViewerSession.js'
import { Path } from 'fabric'
import { LaserOverlay } from '../board/laser/laserTrail.js'
import { STUDENT_COLOR_PRESETS, STUDENT_STROKE_WIDTH, buildStudentStroke, newStrokeId } from './liveStroke.js'

const PENDING_STROKE_TIMEOUT_MS = 8000
import { saveLiveBoardCopy } from './saveLiveBoardCopy.js'

const clampZoom = value => Math.max(MIN_BOARD_ZOOM, Math.min(MAX_BOARD_ZOOM, value))

export default {
  name: 'LiveViewer',
  components: { ZoomPanel },
  inject: { services: { from: MATHBOARD_SERVICES } },
  props: {
    link: { type: Object, required: true },
  },
  data() {
    return {
      themeName: loadThemePreferences().boardTheme,
      title: '',
      objectCount: 0,
      ready: false,
      status: { connection: 'connecting', tutor: false, error: '' },
      zoom: 1,
      tx: 0,
      ty: 0,
      tutorView: null,
      follow: true,
      pan: null,
      saving: false,
      saved: false,
      fullscreen: false,
      fullscreenSupported: typeof document !== 'undefined' && Boolean(document.fullscreenEnabled),
      fitted: false,
      penActive: false,
      penColor: null,
      notice: '',
      colorPresets: STUDENT_COLOR_PRESETS,
    }
  },
  computed: {
    chromeTheme() { return uiThemeForBoardTheme(this.themeName) },
    badge() {
      const { connection, tutor } = this.status
      if (connection === 'ended') return { kind: 'ended', text: 'Session ended' }
      if (connection === 'error') return { kind: 'ended', text: 'Link problem' }
      if (connection === 'reconnecting') return { kind: 'waiting', text: 'Reconnecting…' }
      if (connection === 'connecting' || (connection === 'live' && !this.ready)) return { kind: 'waiting', text: 'Connecting…' }
      if (!tutor) return { kind: 'waiting', text: 'Tutor offline' }
      return { kind: 'live', text: 'Live' }
    },
    message() {
      if (this.status.error) return this.status.error
      if (this.status.connection === 'ended') {
        return this.ready ? 'The tutor ended this live session. You can still look at the board or save a copy.'
          : 'This live session has ended.'
      }
      if (this.status.connection === 'waiting') return 'Waiting for the tutor to share the board…'
      if (!this.ready) return 'Loading the live board…'
      return ''
    },
    messageIsError() { return this.status.connection === 'error' },
    canDraw() { return Boolean(this.status.draw) && this.ready && this.status.connection === 'live' },
    mainInk() { return BOARD_THEMES[this.themeName].defaultInk },
    saveLabel() {
      if (this.saving) return 'Saving…'
      return this.saved ? 'Saved again' : 'Save a copy'
    },
    tutorFrame() {
      if (!this.tutorView || this.follow || !this.ready) return null
      const { left, top, width, height } = this.tutorView
      return {
        left: `${left * this.zoom + this.tx}px`,
        top: `${top * this.zoom + this.ty}px`,
        width: `${width * this.zoom}px`,
        height: `${height * this.zoom}px`,
      }
    },
  },
  created() {
    this.canvas = null
    this.objects = new Map()
    this.ids = []
    this.nodes = new Map()
    this.pointers = new Map()
    this.renderGeneration = 0
    this.pending = new Map()
    this.stroke = null
  },
  watch: {
    canDraw(value) {
      if (!value) this.setPen(false)
    },
  },
  mounted() {
    applyPageBackground(this.themeName)
    this.canvas = markRaw(new StaticCanvas(this.$refs.boardCanvas, {
      selection: false,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
      backgroundColor: createBoardGridPattern(BOARD_THEMES[this.themeName]),
    }))
    this.laser = new LaserOverlay({
      canvas: this.$refs.laserCanvas,
      getTransform: () => this.canvas.viewportTransform,
      getSize: () => ({ width: this.canvas.getWidth(), height: this.canvas.getHeight() }),
    })
    this.canvas.on('after:render', () => this.laser?.refresh())
    this.resizeObserver = new ResizeObserver(() => this.resizeCanvas())
    this.resizeObserver.observe(this.$refs.viewport)
    this.resizeCanvas()
    document.addEventListener('fullscreenchange', this.onFullscreenChange)
    window.addEventListener('keydown', this.onKeydown)
    if (this.link.invalid) {
      this.status = { connection: 'error', tutor: false,
        error: 'This live link is incomplete. Ask your tutor to send it again.' }
      return
    }
    this.session = new LiveViewerSession({
      link: this.link,
      onReset: document => this.resetBoard(document),
      onPatch: patch => this.applyPatch(patch),
      onView: rect => this.onTutorView(rect),
      onLaser: points => this.showLaser(points),
      onStatus: status => { this.status = status },
    })
    this.session.connect()
  },
  beforeUnmount() {
    this.session?.close()
    this.laser?.dispose()
    this.resizeObserver?.disconnect()
    document.removeEventListener('fullscreenchange', this.onFullscreenChange)
    window.removeEventListener('keydown', this.onKeydown)
    this.objects.forEach(object => disposeMaterializedObject(object))
    this.pending.forEach(entry => clearTimeout(entry.timer))
    clearTimeout(this.noticeTimer)
    this.canvas?.dispose()
  },
  methods: {
    async buildObject(node) {
      const object = await materializeBoardObject(node, {
        restoreIds: true,
        buildFormula: spec => buildFormulaFromSemanticSpec(spec, {
          render: input => this.services.formulaRenderer.render(input),
          defaultInk: BOARD_THEMES[this.themeName].defaultInk,
        }),
      })
      prepareObjectForDisplay(object, BOARD_THEMES[this.themeName], this.services)
      object.set({ selectable: false, evented: false })
      return markRaw(object)
    },
    async buildMany(nodes) {
      const built = []
      try {
        for (const node of nodes) built.push([node.id, await this.buildObject(node)])
      } catch (error) {
        built.forEach(([, object]) => disposeMaterializedObject(object))
        throw error
      }
      return built
    },
    async resetBoard(raw) {
      const document = validateBoardDocument(migrateBoardDocument(raw))
      const built = await this.buildMany(document.objects)
      this.canvas.remove(...this.canvas.getObjects())
      this.objects.forEach(object => disposeMaterializedObject(object))
      this.objects = new Map(built)
      this.ids = document.objects.map(node => node.id)
      this.nodes = new Map(document.objects.map(node => [node.id, node]))
      this.canvas.add(...built.map(([, object]) => object))
      this.clearPending()
      this.title = document.title
      this.objectCount = this.ids.length
      this.ready = true
      if (!this.fitted) {
        this.fitted = true
        if (this.follow && this.tutorView) this.goToTutor({ keepFollow: true })
        else this.fitToBoard()
      }
      this.canvas.requestRenderAll()
    },
    async applyPatch(patch) {
      const next = applyBoardPatch({ ids: this.ids, nodes: this.nodes }, patch)
      const built = await this.buildMany(next.changed.map(id => next.nodes.get(id)))
      for (const id of next.removed) {
        const object = this.objects.get(id)
        if (!object) continue
        this.canvas.remove(object)
        disposeMaterializedObject(object)
        this.objects.delete(id)
      }
      for (const [id, object] of built) {
        const previous = this.objects.get(id)
        if (previous) {
          const index = this.canvas.getObjects().indexOf(previous)
          this.canvas.remove(previous)
          disposeMaterializedObject(previous)
          this.canvas.insertAt(Math.max(0, index), object)
        } else {
          this.canvas.add(object)
        }
        this.objects.set(id, object)
      }
      next.ids.forEach((id, index) => {
        const object = this.objects.get(id)
        if (object && this.canvas.getObjects()[index] !== object) this.canvas.moveObjectTo(object, index)
      })
      this.ids = next.ids
      this.nodes = next.nodes
      if (Array.isArray(patch.acks)) patch.acks.forEach(id => this.removePending(id))
      if (patch.title !== undefined) this.title = patch.title
      this.objectCount = this.ids.length
      this.canvas.requestRenderAll()
    },
    currentDocument() {
      const objects = this.ids.map(id => this.nodes.get(id))
      return { format: BOARD_DOCUMENT_FORMAT, version: boardDocumentVersionForObjects(objects),
        title: this.title || 'Live board', objects }
    },
    async saveCopy() {
      this.saving = true
      try {
        await saveLiveBoardCopy(this.currentDocument())
        this.saved = true
        window.open(window.location.pathname, '_blank', 'noopener')
      } catch (error) {
        console.error('Could not save a copy of the live board', error)
        this.status = { ...this.status, error: 'Could not save a copy in this browser.' }
      } finally {
        this.saving = false
      }
    },
    applyTheme(object) {
      applyBoardTheme(object, BOARD_THEMES[this.themeName], this.services)
    },
    cycleTheme() {
      this.themeName = cycleBoardTheme(this.themeName)
      applyPageBackground(this.themeName)
      this.canvas.backgroundColor = createBoardGridPattern(BOARD_THEMES[this.themeName])
      this.objects.forEach(object => this.applyTheme(object))
      this.canvas.requestRenderAll()
    },
    resizeCanvas() {
      if (!this.canvas || !this.$refs.viewport) return
      const bounds = this.$refs.viewport.getBoundingClientRect()
      const width = Math.max(1, Math.floor(bounds.width))
      const height = Math.max(1, Math.floor(bounds.height))
      const ink = this.$refs.inkCanvas
      const ratio = window.devicePixelRatio || 1
      if (ink && (ink.width !== Math.round(width * ratio) || ink.height !== Math.round(height * ratio))) {
        ink.width = Math.round(width * ratio)
        ink.height = Math.round(height * ratio)
        ink.style.width = `${width}px`
        ink.style.height = `${height}px`
      }
      if (width === this.canvas.getWidth() && height === this.canvas.getHeight()) return
      this.canvas.setDimensions({ width, height })
      if (this.follow && this.tutorView) this.goToTutor({ keepFollow: true })
      else this.canvas.requestRenderAll()
    },
    /** The tutor's laser pointer: drawn on its own layer, fades out, never stored. */
    showLaser(points) {
      if (!this.laser) return
      const now = performance.now()
      points.forEach(point => this.laser.addPoint(point.x, point.y, { start: point.start, t: now - point.age }))
    },
    applyTransform() {
      this.canvas.setViewportTransform([this.zoom, 0, 0, this.zoom, this.tx, this.ty])
      this.canvas.requestRenderAll()
    },
    showRect({ left, top, width, height }, maxZoom = MAX_BOARD_ZOOM) {
      const canvasWidth = this.canvas.getWidth()
      const canvasHeight = this.canvas.getHeight()
      this.zoom = Math.min(maxZoom, clampZoom(Math.min(canvasWidth / Math.max(1, width), canvasHeight / Math.max(1, height))))
      this.tx = (canvasWidth - width * this.zoom) / 2 - left * this.zoom
      this.ty = (canvasHeight - height * this.zoom) / 2 - top * this.zoom
      this.applyTransform()
    },
    fitToBoard() {
      const boxes = [...this.objects.values()].map(object => object.getBoundingRect())
      if (!boxes.length) {
        this.zoom = 1
        this.tx = 0
        this.ty = 0
        this.applyTransform()
        return
      }
      const left = Math.min(...boxes.map(box => box.left)) - 40
      const top = Math.min(...boxes.map(box => box.top)) - 40
      const right = Math.max(...boxes.map(box => box.left + box.width)) + 40
      const bottom = Math.max(...boxes.map(box => box.top + box.height)) + 40
      this.showRect({ left, top, width: right - left, height: bottom - top }, 2)
    },
    fitFromControl() {
      this.setFollow(false)
      this.fitToBoard()
    },
    onTutorView(rect) {
      if (!['left', 'top', 'width', 'height'].every(key => Number.isFinite(rect?.[key]))) return
      this.tutorView = rect
      if (this.follow && this.ready) this.goToTutor({ keepFollow: true })
    },
    goToTutor({ keepFollow = false } = {}) {
      if (!this.tutorView) return
      if (!keepFollow) this.follow = true
      this.showRect(this.tutorView)
    },
    setFollow(value) {
      this.follow = value
      if (value) this.goToTutor({ keepFollow: true })
    },
    // Any navigation by the student stops following the tutor.
    navigated() {
      if (this.follow) this.follow = false
    },
    zoomAround(nextZoom, x, y) {
      const next = clampZoom(nextZoom)
      const worldX = (x - this.tx) / this.zoom
      const worldY = (y - this.ty) / this.zoom
      this.zoom = next
      this.tx = x - worldX * next
      this.ty = y - worldY * next
      this.applyTransform()
    },
    zoomBy(factor) {
      this.navigated()
      this.zoomAround(this.zoom * factor, this.canvas.getWidth() / 2, this.canvas.getHeight() / 2)
    },
    localPoint(event) {
      const bounds = this.$refs.viewport.getBoundingClientRect()
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    },
    onWheel(event) {
      if (!this.ready) return
      this.navigated()
      const point = this.localPoint(event)
      // Same as the editor: the wheel zooms around the pointer.
      this.zoomAround(wheelZoomLevel(this.zoom, event.deltaY, event.deltaMode), point.x, point.y)
    },
    onPointerDown(event) {
      if (!this.ready || (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1)) return
      this.$refs.viewport.setPointerCapture?.(event.pointerId)
      this.pointers.set(event.pointerId, this.localPoint(event))
      // Pen tool: the first finger, mouse button or stylus draws; middle button and a second finger navigate.
      if (this.penActive && this.canDraw && this.pointers.size === 1 && event.button !== 1) {
        this.beginStroke(this.localPoint(event))
        return
      }
      this.cancelStroke()
      this.startGesture()
    },
    startGesture() {
      const points = [...this.pointers.values()]
      if (points.length === 1) {
        this.pan = { x: points[0].x, y: points[0].y, tx: this.tx, ty: this.ty }
      } else if (points.length >= 2) {
        const [a, b] = points
        this.pan = { pinch: true, distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.zoom,
          cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, tx: this.tx, ty: this.ty }
      }
    },
    onPointerMove(event) {
      if (this.stroke && this.pointers.has(event.pointerId)) {
        const points = event.getCoalescedEvents?.().length ? event.getCoalescedEvents() : [event]
        points.forEach(point => this.extendStroke(this.localPoint(point)))
        return
      }
      if (!this.pan || !this.pointers.has(event.pointerId)) return
      this.pointers.set(event.pointerId, this.localPoint(event))
      const points = [...this.pointers.values()]
      this.navigated()
      if (this.pan.pinch && points.length >= 2) {
        const [a, b] = points
        const scale = Math.hypot(a.x - b.x, a.y - b.y) / this.pan.distance
        const cx = (a.x + b.x) / 2
        const cy = (a.y + b.y) / 2
        const next = clampZoom(this.pan.zoom * scale)
        const worldX = (this.pan.cx - this.pan.tx) / this.pan.zoom
        const worldY = (this.pan.cy - this.pan.ty) / this.pan.zoom
        this.zoom = next
        this.tx = cx - worldX * next
        this.ty = cy - worldY * next
      } else if (!this.pan.pinch) {
        this.tx = this.pan.tx + points[0].x - this.pan.x
        this.ty = this.pan.ty + points[0].y - this.pan.y
      }
      this.applyTransform()
    },
    onPointerUp(event) {
      this.pointers.delete(event.pointerId)
      if (this.stroke) {
        if (event.type === 'pointercancel') this.cancelStroke()
        else this.finishStroke()
        return
      }
      if (this.pointers.size) this.startGesture()
      else this.pan = null
    },
    onKeydown(event) {
      if (event.target?.closest?.('input, button, textarea')) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const step = 80
      const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
      if (moves[event.key] && this.ready) {
        event.preventDefault()
        this.navigated()
        this.tx += moves[event.key][0]
        this.ty += moves[event.key][1]
        this.applyTransform()
      } else if ((event.key === '+' || event.key === '=') && this.ready) {
        this.zoomBy(1.2)
      } else if (event.key === '-' && this.ready) {
        this.zoomBy(1 / 1.2)
      } else if ((event.key === 't' || event.key === 'T') && this.tutorView) {
        this.goToTutor()
      }
    },
    setPen(active) {
      this.penActive = Boolean(active) && this.canDraw
      if (!this.penActive) this.cancelStroke()
    },
    choosePenColor(value) {
      this.penColor = value
      this.setPen(true)
    },
    toScene({ x, y }) {
      return { x: (x - this.tx) / this.zoom, y: (y - this.ty) / this.zoom }
    },
    inkContext() {
      const ink = this.$refs.inkCanvas
      const context = ink?.getContext('2d')
      if (!context) return null
      const ratio = window.devicePixelRatio || 1
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      return context
    },
    beginStroke(point) {
      this.navigated()
      this.stroke = { screen: [point] }
      this.extendStroke(point)
    },
    extendStroke(point) {
      const stroke = this.stroke
      const last = stroke.screen[stroke.screen.length - 1]
      if (stroke.screen.length > 1 && Math.hypot(point.x - last.x, point.y - last.y) < 1) return
      if (stroke.screen.length > 1 || point !== last) stroke.screen.push(point)
      const context = this.inkContext()
      if (!context) return
      context.strokeStyle = this.penColor || this.mainInk
      context.lineWidth = STUDENT_STROKE_WIDTH * this.zoom
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.beginPath()
      context.moveTo(last.x, last.y)
      context.lineTo(point.x, point.y)
      context.stroke()
    },
    clearInk() {
      const ink = this.$refs.inkCanvas
      ink?.getContext('2d')?.clearRect(0, 0, ink.width, ink.height)
    },
    cancelStroke() {
      if (!this.stroke) return
      this.stroke = null
      this.clearInk()
    },
    async finishStroke() {
      const stroke = this.stroke
      this.stroke = null
      this.clearInk()
      const payload = buildStudentStroke({
        id: newStrokeId(), points: stroke.screen.map(point => this.toScene(point)), color: this.penColor,
      })
      if (!payload) return
      this.addPending(payload)
      const sent = await this.session?.sendStroke(payload).catch(() => false)
      if (!sent) {
        this.removePending(payload.id)
        this.showNotice('Your stroke could not be sent. Check your connection.')
      }
    },
    addPending(payload) {
      // Shown at once; replaced by the tutor's copy when the board update confirms it.
      const object = markRaw(new Path(payload.path, {
        fill: null, stroke: payload.color || this.mainInk, strokeWidth: STUDENT_STROKE_WIDTH,
        strokeLineCap: 'round', strokeLineJoin: 'round', selectable: false, evented: false,
      }))
      this.canvas.add(object)
      this.canvas.requestRenderAll()
      const timer = setTimeout(() => {
        if (!this.pending.has(payload.id)) return
        this.removePending(payload.id)
        this.showNotice('Your tutor did not receive a stroke. Drawing may be switched off.')
      }, PENDING_STROKE_TIMEOUT_MS)
      this.pending.set(payload.id, { object, timer })
    },
    removePending(id) {
      const entry = this.pending.get(id)
      if (!entry) return
      clearTimeout(entry.timer)
      this.pending.delete(id)
      this.canvas.remove(entry.object)
      this.canvas.requestRenderAll()
    },
    clearPending() {
      [...this.pending.keys()].forEach(id => this.removePending(id))
    },
    showNotice(text) {
      this.notice = text
      clearTimeout(this.noticeTimer)
      this.noticeTimer = setTimeout(() => { this.notice = '' }, 4000)
    },
    async toggleFullscreen() {
      try {
        if (document.fullscreenElement) await document.exitFullscreen()
        else await this.$el.requestFullscreen()
      } catch { /* the browser refused */ }
    },
    onFullscreenChange() {
      this.fullscreen = Boolean(document.fullscreenElement)
    },
  },
}
</script>

<style>
:root { font-family: Avenir, Helvetica, Arial, sans-serif; }
body { margin: 0; overflow: hidden; }
.live { position: fixed; inset: 0; overflow: hidden; color: var(--text-primary); background: var(--surface-secondary); }
.live__viewport { position: absolute; inset: 0; overflow: hidden; cursor: grab; touch-action: none; }
.live__viewport--panning { cursor: grabbing; }
.live__viewport--pen { cursor: crosshair; }
.live__viewport .canvas-container { position: absolute !important; inset: 0; }
.live__viewport canvas { display: block; }
.live__tutor-frame { position: absolute; border: 2px dashed var(--selected-bg); border-radius: 4px; pointer-events: none; }
.live__message { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: min(420px, 90vw);
  padding: 12px 16px; border: 1px solid var(--border-color); border-radius: 10px; background: var(--surface-secondary);
  color: var(--text-secondary); text-align: center; box-shadow: var(--panel-shadow); pointer-events: none; }
.live__header { position: absolute; z-index: 20; top: max(12px, env(safe-area-inset-top)); left: 12px; right: 12px;
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; pointer-events: none; }
.live__identity { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 6px 10px; border: 1px solid var(--border-color);
  border-radius: 10px; background: var(--surface-secondary); box-shadow: var(--panel-shadow); pointer-events: auto; }
.live__title { margin: 0; font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.live__badge { flex: 0 0 auto; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.live__badge--live { color: #fff; background: #c62828; }
.live__badge--waiting { color: var(--text-primary); background: var(--surface-tertiary); }
.live__badge--ended { color: var(--text-secondary); background: var(--surface-tertiary); }
.live__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; pointer-events: auto; }
.live__actions button, .live__follow { min-height: 40px; display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
  border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-primary); background: var(--surface-secondary);
  box-shadow: var(--panel-shadow); font-size: 14px; cursor: pointer; }
.live__actions button:disabled { opacity: .55; cursor: not-allowed; }
.live__actions .live__primary { border-color: var(--selected-bg); background: var(--selected-bg); color: var(--selected-text); font-weight: 650; }
.live__follow input { margin: 0; }
.live__ink { position: absolute; inset: 0; pointer-events: none; }
.live__pen { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid var(--border-color);
  border-radius: 8px; background: var(--surface-secondary); box-shadow: var(--panel-shadow); }
.live__actions .live__pen-toggle { min-height: 32px; box-shadow: none; }
.live__actions .live__pen-toggle[aria-pressed="true"] { border-color: var(--selected-bg); background: var(--selected-bg); color: var(--selected-text); font-weight: 650; }
.live__swatches { display: inline-flex; gap: 4px; }
.live__actions .live__swatch { width: 24px; min-height: 24px; height: 24px; padding: 0; border-radius: 50%; border: 1px solid var(--border-color); box-shadow: none; }
.live__actions .live__swatch[aria-checked="true"] { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.live__notice { position: absolute; left: 50%; bottom: 80px; transform: translateX(-50%); padding: 8px 12px; border-radius: 8px;
  border: 1px solid var(--border-color); background: var(--surface-secondary); color: var(--text-secondary); font-size: 14px; pointer-events: none; }
.live__sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
.live .zoom-panel { width: max-content; }
@media (max-width: 640px) {
  .live__header { flex-direction: column; align-items: stretch; }
  .live__actions { justify-content: flex-start; }
}
</style>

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
    id="app"
    ref="fullscreenRootRef"
    :aria-busy="!boardSessionReady"
    :data-theme="uiTheme"
    :data-fullscreen="isFullscreen ? 'true' : 'false'"
    :class="{ 'library-sidebar-pinned': librarySidebarMode === 'pinned', 'foreground-dialog-open': showFormulaModal || showShareStampModal || showBoardSharePanel || showCloudPanel }"
    :style="{ '--library-sidebar-width': librarySidebarWidth + 'px' }"
  >
    <div class="board-topbar">
      <MathBoardWordmark />
      <button class="board-share-trigger" type="button" :disabled="!boardSessionReady || isLibrarySidebarOpen"
        aria-label="Share current board" title="Share current board" @click="openBoardSharePanel">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
          <path d="m8.7 13.5 6.6 4m0-11-6.6 4"/>
        </svg>
      </button>
      <button v-if="liveActive" class="board-live-pill" type="button" :disabled="!boardSessionReady || isLibrarySidebarOpen"
        :aria-label="`Live session: ${liveState.viewers} viewers. Open live controls`" @click="openBoardSharePanel">
        {{ liveState.status === 'live' ? `Live · ${liveState.viewers}` : 'Live…' }}
      </button>
      <button v-if="syncAvailable" class="board-share-trigger board-cloud-trigger" type="button"
        :disabled="!boardSessionReady || isLibrarySidebarOpen" :aria-label="cloudTriggerLabel" :title="cloudTriggerLabel"
        @click="openCloudPanel">
        <!-- Lucide Cloud icon, ISC license: https://lucide.dev/icons/cloud -->
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>
        </svg>
        <span v-if="syncEnabled" class="board-cloud-dot" :class="'is-' + syncStatus.state" aria-hidden="true"></span>
      </button>
      <button ref="boardLibraryTriggerRef" class="board-library-trigger" type="button" :disabled="!boardSessionReady"
        aria-label="Open Board library" title="Open Board library"
        :aria-expanded="isLibrarySidebarOpen" aria-haspopup="dialog" :inert="librarySidebarMode === 'overlay' || showPlotModal" @click="openBoardLibrary">
        <!-- Lucide Library Big icon, ISC license: https://lucide.dev/icons/library-big -->
        <svg class="board-library-trigger-icon" width="20" height="20" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true">
          <rect width="8" height="18" x="3" y="3" rx="1" />
          <path d="M7 3v18" />
          <path d="M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z" />
        </svg>
        <span class="board-library-trigger-label">Boards</span>
      </button>
    </div>

    <!-- <img alt="Vue logo" src="./assets/logo.png"> -->
    <div :inert="!boardSessionReady || showFormulaModal || showShareStampModal || Boolean(stampModal) || showBoardSharePanel || showCloudPanel || librarySidebarMode === 'overlay' || showPlotModal">
      <BoardCanvas
        :id="'board'"
        :selectedTool="selectedTool"
        :selectedShape="selectedShape"
        :selected-kit="selectedKit"
        :session-ready="boardSessionReady"
        :sidebar-pinned="librarySidebarMode === 'pinned'"
        :board-theme="boardTheme"
        :selected-color="selectedColor"
        :line-style="lineStyle"
        :eraser-width="eraserWidth"
        :selection-panel-suspended="showPlotModal || showFormulaModal || showShareStampModal || Boolean(stampModal) || showBoardSharePanel"
        ref="boardCanvasRef"
        @request-formula="onRequestFormula"
        @edit-formula="onEditFormula"
        @edit-matrix-cell-formula="onEditMatrixCellFormula"
        @edit-plot="onEditPlot"
        @request-plot="onOpenPlot"
        @texify-region="onTexifyRegion"
        @texify-empty="onTexifyEmpty"
        @text-editing-completed="onTextEditingCompleted"
        @shape-drawing-completed="onShapeDrawingCompleted"
        @matrix-insert-completed="onMatrixInsertCompleted"
        @stamp-placed="onStampPlaced"
        @save-stamp="openSaveStamp"
        @zoom-changed="updateZoomLevel"
        @selection-color="onSelectionColor"
        @persistence-status="onPersistenceStatus"
        @active-board-changed="onActiveBoardChangedLive"
        @document-changed="notifyLiveDocumentChanged"
        @laser-point="sendLiveLaserPoint"
      />
      <ToolRail
        :selectedTool="selectedTool"
        :selected-shape="selectedShape"
        :selected-kit="selectedKit"
        :selected-color="selectedColor"
        :display-color="displayColor"
        :main-color="boardThemeConfig.defaultInk"
        :main-ink-is-light="mainInkIsLight"
        :line-style="lineStyle"
        :eraser-width="eraserWidth"
        @tool-selected="onToolSelected"
        @shape-selected="onShapeSelected"
        @color-selected="onColorSelected"
        @line-style-selected="onLineStyleSelected"
        @eraser-width-selected="onEraserWidthSelected"
        @kit-selected="onKitSelected"
        @manage-stamps="openStampSettings"
        @insert-picture="openPicturePicker"
      />
      <input ref="pictureInputRef" class="picture-file-input" type="file" tabindex="-1" aria-hidden="true"
        accept="image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf" @change="onPicturePicked" />

    </div>
    <Transition name="library-sidebar" @after-leave="restoreLibrarySidebarFocus">
      <LibrarySidebar v-if="isLibrarySidebarOpen" :inert="showFormulaModal || showShareStampModal || showBoardSharePanel" :boards="boardList" :archived-boards="archivedList" :trashed-boards="trashList"
        :busy="boardLibraryBusy" :loading="boardLibraryLoading" :error="boardLibraryError" :is-desktop="desktopRuntime"
        :pinned="librarySidebarMode === 'pinned'" :can-pin="canPinLibrarySidebar"
        :width="librarySidebarWidth" :min-width="librarySidebarMinWidth" :max-width="librarySidebarMaxWidth"
        :resizable="librarySidebarResizable" @resize="setLibrarySidebarWidth"
        @toggle-pin="toggleLibrarySidebarPin" @close="closeLibrarySidebar" @browse="onBoardLibraryBrowse" @action="onBoardLibraryAction" />
    </Transition>

    <div v-if="!boardSessionReady" class="board-session-loading" role="status" aria-label="Loading board">Loading board…</div>

    <div v-if="boardError" class="stamp-error" role="alert">
      <span>{{ boardError }}</span>
      <button type="button" @click="boardError = null" aria-label="Dismiss">×</button>
    </div>
    <div v-if="pictureBusy" class="picture-busy" role="status">{{ pictureBusy }}</div>
    <div v-if="pictureDropActive" class="picture-drop-zone" aria-hidden="true">
      <span>Drop a picture or PDF to add it to the board</span>
    </div>
    <PdfPagePicker v-if="pdfPicker" :page-count="pdfPicker.pageCount" :file-name="pdfPicker.fileName"
      :render-thumbnail="pdfPicker.renderThumbnail" @pick="insertPdfPage" @cancel="cancelPdfPicker" />
    <div v-if="saveConflict" class="stamp-error" role="alert">
      <span>This board changed in another tab. Save your current work as a copy before opening the newer board.</span>
      <button class="save-copy-button" type="button" :disabled="recoveringConflict" @click="recoverConflict">
        {{ recoveringConflict ? 'Saving…' : 'Save a copy' }}
      </button>
    </div>
    
    <FormulaModal 
      v-if="showFormulaModal"
      :isVisible="showFormulaModal"
      :initialLatex="editingLatex"
      :mode="formulaModalMode"
      @close="onFormulaModalClose"
      @insert-formula="onInsertFormula"
      @assist-used="onFormulaAssistUsed"
    />

    <TexifyReviewPanel v-if="texifyReview && !texifyReview.editing" :review="texifyReview" :settings="texifySettings" :corrections="texifyCorrections"
      @accept="acceptTexify" @retry="retryTexify" @edit="onEditTexify" @cancel="cancelTexify" />

    <PlotModal v-if="showPlotModal" :board-theme="boardTheme" :initial-spec="editingPlotSpec" :busy="plotBusy" :commit-error="plotError"
      @close="closePlotModal" @submit-plot="onSubmitPlot" />
    <CloudSyncPanel v-if="showCloudPanel" :enabled="syncEnabled" :status="syncStatus" :access-hash="accessHash"
      :setup-busy="syncSetupBusy" :setup-error="syncSetupError" :site-configured="siteConfigured"
      :storage="storageOverview" :storage-busy="storageBusy" :storage-error="storageError"
      @close="closeCloudPanel" @enable="enableSync" @disable="disableSync" @sync-now="syncNow"
      @refresh-storage="loadStorage" @delete-board="deleteCloudBoard" @delete-share="deleteShareLink" />
    <ShareBoardPanel v-if="showBoardSharePanel" :busy="boardShareBusy" :url="boardShareUrl"
      :error="boardShareError" :warning="boardShareWarning" @close="closeBoardSharePanel" @request-link="requestBoardShareLink"
      @copied="onBoardShareCopied" @copy-failed="onBoardShareCopyFailed">
      <LiveSessionControls v-if="liveAvailable" :state="liveState" @start="startLive" @stop="stopLive"
        @allow-drawing="setLiveAllowDrawing" />
    </ShareBoardPanel>
    <ShareStampModal
      v-if="showShareStampModal"
      :isVisible="showShareStampModal"
      :url="shareStampUrl"
      @close="closeShareStampModal"
      @copied="onStampShareCopied"
      @copy-failed="onStampShareCopyFailed"
    />
    <StampLibraryModal
      v-if="stampModal"
      :mode="stampModal"
      :save-error="stampSaveError"
      @close="closeStampModal"
      @save="saveCustomStamp"
    />
    
    <ZoomPanel 
      :inert="librarySidebarMode === 'overlay' || showPlotModal"
      :zoomLevel="zoomLevel"
      :board-theme="boardTheme"
      :is-fullscreen="isFullscreen"
      :fullscreen-supported="fullscreenSupported"
      @zoom-in="onZoomIn"
      @zoom-out="onZoomOut"
      @reset-zoom="onResetZoom"
      @undo="onUndo"
      @redo="onRedo"
      @cycle-theme="onCycleTheme"
      @toggle-fullscreen="toggleFullscreen"
    />
    
    <SupportPanel class="secondary-chrome" :inert="librarySidebarMode === 'overlay' || showPlotModal" />
    
    <span class="copyright secondary-chrome">© 2026 MathBoard.app • Made with <font-awesome-icon :icon="['fas', 'heart']" /> in Florence • All Rights Reserved</span>
  </div>
</template>

<script>
import { computed, defineAsyncComponent, inject, markRaw, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import BoardCanvas from './components/BoardCanvas.vue'
import MathBoardWordmark from './components/MathBoardWordmark.vue'
import LibrarySidebar from './components/LibrarySidebar.vue'
import ToolRail from './components/ToolRail.vue'
import { DEFAULT_ERASER_WIDTH, DEFAULT_LINE_STYLE, normalizeEraserWidth, normalizeLineStyle } from './config/lineStyles.js'
// Deferred until opened: FormulaModal brings the KaTeX preview renderer.
const FormulaModal = defineAsyncComponent(() => import('./components/FormulaModal.vue'))
const PlotModal = defineAsyncComponent(() => import('./components/PlotModal.vue'))
const ShareStampModal = defineAsyncComponent(() => import('./components/ShareStampModal.vue'))
const StampLibraryModal = defineAsyncComponent(() => import('./components/StampLibraryModal.vue'))
const PdfPagePicker = defineAsyncComponent(() => import('./components/PdfPagePicker.vue'))
const ShareBoardPanel = defineAsyncComponent(() => import('./components/ShareBoardPanel.vue'))
const CloudSyncPanel = defineAsyncComponent(() => import('./components/CloudSyncPanel.vue'))
const LiveSessionControls = defineAsyncComponent(() => import('./live/LiveSessionControls.vue'))
const TexifyReviewPanel = defineAsyncComponent(() => import('./components/TexifyReviewPanel.vue'))
import SupportPanel from './components/SupportPanel.vue'
import ZoomPanel from './components/ZoomPanel.vue'
import {
  BOARD_THEMES,
  loadThemePreferences,
  normalizeBoardTheme,
  saveUiTheme,
  saveBoardTheme,
  cycleBoardTheme,
  uiThemeForBoardTheme,
  applyPageBackground,
} from './config/themes'
import { normalizeHexColor } from './config/colors'
import {
  isDeleteShortcut,
  isDuplicateShortcut,
  isEscapeShortcut,
  isGroupShortcut,
  isPlainColorDigit,
  isPlainShapeKey,
  isPlainToolKey,
  isLaserShortcut,
  isSpacePanKey,
  isRedoShortcut,
  isShareStampLinkShortcut,
  isSelectAllShortcut,
  isUngroupShortcut,
  isUndoShortcut,
  isZoomInShortcut,
  isZoomOutShortcut,
  isZoomResetShortcut,
  shouldIgnoreGlobalShortcut,
} from './config/shortcuts'
import { createTemporaryPanController } from './board/interactions/TemporaryPanController.js'
import { isDesktopRuntime } from './platform/runtime'
import { connectDesktopWindow, toggleDesktopFullscreen } from './platform/nativeDesktop'
import { connectDesktopFlush, connectDesktopOpenFiles } from './platform/desktopFork.js'
import { initializeAnalytics, trackEvent } from './analytics'
import { useBoardLibrary } from './composables/useBoardLibrary.js'
import { useBoardLinkBootstrap } from './composables/useBoardLinkBootstrap.js'
import { useBoardSharePanel } from './composables/useBoardSharePanel.js'
import { useBoardSync } from './composables/useBoardSync.js'
import { useLiveSession } from './live/useLiveSession.js'
import { isLiveActive } from './live/LiveTutorSession.js'
import { usePlotEditor } from './composables/usePlotEditor.js'
import { usePictureImport } from './composables/usePictureImport.js'
import { dataTransferHasFiles, filesFromDataTransfer } from './images/preparePicture.js'
import { useTexify } from './composables/useTexify.js'
import { getMathBoardObjectId } from './board/ids.js'
import { MATHBOARD_SERVICES } from './core/serviceKeys.js'
import { useLibrarySidebar } from './composables/useLibrarySidebar.js'
import {
  ANALYTICS_EVENTS,
  ANALYTICS_FORMULA_MODES,
  ANALYTICS_FORMULA_CLOSE_REASONS,
  ANALYTICS_FORMULA_ASSIST_SOURCES,
  ANALYTICS_FORMULA_PALETTE_GROUPS,
  ANALYTICS_STAMP_SHARE_FAILURE_STAGES,
} from './analytics/events.js'
import { listKits } from './stamps/registry.js'
import { buildStampShareUrl } from './stamps/url.js'
import { stampErrorMessage } from './stamps/schema.js'
import { customStampLibrary } from './stamps/customStampStore.js'
import { isCustomStampId } from './stamps/customStamps.js'
import { matchesShortcut } from './stamps/stampShortcuts.js'

function detectFullscreenSupport() {
  return typeof document !== 'undefined'
    && typeof Element !== 'undefined'
    && typeof document.exitFullscreen === 'function'
    && typeof Element.prototype.requestFullscreen === 'function'
}

export default {
  name: 'App',
  components: {
    BoardCanvas,
    MathBoardWordmark,
    LibrarySidebar,
    ToolRail,
    FormulaModal,
    PlotModal,
    ShareStampModal,
    StampLibraryModal,
    PdfPagePicker,
    ShareBoardPanel,
    CloudSyncPanel,
    LiveSessionControls,
    TexifyReviewPanel,
    SupportPanel,
    ZoomPanel,
  },
  setup() {
    const desktopRuntime = isDesktopRuntime()
    const boardSessionReady = ref(false)
    // Persisted presentation preferences. BoardCanvas adapts objects authored with
    // the automatic board ink when boardTheme changes; explicit ink stays put.
    const { uiTheme: initialUiTheme, boardTheme: initialBoardTheme } = loadThemePreferences()
    const uiTheme = ref(initialUiTheme)
    const boardTheme = ref(initialBoardTheme)
    const selectedColor = ref(null)
    const boardThemeConfig = computed(() => BOARD_THEMES[normalizeBoardTheme(boardTheme.value)])
    watch(boardTheme, (theme) => applyPageBackground(theme), { immediate: true })
    const displayColor = computed(() => (
      selectedColor.value ?? boardThemeConfig.value.defaultInk
    ))
    const mainInkIsLight = computed(() => boardThemeConfig.value.inkIsLight)
    const onColorSelected = (value, options = {}) => {
      if (value === null) {
        selectedColor.value = null
        boardCanvasRef.value?.recolorSelection(null, options)
        return
      }
      const normalized = normalizeHexColor(value)
      if (!normalized) return
      selectedColor.value = normalized
      boardCanvasRef.value?.recolorSelection(normalized, options)
    }

    // Line style menu under the colour selector: new strokes and shapes use it,
    // and the current selection is restyled (one undo step), like colours.
    const lineStyle = ref({ ...DEFAULT_LINE_STYLE })
    const onLineStyleSelected = (change) => {
      lineStyle.value = normalizeLineStyle({ ...lineStyle.value, ...change })
      boardCanvasRef.value?.restyleSelection(change)
    }

    // The eraser offers only a size, separate from the pen thickness.
    const eraserWidth = ref(DEFAULT_ERASER_WIDTH)
    const onEraserWidthSelected = (widthId) => {
      eraserWidth.value = normalizeEraserWidth(widthId)
    }

    // Mirror selection ink into the palette only. Never recolor here.
    const onSelectionColor = (value) => {
      selectedColor.value = value
    }

    const selectedTool = ref('select')
    const spacePan = createTemporaryPanController({
      getTool: () => selectedTool.value,
      setTool: (tool) => { selectedTool.value = tool },
    })
    const selectedShape = ref('rectangle')
    // Stamps tool: the kit chosen in the rail submenu, placed with a click on the board.
    const selectedKit = ref(listKits()[0]?.id ?? null)
    const boardCanvasRef = ref(null)
    const fullscreenRootRef = ref(null)
    const {
      showPlotModal, editingPlotSpec, plotBusy, plotError,
      onOpenPlot, onEditPlot, onSubmitPlot, closePlotModal,
    } = usePlotEditor({ boardCanvasRef, selectedTool, trackEvent })
    const mathBoardServices = inject(MATHBOARD_SERVICES, null)
    const texifyService = mathBoardServices?.texifyService ?? null
    // markRaw: services are handed to components, never made reactive.
    const texifyCorrections = mathBoardServices?.texifyCorrections ? markRaw(mathBoardServices.texifyCorrections) : null
    const texifySettings = texifyService ? markRaw(texifyService.settings) : null
    const {
      texifyReview, onTexifyRegion, onTexifyEmpty, acceptTexify, acceptLatex, retryTexify,
      cancelTexify, editTexify, isEditingTexify, resumeTexifyReview, handleTexifyKeyDown, noteFormulaEdited,
    } = useTexify({ boardCanvasRef, selectedTool, trackEvent, texifyService, texifyCorrections })
    const showFormulaModal = ref(false)
    const formulaModalMode = ref(ANALYTICS_FORMULA_MODES.CREATE)
    const {
      showBoardSharePanel, boardShareBusy, boardShareUrl, boardShareError, boardShareWarning,
      openBoardSharePanel, closeBoardSharePanel, requestBoardShareLink,
      onBoardShareCopied, onBoardShareCopyFailed,
    } = useBoardSharePanel({ boardSessionReady, boardCanvasRef, desktopRuntime, trackEvent })
    const { liveState, liveAvailable, startLive, stopLive, resumeLive, notifyLiveDocumentChanged, setLiveAllowDrawing, sendLiveLaserPoint } =
      useLiveSession({ boardCanvasRef, desktopRuntime })
    const liveActive = computed(() => isLiveActive(liveState.value.status))
    const showShareStampModal = ref(false)
    const shareStampUrl = ref('')
    const formulaPosition = ref({ x: 0, y: 0 })
    const editingLatex = ref('')
    const editingElement = ref(null)
    // Matrix cell whose formula the modal edits ({ id, row, col }), or null.
    const editingMatrixCell = ref(null)
    const zoomLevel = ref(1)
    // Web follows the Fullscreen API; desktop follows the native Tauri window.
    const isFullscreen = ref(false)
    const fullscreenSupported = ref(desktopRuntime || detectFullscreenSupport())
    const boardError = ref(null)
    const saveConflict = ref(false)
    const recoveringConflict = ref(false)
    const onPersistenceStatus = (status) => {
      saveConflict.value = ['board_conflict', 'board_not_found', 'board_archived'].includes(status?.errorCode)
    }
    const recoverConflict = async () => {
      if (recoveringConflict.value) return
      recoveringConflict.value = true
      try {
        await boardCanvasRef.value.recoverConflictedBoardAsCopy()
        boardError.value = null
      } catch (error) {
        boardError.value = error?.message || 'Could not save a recovery copy.'
      } finally {
        recoveringConflict.value = false
      }
    }
    const {
      boardList, archivedList, trashList, boardLibraryBusy, boardLibraryLoading, boardLibraryError,
      openBoardLibrary, onBoardLibraryAction, onActiveBoardChanged, onBoardLibraryBrowse,
      onSidebarClosed, onSidebarModeChanged,
    } = useBoardLibrary({
      isReady: boardSessionReady,
      getWorkspace: () => boardCanvasRef.value?.getBoardLibrary(),
      // Resolved only on interaction, after useLibrarySidebar initializes below.
      getSidebar: () => librarySidebar,
      resetSelectedTool: () => { selectedTool.value = 'select' },
      trackEvent,
    })
    const {
      syncAvailable, showCloudPanel, syncStatus, syncEnabled, accessHash, syncSetupBusy, syncSetupError,
      storageOverview, storageBusy, storageError, siteConfigured,
      openCloudPanel, closeCloudPanel, enableSync, disableSync, syncNow, loadStorage, deleteCloudBoard, deleteShareLink,
    } = useBoardSync({ boardSessionReady, boardCanvasRef, desktopRuntime, onBoardsChanged: () => onActiveBoardChanged() })
    const cloudTriggerLabel = computed(() => {
      if (!syncEnabled.value) return 'Cloud sync (off)'
      if (syncStatus.value.state === 'error') return 'Cloud sync paused: ' + (syncStatus.value.error || 'open for details')
      return syncStatus.value.state === 'syncing' ? 'Cloud sync: syncing' : 'Cloud sync: on'
    })
    const librarySidebar = useLibrarySidebar({
      isBusy: () => boardLibraryBusy.value,
      onClosed: onSidebarClosed,
      onModeChanged: onSidebarModeChanged,
    })
    const {
      mode: librarySidebarMode,
      width: librarySidebarWidth,
      minWidth: librarySidebarMinWidth,
      maxWidth: librarySidebarMaxWidth,
      resizable: librarySidebarResizable,
      canPin: canPinLibrarySidebar,
      isOpen: isLibrarySidebarOpen,
      triggerRef: boardLibraryTriggerRef,
      setWidth: setLibrarySidebarWidth,
      close: closeLibrarySidebar,
      restoreFocus: restoreLibrarySidebarFocus,
      togglePin: toggleLibrarySidebarPin,
    } = librarySidebar
    let fullscreenInitialized = false
    let previousFullscreen = false
    let disconnectDesktopWindow = null
    // Fork-only desktop wiring (src/platform/desktopFork.js).
    const disconnectDesktopFork = []
    let disconnectDesktopBoardBridge = null
    let componentUnmounted = false

    const setFullscreenState = (next) => {
      isFullscreen.value = next
      if (fullscreenInitialized && next !== previousFullscreen) {
        trackEvent(next ? ANALYTICS_EVENTS.FULLSCREEN_ENTERED : ANALYTICS_EVENTS.FULLSCREEN_EXITED)
      }
      previousFullscreen = next
      fullscreenInitialized = true
      // Preserve canvas zoom and pan when either fullscreen mechanism resizes.
      nextTick(() => {
        boardCanvasRef.value?.updateCanvasSize?.()
      })
    }
    const syncWebFullscreenState = () => {
      setFullscreenState(Boolean(document.fullscreenElement))
    }

    const toggleFullscreen = async () => {
      if (!fullscreenSupported.value) return
      try {
        if (desktopRuntime) {
          setFullscreenState(await toggleDesktopFullscreen())
        } else if (!document.fullscreenElement) {
          const root = fullscreenRootRef.value
          if (!root?.requestFullscreen) return
          await root.requestFullscreen()
        } else {
          await document.exitFullscreen()
        }
      } catch (err) {
        console.warn('Fullscreen request failed:', err)
        if (!desktopRuntime) syncWebFullscreenState()
      }
    }

    const waitForBoardReady = () => new Promise((resolve) => {
      const start = performance.now()
      const tick = () => {
        if (boardCanvasRef.value?.isCanvasReady()) {
          resolve(true)
          return
        }
        if (performance.now() - start > 5000) {
          resolve(false)
          return
        }
        requestAnimationFrame(tick)
      }
      nextTick(tick)
    })

    const trackStampShareFailure = (stage) => {
      trackEvent(ANALYTICS_EVENTS.STAMP_SHARE_FAILED, { stage })
    }

    const { bootstrapStampFromUrl, bootstrapSharedBoardFromUrl } = useBoardLinkBootstrap({
      boardCanvasRef,
      boardError,
      selectedTool,
      desktopRuntime,
      waitForBoardReady,
      trackEvent,
      initializeAnalytics,
    })

    const bootstrapLocalBoard = async () => {
      const ready = await waitForBoardReady()
      if (!ready || !boardCanvasRef.value) throw new Error('Board is not ready for local storage.')
      const result = await boardCanvasRef.value.bootstrapPersistence()
      if (result?.restoreFailure) {
        boardError.value = result.restoreFailure.recoverable
          ? 'MathBoard could not restore your previous board. A new local board was opened, and the previous board was kept for recovery.'
          : 'MathBoard could not find your previous local board. A new board was opened.'
      }
    }

    onMounted(async () => {
      fullscreenSupported.value = desktopRuntime || detectFullscreenSupport()
      if (desktopRuntime) {
        try {
          const disconnect = await connectDesktopWindow({
            onUndo: () => {
              if (boardSessionReady.value && librarySidebarMode.value !== 'overlay'
                && !document.activeElement?.closest?.('.library-sidebar-panel')
                && !shouldIgnoreGlobalShortcut({ target: document.activeElement })) onUndo()
            },
            onRedo: () => {
              if (boardSessionReady.value && librarySidebarMode.value !== 'overlay'
                && !document.activeElement?.closest?.('.library-sidebar-panel')
                && !shouldIgnoreGlobalShortcut({ target: document.activeElement })) onRedo()
            },
            onFullscreenChange: setFullscreenState,
          })
          if (componentUnmounted) disconnect()
          else disconnectDesktopWindow = disconnect
        } catch (error) {
          console.warn('Desktop window integration failed:', error)
        }
        // Fork: save and sync before the app closes, and open .mathboard files
        // double-clicked in the file manager.
        const whenBoardReady = () => boardSessionReady.value ? Promise.resolve() : new Promise((resolve) => {
          const stop = watch(boardSessionReady, (ready) => { if (ready) { stop(); resolve() } })
        })
        try {
          disconnectDesktopFork.push(await connectDesktopFlush(() => boardCanvasRef.value?.flushForDesktopExit()))
          disconnectDesktopFork.push(await connectDesktopOpenFiles(async (file) => {
            await whenBoardReady()
            await onBoardLibraryAction({ action: 'import', files: [file] })
            if (boardLibraryError.value) await openBoardLibrary()
          }))
          if (componentUnmounted) disconnectDesktopFork.splice(0).forEach((disconnect) => disconnect())
        } catch (error) {
          console.warn('Desktop app integration failed:', error)
        }
      } else {
        document.addEventListener('fullscreenchange', syncWebFullscreenState)
        syncWebFullscreenState()
      }
      try {
        const hasBoardShare = new URLSearchParams(window.location.hash.slice(1)).has('b')
        if (hasBoardShare) {
          if (!await bootstrapSharedBoardFromUrl()) await bootstrapLocalBoard()
        } else {
          const stampLoaded = await bootstrapStampFromUrl()
          if (stampLoaded) {
            // Stamp URL starts a new session: keep canvas, mint a new local board id.
            const ready = await waitForBoardReady()
            if (!ready || !boardCanvasRef.value) throw new Error('Board is not ready for Stamp adoption.')
            await boardCanvasRef.value.bootstrapPersistence({ adoptCurrent: true })
          } else {
            await bootstrapLocalBoard()
          }
        }
      } catch (error) {
        console.error('Board session bootstrap failed', error)
        boardError.value = 'Local board storage is unavailable. Your changes may not be saved.'
      } finally {
        boardSessionReady.value = true
      }
      resumeLive()
      if (desktopRuntime && !componentUnmounted) {
        await nextTick()
        try {
          const { connectDesktopBoardBridge } = await import('./platform/desktopBoardBridge.js')
          const disconnect = await connectDesktopBoardBridge(() => boardCanvasRef.value, { trackEvent })
          if (componentUnmounted) disconnect()
          else disconnectDesktopBoardBridge = disconnect
        } catch (error) {
          console.warn('Desktop board bridge unavailable:', error)
        }
      }
    })

    onBeforeUnmount(() => {
      componentUnmounted = true
      if (desktopRuntime) {
        disconnectDesktopWindow?.()
        disconnectDesktopBoardBridge?.()
        disconnectDesktopFork.splice(0).forEach((disconnect) => disconnect())
      } else document.removeEventListener('fullscreenchange', syncWebFullscreenState)
    })

    const onToolSelected = (tool) => {
      // Explicit tool choices made during a hold win over the temporary override.
      spacePan.cancel()
      selectedTool.value = tool
      if (tool === 'font') {
        trackEvent(ANALYTICS_EVENTS.TEXT_TOOL_SELECTED)
      }
      if (tool === 'formula') {
        trackEvent(ANALYTICS_EVENTS.FORMULA_TOOL_SELECTED)
      }
      if (tool === 'graph') {
        trackEvent(ANALYTICS_EVENTS.PLOT_TOOL_SELECTED)
      }
      if (tool === 'texify') {
        trackEvent(ANALYTICS_EVENTS.TEXIFY_TOOL_SELECTED)
      }
    }

    const onShapeSelected = (shape) => {
      selectedShape.value = shape
    }

    const onCycleTheme = () => {
      const nextBoard = cycleBoardTheme(boardTheme.value)
      boardTheme.value = nextBoard
      uiTheme.value = uiThemeForBoardTheme(nextBoard)
      saveBoardTheme(nextBoard)
      saveUiTheme(uiTheme.value)
      trackEvent(ANALYTICS_EVENTS.THEME_CHANGED, { theme: nextBoard })
    }

    const closeShareStampModal = () => {
      showShareStampModal.value = false
      shareStampUrl.value = ''
    }

    const onStampShareCopied = () => {
      trackEvent(ANALYTICS_EVENTS.STAMP_SHARE_COPIED)
    }

    const onStampShareCopyFailed = () => {
      trackStampShareFailure(ANALYTICS_STAMP_SHARE_FAILURE_STAGES.COPY)
    }

    const openShareStampLink = () => {
      boardError.value = null
      if (!boardCanvasRef.value) {
        trackStampShareFailure(ANALYTICS_STAMP_SHARE_FAILURE_STAGES.EXPORT_SELECTION)
        return
      }
      let payload
      try {
        payload = boardCanvasRef.value.exportSelectionToStamp()
      } catch (error) {
        // No selection is a silent no-op; other failures surface in English.
        if (/Nothing is selected/i.test(error?.message || '')) return
        trackStampShareFailure(ANALYTICS_STAMP_SHARE_FAILURE_STAGES.EXPORT_SELECTION)
        boardError.value = error?.message || 'Could not create a share link.'
        return
      }
      try {
        shareStampUrl.value = buildStampShareUrl(payload, undefined, { desktop: desktopRuntime })
        showShareStampModal.value = true
        trackEvent(ANALYTICS_EVENTS.STAMP_SHARE_CREATED)
      } catch (error) {
        trackStampShareFailure(ANALYTICS_STAMP_SHARE_FAILURE_STAGES.BUILD_URL)
        boardError.value = error?.message || 'Could not create a share link.'
      }
    }

    const onKeyDown = (event) => {
      if (!boardSessionReady.value) return
      if (showPlotModal.value) return
      if (!showFormulaModal.value && handleTexifyKeyDown(event)) return
      if (isEscapeShortcut(event)) {
        // The browser uses Escape to leave fullscreen. Do not cancel that.
        if (document.fullscreenElement) return
        if (showFormulaModal.value) {
          onFormulaModalClose(ANALYTICS_FORMULA_CLOSE_REASONS.ESCAPE)
          event.preventDefault()
          return
        }
        if (showBoardSharePanel.value) { closeBoardSharePanel(); return }
        if (stampModal.value) {
          closeStampModal()
          event.preventDefault()
          return
        }
        if (showShareStampModal.value) {
          closeShareStampModal()
          event.preventDefault()
          return
        }
        if (librarySidebarMode.value === 'overlay'
          || (librarySidebarMode.value === 'pinned' && event.target?.closest?.('.library-sidebar-panel'))) {
          closeLibrarySidebar('escape')
          event.preventDefault()
          return
        }
        if (boardCanvasRef.value?.isTextEditing()) {
          boardCanvasRef.value.exitTextEditing()
          event.preventDefault()
          return
        }
        if (shouldIgnoreGlobalShortcut(event)) return
        if (selectedTool.value === 'graph' || selectedTool.value === 'matrix') {
          selectedTool.value = 'select'
          event.preventDefault()
          return
        }
        boardCanvasRef.value?.cancelTransientAction()
        event.preventDefault()
        return
      }

      if (
        showFormulaModal.value
        || showShareStampModal.value
        || stampModal.value
        || showBoardSharePanel.value
        || librarySidebarMode.value === 'overlay'
        || (librarySidebarMode.value === 'pinned' && event.target?.closest?.('.library-sidebar-panel'))
        || shouldIgnoreGlobalShortcut(event)
        || boardCanvasRef.value?.isTextEditing()
      ) return

      if (isSpacePanKey(event)) {
        // Repeated keydown events are idempotent and must not scroll the page.
        event.preventDefault()
        spacePan.press()
        return
      }

      const customStamp = customStampLibrary.items.find((entry) => matchesShortcut(event, entry.shortcut))
      if (customStamp) {
        event.preventDefault()
        insertCustomStampByShortcut(customStamp)
        return
      }
      if (isLaserShortcut(event)) {
        event.preventDefault()
        onToolSelected('laser')
        return
      }
      const toolId = isPlainToolKey(event)
      if (toolId) {
        event.preventDefault()
        onToolSelected(toolId)
        return
      }
      const shapeId = isPlainShapeKey(event)
      if (shapeId) {
        event.preventDefault()
        onToolSelected('shapes')
        onShapeSelected(shapeId)
        return
      }
      const colorPreset = isPlainColorDigit(event)
      if (colorPreset) {
        event.preventDefault()
        onColorSelected(colorPreset.value)
        return
      }
      if (isZoomInShortcut(event)) {
        event.preventDefault()
        onZoomIn()
        return
      }
      if (isZoomOutShortcut(event)) {
        event.preventDefault()
        onZoomOut()
        return
      }
      if (isZoomResetShortcut(event)) {
        event.preventDefault()
        onResetZoom()
        return
      }
      if (isDuplicateShortcut(event)) {
        event.preventDefault()
        boardCanvasRef.value?.duplicateSelection()
        return
      }
      if (isSelectAllShortcut(event)) {
        event.preventDefault()
        boardCanvasRef.value?.selectAll()
        return
      }
      if (isDeleteShortcut(event)) {
        event.preventDefault()
        boardCanvasRef.value?.deleteSelection()
        return
      }
      if (isGroupShortcut(event)) {
        event.preventDefault()
        boardCanvasRef.value?.groupSelection()
        return
      }
      if (isUngroupShortcut(event)) {
        event.preventDefault()
        boardCanvasRef.value?.ungroupSelection()
        return
      }
      if (isShareStampLinkShortcut(event)) {
        event.preventDefault()
        openShareStampLink()
        return
      }
      if (isUndoShortcut(event)) {
        event.preventDefault()
        onUndo()
        return
      }
      if (isRedoShortcut(event)) {
        event.preventDefault()
        onRedo()
      }
    }

    const onKeyUp = (event) => {
      // Release even when focus/modifiers changed while Space was held.
      if ((event.code === 'Space' || event.key === ' ') && spacePan.release()) {
        event.preventDefault()
      }
    }
    const onWindowBlur = () => spacePan.release()
    onMounted(() => {
      window.addEventListener('keydown', onKeyDown)
      window.addEventListener('keyup', onKeyUp)
      window.addEventListener('blur', onWindowBlur)
    })
    onUnmounted(() => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onWindowBlur)
      spacePan.release()
    })

    const onUndo = () => {
      boardCanvasRef.value?.undo()
    }

    const onRedo = () => {
      boardCanvasRef.value?.redo()
    }

    // Custom stamps (issue #33): save a selection, manage the library, shortcuts.
    const stampModal = ref(null) // null | 'save' | 'manage'
    const stampSaveError = ref('')
    let pendingStampEncoded = null
    const closeStampModal = () => {
      stampModal.value = null
      stampSaveError.value = ''
      pendingStampEncoded = null
    }
    const openSaveStamp = () => {
      try {
        pendingStampEncoded = boardCanvasRef.value.exportSelectionToStamp()
      } catch (error) {
        boardError.value = error?.code ? stampErrorMessage(error.code) : (error?.message || 'Could not save this selection as a stamp.')
        return
      }
      stampSaveError.value = ''
      stampModal.value = 'save'
    }
    const openStampSettings = () => {
      customStampLibrary.reload()
      stampSaveError.value = ''
      stampModal.value = 'manage'
    }
    const saveCustomStamp = (name) => {
      if (!pendingStampEncoded) return
      try {
        customStampLibrary.add(name, pendingStampEncoded)
      } catch (error) {
        stampSaveError.value = error?.code ? stampErrorMessage(error.code) : (error?.message || 'Could not save the stamp.')
        return
      }
      closeStampModal()
    }
    const insertCustomStampByShortcut = async (stamp) => {
      const result = await boardCanvasRef.value?.insertCustomStamp(stamp.id)
      if (result && !result.ok) boardError.value = result.message || 'Could not insert stamp.'
    }
    // A deleted custom stamp cannot stay the Stamps tool's choice.
    watch(() => customStampLibrary.items.map((entry) => entry.id), (ids) => {
      if (isCustomStampId(selectedKit.value) && !ids.includes(selectedKit.value)) {
        selectedKit.value = listKits()[0]?.id ?? null
      }
    })
    const onStampStorage = (event) => {
      if (event.key === null || event.key === 'mathboard.customStamps.v1') customStampLibrary.reload()
    }
    onMounted(() => window.addEventListener('storage', onStampStorage))
    onUnmounted(() => window.removeEventListener('storage', onStampStorage))

    const onKitSelected = (kitId) => {
      selectedKit.value = kitId
      boardError.value = null
    }

    // Like the Matrix tool: after placing, the new stamp is selected with the Select tool.
    const onStampPlaced = (result) => {
      if (!result?.ok) {
        boardError.value = result?.message || 'Could not insert stamp.'
        return
      }
      boardError.value = null
      selectedTool.value = 'select'
    }

    // Pictures and PDF pages: paste (Ctrl/Cmd+V), drop, or the toolbar's file picker.
    const pictureInputRef = ref(null)
    const pictureDropActive = ref(false)
    const canImportPicture = () => boardSessionReady.value && !showFormulaModal.value && !showShareStampModal.value && !stampModal.value
      && !showBoardSharePanel.value && !showCloudPanel.value && !showPlotModal.value
      && librarySidebarMode.value !== 'overlay'
    const { pictureBusy, pdfPicker, importFiles, insertPdfPage, cancelPdfPicker } = usePictureImport({
      boardCanvasRef, boardError, selectedTool, canImport: canImportPicture,
    })
    const openPicturePicker = () => {
      if (!canImportPicture()) return
      const input = pictureInputRef.value
      if (!input) return
      input.value = ''
      input.click()
    }
    const onPicturePicked = (event) => {
      const files = Array.from(event.target?.files || [])
      if (event.target) event.target.value = ''
      importFiles(files)
    }
    const onPicturePaste = (event) => {
      if (shouldIgnoreGlobalShortcut(event) || !canImportPicture()) return
      const files = filesFromDataTransfer(event.clipboardData)
      if (!files.length) return
      event.preventDefault()
      importFiles(files)
    }
    let dragDepth = 0
    // A file dropped anywhere must never replace the app with the file itself.
    const onPictureDragEnter = (event) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return
      event.preventDefault()
      dragDepth += 1
      pictureDropActive.value = canImportPicture()
    }
    // The Boards panel takes board files dropped on it (and stops the drop there).
    const overBoardLibrary = (event) => Boolean(event.target?.closest?.('#library-sidebar-panel'))
    const onPictureDragOver = (event) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return
      event.preventDefault()
      if (overBoardLibrary(event)) {
        pictureDropActive.value = false
        return
      }
      const allowed = canImportPicture()
      pictureDropActive.value = allowed
      if (event.dataTransfer) event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
    }
    const onPictureDragLeave = (event) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return
      dragDepth = Math.max(0, dragDepth - 1)
      if (!dragDepth) pictureDropActive.value = false
    }
    const onPictureDrop = (event) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return
      event.preventDefault()
      dragDepth = 0
      pictureDropActive.value = false
      if (overBoardLibrary(event)) return
      if (canImportPicture()) importFiles(filesFromDataTransfer(event.dataTransfer))
    }
    onMounted(() => {
      window.addEventListener('paste', onPicturePaste)
      window.addEventListener('dragenter', onPictureDragEnter)
      window.addEventListener('dragover', onPictureDragOver)
      window.addEventListener('dragleave', onPictureDragLeave)
      window.addEventListener('drop', onPictureDrop)
    })
    onUnmounted(() => {
      window.removeEventListener('paste', onPicturePaste)
      window.removeEventListener('dragenter', onPictureDragEnter)
      window.removeEventListener('dragover', onPictureDragOver)
      window.removeEventListener('dragleave', onPictureDragLeave)
      window.removeEventListener('drop', onPictureDrop)
      cancelPdfPicker()
    })

    const onRequestFormula = (position) => {
      editingMatrixCell.value = null
      formulaPosition.value = position
      editingLatex.value = ''
      editingElement.value = null
      formulaModalMode.value = ANALYTICS_FORMULA_MODES.CREATE
      showFormulaModal.value = true
      trackEvent(ANALYTICS_EVENTS.FORMULA_MODAL_OPENED, {
        mode: ANALYTICS_FORMULA_MODES.CREATE,
      })
    }

    const onEditMatrixCellFormula = ({ latex, cell }) => {
      editingMatrixCell.value = cell
      editingLatex.value = latex
      editingElement.value = null
      formulaModalMode.value = ANALYTICS_FORMULA_MODES.EDIT
      showFormulaModal.value = true
      trackEvent(ANALYTICS_EVENTS.FORMULA_MODAL_OPENED, {
        mode: ANALYTICS_FORMULA_MODES.EDIT,
      })
    }

    const onEditFormula = ({ latex, position, fabricObject }) => {
      editingMatrixCell.value = null
      formulaPosition.value = position
      editingLatex.value = latex
      // markRaw: a reactive proxy breaks Fabric identity checks in replaceFormula.
      editingElement.value = fabricObject ? markRaw(fabricObject) : null
      formulaModalMode.value = ANALYTICS_FORMULA_MODES.EDIT
      showFormulaModal.value = true
      trackEvent(ANALYTICS_EVENTS.FORMULA_MODAL_OPENED, {
        mode: ANALYTICS_FORMULA_MODES.EDIT,
      })
    }

    const onEditTexify = () => {
      const latex = editTexify()
      if (latex === null) return
      editingLatex.value = latex
      editingElement.value = null
      formulaModalMode.value = ANALYTICS_FORMULA_MODES.CREATE
      showFormulaModal.value = true
      trackEvent(ANALYTICS_EVENTS.FORMULA_MODAL_OPENED, { mode: ANALYTICS_FORMULA_MODES.CREATE })
    }

    const onFormulaModalClose = (reason) => {
      const allowed = Object.values(ANALYTICS_FORMULA_CLOSE_REASONS)
      const closeReason = allowed.includes(reason)
        ? reason
        : ANALYTICS_FORMULA_CLOSE_REASONS.CANCEL_BUTTON
      trackEvent(ANALYTICS_EVENTS.FORMULA_MODAL_CANCELLED, {
        mode: formulaModalMode.value,
        reason: closeReason,
      })
      showFormulaModal.value = false
      editingMatrixCell.value = null
      resumeTexifyReview()
    }

    const onFormulaAssistUsed = ({ source, group } = {}) => {
      const allowedSources = Object.values(ANALYTICS_FORMULA_ASSIST_SOURCES)
      if (!allowedSources.includes(source)) return

      const metadata = {
        mode: formulaModalMode.value,
        source,
      }

      if (source === ANALYTICS_FORMULA_ASSIST_SOURCES.PALETTE) {
        const allowedGroups = Object.values(ANALYTICS_FORMULA_PALETTE_GROUPS)
        if (!allowedGroups.includes(group)) return
        metadata.group = group
      }

      trackEvent(ANALYTICS_EVENTS.FORMULA_ASSIST_USED, metadata)
    }

    const onTextEditingCompleted = () => {
      // Auto-switch to select tool after text editing
      selectedTool.value = 'select'
    }

    const onShapeDrawingCompleted = () => {
      // Fork build: Shapes stays active so several shapes can be drawn in a row.
    }

    const onMatrixInsertCompleted = () => {
      // A new matrix opens its first cell, which the Select tool edits.
      selectedTool.value = 'select'
    }

    const onZoomIn = () => {
      boardCanvasRef.value?.zoomIn()
      updateZoomLevel()
    }

    const onZoomOut = () => {
      boardCanvasRef.value?.zoomOut()
      updateZoomLevel()
    }

    const onResetZoom = () => {
      boardCanvasRef.value?.resetZoom()
      zoomLevel.value = 1
    }

    const updateZoomLevel = () => {
      if (boardCanvasRef.value) {
        zoomLevel.value = boardCanvasRef.value.getZoom()
      }
    }

    const onInsertFormula = (formulaData) => {
      const mode = formulaModalMode.value
      trackEvent(ANALYTICS_EVENTS.FORMULA_SUBMITTED, { mode })

      if (isEditingTexify()) {
        // Texify Edit: the edited LaTeX replaces the selected strokes in one gesture.
        acceptLatex(formulaData.latex)
        showFormulaModal.value = false
        editingLatex.value = ''
        return
      }
      if (editingMatrixCell.value) {
        // The formula becomes the cell's content; the matrix stays one object.
        boardCanvasRef.value?.setMatrixCellLatex(editingMatrixCell.value, formulaData.latex)
        editingMatrixCell.value = null
        showFormulaModal.value = false
        editingLatex.value = ''
        return
      }
      if (editingElement.value) {
        // One gesture: replace the formula on the command log; do not remove first.
        // Removing here would drop the existing formula if the new render failed.
        const formulaId = getMathBoardObjectId(editingElement.value)
        boardCanvasRef.value?.replaceFormula(editingElement.value, formulaData)
          .then((replaced) => { if (replaced && formulaId) noteFormulaEdited(formulaId, formulaData.latex) })
        editingElement.value = null
      } else if (boardCanvasRef.value && boardCanvasRef.value.addFormulaToCanvas) {
        // Add new formula
        boardCanvasRef.value.addFormulaToCanvas(formulaData, formulaPosition.value);
      } else {
        console.error('boardCanvasRef or addFormulaToCanvas not available');
      }
      
      showFormulaModal.value = false
      editingLatex.value = ''
      
      // Auto-switch to select tool after formula insertion
      selectedTool.value = 'select'
    }

    const onActiveBoardChangedLive = (board) => {
      onActiveBoardChanged(board)
      notifyLiveDocumentChanged()
    }

    return {
      pictureInputRef, pictureDropActive, pictureBusy, pdfPicker, openPicturePicker, onPicturePicked, insertPdfPage, cancelPdfPicker,
      liveState, liveAvailable, liveActive, startLive, stopLive, notifyLiveDocumentChanged, onActiveBoardChangedLive, setLiveAllowDrawing, sendLiveLaserPoint,
      texifyReview, texifySettings, texifyCorrections,
      onTexifyRegion, onTexifyEmpty, acceptTexify, retryTexify, cancelTexify, onEditTexify,
      desktopRuntime,
      boardSessionReady,
      selectedTool,
      selectedShape,
      selectedKit,
      stampModal,
      stampSaveError,
      closeStampModal,
      openSaveStamp,
      openStampSettings,
      saveCustomStamp,
      boardCanvasRef,
      fullscreenRootRef,
      showPlotModal, editingPlotSpec, plotBusy, plotError, onOpenPlot, onEditPlot, onSubmitPlot, closePlotModal,
      showFormulaModal,
      formulaModalMode,
      showShareStampModal,
      showBoardSharePanel,
      boardShareBusy,
      boardShareUrl,
      boardShareError, boardShareWarning,
      openBoardSharePanel,
      closeBoardSharePanel,
      requestBoardShareLink,
      onBoardShareCopied,
      onBoardShareCopyFailed,
      shareStampUrl,
      closeShareStampModal,
      onStampShareCopied,
      onStampShareCopyFailed,
      editingLatex,
      zoomLevel,
      isFullscreen,
      fullscreenSupported,
      toggleFullscreen,
      onToolSelected,
      onShapeSelected,
      onUndo,
      onRedo,
      onKitSelected,
      onStampPlaced,
      boardError,
      saveConflict,
      recoveringConflict,
      onPersistenceStatus,
      syncAvailable, showCloudPanel, syncStatus, syncEnabled, accessHash, syncSetupBusy, syncSetupError,
      storageOverview, storageBusy, storageError, siteConfigured, cloudTriggerLabel,
      openCloudPanel, closeCloudPanel, enableSync, disableSync, syncNow, loadStorage, deleteCloudBoard, deleteShareLink,
      recoverConflict,
      isLibrarySidebarOpen,
      librarySidebarMode,
      canPinLibrarySidebar,
      librarySidebarWidth,
      librarySidebarMinWidth,
      librarySidebarMaxWidth,
      librarySidebarResizable,
      setLibrarySidebarWidth,
      toggleLibrarySidebarPin,
      onBoardLibraryBrowse,
      onActiveBoardChanged,
      boardLibraryTriggerRef,
      boardList,
      archivedList,
      trashList,
      boardLibraryBusy,
      boardLibraryLoading,
      boardLibraryError,
      openBoardLibrary,
      closeLibrarySidebar,
      restoreLibrarySidebarFocus,
      onBoardLibraryAction,
      onRequestFormula,
      onEditFormula,
      onEditMatrixCellFormula,
      onInsertFormula,
      onFormulaModalClose,
      onFormulaAssistUsed,
      onTextEditingCompleted,
      onShapeDrawingCompleted,
      onMatrixInsertCompleted,
      onZoomIn,
      onZoomOut,
      onResetZoom,
      updateZoomLevel,
      uiTheme,
      boardTheme,
      selectedColor,
      lineStyle,
      eraserWidth,
      onEraserWidthSelected,
      onLineStyleSelected,
      displayColor,
      boardThemeConfig,
      mainInkIsLight,
      onColorSelected,
      onSelectionColor,
      onCycleTheme,
    }
  }
}
</script>

<style>
body {
  margin: 0px;
  overflow: hidden;
}
#app {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-align: center;
  color: var(--text-primary);

}

/* Fullscreen shell: fill the fullscreen element; do not introduce scrollbars. */
#app:fullscreen,
#app[data-fullscreen="true"] {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--surface-muted);
}

#app[data-fullscreen="true"] .secondary-chrome,
#app:fullscreen .secondary-chrome {
  display: none !important;
}

/* One full-width row keeps the logo left and Share / Boards right. */
.board-topbar {
  position: fixed;
  top: 12px;
  left: max(12px, env(safe-area-inset-left));
  right: max(16px, env(safe-area-inset-right));
  z-index: 1100;
  display: flex;
  align-items: center;
  gap: 8px;
}
/* The row spans the full width; only its controls take the pointer, so
   selections and pen strokes can start anywhere along the top of the board. */
.board-topbar { pointer-events: none; }
.board-topbar > * { pointer-events: auto; }
.board-share-trigger {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: var(--surface-secondary);
  color: var(--text-primary);
  box-shadow: var(--panel-shadow);
  cursor: pointer;
}
.board-share-trigger:disabled { opacity: .6; cursor: default; }
.board-cloud-trigger { position: relative; }
.board-cloud-dot { position: absolute; right: 5px; bottom: 5px; width: 8px; height: 8px; border-radius: 50%;
  border: 1.5px solid var(--surface-secondary); background: var(--text-muted); }
.board-cloud-dot.is-idle { background: #2e9d57; }
.board-cloud-dot.is-syncing { background: #d9a21b; }
.board-cloud-dot.is-error { background: var(--danger); }
.board-live-pill {
  flex: 0 0 auto;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: #c62828;
  color: #fff;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  box-shadow: var(--panel-shadow);
  cursor: pointer;
}
.board-share-trigger:focus-visible { outline: 2px solid var(--selected-bg); outline-offset: 2px; }

.board-library-trigger {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  width: auto;
  min-height: 44px;
  padding: 9px 14px;
  border: 0;
  border-radius: 8px;
  background: var(--surface-secondary);
  color: var(--text-primary);
  box-shadow: var(--panel-shadow);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.board-library-trigger:hover:not(:disabled) { box-shadow: var(--panel-shadow), inset 0 0 0 1px var(--border-color); }
.board-library-trigger:focus-visible { outline: 2px solid var(--selected-bg); outline-offset: 2px; }
.board-library-trigger-icon { flex: none; }
.board-library-trigger-label { white-space: nowrap; }
.board-library-trigger:disabled { opacity: .6; cursor: default; }

/* Docked mode reserves the user's sidebar width; Fabric keeps scene coordinates. */
#app.library-sidebar-pinned #boardcontainer { right: var(--library-sidebar-width); }
#app.library-sidebar-pinned .support-panel { right: calc(var(--library-sidebar-width) + 12px); }
#app.library-sidebar-pinned .copyright { display: none; }
/* Editing dialogs must remain above an open pinned sidebar. */
#app.foreground-dialog-open .library-sidebar-layer.is-pinned { z-index: 500; }

.copyright {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  color: var(--text-muted);
  font-size: 12px;
  z-index: 1000;
  white-space: nowrap;
}

@media (max-width: 1100px) {
  .copyright { display: none; }
}

/* Hidden file input behind the toolbar's Picture button. */
.picture-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.picture-busy {
  position: absolute;
  z-index: 1200;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--surface-secondary);
  color: var(--text-primary);
  box-shadow: var(--panel-shadow);
  font-size: 14px;
}

.picture-drop-zone {
  position: fixed;
  inset: 12px;
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 3px dashed #4a90e2;
  border-radius: 16px;
  background: rgba(74, 144, 226, 0.12);
  pointer-events: none;
}

.picture-drop-zone span {
  padding: 12px 18px;
  border-radius: 8px;
  background: var(--surface-secondary);
  color: var(--text-primary);
  box-shadow: var(--panel-shadow);
  font-size: 16px;
}

.stamp-error {
  position: absolute;
  z-index: 1200;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(520px, calc(100vw - 24px));
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--surface-secondary);
  color: var(--text-primary);
  box-shadow: var(--panel-shadow);
  font-size: 14px;
  text-align: left;
}

.stamp-error button {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  padding: 0 2px;
}

.stamp-error .save-copy-button {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 6px 10px;
  background: var(--surface-primary);
  color: var(--text-primary);
  font: inherit;
  white-space: nowrap;
}

.stamp-error .save-copy-button:disabled {
  opacity: 0.6;
  cursor: wait;
}

@media (max-width: 768px) {
  .copyright {
    position: absolute;
    bottom: 3px;
    left: 50%;
    transform: translateX(-50%);
  }
}

@media (max-width: 600px) {
  .board-topbar {
    top: max(12px, env(safe-area-inset-top));
    right: max(12px, env(safe-area-inset-right));
  }
  .board-library-trigger {
    flex: 0 0 44px;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
  }
  .board-library-trigger-label { display: none; }
  .copyright { display: none; }
}

.board-session-loading {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--surface-primary);
}
</style>

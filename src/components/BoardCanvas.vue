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
  <div id="boardcontainer" ref="boardRoot">
    <canvas :id="id"></canvas>
    <div ref="selectionOverlay" class="selection-overlay">
      <SelectionActionsPanel
        :visible="selectionPanel.visible"
        :x="selectionPanel.x"
        :y="selectionPanel.y"
        :placement="selectionPanel.placement"
        :selection-type="selectionPanel.selectionType"
        :selection-count="selectionPanel.selectionCount"
        :actions="selectionPanel.actions"
        :matrix="selectionPanel.matrix"
        @action="onSelectionAction"
      />
      <div
        v-if="texifyOverlay"
        class="texify-region"
        :class="{ 'texify-region--busy': texifyOverlay.busy }"
        :style="{ left: texifyOverlay.left + 'px', top: texifyOverlay.top + 'px', width: texifyOverlay.width + 'px', height: texifyOverlay.height + 'px' }"
        aria-hidden="true"
      ></div>
      <MatrixCellEditor
        v-if="matrixCellEditor.visible"
        ref="matrixCellEditor"
        :editor="matrixCellEditor"
        @update:value="matrixCellEditor.value = $event"
        @keydown="onMatrixCellKeydown"
        @blur="onMatrixCellBlur"
      />
    </div>
  </div>
</template>

<script>
/*
 * BoardCanvas: the drawing surface. It creates the Fabric canvas, wires
 * pointer and keyboard events to the tools, and hands the real work to
 * services (see docs/architecture.md):
 *   BoardCommitter (every change = one undo step), BoardSelectionEditor,
 *   BoardInsertionEditor, BoardInkService, BoardViewportController,
 *   BoardSelectionPanelController, BoardSessionService, BoardCommandApi.
 * Other modules may only use the members listed in `expose:` below.
 */
import { workspaceSafeArea } from "../board/layout/workspaceSafeArea.js";
import { TexifyRegionController } from "../board/interactions/TexifyRegionController.js";
import { markRaw, nextTick, toRaw } from "vue";
import { plotSemanticProps } from '../plots/plotSpec.js';
import { installBoardRendering } from '../board/presentation/boardRendering.js';
import { Canvas, ActiveSelection } from "fabric";
import { BoardInkService } from '../board/presentation/BoardInkService.js';
import { BoardViewportController } from "../board/viewport/BoardViewportController.js";
import { TiledBoardRenderer, createTileWorker, tileWorkerDisabledByUser, tilesDisabledByUser } from "../board/viewport/tiledRenderer.js";
import { installMutationFeed } from "../board/objects/mutationFeed.js";
import { BoardSpatialIndex, spatialIndexDisabledByUser } from "../board/viewport/spatialIndex.js";
import { StrokeFreezer, freezeDisabledByUser } from "../board/objects/strokeFreeze.js";

// Tools whose pointer handling never reads Fabric's hit target.
import * as fabric from "fabric";
import fabricStaticCanvas from "./fabricStaticCanvas";
import { paletteColorFromSelection } from "../config/colors";
import { BOARD_THEMES, INK_MODE_AUTO, INK_MODE_FIXED, normalizeBoardTheme } from "../config/themes";
import { configureStrokeRendering } from '../board/objects/strokeRendering.js';
import { buildFormulaFromSemanticSpec } from "../formulas/buildFormulaFromSemanticSpec.js";
import { BoardCommandApi, BOARD_COMMAND_API_ERROR_CODES } from "../board/BoardCommandApi.js";
import { BoardReadiness } from "../board/BoardReadiness.js";
import { BoardStoredCommandApi } from "../board/BoardStoredCommandApi.js";
import { MATHBOARD_SERVICES } from "../core/serviceKeys.js";
import {
  ensureMathBoardObjectId,
  getMathBoardObjectId,
  regenerateMathBoardObjectIds,
} from "../board/ids.js";
import { BoardSessionService } from "../board/session/BoardSessionService.js";
import {
  ACTION_DELETE,
  ACTION_DUPLICATE,
  ACTION_EDIT,
  ACTION_GROUP,
  ACTION_IMAGE_LOCK,
  ACTION_IMAGE_UNLOCK,
  ACTION_UNGROUP,
  ACTION_SAVE_STAMP,
} from "../config/selectionActions";
import SelectionActionsPanel from "./SelectionActionsPanel.vue";
import { setImageLocked } from "../images/BoardImage.js";
import MatrixCellEditor from "../matrices/MatrixCellEditor.vue";
import { creationInkProps } from "../board/objects/creationInk.js";
import { BASE_LINE_WIDTH, DEFAULT_LINE_STYLE, strokeStyleProps } from "../config/lineStyles.js";
import { resolveStampEncoding } from "../stamps/resolveStampEncoding.js";
import { BoardInsertionEditor } from "../board/insertion/BoardInsertionEditor.js";
import { MatrixCellController, CLOSED_MATRIX_CELL_EDITOR } from "../matrices/MatrixCellController.js";
import {
  snapshotObject,
  applySnapshot,
  snapshotsEqual,
  gestureObjects,
} from "../history/commandLog";
import { BoardHistory } from "../history/BoardHistory.js";
import { BoardSelectionEditor } from "../board/selection/BoardSelectionEditor.js";
import { ShapeGesture } from "../board/interactions/ShapeGesture.js";
import { EraserToolController } from '../board/interactions/EraserToolController.js';
import { LaserToolController } from '../board/interactions/LaserToolController.js';
import { insertStudentStroke } from '../live/insertStudentStroke.js';
import { TextInsertionSession } from "../board/interactions/TextInsertionSession.js";
import { PanGesture } from "../board/interactions/PanGesture.js";
import { BoardCommitter } from "../board/BoardCommitter.js";
import { CURSOR_TYPES } from "../board/tools/BoardTool.js";
import { createBoardTools } from "../board/tools/createBoardTools.js";
import { TouchNavigation } from "../board/interactions/TouchNavigation.js";
import { createBoardOperationAnalytics } from "../board/analytics/BoardOperationAnalytics.js";
import {
  trackEvent,
  trackBoardEngaged,
  recordProductAction,
} from "../analytics";
import {
  ANALYTICS_EVENTS,
  ANALYTICS_FORMULA_MODES,
} from "../analytics/events.js";
import {
  StampError,
  STAMP_ERROR_CODES,
  encodeObjectsAsStamp,
} from "../stamps/index.js";
import { isGeometryHandleTransform } from "../board/geometry/geometryHandles.js";
import { BoardEndpointHandles } from "../board/geometry/BoardEndpointHandles.js";
import { BoardSelectionPanelController, hiddenSelectionPanel } from "../board/selection/BoardSelectionPanelController.js";

// Text objects (their ink lives on "fill").
const FILL_INK_TYPES = ["IText", "Text", "Textbox"];

// Constants
const CANVAS_EVENTS = [
  "before:render", "after:render", "canvas:cleared", "object:added", "object:removed",
  "object:modified", "object:rotated", "object:scaled", "object:moved", "object:skewed",
  "object:rotating", "object:scaling", "object:moving", "object:skewing", "before:transform",
  "before:selection:cleared", "selection:cleared", "selection:updated", "selection:created",
  "path:created", "mouse:down", "mouse:move", "mouse:up", "mouse:down:before",
  "mouse:move:before", "mouse:up:before", "mouse:over", "mouse:out", "mouse:dblclick",
  "dragover", "dragenter", "dragleave", "drop"
];



export default {
  name: "BoardCanvas",
  // The board's public API: the only members App, composables, the live
  // session, the agent bridge and the desktop bridge may use through the ref.
  // Vue hides everything else. Tests and E2E instrumentation reach internals
  // through `ref.$.proxy` instead.
  expose: [
    // History
    "undo", "redo",
    // Selection
    "selectAll", "deleteSelection", "duplicateSelection", "groupSelection", "ungroupSelection",
    "recolorSelection", "restyleSelection", "exportSelectionToStamp",
    "isTextEditing", "exitTextEditing", "cancelTransientAction",
    // Insertion
    "addFormulaToCanvas", "replaceFormula", "savePlot", "insertImage", "insertCustomStamp", "bootstrapFromStamp",
    // Texify review
    "acceptTexify", "setTexifyBusy", "clearTexifyRegion", "texifyClientRect",
    // View
    "zoomIn", "zoomOut", "resetZoom", "getZoom", "updateCanvasSize", "isCanvasReady",
    // Saved board (session)
    "bootstrapPersistence", "bootstrapSharedBoard", "captureBoardDocument", "flushPersistence",
    "recoverConflictedBoardAsCopy", "getBoardId", "getBoardLibrary", "getBoardSync",
    "getPersistenceStatus", "flushForDesktopExit",
    // Agent, capture and desktop bridges (canvas is read-only for them)
    "getBoardCommandApi", "getBoardStoredCommandApi", "readInteractionState",
    "readiness", "formulaRenderer", "canvas", "sessionReady",
    // Live viewing (fork)
    "addLiveStudentStroke",
  ],
  components: { SelectionActionsPanel, MatrixCellEditor },
  mixins: [fabricStaticCanvas],
  inject: {
    mathBoardServices: {
      from: MATHBOARD_SERVICES,
    },
  },
  props: {
    id: { type: String, required: false, default: "c" },
    selectedTool: { type: String, default: "pencil" },
    selectedShape: { type: String, default: "rectangle" },
    selectedKit: { type: String, default: null },
    boardTheme: { type: String, default: "light" },
    selectedColor: { type: String, default: null },
    lineStyle: { type: Object, default: () => ({ ...DEFAULT_LINE_STYLE }) },
    sessionReady: { type: Boolean, default: true },
    sidebarPinned: { type: Boolean, default: false },
    selectionPanelSuspended: { type: Boolean, default: false },
  },
  data() {
    return {
      canvas: null,
      type: "canvas",
      selectionPanel: { ...hiddenSelectionPanel },
      texifyOverlay: null,
      matrixCellEditor: { ...CLOSED_MATRIX_CELL_EDITOR },
    };
  },
  provide() {
    return {
      $canvas: () => this.canvas,
      $group: () => null,
      fabric,
    };
  },
  created() {
    // History retains Fabric instances outside reactive Vue data.
    this._boardHistory = new BoardHistory({
      getCanvas: () => this.canvas,
      onDocumentChanged: () => this._notifyDocumentChanged(),
      syncAutoInk: () => this._ink.repaintAutoInk(),
    });
    this._pendingTransform = null;
    this._pendingText = null;
    installBoardRendering();
    this._pencilGesture = false;
    this._selectionGesture = false;
    this._endpointHandles = new BoardEndpointHandles({
      getCanvas: () => this.canvas,
      getSelectedTool: () => this.selectedTool,
    });
    this._selectionPanel = new BoardSelectionPanelController({
      getCanvas: () => this.canvas,
      getOverlay: () => this.$refs.selectionOverlay ?? null,
      isAllowed: () => this._selectionPanelAllowed(),
      getState: () => this.selectionPanel,
      setState: (state) => { this.selectionPanel = state; },
    });
    this._shapeGesture = null;
    this._texifyRegion = null;
    this._panGesture = null;
    this._touchNavigation = null;
    this._textInsertion = null;
    this._viewport = new BoardViewportController({
      getCanvas: () => this.canvas,
      measureRoot: () => this.$refs.boardRoot?.getBoundingClientRect() ?? null,
      isSidebarPinned: () => this.sidebarPinned,
      isReady: () => this.sessionReady,
      onViewChanged: () => this.refreshSelectionPanel(),
      onWheelZoom: (zoom) => this.$emit('zoom-changed', zoom),
    });
    // Services stay off data() so they are not reactive proxies.
    this.formulaRenderer = this.mathBoardServices.formulaRenderer;
    this._pendingFormulaRenders = 0;
    this._kindRegistry = this.mathBoardServices.boardKindRegistry;
    this._ink = new BoardInkService({
      getCanvas: () => this.canvas,
      getThemeName: () => this.boardTheme,
      getTheme: () => this.boardThemeConfig,
      getBrushInk: () => this.activeInk,
      getLineStyle: () => this.lineStyle,
      formulaRenderer: this.formulaRenderer,
      kindRegistry: this._kindRegistry,
      suspendHistory: (flag) => this._boardHistory.setSuspended(flag),
    });
    this._matrixCells = new MatrixCellController({
      getCanvas: () => this.canvas,
      boardKindRegistry: this._kindRegistry,
      getBoardCommandApi: () => this._ensureCommandApi('ui'),
      isBoardReady: () => this.readiness.isReady(),
      getSelectedTool: () => this.selectedTool,
      getCreationInk: (type) => this.creationInk(type),
      getBoardBackground: () => this.boardThemeConfig.background,
      getEditor: () => this.matrixCellEditor,
      setEditor: (editor) => { this.matrixCellEditor = editor; },
      focusEditor: () => { nextTick(() => this.$refs.matrixCellEditor?.focus()); },
      focusBoard: () => this._focusBoard(),
      afterRender: () => nextTick(),
      onInsertCompleted: () => this.$emit('matrix-insert-completed'),
    });
    this._plotRenderCoordinator = this.mathBoardServices.plotRenderCoordinator;
    this.readiness = new BoardReadiness({
      onReadyChanged: (ready) => {
        if (this.canvas?.upperCanvasEl) {
          this.canvas.upperCanvasEl.style.pointerEvents = ready ? '' : 'none';
        }
      },
    });
    this._session = new BoardSessionService({
      getCanvas: () => this.canvas,
      kindRegistry: this._kindRegistry,
      readiness: this.readiness,
      buildFormula: (spec) => this._buildFormulaFromSemanticSpec(spec),
      onBoardReplaced: () => {
        this._resetHistory();
        // Loaded AUTO ink and graph surfaces belong to the destination board theme.
        this._ink.repaintAutoInk();
      },
      suspendHistory: (flag) => this._boardHistory.setSuspended(flag),
      isDocumentStable: () => this._isBoardInteractionStable(),
      onActiveBoardChanged: (board) => this.$emit('active-board-changed', board),
      onStatusChanged: (status) => this.$emit('persistence-status', status),
    });
    this._insertion = new BoardInsertionEditor({
      getCanvas: () => this.canvas,
      readiness: this.readiness,
      kindRegistry: this._kindRegistry,
      ink: this._ink,
      viewCenter: () => this._viewport.centerScenePoint(),
      buildFormula: (spec) => this._buildFormulaFromSemanticSpec(spec),
      isSelectionTool: () => this.selectedTool === 'select' || this.selectedTool === 'pan',
      clearBoard: () => this._clearBoardContents(),
      commitAdded: (object, options) => this._commitAdded(object, options),
      refreshSelectionPanel: () => this.refreshSelectionPanel(),
    });
    this._committer = new BoardCommitter({
      recordCommand: (command, options) => this._boardHistory.record(command, options),
      runWithoutHistory: (change) => this._boardHistory.runSuspended(change),
      onCommitted: (effect) => this._recordUiOperation(effect),
    });
    this._selectionEditor = new BoardSelectionEditor({
      getCanvas: () => this.canvas,
      history: this._boardHistory,
      boardKindRegistry: this._kindRegistry,
      getDefaultInk: () => this.boardThemeConfig.defaultInk,
      onCommittedOperation: (effect) => this._recordUiOperation(effect),
      lifecycle: this.readiness,
    });
    this._storedCommandApi = null;
    this._commandApis = new Map();
    this._tools = null;
    this._activeTool = null;
    this._boardAnalytics = createBoardOperationAnalytics({
      trackEvent, trackBoardEngaged, recordProductAction,
    });
  },
  methods: {
    _notifyDocumentChanged() {
      this._session.notifyDocumentChanged();
      this.$emit('document-changed');
    },
    /**
     * Live viewing (fork): add a student's pen stroke as a normal board object
     * that the tutor can select and delete, but outside the tutor's undo history.
     */
    addLiveStudentStroke(spec) {
      return insertStudentStroke(spec, {
        getCanvas: () => (this.sessionReady ? this.canvas : null),
        isStable: () => this._isBoardInteractionStable(),
        policy: this._kindRegistry,
        assignIds: (object) => regenerateMathBoardObjectIds([object], { boardKindRegistry: this._kindRegistry }),
        prepare: (object) => {
          this._ink.applyAutoInkToTree(object);
          this._ink.applyObjectChrome(object);
        },
        runOutsideHistory: (fn) => this._boardHistory.runSuspended(fn),
        getId: getMathBoardObjectId,
        onAdded: () => this._notifyDocumentChanged(),
      });
    },
    _ensureObjectId(object) {
      if (!object) return null;
      return ensureMathBoardObjectId(object);
    },
    getPersistenceStatus() {
      return this._session.status;
    },
    recoverConflictedBoardAsCopy() {
      return this._session.recoverConflictAsCopy();
    },
    getBoardId() {
      return this._session.boardId;
    },
    /** Fork-only, desktop app: save, back up and upload before the app closes. */
    flushForDesktopExit() {
      return this._session.flushForDesktopExit();
    },
    /** Fork-only: cloud sync of saved boards. */
    getBoardSync(callbacks) {
      return this._session.sync(callbacks);
    },
    getBoardCommandApi(context) {
      if (!context) return this._ensureCommandApi('local_agent');
      const guard = context.guard || (() => {
        if (context.signal?.aborted || Date.now() >= context.expiresAtMs)
          throw Object.assign(new Error('Plot request expired.'), { code: 'command_timeout' });
      });
      const buildPlot = this._plotRenderCoordinator.forRequest({ ...context, guard });
      return this._ensureCommandApi('local_agent', guard, undefined, buildPlot);
    },
    getBoardStoredCommandApi() {
      if (this._storedCommandApi) return this._storedCommandApi;
      this._storedCommandApi = new BoardStoredCommandApi({
        repository: this._session.repository,
        boardKindRegistry: this._kindRegistry,
        lifecycle: this.readiness,
        getActiveBoardId: () => this.getBoardId(),
        getActiveRevision: () => this._session.revision,
        getActiveChangeVersion: () => this._session.changeVersion,
        getActiveCommitSequence: () => this._boardHistory.committedSequence(),
        flushActiveThrough: (version) => this._session.flushThrough(version),
        getActiveController: (guard, buildFormula, interactionChannel, buildPlot) =>
          this._ensureCommandApi(interactionChannel, guard, buildFormula, buildPlot),
        plotRenderCoordinator: this._plotRenderCoordinator,
        buildFormula: (spec) => buildFormulaFromSemanticSpec(spec, {
          defaultInk: this.boardThemeConfig.defaultInk,
          render: (args) => this.formulaRenderer.render(args),
        }),
        prepareCreatedObject: (object) => this._ink.applyAutoInkToTree(object),
        prepareUpdatedObject: (object) => this._ink.repaintObject(object),
        onCommittedOperation: (effect, interactionChannel) =>
          this._boardAnalytics.record(effect, { interactionChannel }),
      });
      return this._storedCommandApi;
    },
    getBoardLibrary() {
      return this._session.library();
    },
    _ensureCommandApi(interactionChannel = 'local_agent', commitGuard, boundedBuildFormula, boundedBuildPlot) {
      if (!commitGuard && this._commandApis.has(interactionChannel)) return this._commandApis.get(interactionChannel);
      const controller = new BoardCommandApi({
        getCanvas: () => this.canvas,
        boardKindRegistry: this._kindRegistry,
        buildFormula: boundedBuildFormula || ((spec) => this._buildFormulaFromSemanticSpec(spec)),
        buildPlot: boundedBuildPlot,
        pushHistoryCommand: (command) => this._boardHistory.record(command),
        runWithoutHistory: (callback) => this._boardHistory.runSuspended(callback),
        prepareCreatedObject: (object) => {
          this._ink.applyAutoInkToTree(object);
          this._ink.applyObjectChrome(object);
        },
        afterMutation: () => this.refreshSelectionPanel(),
        prepareUpdatedObject: (object) => this._ink.repaintObject(object),
        isMutationStable: () => this.sessionReady && this._isBoardInteractionStable(),
        getBoardId: () => this.getBoardId(),
        getLayoutSafeArea: () => workspaceSafeArea(this.canvas, this.$el.closest("#app")),
        onCommittedOperation: (effect) => this._boardAnalytics.record(effect, { interactionChannel }),
        lifecycle: this.readiness,
        commitGuard,
      });
      if (!commitGuard) this._commandApis.set(interactionChannel, controller);
      return controller;
    },
    _recordUiOperation(effect) {
      this._boardAnalytics.record(effect, { interactionChannel: 'ui' });
    },
    _presentAfterUiCommit(present) {
      try { present(); } catch (error) {
        console.error('Board presentation failed after commit.', error);
      }
    },
    /** Immutable, read-only interaction flags for the local visual capture bridge. */
    readInteractionState() {
      return {
        pan: Boolean(this._panGesture?.isActive() || this._touchNavigation?.isActive()),
        shape: Boolean(this._shapeGesture?.isActive()),
        pencil: Boolean(this._pencilGesture),
        transform: Boolean(this._pendingTransform),
        textEdit: Boolean(this._pendingText),
        textInsertionEditing: Boolean(this._textInsertion?.isPendingEditing()),
        formulaRender: this._pendingFormulaRenders > 0,
      };
    },
    _isBoardInteractionStable() {
      if (!this.canvas) return false;
      if (this._shapeGesture?.isActive() || this._pencilGesture) return false;
      if (this._eraser?.isErasing()) return false;
      // Guard against stale reference: if the uncommitted text object is no longer
      // in editing mode (e.g. editing:exited event was missed due to tab focus loss
      // or a context switch), clear it so it does not permanently block mutations.
      this._textInsertion?.clearStale();
      if (this._textInsertion?.hasPending() || this._pendingTransform || this._pendingText) return false;
      if (this._matrixCells.isEditing()) return false;
      return !this.canvas.getActiveObject()?.isEditing;
    },

    async bootstrapPersistence(options) {
      const record = await this._session.load(options);
      this.refreshSelectionPanel();
      return record;
    },
    /** A snapshot of the saved board, for sharing. Never changes the board. */
    captureBoardDocument() {
      return this._session.captureDocument();
    },
    /** Opens a complete shared board as a new local board. */
    async bootstrapSharedBoard(document) {
      const record = await this._session.loadShared(document);
      this.refreshSelectionPanel();
      return record;
    },
    flushPersistence() {
      return this._session.flush();
    },
    fitToContainer(canvas) {
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    },
    markPathInk({ path }) {
      if (!path) return;
      path.mathboardInkMode = this.inkMode;
    },
    configureObjectRendering({ target }) {
      configureStrokeRendering(target, this._kindRegistry);
    },
    configureObjectHitTesting({ target }) {
      // Formulas, plots and text retain their bounding-box editing behavior.
      if (this._kindRegistry.isPath(target)
        || this._kindRegistry.isShape(target)
        || this._kindRegistry.isBoardGroup(target)) {
        target.perPixelTargetFind = true;
      }
    },
    restyleSelection(change) {
      return this._selectionEditor.restyle(change);
    },
    createEvents() {
      CANVAS_EVENTS.forEach((event) => {
        const vueEvent = event.replace(/:/g, '-');
        this.canvas.on(event, (e) => this.$emit(vueEvent, e));
      });
    },
    updateCanvasSize() {
      this._viewport?.resize();
    },
    setObjectsSelectable(selectable) {
      this.canvas.forEachObject((obj) => {
        obj.selectable = selectable;
      });
    },
    setCursor(cursor, hover = cursor) {
      this.canvas.defaultCursor = cursor;
      this.canvas.hoverCursor = hover;
      if (cursor === CURSOR_TYPES.grabbing) {
        this.canvas.setCursor(cursor);
      }
    },
    applyToolCursor(toolId) {
      if (!this.canvas) return;
      const tool = this._tools?.get(toolId);
      if (tool) tool.applyCursor();
      else this.setCursor(CURSOR_TYPES.default, CURSOR_TYPES.move);
    },
    _selectionPanelAllowed() {
      if (this.selectionPanelSuspended || this._selectionGesture || this._panGesture?.isActive()
        || this._touchNavigation?.isActive()) return false;
      return this.selectedTool === "select" || this.selectedTool === "pan";
    },
    _hideSelectionPanel() {
      this._selectionPanel.hide();
    },
    refreshSelectionPanel() {
      this._selectionPanel.refresh();
    },
    onSelectionChanged() {
      // Preserve PR #85: ActiveSelection is a transient wrapper, not a canvas object.
      // Apply native selection chrome (including side-control visibility) on selection.
      const active = this.canvas?.getActiveObject();
      if (active) {
        this._ink.applyObjectChrome(active);
      }
      this._endpointHandles.sync();
      this.emitSelectionColor();
      this.refreshSelectionPanel();
    },
    onSelectionCleared() {
      this._endpointHandles.sync();
      this.refreshSelectionPanel();
    },
    onPencilPointerDown() {
      if (this.canvas.isDrawingMode) this._pencilGesture = true;
    },
    onSelectionPointerUp() {
      this._pencilGesture = false;
      // Fabric starts a transform before it knows whether the pointer will move.
      // A click (including Formula double-click) has no object:modified event.
      this._pendingTransform = null;
      if (!this._selectionGesture) return;
      this._selectionGesture = false;
      this.refreshSelectionPanel();
    },
    onSelectionAction(actionId) {
      if (!this.readiness.isReady()) return;
      const actions = {
        [ACTION_DELETE]: () => {
          this.deleteSelection();
          this.$nextTick(() => this._focusBoard());
        },
        [ACTION_DUPLICATE]: () => this.duplicateSelection(),
        [ACTION_GROUP]: () => this.groupSelection(),
        [ACTION_UNGROUP]: () => this.ungroupSelection(),
        [ACTION_EDIT]: () => this.editSelection(),
        [ACTION_SAVE_STAMP]: () => this.$emit('save-stamp'),
        [ACTION_IMAGE_LOCK]: () => this.setSelectedImageLocked(true),
        [ACTION_IMAGE_UNLOCK]: () => this.setSelectedImageLocked(false),
      };
      // Anything else is a matrix action (add row, delete column...).
      const run = actions[actionId] ?? (() => this._matrixCells.onAction(actionId));
      run();
    },
    _focusBoard() {
      const root = this.$refs.boardRoot;
      if (!root || typeof root.focus !== "function") return;
      if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
      root.focus({ preventScroll: true });
    },
    selectAll() {
      if (!this.canvas) return false;
      // toRaw: shapes assigned through data() may be Vue proxies; Fabric's
      // ActiveSelection layout uses === on group membership and mis-transforms
      // proxied objects (visible jump on Cmd/Ctrl+A).
      // Locked pictures stay out of Select all, like out of a selection box.
      const objects = this.canvas.getObjects().map((object) => toRaw(object))
        .filter((object) => !(this._kindRegistry.isImage(object) && object.mathboardLocked));
      if (!objects.length) return false;

      this.canvas.discardActiveObject();
      if (objects.length === 1) {
        this.canvas.setActiveObject(objects[0]);
      } else {
        this.canvas.setActiveObject(new ActiveSelection(objects, { canvas: this.canvas }));
      }
      this.canvas.requestRenderAll();
      this.refreshSelectionPanel();
      return true;
    },
    /**
     * Lock or unlock the selected picture. One Undo step; the picture stays
     * selected so the panel shows the opposite action straight away.
     */
    setSelectedImageLocked(locked) {
      const active = this.canvas?.getActiveObject();
      if (!this._boardImageCanChangeLock(active, locked)) return false;
      const before = { mathboardLocked: Boolean(active.mathboardLocked) };
      setImageLocked(active, locked);
      const after = { mathboardLocked: Boolean(locked) };
      let committed = false;
      try {
        committed = this._boardHistory.record({ type: 'modify', entries: [{ object: active, before, after }] }) === true;
      } catch (error) {
        console.error('Picture lock could not be recorded.', error);
      }
      if (!committed) setImageLocked(active, before.mathboardLocked);
      this.canvas.requestRenderAll();
      this.refreshSelectionPanel();
      return committed;
    },
    _boardImageCanChangeLock(object, locked) {
      return Boolean(object && this.readiness.isReady()
        && this._kindRegistry.isImage(object)
        && Boolean(object.mathboardLocked) !== Boolean(locked));
    },
    /** Adds a picture (one undo step). */
    insertImage(picture) {
      return this._insertion.insertImage(picture);
    },
    async duplicateSelection() {
      const changed = await this._selectionEditor.duplicate();
      if (changed) this.refreshSelectionPanel();
      return changed;
    },
    editSelection() {
      const active = this.canvas?.getActiveObject();
      if (this._kindRegistry.isPlot(active)) { this.requestPlotEdit(active); return; }
      if (!active || active.isEditing || !this._kindRegistry.isFormula(active)) return;
      this.$emit("edit-formula", {
        latex: active.latex,
        position: { x: active.left, y: active.top },
        fabricObject: active,
      });
    },
    isBoardEmpty() {
      return !this.canvas || this.canvas.getObjects().length === 0;
    },
    async _buildFormulaFromSemanticSpec(spec) {
      return buildFormulaFromSemanticSpec(spec, {
        defaultInk: this.boardThemeConfig.defaultInk,
        render: ({ latex, position, ink }) => this._buildFormulaObject({ latex, ink }, position),
      });
    },
    /** Adds a stamp at `at` or the view centre (one undo step). */
    insertStamp(encoded, options) {
      return this._insertion.insertStamp(encoded, options);
    },
    _resetHistory() {
      this._boardHistory.reset();
      this._pendingTransform = null;
      this._pendingText = null;
      this._textInsertion?.reset();
    },
    _clearBoardContents() {
      if (!this.canvas) return;
      this.canvas.discardActiveObject();
      const objects = this.canvas.getObjects().slice();
      this._boardHistory.setSuspended(true);
      try {
        objects.forEach((object) => this.canvas.remove(object));
      } finally {
        this._boardHistory.setSuspended(false);
      }
      this._resetHistory();
      this.refreshSelectionPanel();
    },
    /** Replaces the board with a stamp (templates, `#s=` links) and resets history. */
    bootstrapFromStamp(encoded) {
      return this._insertion.replaceBoardWithStamp(encoded);
    },
    exportSelectionToStamp() {
      if (!this.canvas) {
        throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, "Board is not ready.");
      }
      const active = this.canvas.getActiveObject();
      if (!active) {
        throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, "Nothing is selected.");
      }
      const sources = active.isType("ActiveSelection")
        ? active.getObjects().slice()
        : [active];
      return encodeObjectsAsStamp(sources);
    },
    groupSelection() {
      const changed = this._selectionEditor.group();
      if (changed) {
        this._presentAfterUiCommit(() => this.refreshSelectionPanel());
      }
      return changed;
    },
    ungroupSelection() {
      const changed = this._selectionEditor.ungroup();
      if (changed) {
        this._presentAfterUiCommit(() => {
          const objects = this.canvas.getActiveObjects();
          objects.forEach((object) => this._ink.applyObjectChrome(object));
          this.refreshSelectionPanel();
        });
      }
      return changed;
    },
    requestFormulaInput(opt) {
      if (this.selectedTool !== 'formula' || opt.target) return;
      
      const pointer = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      this.$emit('request-formula', { x: pointer.x, y: pointer.y });
    },
    requestPlotInput(opt) {
      if (this.selectedTool !== 'graph' || (opt.e?.button !== undefined && opt.e.button !== 0)) return;
      const point = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      this.$emit('request-plot', { x: point.x, y: point.y });
    },
    async _buildFormulaObject(formulaData, position) {
      this._pendingFormulaRenders += 1;
      try {
        return await this.formulaRenderer.render({
          latex: formulaData.latex,
          html: formulaData.html,
          position,
          ink: formulaData.ink || this.boardThemeConfig.defaultInk,
          inkIsLight: this.boardThemeConfig.inkIsLight,
        });
      } catch (error) {
        console.error("Formula rendering failed", error);
        return null;
      } finally {
        this._pendingFormulaRenders -= 1;
      }
    },
    /** Shortcut insertion: under the pointer when it is on the board, else at the view centre. */
    async insertCustomStamp(id) {
      let encoded;
      try {
        encoded = resolveStampEncoding(id);
      } catch (error) {
        return { ok: false, message: error.message };
      }
      return this.insertStamp(encoded, { at: this._lastPointerScene || null });
    },
    async onStampToolPointerDown(opt) {
      if (this.selectedTool !== 'stamps' || (opt.e?.button !== undefined && opt.e.button !== 0)) return;
      if (!this.selectedKit || this._stampPlacing) return;
      const point = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      this._stampPlacing = true;
      try {
        this.$emit('stamp-placed', await this.insertStamp(resolveStampEncoding(this.selectedKit), { at: point }));
      } catch (error) {
        this.$emit('stamp-placed', { ok: false, message: error?.message || 'Unknown kit.' });
      } finally {
        this._stampPlacing = false;
      }
    },
    // Matrix tool and cell editing live in MatrixCellController; these are
    // the entry points the template, App and tests use.
    onMatrixToolPointerDown(opt) {
      return this._matrixCells.onToolPointerDown(opt);
    },
    openMatrixCellEditor(object, row, col) {
      return this._matrixCells.openCell(object, row, col);
    },
    commitMatrixCell(direction) {
      return this._matrixCells.commitCell(direction);
    },
    cancelMatrixCell() {
      this._matrixCells.cancelCell();
    },
    isMatrixCellEditing() {
      return this._matrixCells.isEditing();
    },
    onMatrixCellKeydown(event) {
      this._matrixCells.onCellKeydown(event);
    },
    onMatrixCellBlur() {
      this._matrixCells.onCellBlur();
    },
    convertMatrixToFormula(object) {
      return this._matrixCells.convertToFormula(object);
    },
    requestPlotEdit(object) {
      this.$emit('edit-plot', { spec: plotSemanticProps(object.plotSpec), id: getMathBoardObjectId(object) });
    },
    async savePlot(spec, id, position) {
      const controller = this._ensureCommandApi('ui');
      const props = plotSemanticProps(spec);
      if (id) return controller.update(id, props, { select: true });
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
        throw new Error('Choose a point on the board before inserting a graph.');
      }
      const safe = workspaceSafeArea(this.canvas, this.$el.closest('#app'));
      const zoom = this.canvas.getZoom();
      const scale = Math.min(1, Math.max(0.05, (safe.width - 32) / (spec.frame.width * zoom)),
        Math.max(0.05, (safe.height - 32) / (spec.frame.height * zoom)));
      return controller.create({ type: 'plot', ...props, scaleX: scale, scaleY: scale,
        left: position.x, top: position.y }, { select: true });
    },
    /** Paint for a new element of `type`: the toolbar colour unless the type opts out. */
    creationInk(type) {
      return creationInkProps(type, this.selectedColor);
    },
    async addFormulaToCanvas(formulaData, position) {
      try {
        await this._ensureCommandApi('ui').create({
          type: 'formula',
          latex: formulaData.latex,
          left: position.x,
          top: position.y,
          ...this.creationInk('formula'),
        }, { select: true });
      } catch (error) {
        if (error.code === BOARD_COMMAND_API_ERROR_CODES.FORMULA_RENDER_FAILED) {
          trackEvent(ANALYTICS_EVENTS.FORMULA_RENDER_FAILED, {
            mode: ANALYTICS_FORMULA_MODES.CREATE,
          });
        }
        return false;
      }
      return true;
    },
    async replaceFormula(existing, formulaData) {
      existing = toRaw(existing);
      if (!existing || !this.canvas) return false;
      try {
        await this._ensureCommandApi('ui').update(getMathBoardObjectId(existing), {
          latex: formulaData.latex,
        });
      } catch (error) {
        if (error.code === BOARD_COMMAND_API_ERROR_CODES.FORMULA_RENDER_FAILED) {
          trackEvent(ANALYTICS_EVENTS.FORMULA_RENDER_FAILED, {
            mode: ANALYTICS_FORMULA_MODES.EDIT,
          });
        }
        return false;
      }
      return true;
    },
    /** Client-space rectangle of the region under review, for anchoring the review panel. */
    texifyClientRect() {
      if (!this.texifyOverlay) return null;
      const root = this.$refs.boardRoot.getBoundingClientRect();
      const { left, top, width, height } = this.texifyOverlay;
      return { left: root.left + left, top: root.top + top, width, height };
    },
    setTexifyBusy(busy) {
      this._texifyRegion?.setBusy(busy);
    },
    clearTexifyRegion() {
      this._texifyRegion?.clear();
    },
    /** Returns the new Formula's board id, or null when nothing changed. */
    /**
     * Replace the selected strokes with the formula. Throws an Error whose message
     * is shown in the review, which stays open (with its region) so the user can retry.
     */
    async acceptTexify({ ids, latex, bounds }) {
      let result;
      try {
        result = await this._ensureCommandApi('ui').replaceWithFormula(ids, { type: 'formula', latex }, {
          fit: { box: bounds, minScale: 0.5, maxScale: 3 },
        });
      } catch (error) {
        if (error.code === BOARD_COMMAND_API_ERROR_CODES.FORMULA_RENDER_FAILED) {
          trackEvent(ANALYTICS_EVENTS.FORMULA_RENDER_FAILED, { mode: ANALYTICS_FORMULA_MODES.CREATE });
          throw new Error('This LaTeX could not be rendered. Edit it and try again.', { cause: error });
        }
        if (error.code === BOARD_COMMAND_API_ERROR_CODES.OBJECT_NOT_FOUND) {
          throw new Error('Some of the selected handwriting is gone. Cancel and select it again.', { cause: error });
        }
        throw new Error('The board changed while the formula was being placed. Try again.', { cause: error });
      }
      this.clearTexifyRegion();
      return result?.id ?? null;
    },
    // Keep public adapter entry points for existing integrations.
    startDrawingShape(opt) { this._shapeGesture?.start(opt); },
    continueDrawingShape(opt) { this._shapeGesture?.move(opt); },
    finishDrawingShape() { return this._shapeGesture?.finish(this.selectedTool === 'shapes') || false; },
    createShape(x, y) { return this._shapeGesture?.createShape(x, y) || null; },
    addText(opt) {
      return this._textInsertion?.start(opt) || false;
    },
    /**
     * Mirror the active selection into the toolbar palette. Automatic ink
     * emits null; fixed ink emits its hex. Mixed or unreadable selections
     * leave the palette alone. Does not recolor or push history.
     */
    emitSelectionColor() {
      if (!this.canvas) return;
      const active = this.canvas.getActiveObject();
      if (!active) return;

      const targets = active.isType("ActiveSelection")
        ? active.getObjects()
        : [active];
      const color = paletteColorFromSelection(targets);
      if (color === undefined) return;
      this.$emit("selection-color", color);
    },

    /**
     * Recolor the active selection. A hex locks explicit ink; null restores
     * automatic board ink. Unselected objects are not visited. A custom-color
     * drag coalesces into one history entry; a swatch click is its own undo step.
     */
    recolorSelection(color, options = {}) {
      return this._selectionEditor.recolor(color, options);
    },

    deleteSelection() {
      const removed = this._selectionEditor.delete();
      if (!removed.length) return;
      this._presentAfterUiCommit(() => {
        this.refreshSelectionPanel();
        this._focusBoard();
      });
    },
    isTextEditing() {
      const active = this.canvas?.getActiveObject();
      return Boolean(active && active.isEditing);
    },
    exitTextEditing() {
      const active = this.canvas?.getActiveObject();
      if (!active?.isEditing) return false;
      active.exitEditing();
      return true;
    },
    clearSelection() {
      if (!this.canvas?.getActiveObject()) return false;
      this.canvas.discardActiveObject();
      this.canvas.requestRenderAll();
      return true;
    },
    _cancelGeometryTransform() {
      const transform = this.canvas?._currentTransform;
      if (!transform || !isGeometryHandleTransform(transform)) return false;

      // A tool switch or Escape cancels the entire in-flight gesture, not just
      // subsequent pointer moves. Restore the original object without history.
      transform.mathboardCancelled = true;
      const pending = this._pendingTransform?.find(({ object }) => object === transform.target);
      if (pending) applySnapshot(pending.object, pending.before);
      this._pendingTransform = null;
      this._selectionGesture = false;

      // Fabric's public interruption API finalizes the pointer transform.
      // Clear its modified flag first to suppress a spurious object:modified
      // event (and accidental history/persistence writes) after the rollback.
      transform.actionPerformed = false;
      this.canvas.endCurrentTransform();
      this.canvas.requestRenderAll();
      this.refreshSelectionPanel();
      return true;
    },
    /** Switches the canvas to a tool from the rail (see board/tools/createBoardTools.js). */
    applyTool(newTool) {
      if (!this.canvas) return;

      // Switching tools during endpoint editing must roll back the whole drag
      // before the native controls are restored, even while the mouse is down.
      this._cancelGeometryTransform();
      this._activeTool?.deactivate();
      if (!['select', 'matrix', 'formula'].includes(newTool)) this.commitMatrixCell(null);

      const tool = this._tools.get(newTool) ?? null;
      this._activeTool = tool;
      tool?.activate();
      // Fabric hit-tests every object under the pointer on each mouse move
      // (per-pixel for strokes) unless target finding is off. Tools that never
      // use a hit object skip it, so pen moves stay cheap on big boards.
      this.canvas.skipTargetFind = tool ? !tool.findsTargets : false;
      this.applyToolCursor(newTool);
      this._endpointHandles.sync();
      this.refreshSelectionPanel();
    },
    cancelTransientAction() {
      if (this._activeTool?.cancel()) return true;
      // The pen's eraser end erases under any tool.
      if (this._eraser?.cancel()) return true;
      if (this._cancelGeometryTransform()) return true;
      return this.clearSelection();
    },
    /**
     * Commits an object that is already on the canvas (pen stroke, shape,
     * text, stamp, picture) as one undo step; takes it off again if the board
     * isn't accepting changes or history refuses it.
     */
    _commitAdded(object, { effect, present, transitionToken = null } = {}) {
      if (!object || !this.canvas) return false;
      this._ensureObjectId(object);
      if (!this.readiness.isReady() && !this.readiness.assertTransition(transitionToken)) {
        if (this.canvas.getActiveObjects().includes(object)) this.canvas.discardActiveObject();
        this.canvas.remove(object);
        this.canvas.requestRenderAll();
        return false;
      }
      return this._committer.commitAdded(this.canvas, object, { effect, present });
    },
    _runHistory(direction) {
      if (!this.canvas) return null;
      this._pendingTransform = null;
      this._pendingText = null;
      const command = direction === "undo" ? this._boardHistory.undo() : this._boardHistory.redo();
      return command;
    },
    undo() {
      if (!this.readiness.isReady()) return;
      const command = this._runHistory('undo');
      if (!command) return;
      this._recordUiOperation({ kind: 'undo', commandType: command.type });
      try { this._notifyDocumentChanged(); } finally {
        this._presentAfterUiCommit(() => this.refreshSelectionPanel());
      }
    },
    redo() {
      if (!this.readiness.isReady()) return;
      const command = this._runHistory('redo');
      if (!command) return;
      this._recordUiOperation({ kind: 'redo', commandType: command.type });
      try { this._notifyDocumentChanged(); } finally {
        this._presentAfterUiCommit(() => this.refreshSelectionPanel());
      }
    },
    onPathCreated({ path }) {
      this._pencilGesture = false;
      this._commitAdded(path, { effect: { kind: 'create', objectKinds: ['path'] } });
    },
    onBeforeTransform({ transform }) {
      if (!this._selectionGesture) {
        this._selectionGesture = true;
        this._hideSelectionPanel();
      }
      if (this._boardHistory.isSuspended() || !transform || !transform.target) return;
      // Native IText editing can start on mouse-down before Fabric announces
      // the same click as a transform. Keep the edit's history snapshot.
      if (transform.target.isEditing) return;
      // A text edit commits on exit, before a later drag can start. Drop a
      // snapshot left behind by an edit that did not change the text.
      this._pendingText = null;
      const includeGeometry = isGeometryHandleTransform(transform);
      this._pendingTransform = gestureObjects(transform.target).map((object) => ({
        object,
        includeGeometry,
        before: snapshotObject(object, { includeGeometry })
      }));
    },
    onTextEditingEntered({ target }) {
      this._hideSelectionPanel();
      if (!target || this._textInsertion?.owns(target)) return;
      this._pendingText = { object: target, before: snapshotObject(target) };
      trackEvent(ANALYTICS_EVENTS.TEXT_EDIT_STARTED);
    },
    onTextEditingExited({ target }) {
      const pending = this._pendingText;
      // Fabric emits no object:modified event when an edit leaves the snapshot unchanged.
      if (pending?.object === target && snapshotsEqual(pending.before, snapshotObject(target))) {
        this._pendingText = null;
      }
      this.refreshSelectionPanel();
    },
    onObjectModified(opt) {
      this._selectionGesture = false;
      try {
        if (this._boardHistory.isSuspended() || !opt) return;

        if (opt.transform) {
          const pending = this._pendingTransform;
          this._pendingTransform = null;
          if (!pending) return;
          const entries = pending
            .map(({ object, before, includeGeometry }) => ({
              object,
              before,
              after: snapshotObject(object, { includeGeometry })
            }))
            .filter((entry) => !snapshotsEqual(entry.before, entry.after));
          if (entries.length) this._boardHistory.record({ type: 'modify', entries });
          return;
        }

        const pendingText = this._pendingText;
        if (!pendingText || pendingText.object !== opt.target) return;
        this._pendingText = null;
        const after = snapshotObject(opt.target);
        if (snapshotsEqual(pendingText.before, after)) return;
        if (this._boardHistory.record({
          type: 'modify',
          entries: [{ object: opt.target, before: pendingText.before, after }]
        })) this._recordUiOperation({ kind: 'text_edit' });
      } finally {
        this.refreshSelectionPanel();
      }
    },
    onWheelZoom(event) {
      this._viewport.zoomWithWheel(event);
    },
    zoomIn() {
      this._viewport.zoomIn();
    },
    zoomOut() {
      this._viewport.zoomOut();
    },
    resetZoom() {
      this._viewport.reset();
    },
    getZoom() {
      return this._viewport.getZoom();
    },
    /** True once the Fabric canvas exists (App waits for it before loading a board). */
    isCanvasReady() {
      return Boolean(this.canvas);
    },
    setupEventListeners() {
      // Pencil strokes are Path objects built by the brush. "before:path:created"
      // fires before the path is added, so the ink mode is set on that instance.
      // The command is the finished path, recorded once "path:created" fires.
      this.canvas.on('before:path:created', this.markPathInk);
      this.canvas.on('path:created', this.onPathCreated);
      this.canvas.on('object:added', this.configureObjectHitTesting);
      this.canvas.on('object:added', this.configureObjectRendering);
      this.canvas.on('before:transform', this.onBeforeTransform);
      this.canvas.on('object:modified', this.onObjectModified);
      this.canvas.on('text:editing:entered', this.onTextEditingEntered);
      this.canvas.on('text:editing:exited', this.onTextEditingExited);

      this.canvas.on('selection:created', this.onSelectionChanged);
      this.canvas.on('selection:updated', this.onSelectionChanged);
      this.canvas.on('selection:cleared', this.onSelectionCleared);
      this.canvas.on('mouse:down', this.onPencilPointerDown);
      this.canvas.on('mouse:up', this.onSelectionPointerUp);
      this._onMatrixPointerDownBefore = (opt) => this._matrixCells.onPointerDownBefore(opt);
      this._onMatrixPointerUp = (opt) => this._matrixCells.onPointerUp(opt);
      this._positionMatrixCellEditor = () => this._matrixCells.positionEditor();
      this.canvas.on('mouse:down:before', this._onMatrixPointerDownBefore);
      this.canvas.on('mouse:up', this._onMatrixPointerUp);
      this.canvas.on('after:render', this._positionMatrixCellEditor);

      // Enable double-click editing for text objects and formulas
      this.canvas.on('mouse:dblclick', (opt) => {
        if (this.selectedTool === 'graph') return;
        const target = opt.target;
        if (target && target.isType(...FILL_INK_TYPES) && target.editable) {
          target.enterEditing();
          target.selectAll();
        } else if (this._kindRegistry.isPlot(target)) {
          this.requestPlotEdit(target);
        } else if (this._kindRegistry.isMatrix(target)) {
          this._matrixCells.onDoubleClick(target, opt);
        } else if (this._kindRegistry.isImage(target) && target.mathboardLocked
          && this.selectedTool === 'select') {
          // A locked picture ignores clicks and selection boxes; double-click
          // selects it on purpose so the panel can offer Unlock.
          this.canvas.setActiveObject(target);
          this.canvas.requestRenderAll();
          this.refreshSelectionPanel();
        } else if (target && this._kindRegistry.isFormula(target)) {
          // Edit formula
          this.$emit('edit-formula', { 
            latex: target.latex, 
            position: { x: target.left, y: target.top },
            fabricObject: target
          });
        }
      });
      
      window.addEventListener('resize', this.updateCanvasSize);
    },
    initializeCanvas() {
      const canvasElement = document.querySelector('canvas');
      this.fitToContainer(canvasElement);
      
      // data() would deep-proxy the canvas and wrap every added object. indexOf
      // on the raw instance then misses, and the add command is dropped.
      this.canvas = markRaw(new Canvas(this.id, {
        ...this.definedProps,
        // Select only fully enclosed objects; clicks should follow visible ink.
        selectionFullyContained: true,
        targetFindTolerance: 4,
      }));
      // Big boards: draw objects that are not being edited from cached tiles.
      // localStorage 'mathboard.tiles' = 'off' turns it off for troubleshooting.
      installMutationFeed(fabric.FabricObject);
      // Tiles are painted in a worker where the browser allows it
      // ('mathboard.tileWorker' = 'off' paints them here instead).
      if (!tilesDisabledByUser()) {
        this._tiles = new TiledBoardRenderer(this.canvas, {
          worker: tileWorkerDisabledByUser() ? null : createTileWorker(),
        }).install();
      }
      // Big boards: eraser and Select-tool hit tests only look at nearby objects.
      // localStorage 'mathboard.spatialIndex' = 'off' turns it off for troubleshooting.
      if (!spatialIndexDisabledByUser()) this._spatialIndex = new BoardSpatialIndex(this.canvas).install();
      // Read-only counters for performance tools (mbperf): which caches ran.
      const caches = { tiles: this._tiles, spatialIndex: this._spatialIndex };
      globalThis.__MATHBOARD_PERF__ = {
        get tiles() { return caches.tiles ? { ...caches.tiles.stats, worker: Boolean(caches.tiles.worker), tileCount: caches.tiles.tiles.size, waiting: [...caches.tiles.tiles.values()].filter((t) => t.overlay).length } : null; },
        get spatialIndex() { return caches.spatialIndex ? { ...caches.spatialIndex.stats } : null; },
      };
      // Big boards: pen strokes untouched for a while move to compact storage.
      // localStorage 'mathboard.freeze' = 'off' turns it off for troubleshooting.
      if (!freezeDisabledByUser()) {
        this._strokeFreezer = new StrokeFreezer(this.canvas, {
          isStroke: (object) => this._kindRegistry.isPath(object),
        }).install();
      }
      
      this._ensureCommandApi();
      this._shapeGesture = new ShapeGesture({
        canvas: this.canvas,
        getShape: () => this.selectedShape,
        getInk: () => this.activeInk,
        getInkMode: () => this.inkMode,
        getStrokeStyle: (shapeType) => strokeStyleProps(
          this.lineStyle, shapeType === 'arrow' ? BASE_LINE_WIDTH : undefined),
        onCommitted: (shape, shapeType) => {
          this._commitAdded(shape, { effect: { kind: 'create', objectKinds: ['shape'], shape: shapeType } });
        },
        onComplete: () => this.$emit('shape-drawing-completed'),
      });
      this._texifyRegion = new TexifyRegionController({
        canvas: this.canvas,
        policy: this._kindRegistry,
        onOverlay: (overlay) => { this.texifyOverlay = overlay; },
        onRegion: (region) => this.$emit('texify-region', region),
        onEmpty: () => this.$emit('texify-empty'),
      });
      this._eraser = new EraserToolController({
        canvas: this.canvas,
        policy: this._kindRegistry,
        onErase: (result) => this._selectionEditor.commitErase(result),
        setObjectsSelectable: (selectable) => this.setObjectsSelectable(selectable),
        isReady: () => this.sessionReady,
        spatialIndex: this._spatialIndex,
      });
      this._laser = new LaserToolController({
        canvas: this.canvas,
        isReady: () => this.sessionReady,
        isQuickLaser: (event) => this.selectedTool === 'pencil' && Boolean(event.shiftKey),
        onPoint: (point) => this.$emit('laser-point', point),
      });
      this._panGesture = new PanGesture({
        canvas: this.canvas,
        canStartMiddle: () => this.sessionReady,
        onStart: () => {
          this._hideSelectionPanel();
          this.setCursor(CURSOR_TYPES.grabbing);
        },
        onFinish: () => {
          this.applyToolCursor(this.selectedTool);
          this.refreshSelectionPanel();
        },
      });
      this._panGesture.enableMiddleMouse();
      this._touchNavigation = new TouchNavigation({
        canvas: this.canvas,
        canStart: () => this.sessionReady && this.readiness.isReady(),
        panWithOneFinger: () => this.selectedTool === 'pan',
        onStart: () => this._hideSelectionPanel(),
        onFinish: () => this.refreshSelectionPanel(),
        onViewportChanged: () => this.$emit('zoom-changed', this.canvas.getZoom()),
      });
      this._textInsertion = new TextInsertionSession({
        canvas: this.canvas,
        getInk: () => this.activeInk,
        getInkMode: () => this.inkMode,
        scheduleFocus: async (callback) => { await this.$nextTick(); callback(); },
        onStarted: () => trackEvent(ANALYTICS_EVENTS.TEXT_CREATION_STARTED),
        onCancelled: (text) => {
          this._boardHistory.removeRetained(text);
          trackEvent(ANALYTICS_EVENTS.TEXT_CREATION_CANCELLED);
        },
        onCommitted: (text) => {
          this._commitAdded(text, { effect: { kind: 'create', objectKinds: ['text'] } });
        },
        onComplete: () => this.$emit('text-editing-completed'),
      });
      this._tools = createBoardTools({
        board: {
          canvas: this.canvas,
          setObjectsSelectable: (selectable) => this.setObjectsSelectable(selectable),
          setCursor: (cursor, hover) => this.setCursor(cursor, hover),
        },
        controllers: {
          pan: this._panGesture,
          text: this._textInsertion,
          shapes: this._shapeGesture,
          texify: this._texifyRegion,
          eraser: this._eraser,
          laser: this._laser,
        },
        clicks: {
          formula: this.requestFormulaInput,
          graph: this.requestPlotInput,
          matrix: this.onMatrixToolPointerDown,
          stamps: this.onStampToolPointerDown,
        },
      });
      this._ink.setupBrush();
      this._ink.paintBackground();
      this._ink.applySelectionChrome();
      this.createEvents();
      this.canvas.on('mouse:move', (opt) => { if (opt.scenePoint) this._lastPointerScene = opt.scenePoint; });
      this.canvas.upperCanvasEl?.addEventListener('pointerleave', () => { this._lastPointerScene = null; });
      this.setupEventListeners();
      this.canvas.forEachObject((target) => this.configureObjectHitTesting({ target }));
      this.applyToolCursor(this.selectedTool);
    },
  },
  computed: {
    boardThemeConfig() {
      return BOARD_THEMES[normalizeBoardTheme(this.boardTheme)];
    },
    activeInk() {
      return this.selectedColor || this.boardThemeConfig.defaultInk;
    },
    inkMode() {
      return this.selectedColor ? INK_MODE_FIXED : INK_MODE_AUTO;
    },
    definedProps() {
      const obj = { ...this.$props };
      // boardTheme is a presentation-only prop; it must never reach the Fabric
      // Canvas constructor options.
      delete obj.boardTheme;
      delete obj.selectedColor;
      delete obj.selectionPanelSuspended;
      delete obj.sidebarPinned;
      Object.keys(obj).forEach((key) => {
        if (obj[key] === undefined) {
          delete obj[key];
        }
      });
      return obj;
    },
  },
  mounted() {
    this.initializeCanvas();
    // Layout changes from pin/unpin do not emit a window resize.
    if (typeof ResizeObserver !== 'undefined') {
      this._boardResizeObserver = new ResizeObserver(() => this.updateCanvasSize());
      this._boardResizeObserver.observe(this.$refs.boardRoot);
    }
    this.$refs.boardRoot.addEventListener('wheel', this.onWheelZoom, { passive: false });
    
    this.$nextTick(() => {
      this.updateCanvasSize();
      
      if (this.selectedTool === 'select') {
        this.canvas.isDrawingMode = false;
        this.canvas.selection = true;
      }
    });
  },
  beforeUnmount() {
    this.readiness.dispose();
    this._activeTool?.deactivate();
    this._activeTool = null;
    this._endpointHandles.clear();
    this._shapeGesture?.dispose();
    this._texifyRegion?.dispose();
    this._eraser?.dispose();
    this._laser?.dispose();
    this._textInsertion?.dispose();
    this._touchNavigation?.dispose();
    this._panGesture?.dispose();
    this._tiles?.uninstall();
    this._strokeFreezer?.dispose();
    this._spatialIndex?.dispose();
    this.$refs.boardRoot.removeEventListener('wheel', this.onWheelZoom);
    this._boardResizeObserver?.disconnect();
    this._session.dispose();
    CANVAS_EVENTS.forEach((event) => {
      this.canvas.off(event);
    });
    
    this.canvas.off('before:path:created', this.markPathInk);
    this.canvas.off('object:added', this.configureObjectHitTesting);
    this.canvas.off('path:created', this.onPathCreated);
    this.canvas.off('before:transform', this.onBeforeTransform);
    this.canvas.off('object:modified', this.onObjectModified);
    this.canvas.off('text:editing:entered', this.onTextEditingEntered);
    this.canvas.off('text:editing:exited', this.onTextEditingExited);
    this.canvas.off('selection:created', this.onSelectionChanged);
    this.canvas.off('selection:updated', this.onSelectionChanged);
    this.canvas.off('selection:cleared', this.onSelectionCleared);
    this.canvas.off('mouse:down', this.onPencilPointerDown);
    this.canvas.off('mouse:up', this.onSelectionPointerUp);
    this.canvas.off('mouse:down:before', this._onMatrixPointerDownBefore);
    this.canvas.off('mouse:up', this._onMatrixPointerUp);
    this.canvas.off('after:render', this._positionMatrixCellEditor);
    
    window.removeEventListener('resize', this.updateCanvasSize);
  },
  watch: {
    // Shallow on purpose. A deep watch traverses the whole Fabric graph and
    // re-runs on pan, undo, and every proxied mutation. Nothing consumes the
    // nested fields; canvas-updated only signals that the instance changed.
    canvas() {
      this.$emit('canvas-updated', this.canvas);
    },
    height(newValue) {
      this.canvas.setDimensions({ height: newValue });
      this.canvas.renderAll();
      this.canvas.calcOffset();
    },
    width(newValue) {
      this.canvas.setDimensions({ width: newValue });
      this.canvas.renderAll();
      this.canvas.calcOffset();
    },
    lineStyle: {
      deep: true,
      handler() { this._ink.updateBrushLineStyle(); },
    },
    selectedColor() {
      // Brush only. The current selection is recolored from the palette event,
      // including a second click on the color that is already active.
      this._ink.updateBrushInk();
    },
    boardTheme() {
      // Presentation only: grid, brush, selection chrome and AUTO-ink objects
      // follow the theme. Fixed colours stay; no history entry is pushed.
      this._ink.applyTheme();
    },
    selectedTool(newTool) {
      this._eraser?.stopPenEraser();
      this.applyTool(newTool);
    },
    selectionPanelSuspended() {
      this.refreshSelectionPanel();
    },
  },
};
</script>

<!-- Fabric creates canvas wrappers dynamically, so keep the descendant canvas selector global but anchored to this board. -->
<style>
div#boardcontainer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: -1000;
}
div#boardcontainer:focus {
  outline: none;
}
.texify-region {
  position: absolute;
  border: 1.5px dashed var(--selected-bg, #2f6fed);
  border-radius: 4px;
  background: color-mix(in srgb, var(--selected-bg, #2f6fed) 8%, transparent);
  pointer-events: none;
}
.texify-region--busy {
  animation: texify-pulse 1.2s ease-in-out infinite;
}
@keyframes texify-pulse {
  50% { background: color-mix(in srgb, var(--selected-bg, #2f6fed) 18%, transparent); }
}
@media (prefers-reduced-motion: reduce) {
  .texify-region--busy { animation: none; }
}
.selection-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
}
#boardcontainer canvas {
  width: 100%;
  height: 100%;
  touch-action: none;
}
</style>

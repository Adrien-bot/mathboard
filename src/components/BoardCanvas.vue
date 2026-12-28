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
 *   BoardInsertionEditor, BoardModifyController, BoardInkService,
 *   BoardViewportController, BoardSelectionPanelController,
 *   BoardSessionService, BoardCommandApiRegistry.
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
import { installBigBoardCaches } from "../board/viewport/installBigBoardCaches.js";

// Tools whose pointer handling never reads Fabric's hit target.
import * as fabric from "fabric";
import fabricStaticCanvas from "./fabricStaticCanvas";
import { paletteColorFromSelection } from "../config/colors";
import { BOARD_THEMES, INK_MODE_AUTO, INK_MODE_FIXED, normalizeBoardTheme } from "../config/themes";
import { configureStrokeRendering } from '../board/objects/strokeRendering.js';
import { buildFormulaFromSemanticSpec } from "../formulas/buildFormulaFromSemanticSpec.js";
import { BOARD_COMMAND_API_ERROR_CODES } from "../board/BoardCommandApi.js";
import { BoardCommandApiRegistry } from "../board/agent/BoardCommandApiRegistry.js";
import { BoardReadiness } from "../board/BoardReadiness.js";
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
import MatrixCellEditor from "../matrices/MatrixCellEditor.vue";
import { creationInkProps } from "../board/objects/creationInk.js";
import { BASE_LINE_WIDTH, DEFAULT_ERASER_WIDTH, DEFAULT_LINE_STYLE, eraserScaleFor, strokeStyleProps } from "../config/lineStyles.js";
import { resolveStampEncoding } from "../stamps/resolveStampEncoding.js";
import { BoardInsertionEditor } from "../board/insertion/BoardInsertionEditor.js";
import { MatrixCellController, CLOSED_MATRIX_CELL_EDITOR } from "../matrices/MatrixCellController.js";
import { BoardHistory } from "../history/BoardHistory.js";
import { BoardSelectionEditor } from "../board/selection/BoardSelectionEditor.js";
import { BoardModifyController } from "../board/interactions/BoardModifyController.js";
import { BoardFieldDropEditor } from "../board/interactions/BoardFieldDropEditor.js";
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
    "addFormulaToCanvas", "replaceFormula", "setMatrixCellLatex", "savePlot", "insertImage", "insertCustomStamp", "bootstrapFromStamp",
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
    eraserWidth: { type: String, default: DEFAULT_ERASER_WIDTH },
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
    installBoardRendering();
    // Services live on `this`, not in data(), so Vue does not proxy them.
    this._createCoreServices();
    this._createPresentationServices();
    this._createEditors();
    // Created on mount, together with the canvas (see initializeCanvas).
    this._shapeGesture = null;
    this._texifyRegion = null;
    this._panGesture = null;
    this._touchNavigation = null;
    this._textInsertion = null;
    this._tools = null;
    this._activeTool = null;
    this._pencilGesture = false;
  },
  methods: {
    /** Kinds, formula rendering, history, readiness, the commit path, analytics. */
    _createCoreServices() {
      this._kindRegistry = this.mathBoardServices.boardKindRegistry;
      this.formulaRenderer = this.mathBoardServices.formulaRenderer;
      this._pendingFormulaRenders = 0;
      this._plotRenderCoordinator = this.mathBoardServices.plotRenderCoordinator;
      // History retains Fabric instances outside reactive Vue data.
      this._boardHistory = new BoardHistory({
        getCanvas: () => this.canvas,
        onDocumentChanged: () => this._notifyDocumentChanged(),
        syncAutoInk: () => this._ink.repaintAutoInk(),
      });
      this.readiness = new BoardReadiness({
        onReadyChanged: (ready) => {
          if (this.canvas?.upperCanvasEl) {
            this.canvas.upperCanvasEl.style.pointerEvents = ready ? '' : 'none';
          }
        },
      });
      this._committer = new BoardCommitter({
        recordCommand: (command, options) => this._boardHistory.record(command, options),
        runWithoutHistory: (change) => this._boardHistory.runSuspended(change),
        onCommitted: (effect) => this._recordUiOperation(effect),
      });
      this._boardAnalytics = createBoardOperationAnalytics({
        trackEvent, trackBoardEngaged, recordProductAction,
      });
    },
    /** How the board looks: ink and theme, viewport, selection panel, endpoint handles. */
    _createPresentationServices() {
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
      this._viewport = new BoardViewportController({
        getCanvas: () => this.canvas,
        measureRoot: () => this.$refs.boardRoot?.getBoundingClientRect() ?? null,
        isSidebarPinned: () => this.sidebarPinned,
        isReady: () => this.sessionReady,
        onViewChanged: () => this.refreshSelectionPanel(),
        onWheelZoom: (zoom) => this.$emit('zoom-changed', zoom),
      });
      this._selectionPanel = new BoardSelectionPanelController({
        getCanvas: () => this.canvas,
        getOverlay: () => this.$refs.selectionOverlay ?? null,
        isAllowed: () => this._selectionPanelAllowed(),
        getState: () => this.selectionPanel,
        setState: (state) => { this.selectionPanel = state; },
      });
      this._endpointHandles = new BoardEndpointHandles({
        getCanvas: () => this.canvas,
        getSelectedTool: () => this.selectedTool,
      });
    },
    /** What changes the board: saved-board session, insertion, selection edits, drags, matrix cells, command APIs. */
    _createEditors() {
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
        getCommandApi: () => this._commandApis.forChannel('ui'),
        getLayoutSafeArea: () => workspaceSafeArea(this.canvas, this.$el.closest('#app')),
        getCreationInk: (type) => this.creationInk(type),
        onFormulaRenderFailed: (mode) => trackEvent(ANALYTICS_EVENTS.FORMULA_RENDER_FAILED, {
          mode: mode === 'edit' ? ANALYTICS_FORMULA_MODES.EDIT : ANALYTICS_FORMULA_MODES.CREATE,
        }),
      });
      this._selectionEditor = new BoardSelectionEditor({
        getCanvas: () => this.canvas,
        history: this._boardHistory,
        boardKindRegistry: this._kindRegistry,
        getDefaultInk: () => this.boardThemeConfig.defaultInk,
        lifecycle: this.readiness,
        committer: this._committer,
      });
      this._modify = new BoardModifyController({
        getCanvas: () => this.canvas,
        history: this._boardHistory,
        committer: this._committer,
        isNewText: (text) => Boolean(this._textInsertion?.owns(text)),
        hidePanel: () => this._hideSelectionPanel(),
        refreshPanel: () => this.refreshSelectionPanel(),
        onTextEditStarted: () => trackEvent(ANALYTICS_EVENTS.TEXT_EDIT_STARTED),
      });
      this._fieldDrop = new BoardFieldDropEditor({
        getCanvas: () => this.canvas,
        kindRegistry: this._kindRegistry,
        getCommandApi: () => this._commandApis.forChannel('ui'),
      });
      this._matrixCells = new MatrixCellController({
        getCanvas: () => this.canvas,
        boardKindRegistry: this._kindRegistry,
        getBoardCommandApi: () => this._commandApis.forChannel('ui'),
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
      this._commandApis = new BoardCommandApiRegistry({
        getCanvas: () => this.canvas,
        kindRegistry: this._kindRegistry,
        readiness: this.readiness,
        history: this._boardHistory,
        ink: this._ink,
        session: this._session,
        formulaRenderer: this.formulaRenderer,
        plotRenderCoordinator: this._plotRenderCoordinator,
        getDefaultInk: () => this.boardThemeConfig.defaultInk,
        buildFormula: (spec) => this._buildFormulaFromSemanticSpec(spec),
        isMutationStable: () => this.sessionReady && this._isBoardInteractionStable(),
        getLayoutSafeArea: () => workspaceSafeArea(this.canvas, this.$el.closest('#app')),
        afterMutation: () => this.refreshSelectionPanel(),
        recordAnalytics: (effect, interactionChannel) => this._boardAnalytics.record(effect, { interactionChannel }),
      });
    },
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
    /** The agent's command API; with a request context, one bound to that request's deadline. */
    getBoardCommandApi(context) {
      return this._commandApis.forAgentRequest(context);
    },
    /** The command API for saved boards by id (desktop and MCP transports). */
    getBoardStoredCommandApi() {
      return this._commandApis.stored();
    },
    getBoardLibrary() {
      return this._session.library();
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
        transform: this._modify.hasPendingTransform(),
        textEdit: this._modify.hasPendingTextEdit(),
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
      if (this._textInsertion?.hasPending() || this._modify.hasPendingTransform() || this._modify.hasPendingTextEdit()) return false;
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
      if (this.selectionPanelSuspended || this._modify.isDragging() || this._panGesture?.isActive()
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
    /** A drag ended: a formula or text dropped on a matrix cell or graph goes into it; anything else is a move. */
    onObjectMoving(event) {
      if (event?.transform?.action !== "drag" || !event.e) return;
      if (this._fieldDrop.showHint(event.target, this.canvas.getScenePoint(event.e))) this.canvas.requestRenderAll();
    },
    onObjectModified(event) {
      if (this._fieldDrop.clearHint()) this.canvas.requestRenderAll();
      const dropped = event?.transform?.action === "drag" ? event.target : null;
      const field = dropped && event.e ? this._fieldDrop.findField(dropped, this.canvas.getScenePoint(event.e)) : null;
      if (!field) {
        this._modify.onObjectModified(event);
        return;
      }
      this._modify.discardFinishedTransform();
      this._fieldDrop.attach(field)
        .catch((error) => console.error("Could not put the dropped object into the field.", error))
        .finally(() => this.refreshSelectionPanel());
    },
    onSelectionPointerUp() {
      this._pencilGesture = false;
      if (this._fieldDrop.clearHint()) this.canvas.requestRenderAll();
      this._modify.onPointerUp();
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
    /** Locks or unlocks the selected picture (one undo step). */
    setSelectedImageLocked(locked) {
      const changed = this._selectionEditor.setImageLocked(locked);
      this.refreshSelectionPanel();
      return changed;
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
      this._modify.reset();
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
      if (this.selectedTool !== 'formula') return;
      const pointer = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      // On a matrix, the formula goes into the clicked cell.
      const cell = this._matrixCells.cellAt(opt.target, pointer);
      if (cell) {
        this.requestMatrixCellFormula(cell);
        return;
      }
      if (opt.target) return;
      this.$emit('request-formula', { x: pointer.x, y: pointer.y });
    },
    /** Opens the formula editor on a matrix cell; App puts the result back with setMatrixCellLatex(). */
    requestMatrixCellFormula(cell) {
      this.$emit('edit-matrix-cell-formula', { latex: cell.text, cell: { id: cell.id, row: cell.row, col: cell.col } });
    },
    setMatrixCellLatex(cell, latex) {
      return this._matrixCells.setCellText(cell, latex);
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
    // the entry points the template and the Matrix tool use.
    onMatrixToolPointerDown(opt) {
      return this._matrixCells.onToolPointerDown(opt);
    },
    onMatrixCellKeydown(event) {
      this._matrixCells.onCellKeydown(event);
    },
    onMatrixCellBlur() {
      this._matrixCells.onCellBlur();
    },
    requestPlotEdit(object) {
      this.$emit('edit-plot', { spec: plotSemanticProps(object.plotSpec), id: getMathBoardObjectId(object) });
    },
    /** Saves a graph from the graph dialog: updates graph `id`, or inserts one at `position`. */
    savePlot(spec, id, position) {
      return this._insertion.savePlot(spec, id, position);
    },
    /** Paint for a new element of `type`: the toolbar colour unless the type opts out. */
    creationInk(type) {
      return creationInkProps(type, this.selectedColor);
    },
    /** Inserts a formula from the formula dialog. Resolves false if it could not be rendered. */
    addFormulaToCanvas(formulaData, position) {
      return this._insertion.insertFormula(formulaData.latex, position);
    },
    /** New LaTeX for a formula on the board. Resolves false if it could not be rendered. */
    replaceFormula(existing, formulaData) {
      return this._insertion.replaceFormula(toRaw(existing), formulaData.latex);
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
        result = await this._commandApis.forChannel('ui').replaceWithFormula(ids, { type: 'formula', latex }, {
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
    /** Switches the canvas to a tool from the rail (see board/tools/createBoardTools.js). */
    applyTool(newTool) {
      if (!this.canvas) return;

      // Switching tools during endpoint editing must roll back the whole drag
      // before the native controls are restored, even while the mouse is down.
      this._modify.cancelEndpointDrag();
      this._activeTool?.deactivate();
      if (!['select', 'matrix', 'formula'].includes(newTool)) this._matrixCells.commitCell(null);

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
      if (this._modify.cancelEndpointDrag()) return true;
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
      this._modify.reset();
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
    /**
     * Subscribes the board to Fabric's events. Every subscription is kept so
     * beforeUnmount can remove exactly what was added.
     */
    _listenToCanvas() {
      const canvas = this.canvas;
      const listeners = [
        // Pencil strokes: the ink mode is set before the path is added; the
        // finished path is committed once "path:created" fires.
        ['before:path:created', this.markPathInk],
        ['path:created', this.onPathCreated],
        ['object:added', this.configureObjectHitTesting],
        ['object:added', this.configureObjectRendering],
        // Drags, resizes and text edits become undo steps.
        ['before:transform', (event) => this._modify.onBeforeTransform(event)],
        ['object:modified', (event) => this.onObjectModified(event)],
        ['text:editing:entered', (event) => this._modify.onTextEditingEntered(event)],
        ['text:editing:exited', (event) => this._modify.onTextEditingExited(event)],
        ['selection:created', this.onSelectionChanged],
        ['selection:updated', this.onSelectionChanged],
        ['selection:cleared', this.onSelectionCleared],
        ['mouse:down', this.onPencilPointerDown],
        ['mouse:up', this.onSelectionPointerUp],
        ['mouse:dblclick', this.onDoubleClick],
        ['mouse:move', (event) => { if (event.scenePoint) this._lastPointerScene = event.scenePoint; }],
        // Matrix cells: the HTML cell input follows the canvas.
        ['mouse:down:before', (event) => this._matrixCells.onPointerDownBefore(event)],
        ['mouse:up', (event) => this._matrixCells.onPointerUp(event)],
        ['after:render', () => this._matrixCells.positionEditor()],
        // Dragging a formula or text over a matrix cell or graph highlights where it would go.
        ['object:moving', (event) => this.onObjectMoving(event)],
        ['after:render', (event) => this._fieldDrop.drawHint(event?.ctx)],
        // Every Fabric event is also re-emitted as a Vue event (object:added -> object-added).
        ...CANVAS_EVENTS.map((event) => [event, (payload) => this.$emit(event.replace(/:/g, '-'), payload)]),
      ];
      this._canvasListeners = listeners.map(([event, handler]) => canvas.on(event, handler));
      this._onPointerLeave = () => { this._lastPointerScene = null; };
      canvas.upperCanvasEl?.addEventListener('pointerleave', this._onPointerLeave);
      window.addEventListener('resize', this.updateCanvasSize);
    },
    /** Double-click: edit text, a graph, a matrix cell or a formula; select a locked picture. */
    onDoubleClick(event) {
      const { target } = event;
      if (this.selectedTool === 'graph' || !target) return;
      const kinds = this._kindRegistry;
      if (target.isType(...FILL_INK_TYPES) && target.editable) {
        target.enterEditing();
        target.selectAll();
      } else if (kinds.isPlot(target)) {
        this.requestPlotEdit(target);
      } else if (kinds.isMatrix(target)) {
        this._matrixCells.onDoubleClick(target, event);
      } else if (kinds.isImage(target) && target.mathboardLocked && this.selectedTool === 'select') {
        // A locked picture ignores clicks and selection boxes; double-click
        // selects it on purpose so the panel can offer Unlock.
        this.canvas.setActiveObject(target);
        this.canvas.requestRenderAll();
        this.refreshSelectionPanel();
      } else if (kinds.isFormula(target)) {
        this.$emit('edit-formula', {
          latex: target.latex,
          position: { x: target.left, y: target.top },
          fabricObject: target,
        });
      }
    },
    /** Creates the Fabric canvas and everything that works on it. Runs once, on mount. */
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
      this._bigBoardCaches = installBigBoardCaches(this.canvas, {
        isStroke: (object) => this._kindRegistry.isPath(object),
      });
      this._commandApis.forChannel('local_agent');
      this._createGestureControllers();
      this._createTools();
      this._ink.setupBrush();
      this._ink.paintBackground();
      this._ink.applySelectionChrome();
      this._listenToCanvas();
      this.canvas.forEachObject((target) => this.configureObjectHitTesting({ target }));
      this.applyToolCursor(this.selectedTool);
    },
    /** The pointer gestures behind the tools: shapes, Texify region, eraser, laser, pan, touch, text. */
    _createGestureControllers() {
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
        spatialIndex: this._bigBoardCaches.spatialIndex,
      });
      this._eraser.setScale(eraserScaleFor(this.eraserWidth));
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
    },
    /** One BoardTool per rail button (see board/tools/createBoardTools.js). */
    _createTools() {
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
        cancels: { matrix: () => this._matrixCells.cancelPlacement() },
      });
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
    this._bigBoardCaches?.dispose();
    this.$refs.boardRoot.removeEventListener('wheel', this.onWheelZoom);
    this._boardResizeObserver?.disconnect();
    this._session.dispose();
    this._canvasListeners?.forEach((unsubscribe) => unsubscribe());
    this.canvas.upperCanvasEl?.removeEventListener('pointerleave', this._onPointerLeave);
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
    eraserWidth(widthId) {
      this._eraser?.setScale(eraserScaleFor(widthId));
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
      // Picking the Formula tool while a matrix cell is selected edits that cell's formula.
      const cell = newTool === 'formula' ? this._matrixCells?.activeCell() : null;
      this._eraser?.stopPenEraser();
      this.applyTool(newTool);
      if (cell) this.requestMatrixCellFormula(cell);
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

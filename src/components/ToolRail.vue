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
  <div class="left-chrome">
    <div class="tools-panel" role="toolbar" aria-label="Drawing tools">
      <button
        type="button"
        class="tool-button tool-button--shortcut"
        :class="{ selected: selected === 'select' }"
        :aria-pressed="selected === 'select'"
        aria-label="Select"
        title="Select (V)"
        @click="select('select')"
      >
        <font-awesome-icon :icon="['fas', 'mouse-pointer']" />
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('select') }}</span>
      </button>
      <button
        type="button"
        class="tool-button tool-button--shortcut"
        :class="{ selected: selected === 'pan' }"
        :aria-pressed="selected === 'pan'"
        aria-label="Pan"
        title="Pan (H · hold Space)"
        @click="select('pan')"
      >
        <font-awesome-icon :icon="['far', 'hand-paper']" />
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('pan') }}</span>
      </button>
      <!-- Pen and its laser mode (Shift+P) share one rail button. -->
      <div
        class="tool-menu"
        @mouseenter="onMenuHover('pen', true)"
        @mouseleave="onMenuHover('pen', false)"
        data-menu="pen"
        @focusout="onMenuFocusOut('pen', $event)"
      >
        <button
          type="button"
          class="tool-button tool-button--shortcut"
          :class="{ selected: isPenFamily }"
          :aria-pressed="isPenFamily"
          aria-label="Pen"
          aria-controls="pen-options"
          :aria-expanded="showPenSubmenu && isPenFamily"
          :title="selected === 'laser' ? 'Laser pointer (Shift+P)' : 'Pen (P)'"
          @click="openPenMenu"
        >
          <svg v-if="selected === 'laser'" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="currentColor" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></svg>
          <font-awesome-icon v-else :icon="['fas', 'pencil-alt']" />
          <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('pencil') }}</span>
        </button>

        <transition name="fade">
          <div
            v-if="showPenSubmenu && isPenFamily"
            id="pen-options"
            class="shapes-submenu pen-submenu"
            role="group"
            aria-label="Pen options"
            @click.stop
          >
            <button
              type="button"
              class="submenu-button"
              :class="{ 'selected-shape': selected === 'pencil' }"
              :aria-pressed="selected === 'pencil'"
              aria-label="Pen mode"
              title="Pen (P)"
              @click="choosePenMode('pencil')"
            >
              <font-awesome-icon :icon="['fas', 'pencil-alt']" />
            </button>
            <button
              type="button"
              class="submenu-button laser-option"
              :class="{ 'selected-shape': selected === 'laser' }"
              :aria-pressed="selected === 'laser'"
              aria-label="Laser pointer"
              title="Laser pointer (Shift+P): fades after 5 s, not saved"
              @click="choosePenMode('laser')"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="#ff2a2a" stroke="none" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></svg>
            </button>
          </div>
        </transition>
      </div>
      <button
        type="button"
        class="tool-button tool-button--shortcut"
        :class="{ selected: selected === 'eraser' }"
        :aria-pressed="selected === 'eraser'"
        aria-label="Eraser"
        title="Eraser (E)"
        @click="select('eraser')"
      >
        <font-awesome-icon :icon="['fas', 'eraser']" />
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('eraser') }}</span>
      </button>
      <button
        type="button"
        class="tool-button tool-button--shortcut tool-secondary"
        :class="{ selected: selected === 'font' }"
        :aria-pressed="selected === 'font'"
        aria-label="Text"
        title="Text (T)"
        @click="select('font')"
      >
        <font-awesome-icon :icon="['fas', 'font']" />
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('font') }}</span>
      </button>
      <button
        type="button"
        class="tool-button tool-button--shortcut tool-secondary"
        :class="{ selected: selected === 'texify' }"
        :aria-pressed="selected === 'texify'"
        aria-label="Texify"
        title="Texify (X)"
        @click="select('texify')"
      >
        <!-- Handwriting turning into typeset math; distinct from the Stamps wand and the Pen. -->
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 18c1.5-3 3-3 3.5-1s2 2 3-1 2-2 2.5 0" /><path d="M12.5 12.5l3-3m0 0h-2.5m2.5 0V12" /><path d="M15 5h2l2 7 2.5-10H23" /></svg>
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('texify') }}</span>
      </button>
      <button
        type="button"
        class="tool-button tool-button--shortcut tool-secondary"
        :class="{ selected: selected === 'formula' }"
        :aria-pressed="selected === 'formula'"
        aria-label="Formula"
        title="Formula (F)"
        @click="select('formula')"
      >
        <font-awesome-icon :icon="['fas', 'square-root-alt']" />
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('formula') }}</span>
      </button>

      <button type="button" class="tool-button tool-button--shortcut tool-secondary"
        :class="{ selected: selected === 'graph' }" :aria-pressed="selected === 'graph'"
        aria-label="Graph" title="Graph (G)" @click="select('graph')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 3v18h18M5 8c3 0 3 9 7 9s4-12 9-12" /></svg>
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('graph') }}</span>
      </button>
      <button type="button" class="tool-button tool-button--shortcut tool-secondary"
        :class="{ selected: selected === 'matrix' }" :aria-pressed="selected === 'matrix'"
        aria-label="Matrix" title="Matrix (M)" @click="select('matrix')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3H4v18h3M17 3h3v18h-3" /><path d="M9 8h.01M15 8h.01M9 16h.01M15 16h.01" stroke-width="2.6" /></svg>
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('matrix') }}</span>
      </button>
      <div
        class="tool-menu tool-secondary"
        @mouseenter="onMenuHover('shapes', true)"
        @mouseleave="onMenuHover('shapes', false)"
        data-menu="shapes"
        @focusout="onMenuFocusOut('shapes', $event)"
      >
        <button
          type="button"
          class="tool-button tool-button--shortcut"
          :class="{ selected: selected === 'shapes' }"
          :aria-pressed="selected === 'shapes'"
          aria-label="Shapes"
          aria-controls="shape-options"
          :aria-expanded="showShapesSubmenu && selected === 'shapes'"
          title="Shapes (S)"
          @click="openShapesMenu"
        >
          <font-awesome-icon :icon="['fas', 'shapes']" />
          <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('shapes') }}</span>
        </button>

        <transition name="fade">
          <div
            v-if="showShapesSubmenu && selected === 'shapes'"
            id="shape-options"
            class="shapes-submenu"
            role="group"
            aria-label="Shape options"
            @click.stop
          >
            <button
              type="button"
              class="submenu-button"
              :class="{ 'selected-shape': selectedShape === 'rectangle' }"
              :aria-pressed="selectedShape === 'rectangle'"
              aria-label="Rectangle"
              title="Rectangle (R)"
              @click="selectShape('rectangle')"
            >
              <font-awesome-icon :icon="['far', 'square']" />
            </button>
            <button
              type="button"
              class="submenu-button"
              :class="{ 'selected-shape': selectedShape === 'ellipse' }"
              :aria-pressed="selectedShape === 'ellipse'"
              aria-label="Ellipse"
              title="Ellipse (C)"
              @click="selectShape('ellipse')"
            >
              <font-awesome-icon :icon="['far', 'circle']" />
            </button>
            <button
              type="button"
              class="submenu-button line-icon"
              :class="{ 'selected-shape': selectedShape === 'arrow' }"
              :aria-pressed="selectedShape === 'arrow'"
              aria-label="Line"
              title="Line (L)"
              @click="selectShape('arrow')"
            >
              |
            </button>
            <button
              type="button"
              class="submenu-button line-icon"
              :class="{ 'selected-shape': selectedShape === 'vector-arrow' }"
              :aria-pressed="selectedShape === 'vector-arrow'"
              aria-label="Arrow"
              title="Arrow (A)"
              @click="selectShape('vector-arrow')"
            >
              <font-awesome-icon :icon="['fas', 'arrow-right']" />
            </button>
          </div>
        </transition>
      </div>

      <!-- Before Stamps: in the two-column rail Stamps then sits in the right column,
           so nothing lies between it and its menu. -->
      <button type="button" class="tool-button tool-secondary" aria-label="Picture"
        title="Add a picture or PDF page (or paste / drop it on the board)" @click="$emit('insert-picture')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4z" /><path d="m4 16 5-5 4 4 2-2 5 5" /><path d="M15.5 9.5h.01" stroke-width="2.6" /></svg>
      </button>
      <div
        class="tool-menu tool-secondary"
        @mouseenter="onMenuHover('kits', true)"
        @mouseleave="onMenuHover('kits', false)"
        data-menu="kits"
        @focusout="onMenuFocusOut('kits', $event)"
      >
        <button
          type="button"
          class="tool-button"
          :class="{ selected: selected === 'stamps' }"
          :aria-pressed="selected === 'stamps'"
          aria-label="Stamps"
          aria-controls="stamp-options"
          :aria-expanded="showKitsSubmenu && selected === 'stamps'"
          title="Stamps: pick one, then click the board to place it"
          @click="openStampsMenu"
        >
          <font-awesome-icon :icon="['fas', 'wand-magic-sparkles']" />
        </button>
        <transition name="fade">
          <div
            v-if="showKitsSubmenu && selected === 'stamps'"
            id="stamp-options"
            class="shapes-submenu kits-submenu"
            role="group"
            aria-label="Stamp kits"
            @click.stop
          >
            <button
              v-for="kit in stampKits"
              :key="kit.id"
              type="button"
              class="submenu-button"
              :class="{ 'selected-shape': selectedKit === kit.id }"
              :aria-pressed="selectedKit === kit.id"
              :aria-label="kit.label"
              :title="`${kit.label}: click the board to place it`"
              @click="chooseKit(kit.id)"
            >
              <font-awesome-icon
                :icon="kit.id === 'unitCircle' ? ['fas', 'circle-notch'] : ['fas', 'border-all']"
              />
            </button>
            <button
              v-for="stamp in customStamps"
              :key="stamp.id"
              type="button"
              class="submenu-button custom-stamp-button"
              :class="{ 'selected-shape': selectedKit === stamp.id }"
              :aria-pressed="selectedKit === stamp.id"
              :aria-label="stamp.label"
              :title="`${stamp.label}${stamp.shortcut ? ` (${formatShortcut(stamp.shortcut)})` : ''}: click the board to place it`"
              @click="chooseKit(stamp.id)"
            >
              <font-awesome-icon :icon="['fas', 'stamp']" />
              <span class="custom-stamp-label">{{ stamp.label }}</span>
            </button>
            <button
              type="button"
              class="submenu-button"
              aria-label="Stamp settings"
              title="Stamp settings: rename, delete, keyboard shortcuts"
              @click="openStampSettings"
            >
              <font-awesome-icon :icon="['fas', 'gear']" />
            </button>
          </div>
        </transition>
      </div>
    </div>

    <div
      class="color-panel"
      @mouseenter="showColorPopover = true"
      @mouseleave="showColorPopover = false"
      :title="isEraser ? 'Eraser size' : 'Pen color'"
    >
      <span
        v-if="isEraser"
        class="color-indicator eraser-size-indicator"
        role="img"
        aria-label="Eraser size"
      ><span :style="eraserIndicatorStyle"></span></span>
      <span
        v-else
        class="color-indicator"
        :class="{ white: isLightDisplayColor }"
        :style="{ background: displayColor }"
        role="img"
        aria-label="Pen color"
      ></span>

      <transition name="fade">
        <div
          v-if="showColorPopover"
          class="color-popover"
          @click.stop
        >
          <!-- The eraser has no colour or line style: only its size. -->
          <div v-if="isEraser" class="color-popover-row line-style-row" role="group" aria-label="Eraser sizes">
            <button
              v-for="width in lineWidths"
              :key="width.id"
              type="button"
              class="line-style-option"
              :class="{ selected: eraserWidth === width.id }"
              :aria-label="`${width.label} eraser`"
              :title="`${width.label} eraser`"
              :aria-pressed="eraserWidth === width.id"
              @click="$emit('eraser-width-selected', width.id)"
            >
              <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                <circle cx="14" cy="10" :r="eraserPreviewRadius(width.id)" fill="none" stroke="currentColor"
                  stroke-width="1.5" />
              </svg>
            </button>
          </div>
          <template v-else>
          <div class="color-popover-row" role="group" aria-label="Pen colors">
            <button
              v-for="preset in colorPresets"
              :key="preset.id"
              type="button"
              class="swatch"
                :class="{
                  selected: isPresetSelected(preset),
                  white: (preset.id === 'main' && mainInkIsLight) || preset.id === 'yellow',
                }"
              :style="{ background: swatchColor(preset) }"
              :aria-label="preset.label"
              :title="`${preset.label} (${presetShortcut(preset)})`"
              :aria-pressed="isPresetSelected(preset)"
              @click="chooseColor(preset.value)"
            ></button>
          </div>
          <!-- Line style for new strokes and shapes, and the selection. -->
          <div class="color-popover-row line-style-row" role="group" aria-label="Line styles">
            <button
              v-for="dash in lineDashes"
              :key="dash.id"
              type="button"
              class="line-style-option"
              :class="{ selected: lineStyle.dash === dash.id }"
              :aria-label="`${dash.label} line`"
              :title="`${dash.label} line`"
              :aria-pressed="lineStyle.dash === dash.id"
              @click="$emit('line-style-selected', { dash: dash.id })"
            >
              <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                <line x1="4" y1="10" x2="24" y2="10" stroke="currentColor" stroke-width="2" stroke-linecap="round"
                  :stroke-dasharray="previewDash(dash.id, 'fine')" />
              </svg>
            </button>
            <span class="line-style-divider" aria-hidden="true"></span>
            <button
              v-for="width in lineWidths"
              :key="width.id"
              type="button"
              class="line-style-option"
              :class="{ selected: lineStyle.width === width.id }"
              :aria-label="`${width.label} thickness`"
              :title="`${width.label} thickness`"
              :aria-pressed="lineStyle.width === width.id"
              @click="$emit('line-style-selected', { width: width.id })"
            >
              <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                <line x1="5" y1="10" x2="23" y2="10" stroke="currentColor" stroke-linecap="round"
                  :stroke-width="previewWidth(width.id)" />
              </svg>
            </button>
          </div>
          </template>
        </div>
      </transition>
    </div>

  </div>
</template>

<script>
/*
 * ToolRail: the fixed strip of tool buttons (pen, shapes, text, stamps...),
 * the colour palette and the line style row. It only emits choices; App
 * passes them to BoardCanvas, which applies them.
 */
import { getToolShortcutHint } from '../config/shortcuts.js'
import { COLOR_PRESETS } from '../config/colors.js'
import { DEFAULT_ERASER_WIDTH, DEFAULT_LINE_STYLE, LINE_DASHES, LINE_WIDTHS } from '../config/lineStyles.js'
import { listKits } from '../stamps/registry.js'
import { customStampLibrary } from '../stamps/customStampStore.js'
import { formatShortcut } from '../stamps/stampShortcuts.js'

export default {
  name: "ToolRail",
  props: {
    selectedTool: {
      type: String,
      default: 'select'
    },
    selectedShape: {
      type: String,
      default: 'rectangle'
    },
    selectedKit: {
      type: String,
      default: null
    },
    selectedColor: {
      type: String,
      default: null
    },
    displayColor: {
      type: String,
      default: '#000000'
    },
    mainColor: {
      type: String,
      default: '#000000'
    },
    mainInkIsLight: {
      type: Boolean,
      default: false
    },
    lineStyle: {
      type: Object,
      default: () => ({ ...DEFAULT_LINE_STYLE })
    },
    eraserWidth: {
      type: String,
      default: DEFAULT_ERASER_WIDTH
    }
  },
  emits: [
    'tool-selected',
    'shape-selected',
    'color-selected',
    'line-style-selected',
    'eraser-width-selected',
    'kit-selected',
    'manage-stamps',
    'insert-picture',
  ],
  data() {
    return {
      selected: "select",
      showShapesSubmenu: false,
      showPenSubmenu: false,
      showKitsSubmenu: false,
      // A submenu opened by a click stays open while the pointer crosses other
      // rail buttons; Escape, a click elsewhere or picking an item closes it.
      pinnedMenu: null,
      showColorPopover: false,
      lineDashes: LINE_DASHES,
      lineWidths: LINE_WIDTHS,
      colorPresets: COLOR_PRESETS,
      stampKits: listKits(),
      customStamps: customStampLibrary.items,
      pencil: {
        width: 10,
        color: "(187, 187, 187)",
      },
      pan: {
      },
      text: {
      },
    };
  },
  mounted() {
    this.onViewportResize = () => this.syncToolLayout();
    window.addEventListener('resize', this.onViewportResize);
    window.visualViewport?.addEventListener('resize', this.onViewportResize);
    // Only the window and the view controls decide the layout. Watching the rail
    // itself let its own hover and pointer-type changes flip the columns.
    this.layoutObserver = new ResizeObserver(this.onViewportResize);
    this.$nextTick(() => {
      const viewControls = document.querySelector('.zoom-panel');
      if (viewControls) this.layoutObserver?.observe(viewControls);
      this.syncToolLayout();
    });
    this.onDocumentPointerDown = (event) => {
      if (!this.pinnedMenu) return;
      const menu = this.$el?.querySelector?.(`[data-menu="${this.pinnedMenu}"]`);
      if (menu && menu.contains(event.target)) return;
      this.closeMenus();
    };
    this.onDocumentKeyDown = (event) => {
      if (event.key === 'Escape' && this.pinnedMenu) this.closeMenus();
    };
    // Capture phase: the board canvas stops some pointer events from bubbling.
    document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.addEventListener('keydown', this.onDocumentKeyDown, true);
    document.fonts?.ready.then(() => {
      if (this.$el?.isConnected) this.syncToolLayout();
    });
  },
  beforeUnmount() {
    window.removeEventListener('resize', this.onViewportResize);
    window.visualViewport?.removeEventListener('resize', this.onViewportResize);
    this.layoutObserver?.disconnect();
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.removeEventListener('keydown', this.onDocumentKeyDown, true);
  },
  computed: {
    isPenFamily() {
      return this.selected === 'pencil' || this.selected === 'laser';
    },
    isEraser() {
      return this.selected === 'eraser';
    },
    eraserIndicatorStyle() {
      const size = Math.min(2 * this.eraserPreviewRadius(this.eraserWidth), 18);
      return { width: `${size}px`, height: `${size}px` };
    },
    isLightDisplayColor() {
      return this.selectedColor === null && this.mainInkIsLight;
    },
  },
  methods: {
    getToolShortcutHint,
    syncToolLayout() {
      const rail = this.$el;
      if (!rail?.isConnected) return;

      const modes = ['tools-dense', 'tools-two-column', 'tools-compact'];
      const previous = modes.find((mode) => rail.classList.contains(mode)) || 'single';
      const viewControls = document.querySelector('.zoom-panel');
      const availableBottom = viewControls?.getBoundingClientRect().top ?? window.innerHeight - 12;
      // Measure each layout's natural height without painting in between.
      const bottomFor = (mode) => {
        rail.classList.remove(...modes);
        if (mode !== 'single') rail.classList.add(mode);
        return rail.getBoundingClientRect().bottom;
      };
      // Hysteresis: a layout the rail already uses keeps it until it misses by
      // a clear margin, so a few pixels of jitter never flip the rail back and forth.
      const fits = (mode) => bottomFor(mode) <= availableBottom - (mode === previous ? 8 : 32);
      let mode = 'tools-compact';
      if (fits('single')) mode = 'single';
      else if (window.matchMedia('(pointer: fine)').matches && fits('tools-dense')) mode = 'tools-dense';
      // Fork build: two columns keep every tool at full size before hiding any.
      else if (window.innerWidth > 600 && fits('tools-two-column')) mode = 'tools-two-column';
      rail.classList.remove(...modes);
      if (mode !== 'single') rail.classList.add(mode);
      if (mode === 'tools-compact') {
        this.closeMenus();
        this.showColorPopover = false;
      }
    },
    /** Menu previews: a readable 2 / 3.5 / 5.5 px instead of the board's sizes. */
    previewWidth(widthId) {
      return { fine: 2, medium: 3.5, bold: 5.5 }[widthId] ?? 2;
    },
    previewDash(dashId, widthId) {
      const w = this.previewWidth(widthId);
      if (dashId === 'dashed') return `${2 * w} ${2.5 * w}`;
      if (dashId === 'dotted') return `0 ${2.5 * w}`;
      return null;
    },
    select: function (element) {
      this.selected = element;
      this.$emit('tool-selected', element);
      if (element === 'shapes') {
        this.$emit('shape-selected', this.selectedShape);
      }
    },
    menuFlag(name) {
      return { pen: 'showPenSubmenu', shapes: 'showShapesSubmenu', kits: 'showKitsSubmenu' }[name];
    },
    /** Hover opens a menu and leaving closes it, unless a click pinned a menu. */
    onMenuHover(name, entering) {
      if (this.pinnedMenu) {
        if (this.pinnedMenu !== name) return;
        if (!entering) return;
      }
      this[this.menuFlag(name)] = entering;
    },
    pinMenu(name) {
      this.pinnedMenu = name;
      for (const other of ['pen', 'shapes', 'kits']) {
        this[this.menuFlag(other)] = other === name;
      }
    },
    closeMenus() {
      this.pinnedMenu = null;
      this.showShapesSubmenu = false;
      this.showPenSubmenu = false;
      this.showKitsSubmenu = false;
    },
    /** After a choice the menu stays only while the pointer is still over it. */
    releaseMenu(name) {
      if (this.pinnedMenu === name) this.pinnedMenu = null;
      const wrapper = this.$el?.querySelector?.(`[data-menu="${name}"]`);
      if (!wrapper?.matches(':hover')) this[this.menuFlag(name)] = false;
    },
    /**
     * Every rail button with a submenu works the same way: a click selects its
     * tool and pins the submenu open; a second click on the button closes it.
     */
    openMenuTool(name, tool) {
      // Only a pinned menu toggles closed: a menu shown by hover gets pinned.
      const wasPinned = this.pinnedMenu === name && this.selected === tool;
      this.select(tool);
      if (wasPinned) this.closeMenus();
      else this.pinMenu(name);
    },
    openShapesMenu() {
      this.openMenuTool('shapes', 'shapes');
    },
    /** The rail button keeps the current mode (pen or laser); the submenu switches. */
    openPenMenu() {
      this.openMenuTool('pen', this.isPenFamily ? this.selected : 'pencil');
    },
    choosePenMode(mode) {
      this.select(mode);
      this.releaseMenu('pen');
    },
    openStampsMenu() {
      this.openMenuTool('kits', 'stamps');
    },
    /** Keyboard users: focus leaving a menu closes it. */
    onMenuFocusOut(name, event) {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      // Pointer clicks are handled by the document listener; a null target
      // here usually means a click on something that does not take focus.
      if (this.pinnedMenu === name && !event.relatedTarget) return;
      if (this.pinnedMenu === name) this.pinnedMenu = null;
      this[this.menuFlag(name)] = false;
    },
    selectShape: function (shape) {
      this.$emit('shape-selected', shape);
      this.releaseMenu('shapes');
    },
    chooseKit(kitId) {
      this.$emit('kit-selected', kitId);
      this.releaseMenu('kits');
    },
    openStampSettings() {
      this.closeMenus();
      this.$emit('manage-stamps');
    },
    formatShortcut,
    eraserPreviewRadius(widthId) {
      return { fine: 3, medium: 5.5, bold: 8.5 }[widthId] ?? 3;
    },
    swatchColor(preset) {
      return preset.value ?? this.mainColor;
    },
    isPresetSelected(preset) {
      if (preset.value === null) return this.selectedColor === null;
      return this.selectedColor === preset.value;
    },
    chooseColor(value) {
      this.$emit('color-selected', value);
    },
    presetShortcut(preset) {
      const index = this.colorPresets.findIndex((entry) => entry.id === preset.id);
      return index >= 0 ? String(index + 1) : '';
    },
  },
  watch: {
    selectedTool(newTool) {
      this.selected = newTool;
    },
    selected(tool) {
      // A shortcut that leaves the pinned menu's tool also unpins it.
      if (this.pinnedMenu === 'pen' && tool !== 'pencil' && tool !== 'laser') this.closeMenus();
      if (this.pinnedMenu === 'shapes' && tool !== 'shapes') this.closeMenus();
      if (this.pinnedMenu === 'kits' && tool !== 'stamps') this.closeMenus();
    },
  }
};
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
.left-chrome {
  position: absolute;
  z-index: 10;
  left: 12px;
  top: max(15vh, 100px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

@media (max-width: 600px) {
  .left-chrome { top: 154px; }
}

.tools-panel {
  background: var(--surface-primary);
  color: var(--text-primary);
  border-radius: 8px;
  padding: 8px 6px;
  border: none;
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tool-menu {
  position: relative;
}

.tool-button,
.submenu-button {
  appearance: none;
  box-sizing: border-box;
  border: 0;
  background: transparent;
  color: var(--icon-color);
  font: inherit;
  cursor: pointer;
  padding: 8px 12px;
  border-radius: 6px;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}

.tool-button--shortcut {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 100%;
  min-height: 44px;
  padding: 5px 12px;
}

.tool-shortcut-hint {
  position: absolute;
  right: 4px;
  bottom: 4px;
  color: var(--text-placeholder);
  font-size: 11px;
  line-height: 1;
  font-weight: 300;
  pointer-events: none;
}

/* Preserve selected-tool contrast while keeping idle hints subdued. */
.tool-button.selected .tool-shortcut-hint {
  color: inherit;
}

#app[data-theme="dark"] .tool-button:not(.selected) .tool-shortcut-hint {
  color: var(--text-muted);
}

/* Selected hints stay dimmer than their icons but legible on the dark highlight. */
#app[data-theme="dark"] .tool-button.selected .tool-shortcut-hint {
  color: var(--text-secondary);
}

/* A desktop density step fits the extra Graph action before hiding tools.
   Coarse pointers keep their incumbent hit targets. */
@media (pointer: fine) and (max-height: 700px) {
  .left-chrome.tools-dense .tools-panel { gap: 2px; padding-block: 6px; }
  .left-chrome.tools-dense .tool-button { padding-block: 6px; }
}

/* Fork build: Texify and Matrix make the rail too tall for 720p screens. Rather
   than squeezing every button below a comfortable pen target, lay the rail out
   in two columns before falling back to the three-tool compact rail. */
.left-chrome.tools-two-column .tools-panel {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 2px;
}
.left-chrome.tools-two-column .tool-button--shortcut { padding-inline: 10px; }

/* Keep the original compact targets when hints would crowd the rail. */
@media (max-height: 700px), (max-width: 600px), (pointer: coarse) {
  .tool-button--shortcut {
    display: inline-block;
    min-height: 0;
    padding: 8px 12px;
  }

  .tool-shortcut-hint {
    display: none;
  }
}

.tool-button:hover,
.submenu-button:hover {
  background-color: var(--hover-bg);
  transform: translateY(-1px);
}

.tool-button:focus-visible,
.submenu-button:focus-visible {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}

.tool-button.selected {
  background-color: var(--selected-bg);
  color: var(--selected-text);
  box-shadow: var(--selected-shadow);
}

.shapes-submenu {
  position: absolute;
  left: 100%;
  top: -2px;
  margin-left: 10px;
  background: var(--surface-primary);
  border: none;
  border-radius: 8px;
  display: flex;
  flex-direction: row;
  padding: 6px 4px;
  white-space: nowrap;
  box-shadow: var(--panel-shadow);
}

.submenu-button {
  padding: 6px 10px;
  border-radius: 5px;
}

/* Normalize the Shapes targets while preserving Stamp kit sizing. */
.shapes-submenu:not(.kits-submenu) .submenu-button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 32px;
  padding: 6px;
}

/* The pen sits in the rail's left column in the two-column layout: open its
   menu flush against the button and above the neighbouring tool, so moving
   the pointer onto it never crosses another button. */
.shapes-submenu.pen-submenu,
.shapes-submenu.kits-submenu {
  z-index: 5;
  margin-left: 2px;
}

.custom-stamp-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 160px;
}

.custom-stamp-label {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
}

.submenu-button.selected-shape {
  background-color: var(--selected-bg);
  color: var(--selected-text);
  box-shadow: var(--selected-shadow);
}

.submenu-button.line-icon {
  font-size: 15px;
  font-weight: bold;
  line-height: 1;
}

.fade-enter-active, .fade-leave-active {
  transition: opacity 0.2s;
}

.fade-enter-from, .fade-leave-to {
  opacity: 0;
}

.color-panel {
  position: relative;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: var(--surface-primary);
  box-shadow: var(--panel-shadow);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.color-indicator {
  display: block;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: none;
}

.eraser-size-indicator {
  display: flex;
  align-items: center;
  justify-content: center;
}

.eraser-size-indicator > span {
  display: block;
  border-radius: 50%;
  border: 1.5px solid currentColor;
  box-sizing: border-box;
}

.color-indicator.white,
.swatch.white {
  border: 1px solid var(--border-color);
  box-sizing: border-box;
}

.color-popover {
  position: absolute;
  left: 100%;
  top: -2px;
  transform: none;
  margin-left: 10px;
  background: var(--surface-primary);
  border: none;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  padding: 6px 4px;
  white-space: nowrap;
  box-shadow: var(--panel-shadow);
}

.swatch {
  width: 22px;
  height: 22px;
  margin: 6px 4px;
  border-radius: 50%;
  border: none;
  padding: 0;
  cursor: pointer;
  flex-shrink: 0;
}

.swatch.selected {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}

.color-popover-row {
  display: flex;
  flex-direction: row;
  align-items: center;
}

.line-style-row {
  gap: 2px;
  padding: 2px 0 0;
  margin-top: 2px;
  border-top: 1px solid var(--border-color);
}

.line-style-option {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
}

.line-style-option:hover {
  background-color: var(--hover-bg);
}

.line-style-option.selected {
  background-color: var(--selected-bg);
  color: var(--selected-text);
}

.line-style-divider {
  width: 1px;
  height: 22px;
  margin: 0 4px;
  background: var(--border-color);
}

/* Constrained layout: keep the rail vertical with Select, Pan and Pen. */
.left-chrome.tools-compact .tool-secondary,
.left-chrome.tools-compact .color-panel {
  display: none;
}

/* Allow the three-tool fallback to move nearer the header on short screens. */
.left-chrome.tools-compact {
  top: min(100px, max(76px, 15vh));
}
</style>

# Custom stamps

Fork issue #33. Save drawings you reuse (a labelled triangle, a number line, a table layout) and place them on any board.

## Using them

- **Save**: select one or more elements, then choose **Save as stamp** (stamp icon) in the selection panel and give it a name. Pictures cannot be saved as stamps.
- **Place**: open **Stamps** in the tool rail. Custom stamps are listed after the built-in kits, by name. Pick one, then click the board. One undo removes it.
- **Settings**: the gear at the end of the Stamps menu opens **Stamp settings**: rename, delete, and set or remove a keyboard shortcut.
- **Shortcut**: click *Set shortcut* and press a letter, digit or F1–F12, with or without modifiers. The stamp is then inserted under the pointer (or at the centre of the view when the pointer is not on the board).
  Refused: MathBoard's own shortcuts (tools, shapes, colours 1–5, undo/redo, zoom, group…, which include the Wacom pad and pen keys Ctrl+Z, Ctrl+Shift+Z, T and P), Ctrl/Cmd+key alone (used by the browser; add Shift or Alt), and a key another stamp already uses.

## How it works

- Format: each entry stores the same portable stamp string as a share link (`encodeObjectsAsStamp`, ADR 0003), so formulas keep their LaTeX and re-render on insert, and the 256 KB per-stamp cap applies.
- Storage: `localStorage["mathboard.customStamps.v1"]` (`{ version: 1, stamps: [{ id: "custom:<uuid>", label, encoded, shortcut, createdAt }] }`). It belongs to the app, not to a board, so every board sees it. On desktop the WebView keeps localStorage in the app data folder, so stamps survive restarts and updates. Other open tabs pick up changes through the `storage` event.
- Code: `src/stamps/customStamps.js` (library), `src/stamps/customStampStore.js` (reactive app instance), `src/stamps/stampShortcuts.js` (capture, matching, conflicts), `src/components/StampLibraryModal.vue` (save + settings), Stamps menu in `ToolsPanel.vue`, insertion in `DrawBoard.stampEncoding()` / `insertCustomStamp()`.
- Not synced between devices yet (board sync only carries boards). Possible follow-up.

Tests: `tests/customStamps.test.js`, `e2e/custom-stamps.spec.js`.

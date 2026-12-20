# Board architecture

How the board is put together, and where to look for each job. Names follow
[naming.md](naming.md).

## 1. The picture

```
App.vue ── props/events ──> ToolRail.vue (tools, colours, line style)
   │
   │ ref (only the members in BoardCanvas `expose:`)
   v
BoardCanvas.vue ── creates the Fabric canvas, routes pointer/keyboard events to tools
   │
   ├─ Tools ............ board/tools/createBoardTools.js (one BoardTool per rail button)
   ├─ Changes .......... BoardSelectionEditor  (group, delete, duplicate, recolour, restyle, picture lock)
   │                     BoardInsertionEditor  (stamps, pictures, formulas and graphs from dialogs)
   │                     BoardModifyController (drags, resizes, text edits -> undo steps)
   │                     BoardCommandApi       (create/update/delete by id: UI dialogs, agent, MCP),
   │                                           handed out by BoardCommandApiRegistry
   │                          │
   │                          v
   │                     BoardCommitter ──> BoardHistory (undo/redo log)
   ├─ Presentation ..... BoardInkService (theme, grid, brush, AUTO ink, selection chrome)
   │                     BoardViewportController (size, zoom, view centre)
   │                     BoardSelectionPanelController (floating action panel)
   │                     BoardEndpointHandles (line/arrow endpoint handles)
   │                     installBigBoardCaches (tiles, spatial index, stroke freezer)
   ├─ Saved board ...... BoardSessionService ──> BoardPersistenceService (autosave, IndexedDB)
   │                                         ──> BoardLibraryService (library actions)
   │                                         ──> BoardSyncService (fork: cloud sync)
   └─ Guards ........... BoardReadiness (may the board change now?)
                         BoardKindRegistry (what kind is this object?)
```

## 2. One rule for every change

Every change to the board, from the UI or from an agent, goes through
`BoardCommitter.commit()`:

1. apply the change with history suspended,
2. record **one** history command (one undo step),
3. if anything fails, roll the change back and rethrow,
4. then refresh the screen, run the caller's `present` step and report analytics.

Two short forms:
- `commitAdded()`: an object was just added to the canvas (pen strokes, shapes, text, stamps, pictures);
- `commitApplied()`: Fabric already changed the objects on screen (drags, resizes, text edits).

Never call `history.record()` from new code.

UI and agent edits differ in only one way, on purpose: grouping a selection
from the UI keeps the user's selection, while the agent API groups by ids.

## 3. Who does what

| Module | Job | Folder |
|---|---|---|
| `BoardCanvas` | Fabric canvas, the table of Fabric listeners, wiring the services | `src/components/` |
| `ToolRail` | tool buttons, palette, line style; emits choices only | `src/components/` |
| `BoardCommitter` | apply + record + roll back, for every change | `src/board/` |
| `BoardHistory` | undo/redo command log | `src/history/` |
| `BoardCommandApi` | commands by id and spec on the open board | `src/board/` |
| `BoardStoredCommandApi` | the same commands on saved boards by id (desktop, MCP) | `src/board/` |
| `BoardSelectionEditor` | edits on the current selection, picture lock | `src/board/selection/` |
| `BoardSelectionPanelController` | places or hides the floating selection panel | `src/board/selection/` |
| `BoardInsertionEditor` | stamps, pictures, formulas and graphs, one undo step each | `src/board/insertion/` |
| `BoardModifyController` | snapshots drags and text edits, commits one modify step | `src/board/interactions/` |
| `BoardCommandApiRegistry` | one command API per channel; request-bound agent APIs; stored-board API | `src/board/agent/` |
| `installBigBoardCaches` | tiles, spatial index, stroke freezer for big boards | `src/board/viewport/` |
| `BoardInkService` | theme background, brush, AUTO ink, selection chrome | `src/board/presentation/` |
| `BoardViewportController` | canvas size, zoom, view centre | `src/board/viewport/` |
| `BoardEndpointHandles` | endpoint handles for a selected line or arrow | `src/board/geometry/` |
| `BoardSessionService` | open board, autosave, library, sync, desktop exit | `src/board/session/` |
| `BoardPersistenceService` | save/load BoardDocuments, conflicts | `src/board/persistence/` |
| `BoardLibraryService` | create, open, rename, archive boards | `src/board/` |
| `BoardReadiness` | leases that stop stale async work from landing | `src/board/` |
| `BoardKindRegistry` | object kind lookups (formula, plot, matrix...) | `src/board/` |
| `MatrixCellController` | matrix tool and cell editing | `src/matrices/` |
| `BoardFieldDropEditor` | a formula or text dropped on a matrix cell or graph goes into it | `src/board/interactions/` |

Object kinds (what a formula, plot or matrix is, and how each is saved and
checked) are described in [object-kinds-concept.md](object-kinds-concept.md)
and listed in `src/board/kinds/index.js`. Objects with fields (matrix cells,
graph legends) can hold formulas: see [composable-objects.md](composable-objects.md).

## 4. Adding something

- **A new kind of object:** a kind file next to the feature, then add it to `BOARD_KINDS` in `src/board/kinds/index.js`.
- **A new tool:** a `BoardTool` in `src/board/tools/createBoardTools.js` and a button in `ToolRail`.
- **A new edit on the selection:** a method on `BoardSelectionEditor` that calls `this._committer.commit()`.
- **Something App needs from the board:** a method on `BoardCanvas`, added to its `expose:` list.

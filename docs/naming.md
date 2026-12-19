# Naming convention

How to name classes, services and components so a name says what the thing
does and where it belongs. Follow it for new code; when you touch an old name
that breaks it, rename it in its own commit.

## 1. Classes: `<Scope><Subject><Role>`

Read the name left to right: **where** it works, **on what**, **how**.

| Part | What it says | Values |
|---|---|---|
| Scope | which area owns it | `Board` for the board itself, or a feature name: `Matrix`, `Texify`, `Stamp`, `Live`... |
| Subject | what it works on | a noun: `Ink`, `Selection`, `Viewport`, `Insertion`, `Session`, `Cell`... Leave it out when the scope already says it. |
| Role | what kind of object it is | one word from the table below |

`Board` always comes first. Never `SelectionBoardEditor` or `InkServiceBoard`.

### Roles

Pick the one role that fits best. If two fit, the class probably does two jobs.

| Role | Means | Example |
|---|---|---|
| `Api` | a command surface called with ids and specs (agents, MCP, UI dialogs) | `BoardCommandApi`, `BoardStoredCommandApi` |
| `Service` | owns storage, network or long-lived state | `BoardSessionService`, `BoardInkService`, `BoardSyncService` |
| `Controller` | turns pointer or keyboard input into actions | `BoardViewportController`, `MatrixCellController`, `EraserToolController` |
| `Editor` | applies one family of edits, each as one undo step | `BoardSelectionEditor`, `BoardInsertionEditor` |
| `Registry` | answers lookups about a fixed set | `BoardKindRegistry` |
| *(none)* | a core mechanism other classes are built on | `BoardHistory`, `BoardCommitter`, `BoardReadiness` |

Words that are **not** roles, because they say nothing about the job:
`Manager`, `Helper`, `Handler`, `Util`, `Policy`, `Lifecycle`, `Mutations`.

### Errors and constants

- An error class takes its owner's name plus `Error`: `BoardCommandApiError`.
- Its codes are `<OWNER>_ERROR_CODES` in capitals: `BOARD_COMMAND_API_ERROR_CODES`.

## 2. Vue components: `<Subject><Widget>`

| Widget | Means | Example |
|---|---|---|
| `Canvas` | the drawing surface | `BoardCanvas` |
| `Rail` | a fixed strip of tool buttons | `ToolRail` |
| `Panel` | a floating box next to what it acts on | `SelectionActionsPanel` |
| `Modal` | a dialog that blocks the board | `FormulaModal`, `StampLibraryModal` |
| `Sidebar` | a side column that can stay open | `LibrarySidebar` |

A component's template ref is its name in camelCase plus `Ref`:
`<BoardCanvas ref="boardCanvasRef">`.

## 3. Files and folders

- A file holding one class or component has exactly that name: `BoardInkService.js`, `ToolRail.vue`.
- A file of functions is named after what it does, in camelCase: `resolveStampEncoding.js`, `wheelZoom.js`.
- Board services live in `src/board/<area>/`, by area: `presentation/`, `viewport/`, `selection/`,
  `insertion/`, `session/`, `geometry/`, `interactions/`, `kinds/`.
  A feature's code lives in its own folder: `src/matrices/`, `src/texify/`, `src/stamps/`.

## 4. Methods

- Verbs for actions (`insertStamp`, `repaintAutoInk`), `is`/`has` for yes-or-no questions (`isReady`), `get` only for cheap reads.
- Private members start with `_`. A public field has no `_`, and must be listed in the component's `expose:` if other modules read it.

## 5. Renames done on 2026-12-19

| Old name | New name | Why |
|---|---|---|
| `DrawBoard.vue` | `BoardCanvas.vue` | component = Subject + Widget |
| `ToolsPanel.vue` | `ToolRail.vue` | it is a fixed strip of tools, not a floating panel |
| `BoardController` | `BoardCommandApi` | it is a command surface, not an input controller |
| `BoardDocumentCommandService` | `BoardStoredCommandApi` | same commands, on saved boards by id |
| `BoardWorkspaceService` | `BoardLibraryService` | it runs the board library |
| `SelectionMutations` | `BoardSelectionEditor` | edits on the selection, one undo step each |
| `BoardObjectPolicy` | `BoardKindRegistry` | answers "what kind is this object?" |
| `MatrixEditingController` | `MatrixCellController` | keyboard and pointer input in matrix cells |
| `BoardLifecycle` | `BoardReadiness` | says whether the board may change now |

Older documents (ADRs, concept docs) keep the old names; use this table to read them.

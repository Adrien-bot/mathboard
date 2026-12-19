# Board architecture: concept

Status: proposal for review. Nothing is built yet. Based on fork main 1e62dca (2026-12-19).

## 1. In one paragraph

The domain code under `src/board/` is well separated. The two Vue roots on top of it are not. `DrawBoard.vue` does about ten different jobs, `App.vue` reaches into it through a ref, and the UI and the agent change the board through two different paths. The proposal has four parts, in order of value:
1. One way to change the board.
2. Split `DrawBoard.vue` into plain services.
3. A declared board API for `App.vue`.
4. Say what each service is for.

## 2. The current picture

| Layer | Files | State |
|---|---|---|
| App shell | `App.vue` (about 1,050 lines of script), `composables/` | coordinates everything; calls 25 DrawBoard methods and reads `canvas` through a ref |
| Board view | `components/DrawBoard.vue` (about 1,950 lines of script, 132 methods, 61 imports) | canvas, persistence, insertion, selection panel, ink, zoom, history glue, events |
| Board domain | `board/` (controller, history, persistence, interactions, kinds, tools, viewport) | clear folders; never imports from `components/` or `composables/` |
| Features | `formulas/`, `plots/`, `matrices/`, `images/`, `stamps/`, `live/`, `sync/`, `texify/` | one folder each |
| Platform | `platform/`, `core/` | desktop and web differences, service container |

## 3. Part 1: one way to change the board

### 3.1 Today there are two

| Path | Used by | Operations | Commit |
|---|---|---|---|
| `BoardController` | agent/MCP; UI for formulas, matrices, Texify (5 call sites) | create, update, group, delete, clear, replaceWithFormula, convertMatrixToFormula, layout | `_commit`: validation, mutation lease, rollback, history |
| `SelectionMutations` + `DrawBoard._recordAdd` | UI (12 call sites) | group, ungroup, delete, duplicate, recolour, restyle, erase; pen strokes, shapes, text, stamps, pictures | `_record`: history, selection restore |

As a result:
- A new feature has no obvious path to follow.
- Rules that apply to every change, such as the element colour rule, locking or analytics, have to be written twice.
- `group` and `delete` exist in both paths with slightly different rules. A comment in `SelectionMutations.group` says this is intentional: the UI may group an existing group, and the agent may not.

### 3.2 Proposal

There is **one commit core**, and every change goes through it.

- `BoardCommitter` (new, `board/BoardCommitter.js`) does what both `_commit` and `_record` do today: check that the board can be changed, apply the change, record history, roll back on failure, restore the selection and report the operation for analytics.
- `BoardController` keeps its public API (the MCP contract doesn't change) and calls the committer.
- The UI selection operations become thin. Each one takes the selected objects and calls the same committer. Where the UI and the agent really differ (grouping an existing group), that becomes an explicit option, not a second implementation.
- Objects that a gesture draws (pen, shapes, text) can't be "created from a spec", because Fabric has already built them. For these the committer gets `commitAdded(object)`, which replaces `_recordAdd`.

### 3.3 Not changed

The history format, undo/redo behaviour, the MCP API and the agent's stricter rules stay as they are.

## 4. Part 2: split `DrawBoard.vue` into plain services

### 4.1 What its 132 methods do today

| Job | Examples | Proposed home |
|---|---|---|
| Inserting things | `insertStamp`, `insertImage`, `addFormulaToCanvas`, `replaceFormula`, `savePlot`, `bootstrapFromStamp`, `_placeGroupAtViewportCenter` | `board/BoardInsertion.js` |
| Selection panel | `refreshSelectionPanel`, `_panelAllowed`, `_selectionClientBox`, `onSelectionAction`, geometry-handle sync | `board/selection/SelectionPanelController.js` |
| Viewport | `zoomIn/Out`, `resetZoom`, `onWheelZoom`, `updateCanvasSize`, `fitToContainer` | `board/viewport/BoardViewport.js` |
| Theme ink | `syncAutoInk`, `markPathInk`, `applySelectionChrome`, `setBackgroundPattern`, `applyBrushColor`, `creationInk` | `board/presentation/BoardInk.js` |
| Session (save, sync, share) | `bootstrapPersistence`, `bootstrapSharedBoard`, `flushPersistence`, `captureBoardDocument`, `recoverConflictedBoardAsCopy` | `board/BoardSession.js` |
| History glue | `undo`, `redo`, `_recordAdd`, `_runHistory` | Part 1's committer |
| Tools | `applyTool`, `cancelTransientAction` | already in `board/tools/` |
| View | canvas creation, event wiring, template, props → services | stays in `DrawBoard.vue` |

### 4.2 Rules for the services

- They are plain JS classes, like the existing `board/` code, so they can be unit-tested without Vue.
- They take what they need in their constructor (canvas, committer, callbacks). They never import a component.
- `DrawBoard.vue` creates them, passes props to them and forwards their events. The target is under 600 lines.

## 5. Part 3: a declared board API for `App.vue`

### 5.1 Today

`App.vue` calls 25 DrawBoard methods through `drawBoardRef`, and it reads `drawBoardRef.value.canvas` directly. Any DrawBoard method can quietly become part of this API.

### 5.2 Proposal

- DrawBoard declares Vue's `expose:` option with the list of methods App may call. Vue then hides everything else from the ref, so the API is written down and enforced.
- The list is grouped and documented in one place, at the top of `DrawBoard.vue`: history, selection, insertion, zoom, session, desktop exit.
- App stops reading `canvas`, and asks for what it needs through the API instead.

## 6. Part 4: say what each service is for

Four names sound alike and do different jobs:

| Name | What it actually does |
|---|---|
| `BoardController` | command API for the agent/MCP (and, after Part 1, the UI) on the open board |
| `BoardDocumentCommandService` | runs agent commands on a board by id, including boards that aren't open (desktop) |
| `BoardWorkspaceService` | library actions: create, open, rename, archive, run one at a time |
| tool "controllers" | pointer input for one tool (`EraserToolController`, ...) |

Proposal:
- Every service file starts with a two-line header: what it is for, and who calls it.
- `docs/architecture.md` gets one diagram and the glossary above.
- **No renames for now.** Upstream owns these names, and renaming would make every sync conflict. We can propose renames upstream later.

## 7. Migration plan

Each step is its own PR, keeps all tests green and changes no behaviour.

1. **Headers and `docs/architecture.md`** (Part 4). Small, and it makes the later steps easier to review.
2. **`expose:` on DrawBoard** (Part 3). It lists today's 25 methods plus a replacement for the `canvas` read.
3. **`BoardCommitter`** (Part 1). `BoardController` and `SelectionMutations` move onto it, with parity tests for group, delete, duplicate and recolour from both paths.
4. **`commitAdded`** replaces `_recordAdd` for pen strokes, shapes, text, stamps and pictures.
5. **Extract services** (Part 2), one per PR: viewport, ink, selection panel, insertion, session.

## 8. Decisions needed from Adrien

1. **Scope:** all four parts, or start with 1 and 2, the cheap ones?
2. **UI vs agent grouping:** keep the difference as an option (my recommendation), or align the UI with the agent rule?
3. **Upstream:** this touches the files upstream edits most (`DrawBoard.vue`, `App.vue`). Fork-only with a drafted upstream PR, like object kinds, or open an upstream issue first?

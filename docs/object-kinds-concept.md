# Object kinds: refined concept

Status: proposal for review. Nothing is built yet. Based on fork main 2a4dd40 (2026-12-19).

## 1. The problem, measured

Each board object type is described in up to nine places, each keyed on the type with its own switch or if-chain:

| What | Where | Keyed on |
|---|---|---|
| Is this Fabric object a formula/plot/matrix/...? | `board/BoardObjectPolicy.js` (`isX`, `kindOf`) | runtime object |
| Capabilities (edit, group, recolour...) | `board/capabilities.js` + `capabilitiesOf` | kind |
| Selection panel buttons | `config/selectionActions.js` | kind |
| Fabric object → saved node | `board/objects/serialize.js` | runtime object |
| Saved node → Fabric object | `board/objects/materialize.js` | node type |
| Validate a saved board | `board/persistence/schema.js` | node type |
| Validate a stamp | `stamps/schema.js` (a near copy of the above) | node type |
| Validate an agent/MCP `create` | `board/objects/validateCreateSpec.js` | node type |
| Format version needed | `persistence/schema.js` `VERSION_FOR_TYPE`, `stamps/serialize.js` | node type |
| Live diff special cases | `live/liveDiff.js` (images send `keepSrc`) | node type |

Adding the matrix touched 24 files, and adding pictures touched 13.

## 2. Two separate ideas, which the code mixes today

- **Node type** is the saved and transferred format: `rect`, `circle`, `ellipse`, `polygon`, `line`, `arrow`, `path`, `text`, `formula`, `plot`, `matrix`, `image` and `group`. That makes 13 types. Files, stamps, live view, sync and the MCP all speak it.
- **Kind** is a behaviour family for the UI: `formula`, `plot`, `matrix`, `image`, `text`, `path`, `shape`, `group` (plus `activeSelection` and `unknown`). One kind can own several node types. For example, `shape` owns rect, circle, ellipse, polygon, line and arrow.

The concept keeps both and makes the link explicit: **a kind definition lists the node types it owns, and for each one gives how to validate, read and build it.** The UI asks about kinds and the formats ask about node types, but both come from the same definition.

## 3. What a kind definition contains

```js
// src/matrices/matrixKind.js (lives next to the feature, registered centrally)
export const matrixKind = defineKind({
  kind: 'matrix',
  // Runtime side
  matches: (object) => object?.objectKind === 'matrix' && Boolean(object.matrixSpec),
  capabilities: FORMULA_CAPABILITIES,
  selectionActions: (object) => [...],          // what selectionActions.js returns today
  // Format side, one entry per node type it owns
  nodeTypes: {
    matrix: {
      since: { document: 3, stamp: 3 },          // replaces VERSION_FOR_TYPE and the stamp hasType chain
      validate: (node, check) => validateMatrixSpec(node, check),
      read: (object) => ({ type: 'matrix', ...matrixSemanticProps(object.matrixSpec) }),
      materialize: async (node, ctx) => buildMatrixObject(node),   // lazy import inside
      agentCreatable: true,                      // part of the public MCP create contract
    },
  },
})
```

`check` is a small helper object carrying the error type and the **profile** (`document`, `stamp` or `create`), so one validator serves all three callers (see section 4).

What deliberately stays **outside** a kind:
- interaction controllers (matrix cell editing, Texify, the eraser) and tools. Tools may ask the registry about kinds, but kinds never know about tools.
- geometry handles (line/arrow endpoint editing). These stay as adapters.
- common transform/style keys, ids and groups' recursion. These stay in the generic code that loops over the registry.
- the public MCP contract list. It stays a frozen, explicit list, checked against `agentCreatable` by a unit test, so that a new kind never changes the public API by accident.

## 4. One validator, three profiles: divergences to decide first

The three validators disagree today. Merging them means choosing, so these need your decision before any code:

| Rule | Board file | Stamp | Agent create |
|---|---|---|---|
| `path` points | full check (`invalidPathField`) | only "is an array" | full check |
| `text` length cap | 100,000 | none | none in this validator |
| `formula` LaTeX cap | 50,000 | none | none in this validator |
| `text` width | any finite | must be > 0 | must be > 0 |
| `rect`/`circle`/`ellipse` size | any finite | any finite | must be > 0 |
| `image` | allowed (v4) | rejected | rejected |

My recommendation:
- Stamps get the board-file rules for paths, text and LaTeX. Stamps come from shared URLs, so they are the least trusted input and should not have the weakest check.
- "Must be > 0" stays a `create` profile rule. Old files may contain zero sizes, and they must keep loading.
- Images stay out of stamps and out of `create`, as decided for the pictures feature.

## 5. Registry rules

- **Order matters for `matches`.** A formula is also a Fabric Group, so the registry is an ordered list: formula, plot, matrix, image, arrow(shape), group, text, path, shape. This is the same order `kindOf` uses today, and a test pins it.
- **Lazy loading stays.** `materialize` imports plots, matrices and pdf.js on demand, exactly as now. Registering a kind must not pull its heavy code into the first bundle.
- **Unknown types** keep today's errors (`UNKNOWN_TYPE` for files, `INVALID_SPEC` for create).

## 6. Where the SpecObject base class fits

Formula, plot and matrix kinds build Fabric objects that extend `Group` and are rebuilt from their spec (`latex`, `plotSpec`, `matrixSpec`). A `SpecObject extends Group` base removes their duplicated constructor, `applyInk`, `toObject` and `fromObject` code. It is an implementation detail under those three kinds and changes nothing for stamps, live view or the MCP. Pictures extend `FabricImage`, so they get the lock behaviour as a mixin instead.

## 7. Migration plan (each step ships alone, all tests green, no behaviour change unless stated)

1. **Shared validation helpers** with an error factory. `persistence/schema.js` and `stamps/schema.js` stop duplicating `assertX`. No rule changes.
2. **Apply the section 4 decisions** (the only step that changes behaviour), with tests for each rule.
3. **Registry plus versions.** Add `defineKind`, register all kinds, and derive `VERSION_FOR_TYPE` and the stamp version from `since`.
4. **Validation through the registry.** The three switches become one loop over the registry with profiles.
5. **materialize and serialize through the registry.**
6. **Policy through the registry.** `kindOf`, `capabilitiesOf` and `selectionActions` read the kind definitions, and `isFormula()` and the others remain as thin wrappers so the 50+ call sites don't change.
7. **SpecObject base** for formula, plot and matrix.

Proof that it works: after step 6, a test kind (for example, a "sticky note") can be added by writing one kind file plus its Fabric class, and nothing else needs to change.

## 8. Open decisions for Adrien

1. The validation rules in section 4: accept my recommendation, or keep the differences?
2. Feature-folder layout (`src/matrices/matrixKind.js`, registered in `src/board/kinds/index.js`) or everything in `src/board/kinds/`? I recommend feature folders, because plots, matrices, images and formulas already live there.
3. Upstream: this touches files the maintainer edits weekly. Should we open an upstream issue first and wait for a reaction, or do it fork-only and accept harder syncs?

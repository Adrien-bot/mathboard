# Object kinds: concept

Status: built in the fork (2026-12-19). Adrien accepted every point, including the section 5.3 rules. Each kind sits next to its feature, and the inventory of all kinds is `src/board/kinds/index.js`.

## 1. In one paragraph

Today, every type of board object (formula, matrix, picture...) is described piece by piece in about ten files. The proposal is to give each type **one definition**, called a *kind*, that says everything the app needs to know about it. The rest of the code then asks the registry of kinds instead of having its own `switch` on the type.

## 2. Two words to keep apart

| Term | What it is | Examples | Who uses it |
|---|---|---|---|
| **Node type** | The format of one object in a saved board, a stamp, the live view or an MCP `create` call | `rect`, `circle`, `line`, `arrow`, `path`, `text`, `formula`, `plot`, `matrix`, `image`, `group` | files, stamps, sync, live view, MCP |
| **Kind** | A family of objects that behave the same in the UI | `shape`, `path`, `text`, `formula`, `plot`, `matrix`, `image`, `group` | selection panel, colours, eraser, tools |

One kind can own several node types. For example, the `shape` kind owns `rect`, `circle`, `ellipse`, `polygon`, `line` and `arrow`.

## 3. The problem

Each row below is a separate `switch` or `if` chain on the type:

| Question | Answered today in |
|---|---|
| Which kind is this Fabric object? | `board/BoardObjectPolicy.js` |
| What may the user do with it (edit, group, recolour)? | `board/capabilities.js` |
| Which buttons does the selection panel show? | `config/selectionActions.js` |
| How is it saved? | `board/objects/serialize.js` |
| How is it rebuilt from a save? | `board/objects/materialize.js` |
| Is a saved board valid? | `board/persistence/schema.js` |
| Is a stamp valid? | `stamps/schema.js` (almost a copy of the line above) |
| Is an MCP `create` valid? | `board/objects/validateCreateSpec.js` |
| Which file format version does it need? | `persistence/schema.js` and `stamps/serialize.js` |
| Does the live view treat it specially? | `live/liveDiff.js` |

As a result, adding the matrix touched 24 files, and adding pictures touched 13.

## 4. The proposal: one definition per kind

### 4.1 What a kind definition answers

A kind definition answers the questions from section 3 in one place, in two groups.

**In the app (for a Fabric object on the board):**
1. `matches(object)`: is this object of my kind?
2. `capabilities`: what may the user do with it?
3. `selectionActions(object)`: which buttons the panel shows.

**In the formats (for each node type the kind owns):**

4. `validate(node, check)`: is this node valid?
5. `read(object)`: Fabric object to node, for saving.
6. `materialize(node)`: node to Fabric object, for loading.
7. `since`: the first file and stamp format versions that know this type.
8. `agentCreatable`: whether the MCP may create it.

### 4.2 Example

```js
// src/matrices/matrixKind.js
export const matrixKind = defineKind({
  kind: 'matrix',
  matches: (object) => object?.objectKind === 'matrix' && Boolean(object.matrixSpec),
  capabilities: FORMULA_CAPABILITIES,
  selectionActions: (object) => [/* border, add row, ... */],
  nodeTypes: {
    matrix: {
      since: { document: 3, stamp: 3 },
      validate: (node, check) => validateMatrixSpec(node, check),
      read: (object) => ({ type: 'matrix', ...matrixSemanticProps(object.matrixSpec) }),
      materialize: (node) => buildMatrixObject(node),   // heavy code still imported lazily
      agentCreatable: true,
    },
  },
})
```

### 4.3 What stays outside a kind

- **Tools and interaction controllers** (matrix cell editing, Texify, the eraser). A tool may ask the registry about a kind, but a kind never knows about tools.
- **Geometry handles** for line and arrow endpoints. These stay as adapters.
- **Generic node parts:** position, style, id, and the recursion into groups. The generic code that loops over the registry handles these once for every kind.
- **The public MCP list of types.** It stays a fixed list. A unit test checks that it matches `agentCreatable`, so adding a kind can't change the public API by accident.

### 4.4 Registry rules

- **Order matters.** A formula is also a Fabric `Group`, so `matches` is tried in a fixed order: formula, plot, matrix, image, arrow, group, text, path, shape. This is today's order in `kindOf`, and a test pins it.
- **Lazy loading stays.** Plots, matrices and pdf.js still load on demand.
- **Unknown types** keep today's error codes.

## 5. Validation: one validator, three profiles

### 5.1 Why

The same node is checked by three different validators: saved board, stamp and MCP `create`. They have drifted apart. The proposal keeps **one validator per node type** and passes it a *profile* (`document`, `stamp` or `create`) for the rules that really must differ.

### 5.2 Where they disagree today

| Rule | Saved board | Stamp | MCP create |
|---|---|---|---|
| `path` points | fully checked | only "is a list" | fully checked |
| `text` max length | 100,000 | none | none in this validator |
| `formula` max length | 50,000 | none | none in this validator |
| `text` width | any number | must be > 0 | must be > 0 |
| `rect`/`circle`/`ellipse` size | any number | any number | must be > 0 |
| `image` | allowed | refused | refused |

### 5.3 Recommendation

1. **Stamps get the saved-board rules** for paths, text and formulas. Stamps arrive through shared links, so they are the least trusted input, yet today they get the weakest check.
2. **"Must be > 0" stays a `create` rule.** Old files can contain zero sizes and must keep loading.
3. **Pictures stay out of stamps and out of `create`**, as decided for the pictures feature.

## 6. Objects built from a spec: a shared base class

### 6.1 What "spec" means

Formula, plot and matrix objects are drawn from a short description: `latex` for a formula, `plotSpec` for a plot, `matrixSpec` for a matrix. That description is what gets saved, shared and sent by the MCP. The Fabric object is only its drawing, and it can always be rebuilt from it.

### 6.2 The duplication

`FormulaObject`, `PlotObject` and `MatrixObject` all extend Fabric's `Group`, and all three repeat the same five steps:
1. Take the spec out of the constructor options and store it.
2. Make the children non-interactive.
3. Store the ink mode (automatic or fixed colour).
4. Recolour their children in `applyInk`.
5. Add the spec to `toObject`, and rebuild from it in `fromObject`.

### 6.3 The base class

`SpecObject extends Group` does those five steps once. Each subclass only declares:
- the name of its spec field (`latex`, `plotSpec`, `matrixSpec`)
- the extra fields it saves
- how to rebuild itself from the spec

This is internal to those three kinds. Nothing changes for files, stamps, the live view or the MCP.

### 6.4 Pictures

`BoardImage` extends `FabricImage`, not `Group`, so it can't use this base. Its lock behaviour becomes a *mixin*, a set of methods that can be added to any class. That way other objects can be lockable later too.

## 7. Migration plan

Each step is its own PR, keeps all tests green, and changes no behaviour except step 2.

1. **Shared validation helpers.** The board and stamp schemas share their `assert…` functions. No rule changes.
2. **Apply the section 5.3 rules**, with a test for each.
3. **Registry and versions.** Add `defineKind`, register every kind, and derive format versions from `since`.
4. **Validation through the registry.** One loop, three profiles.
5. **Saving and loading through the registry.**
6. **App-side questions through the registry.** `kindOf`, capabilities and selection actions come from the kinds. `isFormula()` and the others stay as thin wrappers, so their roughly 50 call sites don't change.
7. **`SpecObject` base class** for formula, plot and matrix.

To prove it works: after step 6, adding a test kind (for example, a sticky note) takes one kind file and its Fabric class, and nothing else.

## 8. Decisions needed from Adrien

1. **Validation:** accept the three rules in 5.3?
2. **Layout:** kind files next to their features (`src/matrices/matrixKind.js`, registered in `src/board/kinds/index.js`), or all in `src/board/kinds/`? I recommend next to the features.
3. **Upstream:** open an upstream issue first and wait, or build it fork-only and accept harder syncs?

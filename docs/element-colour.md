# Colour of new elements

Rule (fork issue #35): **every element the user creates takes the colour selected in the toolbar**, like pen strokes and text. With **Main** selected, the element uses the automatic board ink and follows the theme.

| Element | Follows the colour | Where the colour lives |
| --- | --- | --- |
| Pen stroke, eraser-free paths | yes | `stroke` |
| Text | yes | `fill` |
| Shapes (rectangle, ellipse, line, arrow, axes, ...) | yes | `stroke` (extended shapes: their own ink patch) |
| Matrix / table | yes: cell text, brackets and borders | semantic node `stroke` + `mathboardInkMode: 'fixed'`; `MatrixObject.matrixBoardInk` at runtime |
| Formula | yes: the rendered LaTeX | `fill` + `mathboardInkMode: 'fixed'` (rendered in that colour) |
| Stamp | **no** (opt-out) | keeps the colours stored in the stamp |
| Picture / PDF page | **no** (opt-out) | pixels, no ink |
| Graph (plot) | **no** (opt-out) | theme palette for axes, grid and curves |

Changing the colour only affects elements created afterwards (and the current selection, which the palette recolours on purpose). Existing elements keep their colour.

## How it is wired

- `src/board/objects/creationInk.js` exports `creationInkProps(type, selectedColor)`. It returns the paint props to merge into a `BoardCommandApi.create()` spec, or `{}` when no colour is selected or the type opts out.
- `BoardCanvas.creationInk(type)` wraps it with the current toolbar colour. Formula insertion and the matrix tool use it. Pen, text and shapes read the same colour through `activeInk` / `inkMode`.
- Opt-outs are listed **explicitly** in `CREATION_INK_OPT_OUT`. A new element type follows the rule by default: add its creation spec through `creationInk(type)`, and add it to the opt-out list only if it must keep its own colours.
- The colour is stored on the semantic object (FIXED ink), so saving, board sync, live viewing and stamps carry it with no extra work. A FIXED matrix stores its colour as `stroke`, and turning it into a formula keeps it.
- Agent/MCP creation is not affected: agents pass their own paint.

Tests: `tests/creationInk.test.js`, `e2e/element-colour.spec.js`.

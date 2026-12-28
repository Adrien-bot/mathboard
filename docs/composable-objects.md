# Formulas inside matrices and graphs

Some objects have fields: a matrix has cells, a graph has a legend. A field
can hold a formula, so a matrix can contain fractions and roots, and a graph
can carry a caption such as "Graph of f(x) = x²" underneath it.

## Using it

- **Matrix cell:** type LaTeX in the cell (`\frac{1}{2}`, `x^2`, `\sqrt{2}`).
  A cell with LaTeX markup (a backslash, `^`, `_` or braces) is drawn as a
  formula; other cells stay plain text. A tall formula makes its row taller.
- **Formula tool on a cell:** with a matrix cell selected, pick the Formula
  tool (F), or click a cell with the Formula tool on. The formula editor opens
  on that cell, and Update writes the formula into the cell. To turn the whole
  matrix into one formula, use "Convert to formula" in the selection panel.
- **Graph legend:** the graph dialog has a "Legend below the graph" field.
  Text between dollar signs is math: `Graph of $f(x) = x^2$`. `\$` is a
  dollar sign. A legend longer than the graph is wide wraps onto several
  centred lines, breaking between words and formulas.
- **Drop to attach:** drag a formula or a text and release it over a matrix
  cell or a graph. While you drag, the cell or graph it would go into is
  highlighted in blue. It goes into that cell (replacing its content) or becomes
  the graph's legend, and the separate object disappears. One undo puts
  everything back.

## How it works

The field keeps text: a cell keeps its LaTeX, the legend keeps its text with
`$...$`. The matrix or graph stays one object, so saving, sharing, board sync,
live viewing and undo need nothing new, and a matrix still converts to a
formula with the Formula tool.

| Piece | Where |
| --- | --- |
| Renderer hook shared by all fields (MathJax, installed at startup) | `src/formulas/fieldFormulas.js` |
| Which cells are formulas, drawing them | `src/matrices/matrixCellFormulas.js` |
| Legend parsing and drawing | `src/plots/plotLegend.js` |
| Drop onto a field | `src/board/interactions/BoardFieldDropEditor.js` |

Without the browser renderer (unit tests, stored-board tools) a field shows its
text instead of the formula. A formula MathJax cannot draw is also shown as text.

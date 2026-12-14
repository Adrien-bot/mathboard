# Texify (handwriting to formula)

Texify turns freehand pen strokes into a board Formula. Select the tool (wand icon under Text, or **X**), drag around handwriting, then choose **Accept** (Enter), **Retry**, **Edit** or **Cancel** (Escape). Decision record: [ADR 0014](adr/0014-texify-handwriting-recognition.md).

## Pipeline

| Step | Module |
| --- | --- |
| Region gesture (DOM overlay, left button) | `src/board/interactions/TexifyGesture.js` |
| Collect top-level `path` strokes in scene space | `src/texify/inkStrokes.js` |
| Rasterize strokes (120 px ink height, 3 px lines) | `src/texify/rasterizeStrokes.js` |
| Texo preprocessing (crop, 384×384, normalize) | `src/texify/texoPreprocess.js` |
| Texo inference in a Web Worker | `src/texify/texo.worker.js`, `src/texify/engines/TexoEngine.js` |
| Optional MyScript Cloud (user keys, HMAC-SHA512; or the fork's passphrase-locked relay with keys in Worker secrets, see `docs/live-viewing.md`) | `src/texify/engines/MyScriptEngine.js`, `worker/myscriptRelay.js` |
| Candidate order, dedupe, KaTeX check, 10 s deadline | `src/texify/TexifyService.js` |
| Clean-up of recognizer LaTeX | `src/texify/normalizeRecognizedLatex.js` |
| Review panel and state | `src/components/TexifyReviewPanel.vue`, `src/composables/useTexify.js` |
| One-command replacement | `BoardController.replaceWithFormula` → `replace-many` |

`texifyService` is part of `createMathBoardServices()`. E2E builds replace it with a deterministic fake (`e2e/instrumentation/texify-fake.js`), so Playwright never downloads the model.

## Corrections kept on this device

When a Texify result is changed, either with **Edit** before Accept or later by editing the Formula on the board, MathBoard keeps a training sample in its own IndexedDB database (`mathboard-texify`, store `corrections`, `src/texify/texifyCorrections.js`). A sample holds the original strokes (board units, rounded to 0.1), the recognizer's LaTeX, the final LaTeX, the engine name and two timestamps. Records are keyed by the Formula's board id, so repeated edits overwrite each other and only the final version stays. Accepted formulas are remembered without being exported, so that a later edit can find their ink; at most 1,000 records are kept, unedited ones dropped first.

Nothing is uploaded. The recognizer settings in the review panel show how many corrections exist, and offer **Export** (a JSON file with the edited samples only), **Clear** (two clicks) and the switch that turns saving on. Saving is off by default and is remembered per browser once turned on. Undoing an edit does not roll the stored sample back, and edits made by the programmable board API are not recorded.

## CPU, GPU and network use

- **Retry** reuses the image encoder output of the previous attempt on the same ink, so only the decoder runs again (about 0.1 s instead of 0.6 s).
- Cancelling, a new region or the 10 s deadline interrupts the worker's decoding; decoding is capped at `40 + 12 × strokes` tokens (at most 300) and stops on runaway repetition (`src/texify/texoDecoding.js`).
- The worker is stopped after 10 minutes without use, freeing its memory; the next use reloads the model from the browser cache.
- **WebGPU.** The image encoder (75% of the CPU time) can run on WebGPU, the decoder stays on wasm. The setting `texoDevice` (`auto` by default, `wasm`, `webgpu`) is stored with the other Texify settings. `auto` loads wasm, and when a hardware WebGPU adapter exists it times the encoder on both and keeps WebGPU only if it is at least 20% faster; software adapters (SwiftShader, llvmpipe) are skipped, and a GPU run slower than `max(5 s, 20 × wasm)` ends the probe. The result is remembered, so the probe runs once; **Check again** in the recognizer settings runs it anew. Any WebGPU error falls back to wasm for the session.
- The published encoder sets `ceil_mode=1` on its only MaxPool (2×2, stride 1), which ONNX Runtime's WebGPU backend rejects. With stride 1 the result is identical with `ceil_mode=0`, so `src/texify/texoModelPatch.js` flips that byte in the browser (through `env.customCache`); the browser cache keeps the original file, so no modified model is hosted.
- Firefox on Linux has no WebGPU in release builds and always uses wasm.

## Model hosting

The worker loads `alephpi/FormulaNet` at a pinned revision from `https://huggingface.co/` (fp32 encoder 54 MB + merged decoder 26 MB). Set `VITE_TEXIFY_MODEL_HOST` at build time to serve the same `{model}/resolve/{revision}/` layout from another host. The ONNX Runtime wasm is bundled with the app.

## Measured accuracy and speed

Offline benchmark on the CROHME and MathWriting test sets, comparing normalized LaTeX token sequences ("exact" = identical; "≤1" = at most one token wrong). The harness lives outside the repository.

| Engine | CROHME 2019 exact / ≤1 | MathWriting (1,000) exact / ≤1 | Speed |
| --- | --- | --- | --- |
| Texo fp32 (default) | 47.2% / 66.5% | 11.2% / 22.6% | Chrome WASM, 1 thread: p50 0.56 s, p95 0.65 s |

MathWriting uses a different LaTeX style from CROHME, so its exact-match numbers understate visual correctness.

## Privacy

Texo runs on the device; ink never leaves it. Saved corrections also stay on the device until the user exports them. With MyScript selected, the strokes of the region are sent to MyScript (`cloud.myscript.com`) under the user's own account. Suggested privacy-policy sentence for section 7: "If you enable the optional MyScript handwriting engine with your own MyScript keys, the pen strokes you select for Texify are sent directly from your browser to MyScript SAS for recognition under your MyScript account."

## Limits

- Only freehand pen paths are read; shapes, text and formulas in the region are ignored and kept.
- The desktop app's CSP blocks the model download (see ADR 0014).
- First use downloads about 80 MB; later uses load from the browser cache in about 1 s.

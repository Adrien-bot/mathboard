# 0014. Texify: on-device handwriting-to-formula recognition

- Status: Proposed
- Date: 2026-12-12

## Context

Users write mathematics with a pen and later want a clean, editable Formula. Hosted recognizers (Mathpix) are paid. MathBoard is local-first, so board ink should not leave the device by default. A recognizer must answer in under 10 s and cover classroom mathematics: arithmetic, Latin and Greek letters, fractions, roots, derivatives, integrals and sums with bounds, limits, vectors and matrices.

## Decision

1. A **Texify** tool (shortcut **X**) sits under Text. The user drags a region; top-level freehand `path` objects with at least half their bounding box inside the region are recognized. Paths already selected when the tool is chosen are recognized at once.
2. Recognition runs **in the browser by default** with Texo (FormulaNet, AGPL-3.0, 20M parameters) through transformers.js 3.x / ONNX Runtime Web in a module Web Worker. The ONNX Runtime wasm is bundled same-origin (21.6 MB, below the 25 MiB Workers asset limit). Model weights (about 80 MB) are downloaded once from a **pinned Hugging Face revision** and cached by the browser; `VITE_TEXIFY_MODEL_HOST` points at a mirror instead.
3. **MyScript Cloud** is an opt-in second engine. The user stores their own application and HMAC keys in `localStorage` (`mathboard.texify`); requests are signed in the browser and sent with `credentials: 'omit'`. No MathBoard server is involved.
4. Each candidate is normalized (`normalizeRecognizedLatex`) and must compile in KaTeX before it is shown. **Retry** asks for a different candidate (Texo sampling, then MyScript if configured). Every attempt shares a 10 s deadline.
5. **Accept** replaces the recognized strokes with one Formula through `BoardController.replaceWithFormula`, recorded as a single `replace-many` history command (ADR 0001). The Formula is centred on and scaled to the stroke bounds (0.5–3×). **Edit** opens the Formula editor with the candidate; **Cancel** and Escape change nothing.
6. Corrections (the original strokes plus the final edited LaTeX of a Texify formula) are kept only in a local IndexedDB database, one record per formula so the last edit wins, with Export, Clear and an opt-out switch. Nothing is uploaded.
7. Everything runs on WebAssembly (CPU). WebGPU support for the encoder was removed in the transformers.js 4 upgrade (December 2026): its ONNX Runtime WebGPU `.wasm` is over Cloudflare's 25 MiB per-file limit, and it only helped Chromium browsers with a hardware GPU. The encoder's MaxPool `ceil_mode` patch stays, so WebGPU can be brought back later without hosting a modified model.
8. Analytics record only tool selection, accept/retry/cancel/fail counts and the engine name, never ink or LaTeX.

## Consequences

- No account, cost or server for the default path; the first use needs network access to download the model.
- Texo is fast (≈0.6 s per formula on one WASM thread) but not perfect on messy or long handwriting; MyScript is more accurate and limited to the user's free monthly quota.
- The desktop (Tauri) CSP is unchanged: `connect-src` does not allow Hugging Face or MyScript and `script-src` lacks `'wasm-unsafe-eval'`, so Texify reports an error there until the maintainer decides on a CSP change or bundles the model.
- The privacy policy needs a sentence on the optional MyScript engine (see `docs/texify.md`).

## Alternatives rejected

- Mathpix: paid setup fee and per-request price.
- TexTeller (298M parameters): roughly 15× slower in the browser and a ~1.2 GB download; its public weights were trained on the CROHME test sets, so published scores overstate accuracy.
- General-purpose LLM APIs: free tiers may use content for training and need a server-held key.

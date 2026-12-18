# Pictures and PDF pages

Tutors bring a student's homework sheet onto the board and write on top of it.

## Adding a picture

- **Paste** (Ctrl/Cmd+V) a screenshot or a copied picture or PDF file.
- **Drop** a file anywhere on the board.
- **Picture** button in the tool rail opens a file picker.

PNG, JPEG and WebP pictures (up to 25 MB) and PDF files (up to 50 MB) are accepted.
A PDF with one page is added straight away; with more pages a picker shows
thumbnails of the first 60 pages and takes any page number.

The picture lands centred in the visible area, filling at most 80% of it, and is
selected. Every add, move, resize, lock and unlock is one Undo step.

## Size on the board

Before a picture reaches the board it is decoded in the browser, turned upright
(photo orientation), shrunk to at most 2000 px on its longest side and re-encoded:
JPEG for photos and scans, PNG while a picture has transparency, and for PDF pages
the smaller of PNG and JPEG. If the result is over about 1 MB of pixels, quality and
then size step down (`ENCODE_STEPS` in `src/images/preparePicture.js`). Re-encoding
also drops photo metadata such as the camera and location.

This keeps boards, sync (4 MB per board), live view (3 MB snapshot) and share links
(2 MB compressed) small enough for a few pictures per board. A board that is still
too large for one of these shows that feature's existing "too large" message.

## Lock

**Lock picture** in the selection panel pins it: clicks and selection boxes go
through it, Select all leaves it out, and it cannot be moved, resized or rotated.
Double-click a locked picture with the Select tool to select it; the panel then
offers **Unlock picture** and **Delete**. The eraser never erases pictures; delete
them with Delete or the panel.

## Format

A picture is a board object of type `image` (BoardDocument v4):

```json
{ "id": "…", "type": "image", "src": "data:image/jpeg;base64,…", "width": 2000, "height": 1500,
  "locked": true, "left": 640, "top": 360, "scaleX": 0.29, "scaleY": 0.29, "originX": "center", "originY": "center" }
```

`width`/`height` are the stored pixels; the size on the board comes from `scaleX`/`scaleY`.
Only PNG, JPEG and WebP data URLs are accepted (`src/images/imageSpec.js`), never a link
to another site. Pictures are not part of the agent create contract and cannot go into a
selection (stamp) link, which travels in the URL.

Live view sends a moved or resized picture without its pixels (`keepSrc` in
`src/live/liveDiff.js`); the student's page reuses the pixels it already has.

## PDF rendering

PDF pages are drawn in the browser by [pdf.js](https://github.com/mozilla/pdf.js)
(`pdfjs-dist`, Apache-2.0), loaded only when a PDF is opened. PDF scripts and eval are off.
Its image decoders for scanned PDFs (JBIG2, JPEG 2000) and the standard PDF fonts are
copied into the build under `/pdfjs/` by `tools/vite-pdfjs-assets.mjs`, so it also works
offline in the desktop app. Nothing is uploaded.

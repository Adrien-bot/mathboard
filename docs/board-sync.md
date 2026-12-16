# Board sync and cloud storage (fork only)

Boards stay the same on the site and in the desktop app. Each device keeps working
from its own local storage, and syncs encrypted copies through the fork's Worker.
The **Cloud sync** button (cloud icon, top right) turns sync on and shows the cloud
storage manager.

## Set up (once)

1. On the first device, open **Cloud sync**, type a passphrase of at least 12
   characters (for example five random words), and select **Turn on sync**.
   The app shows an **access code**.
2. In the Cloudflare dashboard, open **Workers & Pages › mathboard-live ›
   Settings › Variables and Secrets**, select **Add**, choose type **Secret**,
   name it `SYNC_ACCESS_HASH`, paste the access code as the value, and deploy.
   Never add it as a plain variable: that would replace the secret.
3. Back in the app, select **Sync now**. The status turns green.
4. On every other device (desktop app, another browser), open **Cloud sync** and
   type the same passphrase. Boards arrive within a few seconds.

To change the passphrase, turn sync off on every device, turn it on again with the
new passphrase, and replace the `SYNC_ACCESS_HASH` secret with the new access code.
Boards encrypted with the old passphrase cannot be read with the new one, so
delete them in the storage manager first, or keep one device on the old
passphrase until its boards are re-uploaded.

## What is private

- The passphrase never leaves the device. PBKDF2-SHA256 with 600,000 rounds
  (the [OWASP recommendation](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2))
  turns it into two values: an AES-256-GCM key that encrypts boards on the device,
  and an access token sent to the Worker.
- The Worker stores only SHA-256 of the access token (`SYNC_ACCESS_HASH`), so the
  Worker and Cloudflare can check access but cannot decrypt boards.
- R2 sees board IDs, sizes and upload times. Titles and contents are encrypted.
- Sync requests are limited to 300 per minute per IP (`SYNC_RATE_LIMITER`), which
  also slows passphrase guessing.
- The derived key is kept in the browser's localStorage, next to the boards
  themselves, which are stored unencrypted on the device anyway. **Turn off sync on
  this device** forgets it.

## How sync works

- Each board is one object, `sync/<board id>`, in the `mathboard-board-shares`
  bucket: gzip, then AES-GCM, with the board ID authenticated so blobs cannot be
  swapped.
- A device syncs about 10 seconds after each local save, every minute while the
  page is visible, when the window gets focus or comes back online, and right away
  when the page is hidden (tab switch, minimise, close).
- Uploads are conditional on the version the device last saw (R2
  [`onlyIf` etag conditions](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)).
  If another device uploaded first, the upload is refused and the device merges:
  - changed only on the other device: the local copy is replaced (an open board
    reloads on screen; its undo history starts over);
  - changed on both: this device's version stays on the board, and the other
    version is saved as a new board ending in "(from other device)". Nothing is
    overwritten.
- Archive and Trash travel with the board. Permanent deletion (from Trash, or
  Trash expiry after 30 days) leaves an empty tombstone object so other devices
  delete their copy too, unless they edited it since.
- A brand-new empty board that was never edited stays local.
- Closing a page: browsers only let a closing page send 64 KiB in total
  ([explainer](https://blog.huli.tw/2025/01/06/en/navigator-sendbeacon-64kib-and-source-code/)).
  Small boards go up as the page closes; larger ones are kept locally (as before)
  and upload the next time the app opens.
- No rsync or Rust tool is used: every upload is a freshly encrypted, compressed
  file, so a delta algorithm such as rsync ([fast_rsync](https://github.com/dropbox/fast_rsync))
  would find nothing to reuse. Boards are small (4 MB maximum encrypted), and the
  desktop app runs the same web code, so one JavaScript implementation serves both.

## Storage manager

The **Cloud storage** section of the panel shows the bucket's total against the
5 GB cap (red from 4 GB), split into synced boards, share links and other data
(permanent shares, AI assistant boards). It lists:

- **Synced boards** with size and last upload. **Delete** (then **Confirm**)
  removes the board from the cloud *and from every device*. Export it first to
  keep a file.
- **Share links** with size, date and expiry. Titles appear for links made on this
  device. **Delete** stops the link from opening; copies that people already
  opened stay with them.

Synced boards and share links share the same 5 GB cap (`ShareQuota`, see
`docs/live-viewing.md`). The 90-day lifecycle rule must keep matching `boards/`
only, so synced boards never expire.

## Routes (worker/boardSync.js)

All except status need `Authorization: Bearer <access token>` and the site or
desktop origin.

| Route | Purpose |
| --- | --- |
| `GET /api/sync/status` | `{ configured }`, public |
| `GET /api/sync/boards` | list `{ id, etag, size, uploadedAt, deleted }` |
| `GET /api/sync/boards/<id>` | encrypted blob, `X-Sync-Etag`, `X-Sync-Deleted` |
| `PUT /api/sync/boards/<id>?create=1` or `?ifMatch=<etag>` | upload; 409 on conflict, 507 when full |
| `DELETE /api/sync/boards/<id>[?ifMatch=<etag>]` | replace with a tombstone |
| `GET /api/storage` | usage, limits, boards, share links |
| `DELETE /api/storage/shares/<id>` | delete a share link |

Tests: `tests/boardSync.test.js`, `npm run test:integration:sync` (local workerd
with R2 and the quota Durable Object), `e2e/board-sync.spec.js` (two browser
contexts as two devices).

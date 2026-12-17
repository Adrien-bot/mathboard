# Turn on cloud sync

Cloud sync keeps the same boards in every browser and in the desktop app. Boards
are encrypted on the device with a passphrase only you know; Cloudflare stores
only encrypted blobs and a hash of an access code, so it cannot read them.
Needs [R2 storage](R2-storage) first.

1. **First device** (the site or the desktop app): click the **cloud icon**
   (top right) to open **Cloud sync**. Type a **sync passphrase** of at least 12
   characters (five random words work well) and select **Turn on sync**. Write
   the passphrase down somewhere safe: it cannot be recovered.
2. The panel now shows an **access code**. Copy it.
3. Cloudflare dashboard → **Workers & Pages** → `mathboard-live` →
   **Settings** → **Variables and Secrets** → **Add**:
   - Type: **Secret** (not Text)
   - Variable name: `SYNC_ACCESS_HASH`
   - Value: the access code

   Select **Deploy**.
4. Back in the app, select **Sync now**. The status turns green.
5. **Every other device**: open **Cloud sync** and type the same passphrase.
   Boards arrive within a few seconds.

The **Cloud storage** section of the same panel shows how full the 5 GB is and
lets you delete synced boards (from every device) and old share links.

To change the passphrase: turn sync off on every device, turn it on again with
the new passphrase, and replace the `SYNC_ACCESS_HASH` secret with the new
access code. Boards uploaded with the old passphrase can't be read with the new
one, so delete them in the storage manager first.

Details (encryption, conflicts, routes): [`docs/board-sync.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/board-sync.md).

# Turn on R2 (share links and cloud storage)

R2 is Cloudflare's file storage. The fork keeps two kinds of files in one
private bucket, `mathboard-board-shares`:

- `boards/…`: **Get shareable link** snapshots (expire after 90 days).
- `sync/…`: encrypted boards for cloud sync (never expire).

R2's free allowance on Standard storage is 10 GB-month, 1 million writes and
10 million reads a month, with free egress
([R2 pricing](https://developers.cloudflare.com/r2/pricing/)). Cloudflare still
asks for a payment method before R2 can be turned on. The fork caps the bucket
at 5 GB (see [2.3](#23-storage-cap-already-configured)), half the free storage.

## 2.1 Create the bucket

1. Dashboard → **Storage & databases** → **R2** → subscribe (accept the free
   plan, add a card).
2. **Create bucket**:
   - Name: `mathboard-board-shares` (exactly; [`wrangler.fork.json`](https://github.com/Adrien-bot/mathboard/blob/main/wrangler.fork.json) uses it)
   - Location: Automatic
   - Default storage class: Standard
3. Leave public access **off**. The Worker reads and writes the bucket; nobody
   needs a public bucket URL.

## 2.2 Make share links expire after 90 days

Bucket → **Settings** → **Object lifecycle rules** → **Add rule**:

- Name: `expire-shares-90d`
- Prefix: `boards/` (only this prefix: a rule on the whole bucket would delete
  synced boards)
- Action: delete objects after 90 days

Or with Wrangler:

```sh
npx wrangler r2 bucket lifecycle add mathboard-board-shares expire-shares-90d boards/ --expire-days 90
```

## 2.3 Storage cap (already configured)

R2 has no per-bucket size limit, so the Worker keeps its own count
(`ShareQuota` Durable Object). In `wrangler.fork.json`:

- `SHARE_STORAGE_LIMIT_BYTES` = `5000000000` (5 GB): uploads past this are refused.
- `SHARE_STORAGE_WARN_BYTES` = `4000000000` (4 GB): new share links show a warning.

Change these two values and merge into `main` to move the limits.

## 2.4 Deploy

Merge or push anything to `main`, or start the latest build again from the
Worker's deployments page in the dashboard. **Share** → **Get shareable link** then works. Details:
[`docs/cloudflare-board-share.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/cloudflare-board-share.md), [`docs/live-viewing.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/live-viewing.md) ("Storage cap").

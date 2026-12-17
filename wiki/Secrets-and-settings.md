# Secrets and settings

## Cloudflare Worker secrets (dashboard → Settings → Variables and Secrets, type Secret)

| Name | Page | What it is |
| --- | --- | --- |
| `SYNC_ACCESS_HASH` | [Cloud sync](Cloud-sync) | Access code shown by **Cloud sync** |
| `MYSCRIPT_APP_KEY` | [Texify keys](Texify-and-MyScript-keys) | MyScript Application key |
| `MYSCRIPT_HMAC_KEY` | [Texify keys](Texify-and-MyScript-keys) | MyScript HMAC key |
| `MYSCRIPT_RELAY_PASSPHRASE` | [Texify keys](Texify-and-MyScript-keys) | Site passphrase for MyScript, 16+ characters |

Always add these as **Secret**. A plain variable with the same name, in the
dashboard or in [`wrangler.fork.json`](https://github.com/Adrien-bot/mathboard/blob/main/wrangler.fork.json), replaces the secret on the next deploy
([Cloudflare docs](https://developers.cloudflare.com/workers/configuration/secrets/)).

## Cloudflare resources and settings in `wrangler.fork.json` (created by deploy)

| Name | Kind | Purpose |
| --- | --- | --- |
| `BOARD_SHARES` → bucket `mathboard-board-shares` | R2 binding | Share links and synced boards (bucket created by you, see [R2 storage](R2-storage)) |
| `LIVE_ROOMS` | Durable Object | Live viewing relay |
| `SHARE_QUOTA` | Durable Object | 5 GB storage cap |
| `SHARE_STORAGE_LIMIT_BYTES`, `SHARE_STORAGE_WARN_BYTES` | vars | Cap and warning level |
| `LIVE_RATE_LIMITER`, `SHARE_RATE_LIMITER`, `SYNC_RATE_LIMITER`, `MYSCRIPT_RATE_LIMITER` | rate limits | Per-IP abuse limits |
| `DESKTOP_RELEASES_REPO` (optional var) | var | GitHub repo the update feed reads; defaults to `Adrien-bot/mathboard` |

## GitHub repository settings (Settings → Secrets and variables → Actions)

| Name | Kind | Purpose |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Secret | Signs desktop updates |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Password of that key |
| `DESKTOP_UPDATER_PUBKEY` | Variable | Lets installed apps verify updates |
| `DESKTOP_RELEASE_PLATFORMS` | Variable, optional | `all` = also release Windows and macOS |
| `DESKTOP_CI_PLATFORMS` | Variable, optional | `all` = test Windows and macOS on every PR |
| `DESKTOP_SITE_ORIGIN` | Variable, optional | Worker URL baked into the desktop app, if it changes |

## Build-time options (environment variables for `npm run build`)

| Name | Purpose |
| --- | --- |
| `VITE_TEXIFY_MODEL_HOST` | Serve the Texify model from another host than Hugging Face |
| `MATHBOARD_SITE_ORIGIN` | Worker URL for a local desktop build |
| `MATHBOARD_BUNDLE_MODEL=0` | Desktop build without the bundled Texify model |

## If you run your own copy under other names

- Worker name: change `name` in `wrangler.fork.json` and use the same name in
  the dashboard (Workers Builds refuses a mismatch).
- Bucket name: change `bucket_name` in `wrangler.fork.json`.
- Worker URL for the desktop app: set the `DESKTOP_SITE_ORIGIN` repository
  variable (default is in [`tools/desktop-fork.mjs`](https://github.com/Adrien-bot/mathboard/blob/main/tools/desktop-fork.mjs)).
- Update feed repository: add a plain variable `DESKTOP_RELEASES_REPO` =
  `<owner>/<repo>` to the Worker.

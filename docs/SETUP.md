# Setting up this fork (Cloudflare, R2, cloud sync, Texify keys, desktop app)

This is the one place that walks through everything the fork needs, in the
order to do it. Each part says what it unlocks, so you can stop after the part
you need. Deeper design notes live in the feature docs linked at the end of each
part.

| Part | Unlocks | Cost |
| --- | --- | --- |
| [1. Cloudflare Worker](#1-deploy-the-site-to-cloudflare) | The site itself, live viewing for students, desktop update feed | Free plan, no card |
| [2. R2 bucket](#2-turn-on-r2-share-links-and-cloud-storage) | **Get shareable link**, storage for cloud sync | Free allowance, card required |
| [3. Cloud sync](#3-turn-on-cloud-sync) | Same boards on every browser and the desktop app | Uses part 2 |
| [4. Texify keys](#4-texify-on-device-model-and-myscript-keys) | Better handwriting recognition through MyScript | MyScript developer account |
| [5. Desktop app](#5-desktop-app-install-and-in-app-updates) | Installers and one-click updates | Free (GitHub Actions) |

[Reference: every secret and setting](#reference-every-secret-and-setting) and
[Troubleshooting](#troubleshooting) are at the bottom.

**Never paste a key, passphrase or access code into a chat, an issue or a
commit.** Every secret below goes into the Cloudflare dashboard or GitHub
settings, typed by you.

---

## 1. Deploy the site to Cloudflare

The whole app (web pages plus the small server for live viewing, share links,
sync and the MyScript relay) runs as **one Cloudflare Worker** named
`mathboard-live`, configured by `wrangler.fork.json`.

### 1.1 Create the Worker from GitHub (once)

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
   The Workers free plan needs no payment method.
2. Do part 2.1 (create the R2 bucket) first. `wrangler.fork.json` binds the
   bucket, so the first deploy fails with a missing-bucket error without it.
3. **Workers & Pages** → **Create application** → **GitHub**. Authorize the
   Cloudflare GitHub app and give it access to this repository only.
4. Pick the repository and fill in:

   | Field | Value |
   | --- | --- |
   | Project (Worker) name | `mathboard-live` (must equal `name` in `wrangler.fork.json`) |
   | Production branch | `main` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy --config wrangler.fork.json` |
   | Root directory | empty |

5. **Save and Deploy**. When the build log ends, the site is at
   `https://mathboard-live.<your-subdomain>.workers.dev`.

The deploy command **must** say `--config wrangler.fork.json`. Plain
`npx wrangler deploy` reads upstream's `wrangler.json`, which names other
buckets and a different Worker. `wrangler.json` stays identical to upstream on
purpose so upstream updates merge cleanly.

### 1.2 Turn off preview builds

**Workers & Pages** → `mathboard-live` → **Settings** → **Build** →
**Branch control** → clear **Enable Preview Builds**. Previews of other
branches use upstream's config, fail, and show a red "Workers Builds" check on
every pull request. They add nothing here. (More on red checks:
`docs/desktop/FORK.md` and the CI notes.)

### 1.3 Day to day

Nothing to run by hand. Every merge or push to `main` builds and deploys once.
New Durable Objects, rate limiters or bindings added to `wrangler.fork.json`
are created by that same deploy. Secrets you add in the dashboard (parts 3
and 4) stay across deploys.

Free-plan limits reset every day at 00:00 UTC. Going over makes requests fail
for the rest of the day; it never produces a bill.

### 1.4 Deploying from your own computer instead (optional)

```sh
npm ci
npx wrangler login            # opens the browser once
npm run build
npx wrangler deploy --config wrangler.fork.json
```

### What works right after part 1

- The board, Texify with the on-device model, Matrix tool.
- **Live viewing**: **Share** → **Start live session** → **Copy student link**.
  Nothing else to set up. Details: `docs/live-viewing.md`.
- The desktop update feed at `/desktop/latest.json`.

---

## 2. Turn on R2 (share links and cloud storage)

R2 is Cloudflare's file storage. The fork keeps two kinds of files in one
private bucket, `mathboard-board-shares`:

- `boards/…`: **Get shareable link** snapshots (expire after 90 days).
- `sync/…`: encrypted boards for cloud sync (never expire).

R2's free allowance on Standard storage is 10 GB-month, 1 million writes and
10 million reads a month, with free egress
([R2 pricing](https://developers.cloudflare.com/r2/pricing/)). Cloudflare still
asks for a payment method before R2 can be turned on. The fork caps the bucket
at 5 GB (see 2.3), half the free storage.

### 2.1 Create the bucket

1. Dashboard → **Storage & databases** → **R2** → subscribe (accept the free
   plan, add a card).
2. **Create bucket**:
   - Name: `mathboard-board-shares` (exactly; `wrangler.fork.json` uses it)
   - Location: Automatic
   - Default storage class: Standard
3. Leave public access **off**. The Worker reads and writes the bucket; nobody
   needs a public bucket URL.

### 2.2 Make share links expire after 90 days

Bucket → **Settings** → **Object lifecycle rules** → **Add rule**:

- Name: `expire-shares-90d`
- Prefix: `boards/` (only this prefix: a rule on the whole bucket would delete
  synced boards)
- Action: delete objects after 90 days

Or with Wrangler:

```sh
npx wrangler r2 bucket lifecycle add mathboard-board-shares expire-shares-90d boards/ --expire-days 90
```

### 2.3 Storage cap (already configured)

R2 has no per-bucket size limit, so the Worker keeps its own count
(`ShareQuota` Durable Object). In `wrangler.fork.json`:

- `SHARE_STORAGE_LIMIT_BYTES` = `5000000000` (5 GB): uploads past this are refused.
- `SHARE_STORAGE_WARN_BYTES` = `4000000000` (4 GB): new share links show a warning.

Change these two values and merge into `main` to move the limits.

### 2.4 Deploy

Merge or push anything to `main`, or start the latest build again from the
Worker's deployments page in the dashboard. **Share** → **Get shareable link** then works. Details:
`docs/cloudflare-board-share.md`, `docs/live-viewing.md` ("Storage cap").

---

## 3. Turn on cloud sync

Cloud sync keeps the same boards in every browser and in the desktop app. Boards
are encrypted on the device with a passphrase only you know; Cloudflare stores
only encrypted blobs and a hash of an access code, so it cannot read them.
Needs part 2.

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

Details (encryption, conflicts, routes): `docs/board-sync.md`.

---

## 4. Texify: on-device model and MyScript keys

Texify (wand icon under **Text**, shortcut **X**) turns handwriting into a
formula. It has two recognizers, chosen with the **Recognizer settings** button
in the Texify suggestion popup:

| Recognizer | Setup | Privacy |
| --- | --- | --- |
| **On this device** (default) | None. The site downloads the model (about 80 MB) from Hugging Face on first use; the desktop app ships with it. | Ink never leaves the device. |
| **MyScript Cloud** | MyScript keys (below) | The strokes you select are sent to MyScript. |

MyScript is usually more accurate on messy handwriting and long expressions.

### 4.1 Get MyScript keys

1. Create an account on [MyScript Developer](https://developer.myscript.com/)
   (the free developer plan is enough; its monthly request allowance is shown
   in your MyScript dashboard).
2. Sign in to the MyScript Cloud dashboard at
   [cloud.myscript.com](https://cloud.myscript.com/) (same account).
3. **Applications** → **Create application**, give it a name (for example
   "MathBoard"), open it.
4. At the bottom of the application page, select **Generate application key**.
   This creates an **Application key** and an **HMAC key**. Keep HMAC enabled:
   the app signs every request with it.
5. Keep the page open, or copy both keys into a password manager.

(Steps from MyScript's support answer
["How to get an application key"](https://developer-support.myscript.com/support/discussions/topics/16000029747);
MyScript may rename buttons.)

### 4.2 Use the keys: pick one of two ways

**A. Keys stored on the site (recommended)**. You set the keys once in
Cloudflare; every browser and the desktop app only needs a site passphrase, and
visitors without it can't spend your MyScript quota.

1. Cloudflare dashboard → **Workers & Pages** → `mathboard-live` →
   **Settings** → **Variables and Secrets** → **Add** three entries, each of
   type **Secret**:

   | Variable name | Value |
   | --- | --- |
   | `MYSCRIPT_APP_KEY` | the MyScript Application key |
   | `MYSCRIPT_HMAC_KEY` | the MyScript HMAC key |
   | `MYSCRIPT_RELAY_PASSPHRASE` | a new passphrase, at least 16 characters (not your sync passphrase) |

   Select **Deploy**.
2. In the app: Texify recognizer settings → **MyScript Cloud** →
   **Use this site's keys** → type the site passphrase. Settings save
   automatically. Do this once per browser and once in the desktop app.

**B. Keys typed into each browser**. No Cloudflare step. Recognizer settings →
**MyScript Cloud** → **Use my own keys** → paste **Application key** and
**HMAC key**. They are stored in that browser only (in the desktop app, in the
system keyring) and requests go straight from the device to MyScript.

Errors name the cause: `not_configured` (the three secrets are missing),
`wrong_passphrase`, `keys_rejected` (MyScript refused the keys: check that HMAC
is on and both keys are copied whole).

Details: `docs/texify.md`, `docs/live-viewing.md` ("MyScript keys kept on the
site").

---

## 5. Desktop app: install and in-app updates

The fork builds its own Linux installers on GitHub Actions and publishes them on
the repository's **Releases** page. The desktop app talks to the Worker from
part 1 (live viewing, share links, sync, MyScript relay).

### 5.1 Install

Download `MathBoard_<version>_amd64.deb` from Releases, then install it from a
folder `_apt` can read (installing from `~/Downloads` works but prints a
harmless "couldn't be accessed by user '_apt'" notice):

```sh
cp ~/Downloads/MathBoard_*_amd64.deb /tmp/
sudo apt install /tmp/MathBoard_*_amd64.deb
```

### 5.2 Releasing a new version

```sh
npm run version:set -- 1.18.0
git commit -am "chore: release 1.18.0"
```

Merge that into `main`. The `release-desktop-fork.yml` workflow tests, tags,
builds and publishes the release by itself. Builds are Linux-only by default;
set the repository variable `DESKTOP_RELEASE_PLATFORMS` to `all` to add
Windows and macOS.

### 5.3 Turn on one-click updates (once)

Updates are signed with a key only you hold, so nobody else can push an update
to your app.

1. On your computer:

   ```sh
   npx tauri signer generate -w ~/.tauri/mathboard-updater.key
   ```

   Choose a password when asked. This writes the private key
   `~/.tauri/mathboard-updater.key` and the public key
   `~/.tauri/mathboard-updater.key.pub`. Back the private key up: without it,
   installed apps can't be updated in place.
2. GitHub → this repository → **Settings** → **Secrets and variables** →
   **Actions**:
   - **Secrets** tab → `TAURI_SIGNING_PRIVATE_KEY` = the whole content of
     `mathboard-updater.key`
   - **Secrets** tab → `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = the password from step 1
   - **Variables** tab → `DESKTOP_UPDATER_PUBKEY` = the whole content of
     `mathboard-updater.key.pub`
3. The next release is signed. Install it by hand once; after that the app's
   **Check for Updates** offers **Install version X and restart**.

Details: `docs/desktop/FORK.md`.

---

## Reference: every secret and setting

### Cloudflare Worker secrets (dashboard → Settings → Variables and Secrets, type Secret)

| Name | Part | What it is |
| --- | --- | --- |
| `SYNC_ACCESS_HASH` | 3 | Access code shown by **Cloud sync** |
| `MYSCRIPT_APP_KEY` | 4A | MyScript Application key |
| `MYSCRIPT_HMAC_KEY` | 4A | MyScript HMAC key |
| `MYSCRIPT_RELAY_PASSPHRASE` | 4A | Site passphrase for MyScript, 16+ characters |

Always add these as **Secret**. A plain variable with the same name, in the
dashboard or in `wrangler.fork.json`, replaces the secret on the next deploy
([Cloudflare docs](https://developers.cloudflare.com/workers/configuration/secrets/)).

### Cloudflare resources and settings in `wrangler.fork.json` (created by deploy)

| Name | Kind | Purpose |
| --- | --- | --- |
| `BOARD_SHARES` → bucket `mathboard-board-shares` | R2 binding | Share links and synced boards (bucket created by you, part 2) |
| `LIVE_ROOMS` | Durable Object | Live viewing relay |
| `SHARE_QUOTA` | Durable Object | 5 GB storage cap |
| `SHARE_STORAGE_LIMIT_BYTES`, `SHARE_STORAGE_WARN_BYTES` | vars | Cap and warning level |
| `LIVE_RATE_LIMITER`, `SHARE_RATE_LIMITER`, `SYNC_RATE_LIMITER`, `MYSCRIPT_RATE_LIMITER` | rate limits | Per-IP abuse limits |
| `DESKTOP_RELEASES_REPO` (optional var) | var | GitHub repo the update feed reads; defaults to `Adrien-bot/mathboard` |

### GitHub repository settings (Settings → Secrets and variables → Actions)

| Name | Kind | Purpose |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Secret | Signs desktop updates |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Password of that key |
| `DESKTOP_UPDATER_PUBKEY` | Variable | Lets installed apps verify updates |
| `DESKTOP_RELEASE_PLATFORMS` | Variable, optional | `all` = also release Windows and macOS |
| `DESKTOP_CI_PLATFORMS` | Variable, optional | `all` = test Windows and macOS on every PR |
| `DESKTOP_SITE_ORIGIN` | Variable, optional | Worker URL baked into the desktop app, if it changes |

### Build-time options (environment variables for `npm run build`)

| Name | Purpose |
| --- | --- |
| `VITE_TEXIFY_MODEL_HOST` | Serve the Texify model from another host than Hugging Face |
| `MATHBOARD_SITE_ORIGIN` | Worker URL for a local desktop build |
| `MATHBOARD_BUNDLE_MODEL=0` | Desktop build without the bundled Texify model |

### If you run your own copy under other names

- Worker name: change `name` in `wrangler.fork.json` and use the same name in
  the dashboard (Workers Builds refuses a mismatch).
- Bucket name: change `bucket_name` in `wrangler.fork.json`.
- Worker URL for the desktop app: set the `DESKTOP_SITE_ORIGIN` repository
  variable (default is in `tools/desktop-fork.mjs`).
- Update feed repository: add a plain variable `DESKTOP_RELEASES_REPO` =
  `<owner>/<repo>` to the Worker.

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Build log: bucket `mathboard-board-shares` not found | Create the bucket (2.1), then retry the deployment. |
| Build log: name in Wrangler config must match the Worker | The dashboard Worker must be called `mathboard-live`, or change `name` in `wrangler.fork.json`. |
| Red "Workers Builds" check on pull requests | Preview builds are on; turn them off (1.2). Production deploys from `main` are unaffected. |
| **Cloud sync**: "The site has no access code yet" | `SYNC_ACCESS_HASH` missing, added as Text instead of Secret, or not deployed yet. |
| **Cloud sync** says storage full | The 5 GB cap is reached: delete old boards or links in **Cloud storage**, or raise the vars (2.3). |
| Texify: `not_configured` | The three `MYSCRIPT_*` secrets aren't set (4.2 A). |
| Texify: `wrong_passphrase` | Retype the site passphrase in the recognizer settings. |
| Texify: `keys_rejected` | MyScript refused the keys: regenerate them, keep HMAC on, paste again. |
| Texify on-device: "Loading the on-device recognizer failed" | The browser couldn't reach Hugging Face (network, blocker). Try again or use MyScript. |
| Desktop app never offers updates | The release was built before `DESKTOP_UPDATER_PUBKEY` was set: install the latest `.deb` by hand once (5.3). |

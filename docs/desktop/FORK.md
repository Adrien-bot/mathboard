# Fork desktop build (Adrien-bot/mathboard)

Fork-only. Upstream MathBoard Desktop is a Tauri 2 app whose installers are
built by `.github/workflows/release-desktop.yml` (tag `desktop-v*`, draft
release, see [RELEASE.md](RELEASE.md)) and published as `vX.Y.Z` releases on
`giacomobartoloni/mathboard`. This fork builds its own installers with the same
Tauri setup, but they talk to the fork's Cloudflare Worker instead of
`https://mathboard.app`.

## Why the desktop app needs the Worker

The desktop app loads its pages from inside the app (`tauri://localhost` on
Linux and macOS, `http://tauri.localhost` on Windows). There is no `/api` there,
so anything the website does through its own Worker must go to a real server:

| Feature | Needs | Desktop build calls |
| --- | --- | --- |
| Share links | `/api/shares` (R2) | the fork Worker; links it creates open on the fork site |
| Live viewing | `/api/live` + WebSocket (Durable Object) | the fork Worker; students open the link in a browser |
| Texify, MyScript with site keys | `/api/myscript/*` relay | the fork Worker (passphrase stays in the app) |
| Board sync, cloud storage manager | `/api/sync/*`, `/api/storage/*` | the fork Worker; see `docs/board-sync.md` |
| Texify, on-device model | model files (about 80 MB) | nothing: they ship inside the app (see below) |
| Texify, MyScript with own keys | `cloud.myscript.com` | MyScript directly |

Upstream's `mathboard.app` has no live viewing or MyScript relay, and its Share
links would open the upstream site without the fork's tools, so the fork build
points everything at the fork Worker.

## What the fork build changes

`tools/desktop-fork.mjs` runs `tauri build` with a config overlay. Tauri merges
it over `src-tauri/tauri.conf.json`, which stays identical to upstream:

- `identifier` `io.github.adrien-bot.mathboard`: its own data folder and OS
  identity, so boards and settings never mix with an upstream install.
  Installer names stay `MathBoard_<version>_*` (what the update check expects).
- Texify's on-device model (pinned `alephpi/FormulaNet` revision: configs,
  tokenizer, fp32 encoder, merged decoder, about 80 MB) is downloaded once at
  build time into `node_modules/.cache/mathboard-texify-model/`, checked against
  its exact file sizes, and copied to `dist/texify-model/` after the web build.
  The app reads it from there (`VITE_TEXIFY_MODEL_HOST=/texify-model/`), so
  Texify works offline from the first use and never copies it into the
  browser cache. The `.deb` grows from 16 MB to about 87 MB.
  `MATHBOARD_BUNDLE_MODEL=0` builds without it (the app then downloads it).
- CSP `connect-src`: the app itself, the Worker (`https` and `wss`), MyScript.
  Hugging Face is only allowed in a build without the bundled model.
  `script-src` adds `'wasm-unsafe-eval'` for Texify's WebAssembly (no JS `eval`).
- Headers `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (Tauri 2.1+ `app.security.headers`),
  matching `public/_headers` on the website.
- No `desktop-analytics` capability, and the frontend turns desktop analytics
  off, so the fork sends nothing to upstream's analytics account.
- `VITE_DESKTOP_SITE_ORIGIN` for the frontend (`src/platform/siteOrigin.js`).
- Main window capability `fork-main` instead of upstream's `main`: only the
  APIs the page uses (events, window, fullscreen, opening links, the fork
  commands below), not `core:default`. `build.removeUnusedCommands` then drops
  native commands no capability allows.
- Smaller release binary: `CARGO_PROFILE_RELEASE_*` environment variables
  (strip symbols, LTO, one codegen unit, `opt-level = "s"`, from
  [Tauri's size guide](https://v2.tauri.app/concept/size/)), so upstream's
  `Cargo.toml` profile stays as is. `panic = "abort"` is left out on purpose.
- In-app updates (`plugins.updater`, only when `MATHBOARD_UPDATER_PUBKEY` is
  set): the public update key and the feed `<Worker>/desktop/latest.json`.
  `bundle.createUpdaterArtifacts` is on when `TAURI_SIGNING_PRIVATE_KEY` is set too.
- `.mathboard` file association: double-clicking a board opens it in the app.

Code changes outside the overlay:

- `src/platform/siteOrigin.js`: one place that says where `/api` lives.
  Shares, stamps, live viewing and the MyScript relay use it.
- `worker/desktopCors.js`: the Worker answers CORS preflights from the desktop
  origins on `/api/live`, `/api/myscript/*`, `/api/sync/*` and `/api/storage/*`
  (Share routes already did).
  It goes live when merged into `main`, which deploys the Worker.
- `src-tauri/src/desktop_updates.rs`: **Check for Updates** reads the signed
  update feed first and offers **Install version X and restart**; the daily
  check asks once per version. Builds without an update key, or when the feed
  can't be reached, fall back to upstream's release-page discovery of
  `Adrien-bot/mathboard` releases.
- `src-tauri/src/fork_desktop.rs` (with `src/platform/desktopFork.js`,
  `desktopSecrets.js`, `desktopBoardBackup.js`):
  - one running app: a second launch focuses the window and opens its files;
  - window size and position remembered (tauri-plugin-window-state);
  - before the window closes, the app quits or restarts for an update, the
    board is saved, backups are written and changed boards are synced (up to
    8 s; the website's `keepalive` upload is limited to 60 KB);
  - a backup file per board in `<app data>/board-backups/<id>.json`, restored
    if the app ever starts with an empty library while backups exist;
  - the sync key, sync token and MyScript keys in the system keyring
    (GNOME Keyring / Secret Service, macOS Keychain, Windows Credential
    Manager), moved there from localStorage on first launch; without a
    keyring they stay in app storage as before;
  - exports use the native Save dialog.
- `worker/desktopUpdates.js`: `GET /desktop/latest.json` serves `latest.json`
  of the newest published release, prereleases included (GitHub's
  `releases/latest` skips them). The release workflow copies it to the fixed
  `update-feed` release, which the Worker downloads without the GitHub API
  (Cloudflare's shared IPs often use up its 60-an-hour limit). The API is the
  fallback, then the last good feed (kept a week). Cached 5 minutes.
- Help links open the fork site; **Download** opens the fork's GitHub releases.

A plain `npm run desktop:build` still makes an upstream-style build that uses
`mathboard.app` and hides live viewing.

## Build locally (Ubuntu)

```sh
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
# Rust from https://rustup.rs, Node 22
npm ci
npm run desktop:linux      # = desktop:build:fork -- --bundles deb,appimage
```

It uses the fork's Worker, `FORK_SITE_ORIGIN` in `tools/desktop-fork.mjs`
(`https://mathboard-live.cloudflare-unfair713.workers.dev`). Set
`MATHBOARD_SITE_ORIGIN` to use another one, e.g. `http://127.0.0.1:8787` for a
local `wrangler dev`.

Installers land in `src-tauri/target/release/bundle/deb/` and `.../appimage/`.
Install with `sudo apt install ./MathBoard_<version>_amd64.deb`, from a folder
apt's sandbox user `_apt` can read, such as `/tmp` (copy the .deb there first).
From a home folder apt prints "Download is performed unsandboxed as root ...
couldn't be accessed by user '_apt'" and installs as root anyway; it is only a
notice. In-app updates don't hit this: the updater runs `dpkg -i` (pkexec) on
a copy in a temporary folder.

## Releases (automatic)

1. `npm run version:set -- 1.16.0` (updates package.json, Cargo.toml and both lockfiles), commit.
2. Merge into `main`. That's all.

`.github/workflows/release-desktop-fork.yml` sees a version with no `v1.16.0`
tag yet, runs lint and unit tests, tags the commit, builds the Linux `.deb` and
AppImage, adds `SHA256SUMS.txt` and
publishes the release as a prerelease on
https://github.com/Adrien-bot/mathboard/releases. The desktop app's
**Check for Updates** then offers it. An upstream sync that bumps the version
releases too. Pushes that don't change the version build nothing.

The installers are built while the tests run, and published only if both
succeed. `desktop-release-cache.yml` keeps the compiled Rust dependencies ready
every night. A pull request that changes the release workflow or
`tools/desktop-fork.mjs` gets a test build without the signing key.

Every action in the release and desktop workflows is pinned to a commit SHA
(the version is in the comment), because a moved tag could run foreign code next
to the update signing key. When you add one, pin it the same way. Dependabot
(`.github/dependabot.yml`) proposes updates weekly once **Settings > Advanced
Security > Dependabot version updates** is on; GitHub turns it off for forks.

### Windows and macOS (opt-in)

Only Linux is compiled by default, in releases and in Desktop CI. To add them:

- Releases: set the repository variable `DESKTOP_RELEASE_PLATFORMS` to `all`
  (Settings > Secrets and variables > Actions > Variables). Releases then also
  carry the Windows (`.exe`, `.msi`) and macOS (`.dmg`) installers; a failed
  Windows or macOS build only leaves that platform out. Delete the variable to
  go back to Linux only.
- One-off test build: Actions > **Fork Desktop Build** > Run workflow, platforms `all`.
- Desktop CI: Actions > **Desktop CI** > Run workflow, tick `all_platforms`, or
  set the variable `DESKTOP_CI_PLATFORMS` to `all` for every PR and nightly run.

`latest.json` lists only the platforms a release has, so Linux-only releases
update Linux apps as usual. A Windows or macOS app installed from an older
release finds no update for its platform in a Linux-only release.

### In-app updates (one-time setup)

Updates are signed with a Tauri key pair (free; not Apple or Windows code
signing). Make it once on your own computer, in the repository folder:

```sh
npx tauri signer generate -w ~/.tauri/mathboard-updater.key
```

It asks for a password and writes the private key and
`~/.tauri/mathboard-updater.key.pub`. Then, in GitHub (Settings > Secrets and
variables > Actions):

- **Secrets** tab: `TAURI_SIGNING_PRIVATE_KEY` = the content of
  `~/.tauri/mathboard-updater.key`; `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = its password.
- **Variables** tab: `DESKTOP_UPDATER_PUBKEY` = the content of
  `~/.tauri/mathboard-updater.key.pub`.

Releases then carry a `.sig` per installer and `latest.json`
(`tools/updater-manifest.mjs`), and apps installed from those releases update
themselves: an AppImage replaces itself, a `.deb` asks for your password once
(pkexec), a Windows installer runs with a progress bar. The first release built
with the key is installed by hand once; every later one arrives in the app.
Keep a backup of the private key: without it, installed apps can't update
in-app any more. Without the key, releases still build and the app points to
the release page. Local builds: set `MATHBOARD_UPDATER_PUBKEY` (and the two
`TAURI_SIGNING_*` variables to sign).

- Test build without a release: Actions > **Fork Desktop Build** > Run
  workflow. The installers are attached to the run for 14 days.
- Pushing a `vX.Y.Z` tag by hand (equal to `package.json`) also works.
- A published version can't be released twice; set a new version instead.
- Optional repository variable `DESKTOP_SITE_ORIGIN` overrides the Worker.

Upstream's `release-desktop.yml` (`desktop-v*` tags) is left as is; don't use
it for fork builds, it doesn't apply the overlay.

## Worker changes

The desktop app relies on `worker/desktopCors.js` being deployed. Deploying is
just merging into `main` (see "Day to day" in `docs/live-viewing.md`).

## Where the app keeps your data

Boards and settings live in the WebView's storage under
`~/.local/share/io.github.adrien-bot.mathboard/` (Linux), with a backup file
per board in its `board-backups/` folder. The sync key and MyScript keys are in
the system keyring (entry `io.github.adrien-bot.mathboard` / `app-secrets`). It belongs to the
app identifier, not to the installed version, so installing a newer `.deb` or
AppImage keeps it; removing the package does too. Deleting that folder resets
the app. With **Keys stored on this site (passphrase)** the MyScript keys stay
in the Worker and the app only keeps the passphrase.

## Where the AI-assistant (MCP) code lives

This is upstream code, not fork code. It lets an AI assistant drive the board:
the desktop app's Local MCP server (off by default, see "Local assistants >
Local MCP settings") and upstream's remote MCP for mathboard.app, which the
fork's Worker does not serve. You can ignore all of it when working on boards,
Texify, live viewing or sync.

It is gathered in two places (see `agent/README.md`):

| Where | What |
|---|---|
| `agent/` | Everything else of the toolset: browser agent mode (`dev/`), MCP Apps viewer (`mcp-app/`), the Local MCP settings window (`settings/`), remote MCP Worker (`worker/`), runners and generators (`tools/`), tests (`e2e/local/`, `e2e/remote/`) and their Playwright configs. |
| `src-tauri/src/mcp/` | Desktop Local MCP server: loopback HTTP listener, tool contract, bridge to the board page, `--mathboard-mcp-http` launch flag. |

Kept elsewhere on purpose: `mcp/*.html` and `wrangler.mcp.json` (public URLs
and deploy config), `src-tauri/capabilities/board-bridge.json` and
`mcp-permissions.json`, `src-tauri/resources/mcp-tool-schemas.json`, and the
hooks the app itself loads: `src/board/agent/`,
`src/platform/desktopBoardBridge.js`, `src/analytics/mcp.js`.

npm scripts: `dev:agent`, `build:mcp`, `build:mcp-local`, `mcp:dev`,
`test:integration:mcp*`, `test:e2e:mcp`, `test:agent-bridge`.

## Not covered

- Installers are unsigned, like upstream's beta.
- The website's `/download/` pages still describe upstream's release.
- Texify still runs on one thread in WebKitGTK (no cross-origin isolation).
  Running it natively (ONNX Runtime in Rust) would use every core but is a
  large port; benchmark first.

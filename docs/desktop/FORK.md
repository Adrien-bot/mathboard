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
| Texify, on-device model | model files from `huggingface.co` / `*.hf.co` | Hugging Face directly (allowed in the CSP) |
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
- CSP `connect-src`: the Worker (`https` and `wss`), Hugging Face, MyScript.
  `script-src` adds `'wasm-unsafe-eval'` for Texify's WebAssembly (no JS `eval`).
- Headers `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (Tauri 2.1+ `app.security.headers`),
  matching `public/_headers` on the website.
- No `desktop-analytics` capability, and the frontend turns desktop analytics
  off, so the fork sends nothing to upstream's analytics account.
- `VITE_DESKTOP_SITE_ORIGIN` for the frontend (`src/platform/siteOrigin.js`).

Code changes outside the overlay:

- `src/platform/siteOrigin.js`: one place that says where `/api` lives.
  Shares, stamps, live viewing and the MyScript relay use it.
- `worker/desktopCors.js`: the Worker answers CORS preflights from the desktop
  origins on `/api/live` and `/api/myscript/*` (Share routes already did).
  This needs a Worker deploy (pushing to fork `main` deploys it).
- `src-tauri/src/desktop_updates.rs`: **Check for Updates** reads
  `Adrien-bot/mathboard` releases.
- Help links open the fork site; **Download** opens the fork's GitHub releases.

A plain `npm run desktop:build` still makes an upstream-style build that uses
`mathboard.app` and hides live viewing.

## Build locally (Ubuntu)

```sh
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
# Rust from https://rustup.rs, Node 22
npm ci
MATHBOARD_SITE_ORIGIN=https://mathboard-live.<subdomain>.workers.dev \
  npm run desktop:build:fork -- --bundles deb,appimage
```

Installers land in `src-tauri/target/release/bundle/deb/` and `.../appimage/`.
Install with `sudo apt install ./MathBoard_<version>_amd64.deb`.

For a local test against `wrangler dev`, `http://127.0.0.1:8787` is accepted too.

## Build on GitHub

1. Settings > Secrets and variables > Actions > **Variables**: add
   `DESKTOP_SITE_ORIGIN` = your Worker address (public URL, not a secret).
2. Actions > **Fork Desktop Build** > Run workflow (Linux, or all platforms).
   The installers are attached to the run as an artifact for 14 days.
3. For a release: push a tag `vX.Y.Z` equal to `package.json`'s version on a
   commit in `main`. The workflow builds all four platforms into a **draft**
   prerelease with `SHA256SUMS.txt`. Publish it by hand; only published
   releases show up in **Check for Updates**.

Upstream's `release-desktop.yml` (`desktop-v*` tags) is left as is; don't use
it for fork builds, it doesn't apply the overlay.

## Not covered

- Installers are unsigned, like upstream's beta.
- The website's `/download/` pages still describe upstream's release.
- No automatic updates (upstream has discovery only, too).

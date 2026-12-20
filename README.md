<p align="center">
  <img src="public/og-image.png" alt="MathBoard: open-source math whiteboard" width="720">
</p>

<h1 align="center">MathBoard (tutoring fork)</h1>

<p align="center">
  <strong>A math whiteboard for remote tutoring: draw, write LaTeX, and let students watch live.</strong>
</p>

<p align="center">
  <a href="https://mathboard-live.cloudflare-unfair713.workers.dev/">Open the board</a> ·
  <a href="https://github.com/Adrien-bot/mathboard/releases">Desktop app (Linux)</a> ·
  <a href="#what-this-fork-adds">What this fork adds</a> ·
  <a href="https://github.com/Adrien-bot/mathboard/wiki">Setup guide</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <a href="https://github.com/Adrien-bot/mathboard/actions/workflows/main.yml">
    <img src="https://github.com/Adrien-bot/mathboard/actions/workflows/main.yml/badge.svg?branch=main" alt="CI status">
  </a>
  <a href="LICENSE.md">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-D2B48C?style=flat-square&amp;labelColor=3D3D3D" alt="AGPL-3.0 license">
  </a>
  <a href="https://github.com/Adrien-bot/mathboard/releases">
    <img src="https://img.shields.io/github/v/release/Adrien-bot/mathboard?include_prereleases&amp;style=flat-square&amp;labelColor=3D3D3D&amp;color=D2B48C&amp;label=desktop" alt="Latest desktop release">
  </a>
</p>

This is a fork of [MathBoard](https://github.com/giacomobartoloni/mathboard) by
Giacomo Bartoloni, set up for one-to-one math tutoring over video calls with a
pen tablet. It keeps everything upstream MathBoard does (freehand pen, editable
LaTeX formulas, shapes, graphs, stamps, boards saved in the browser) and adds
the features below. It runs on its own Cloudflare Worker and ships its own
desktop app, and it is kept in sync with upstream's `develop` branch.

## What this fork adds

### Teaching live

- **Live viewing**: start a live session from the Share panel and send the
  student a link. They watch the board update as you write, pan and zoom on
  their own, and can jump to or follow your view. Optionally let them draw with
  a pen too. See [docs/live-viewing.md](docs/live-viewing.md).
- **Laser pointer**: the pen's second mode (Shift+P, or hold Shift while
  drawing). The student sees it on their screen and it fades on its own.
- **Share links with storage**: encrypted share links are kept in the fork's
  own R2 bucket, with a storage meter and a 5 GB cap.

### Writing math faster

- **Texify**: circle handwriting with the wand tool (X) and turn it into an
  editable formula. Runs on the device with a bundled model, or through
  MyScript for better accuracy. See [docs/texify.md](docs/texify.md).
- **Matrix and table tool** (M): grids with brackets, borders and editable
  cells, and a one-click switch to a LaTeX formula.
- **Pictures and PDF pages**: paste, drop or pick a homework sheet, lock it,
  and write on top. See [docs/pictures.md](docs/pictures.md).
- **Custom stamps**: save any selection as a stamp, with an optional keyboard
  shortcut. See [docs/custom-stamps.md](docs/custom-stamps.md).
- **Partial eraser**: cuts only the part of a stroke the eraser passes over.
- **Line styles and colours**: a line style row under the colours, and every
  new element takes the selected colour. See
  [docs/element-colour.md](docs/element-colour.md).
- **Shapes stay selected** after drawing, so you can draw several in a row.

### Boards everywhere

- **Desktop app** (Tauri) for Linux, with signed one-click updates, a bundled
  Texify model, native save dialogs, `.mathboard` file association and backups.
  Windows and macOS builds can be turned on. See
  [docs/desktop/FORK.md](docs/desktop/FORK.md).
- **Board sync**: the same boards in every browser and the desktop app,
  end-to-end encrypted with your passphrase, plus a cloud storage manager. See
  [docs/board-sync.md](docs/board-sync.md).
- **Local MCP for AI assistants** in the desktop app, hardened: a fresh token
  each time it is turned on, and agents can archive boards but never delete
  them. See [docs/desktop/LOCAL-MCP.md](docs/desktop/LOCAL-MCP.md).

### Big boards stay fast

Tile cache, spatial index, compact storage for finished strokes and chunked
autosave keep long lessons smooth. Performance is measured with the separate
[mbperf](https://github.com/Adrien-bot/mbperf) toolset.

## Using it

- **In the browser**: open
  [the fork's site](https://mathboard-live.cloudflare-unfair713.workers.dev/).
  Boards are saved in your browser.
- **Desktop app**: download the `.deb` or AppImage from
  [Releases](https://github.com/Adrien-bot/mathboard/releases). Copy the `.deb`
  to `/tmp` before `sudo apt install ./MathBoard_*.deb`. The app updates itself
  after that.
- **Keyboard shortcuts and LaTeX** are the same as upstream:
  [shortcuts](https://mathboard.app/docs/keyboard-shortcuts/),
  [LaTeX formulas](https://mathboard.app/docs/latex/).

## Running your own copy

The [setup guide in the wiki](https://github.com/Adrien-bot/mathboard/wiki)
walks through each part in order, and says what each one unlocks:

1. [Cloudflare Worker](wiki/Deploy-to-Cloudflare.md): the site, live viewing,
   desktop update feed. Pushes to `main` deploy automatically.
2. [R2 bucket](wiki/R2-storage.md): share links and storage for sync.
3. [Cloud sync](wiki/Cloud-sync.md): boards on every device.
4. [Texify and MyScript keys](wiki/Texify-and-MyScript-keys.md).
5. [Desktop app](wiki/Desktop-app.md): installers and updates.

Every secret and setting is listed in
[Secrets and settings](wiki/Secrets-and-settings.md). Never commit a key,
passphrase or access code.

## Development

Install dependencies from the lockfile:

```sh
npm ci
npm run test:e2e:install   # once, for end-to-end tests (Playwright Chromium)
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with hot reload (no Worker: share, live and sync need `npx wrangler dev`) |
| `npm run build` | Production build into `dist/`, plus the static docs pages and sitemap |
| `npm run preview` | Serve the production build |
| `npm run lint` | ESLint, reports without changing files |
| `npm run test:unit` | `node:test` suite under `tests/` |
| `npm run test:e2e` | Builds an e2e bundle into `dist-e2e/` and runs the Playwright suite against it |
| `npx wrangler deploy --config wrangler.fork.json` | Deploy the fork Worker by hand (normally automatic on `main`) |
| `npm run desktop:linux` | Build the fork desktop app (`.deb` and AppImage) |
| `npm run version:set -- X.Y.Z` | Bump the version; merging it into `main` publishes a desktop release |

Design notes for each feature are in [docs/](docs/); start with
[docs/architecture.md](docs/architecture.md) and
[docs/naming.md](docs/naming.md). Coding agents should read
[AGENTS.md](AGENTS.md).

### Branches

- `main` is production: it deploys the Worker and triggers desktop releases.
- Features are built on their own branches and merged into `main` by pull
  request. Ones that could help upstream are kept as focused branches that
  apply cleanly to upstream `develop`, so they can be offered there.

## Upstream and credits

MathBoard was created by [Giacomo Bartoloni](https://github.com/giacomobartoloni);
the original app is at [mathboard.app](https://mathboard.app/) and its source at
[giacomobartoloni/mathboard](https://github.com/giacomobartoloni/mathboard).
Upstream's own desktop beta (macOS, Windows, Linux, and
[Homebrew on macOS](https://mathboard.app/download/macos/#homebrew)) talks to
mathboard.app, not to this fork's Worker.
Contributions meant for MathBoard itself should go upstream, following its
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

GNU Affero General Public License v3.0, like upstream. See [LICENSE.md](LICENSE.md).
If you run a modified copy as a public site, the AGPL requires you to offer its
source to its users.

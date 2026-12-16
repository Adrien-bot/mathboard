# Live viewing (fork feature)

Students open a link and watch the tutor's board update live. They pan and zoom
freely, press **Go to tutor** to see exactly what the tutor sees, and keep the
**Follow** switch on to track the tutor until they move the view themselves.
The student page is read-only: it has no drawing tools and renders on a Fabric
`StaticCanvas`, so no shortcut, paste or drag can change the board.

This feature lives only in this fork. Upstream's Share design
(`docs/cloudflare-board-share.md`, "Scope boundaries") keeps Share links as
one-off snapshots and lists live collaboration outside that feature's scope.

## How it works

- **Tutor**: Share panel → **Start live session** → **Copy student link**. A red
  **Live · n** pill in the top bar shows how many students are watching and
  reopens the controls. **Stop** ends the session for everyone. Reloading the
  tab resumes the same session.
- **Updates**: after each finished action (stroke, formula, move, erase, undo)
  the tutor's browser diffs the board by object id and sends only the changed
  objects (`src/live/liveDiff.js`), about 1–2 KB per stroke. The tutor's
  visible area is sent at most 5 times a second while it moves. Strokes appear
  when the pen lifts, not while they are drawn.
- **Catch-up**: the tutor uploads a full encrypted snapshot on start, every 50
  changes, and after a minute of quiet. Late joiners and reconnecting students
  load it and then apply the newer changes. A missing change makes the student
  reload the snapshot.
- **Encryption**: the link is `/#live=<id>,<key>`. The AES-256-GCM key is only
  in the `#` fragment, which browsers never send. Every frame is
  `[type][seq][iv][ciphertext]`, gzip before encryption, with the type and
  sequence authenticated (`src/live/liveCrypto.js`). The relay sees only sizes
  and timing.
- **Relay**: one Cloudflare Durable Object per session (`worker/liveRoom.js`),
  using WebSocket hibernation. Only the tutor's secret token (kept by the
  tutor's tab, stored as a SHA-256 hash by the relay) can publish or stop.
  Students' sockets are closed if they send anything. Stop, or 12 hours without
  a snapshot, deletes everything stored. Up to 60 students per session.
- **Student drawing** (off by default): the tutor switches on **Let students
  draw (pen only)**. Students then get a **Pen** button and the palette colours.
  A finished stroke is encrypted and sent to the tutor (relay frame type 4,
  forwarded only while drawing is on, at most 20 strokes per 10 s per student,
  64 KB each). The tutor's browser accepts only a plain pen path in a palette
  colour (`src/live/liveStroke.js`) and adds it to the board outside the
  tutor's Undo history; the tutor can select and delete it like any object.
  The student sees the stroke at once and it is swapped for the tutor's copy
  when the next board update confirms it.
- **Save a copy**: stores the current board as a new local board in the
  student's browser and opens it in a new tab.

## Deploying (one time, free plan, no card)

`wrangler.fork.json` deploys the app and the relay as one Worker. It also binds
the R2 bucket `mathboard-board-shares` for **Get shareable link**, so the bucket
must exist before deploying (see "Turning on Share links" below). Live viewing
itself does not need R2.

1. Create a free Cloudflare account at dash.cloudflare.com (no payment method).
2. **Workers & Pages** → **Create application** → **GitHub** (import a repository) →
   connect GitHub and allow access to this repository only.
3. Pick the repository and set:
   - Project (Worker) name: `mathboard-live` (must equal `name` in `wrangler.fork.json`)
   - Production branch: `main` (this fork's main holds Texify, Matrix and live viewing)
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy --config wrangler.fork.json`
   - Root directory: empty
4. **Save and Deploy**. The app is then at `https://mathboard-live.<your-subdomain>.workers.dev`.

The deploy command must name `wrangler.fork.json`. Plain `npx wrangler deploy`
uses upstream's `wrangler.json`, which needs R2 buckets and fails on a free
account. `wrangler.json` stays identical to upstream so upstream updates merge
cleanly.

Every push to the production branch redeploys. Free-plan limits reset daily at
00:00 UTC; going over them makes live sessions fail for the rest of the day, it
never produces a bill.

### Day to day: merge into `main`, nothing else

After the setup above there is nothing to run by hand. Merging a pull request
into `main` (or pushing to it) makes Cloudflare build and deploy once; the build
log ends with the Worker URL. New bindings in `wrangler.fork.json` (an R2 bucket,
a Durable Object) are created by that same deploy.

Turn off preview builds: **Settings** → **Build** → **Branch control** → clear
**Enable Preview Builds**. Previews of other branches run with upstream's
`wrangler.json`, fail, and show up as a red "Workers Builds" check on pull
requests; they add nothing for this fork.

## Turning on Share links (needs R2)

`wrangler.fork.json` already binds `BOARD_SHARES` (bucket
`mathboard-board-shares`) and `SHARE_RATE_LIMITER` (10 uploads per IP per
minute). R2 needs a payment method on the account, even within its free
allowance.

1. Dashboard: **Storage & databases** → **R2** → subscribe (free allowance
   applies) → **Create bucket** named `mathboard-board-shares`, location
   Automatic, Standard storage. Keep it private (no public URL).
2. Bucket **Settings** → **Object lifecycle rules** → add a rule for prefix
   `boards/` that deletes objects after 90 days. Or with Wrangler:
   `npx wrangler r2 bucket lifecycle add mathboard-board-shares expire-shares-90d boards/ --expire-days 90`
3. Deploy: push or merge into `main` (or run `npm run build && npx wrangler deploy --config wrangler.fork.json`).
   Deploying before the bucket exists fails with a missing-bucket error.

Share links then work: **Share** → **Get shareable link**. Links expire after
90 days.

### Storage cap (fork-only)

R2 has no per-bucket size quota
([R2 limits](https://developers.cloudflare.com/r2/platform/limits/)), so the
Worker enforces one. The `ShareQuota` Durable Object (`worker/shareQuota.js`,
binding `SHARE_QUOTA`) keeps a byte total for the whole bucket and refuses an
upload that would pass `SHARE_STORAGE_LIMIT_BYTES` (5 GB = 5,000,000,000 bytes)
with `507 storage_full`. Once the total reaches `SHARE_STORAGE_WARN_BYTES`
(4 GB), each new link shows a warning in the Share panel and Workers Logs get a
`share_storage_warning` entry. The total is recounted from the bucket listing
every hour, which picks up objects removed by the lifecycle rule; between
recounts it can only overestimate. Change the two `vars` in
`wrangler.fork.json` to move the limits.

## MyScript keys kept on the site (optional, fork-only)

Texify's MyScript engine can use keys stored as Worker secrets instead of keys typed into each browser. The relay (`worker/myscriptRelay.js`, `POST /api/myscript/batch`) signs same-origin math requests with those keys, and only when the request carries the site passphrase, so visitors cannot spend your MyScript quota.

1. Cloudflare dashboard: **Workers & Pages**, select `mathboard-live`, **Settings**, **Variables and Secrets**, **Add**. Add three entries of type **Secret**:
   - `MYSCRIPT_APP_KEY`: your MyScript application key
   - `MYSCRIPT_HMAC_KEY`: your MyScript HMAC key
   - `MYSCRIPT_RELAY_PASSPHRASE`: a passphrase of at least 16 characters (for example five random words)
2. Select **Deploy**. Secrets stay across later deploys from `main`; never add a plain variable with one of these names, which would replace the secret.
3. On the site, open the Texify recognizer settings, choose **MyScript Cloud**, then **Keys stored on this site (passphrase)**, type the passphrase and **Save**. Each browser needs the passphrase once.

Without the three secrets the relay answers `not_configured` and Texify says so. A wrong passphrase gets `wrong_passphrase`; keys refused by MyScript get `keys_rejected`. The relay logs no strokes, keys or passphrases. Strokes sent through it pass through your Worker on their way to MyScript.

## Local testing

- `npm run test:integration:live` runs the real relay in local workerd.
- `npx playwright test e2e/live-viewing.spec.js` runs tutor and student pages
  against an in-test relay with the same protocol (`e2e/helpers/liveRelay.js`).
- `npm run build && npx wrangler dev --config wrangler.fork.json` serves the
  app and the relay together on `http://localhost:8787`.

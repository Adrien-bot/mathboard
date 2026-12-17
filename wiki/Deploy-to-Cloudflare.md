# Deploy the site to Cloudflare

The whole app (web pages plus the small server for live viewing, share links,
sync and the MyScript relay) runs as **one Cloudflare Worker** named
`mathboard-live`, configured by [`wrangler.fork.json`](https://github.com/Adrien-bot/mathboard/blob/main/wrangler.fork.json).

## 1.1 Create the Worker from GitHub (once)

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
   The Workers free plan needs no payment method.
2. Do [R2 storage, step 2.1](R2-storage#21-create-the-bucket) (create the bucket) first. `wrangler.fork.json` binds the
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

## 1.2 Turn off preview builds

**Workers & Pages** → `mathboard-live` → **Settings** → **Build** →
**Branch control** → clear **Enable Preview Builds**. Previews of other
branches use upstream's config, fail, and show a red "Workers Builds" check on
every pull request. They add nothing here. (More on red checks:
[`docs/desktop/FORK.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/desktop/FORK.md) and the CI notes.)

## 1.3 Day to day

Nothing to run by hand. Every merge or push to `main` builds and deploys once.
New Durable Objects, rate limiters or bindings added to `wrangler.fork.json`
are created by that same deploy. Secrets you add in the dashboard ([Cloud sync](Cloud-sync),
[Texify keys](Texify-and-MyScript-keys)) stay across deploys.

Free-plan limits reset every day at 00:00 UTC. Going over makes requests fail
for the rest of the day; it never produces a bill.

## 1.4 Deploying from your own computer instead (optional)

```sh
npm ci
npx wrangler login            # opens the browser once
npm run build
npx wrangler deploy --config wrangler.fork.json
```

## What works after this page

- The board, Texify with the on-device model, Matrix tool.
- **Live viewing**: **Share** → **Start live session** → **Copy student link**.
  Nothing else to set up. Details: [`docs/live-viewing.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/live-viewing.md).
- The desktop update feed at `/desktop/latest.json`.

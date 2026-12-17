# Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Build log: bucket `mathboard-board-shares` not found | Create the bucket ([R2 storage 2.1](R2-storage#21-create-the-bucket)), then retry the deployment. |
| Build log: name in Wrangler config must match the Worker | The dashboard Worker must be called `mathboard-live`, or change `name` in [`wrangler.fork.json`](https://github.com/Adrien-bot/mathboard/blob/main/wrangler.fork.json). |
| Red "Workers Builds" check on pull requests | Preview builds are on; turn them off ([Deploy 1.2](Deploy-to-Cloudflare#12-turn-off-preview-builds)). Production deploys from `main` are unaffected. |
| **Cloud sync**: "The site has no access code yet" | `SYNC_ACCESS_HASH` missing, added as Text instead of Secret, or not deployed yet. |
| **Cloud sync** says storage full | The 5 GB cap is reached: delete old boards or links in **Cloud storage**, or raise the vars ([R2 storage 2.3](R2-storage#23-storage-cap-already-configured)). |
| Texify: `not_configured` | The three `MYSCRIPT_*` secrets aren't set ([Texify keys 4.2 A](Texify-and-MyScript-keys#42-use-the-keys-pick-one-of-two-ways)). |
| Texify: `wrong_passphrase` | Retype the site passphrase in the recognizer settings. |
| Texify: `keys_rejected` | MyScript refused the keys: regenerate them, keep HMAC on, paste again. |
| Texify on-device: "Loading the on-device recognizer failed" | The browser couldn't reach Hugging Face (network, blocker). Try again or use MyScript. |
| Desktop app never offers updates | The release was built before `DESKTOP_UPDATER_PUBKEY` was set: install the latest `.deb` by hand once ([Desktop app 5.3](Desktop-app#53-turn-on-one-click-updates-once)). |

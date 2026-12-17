# MathBoard fork: setup guide

This wiki walks through everything the fork needs, in the order to do it. Each
page says what it unlocks, so you can stop after the part you need. Deeper
design notes live in the repository's `docs/` folder, linked from each page.

| Part | Unlocks | Cost |
| --- | --- | --- |
| [1. Cloudflare Worker](Deploy-to-Cloudflare) | The site itself, live viewing for students, desktop update feed | Free plan, no card |
| [2. R2 bucket](R2-storage) | **Get shareable link**, storage for cloud sync | Free allowance, card required |
| [3. Cloud sync](Cloud-sync) | Same boards on every browser and the desktop app | Needs R2 |
| [4. Texify keys](Texify-and-MyScript-keys) | Better handwriting recognition through MyScript | MyScript developer account |
| [5. Desktop app](Desktop-app) | Installers and one-click updates | Free (GitHub Actions) |

Also: [every secret and setting](Secrets-and-settings) and
[Troubleshooting](Troubleshooting).

**Never paste a key, passphrase or access code into a chat, an issue or a
commit.** Every secret in this guide goes into the Cloudflare dashboard or GitHub
settings, typed by you.

These pages are generated from the `wiki/` folder of the repository and
published by the **Publish wiki** workflow on every merge into `main`. Edit them
there, not in the wiki editor: wiki edits are overwritten on the next publish.

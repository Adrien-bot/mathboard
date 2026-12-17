# Desktop app: install and in-app updates

The fork builds its own Linux installers on GitHub Actions and publishes them on
the repository's **Releases** page. The desktop app talks to the Worker from
[Deploy to Cloudflare](Deploy-to-Cloudflare) (live viewing, share links, sync, MyScript relay).

## 5.1 Install

Download `MathBoard_<version>_amd64.deb` from Releases, then install it from a
folder `_apt` can read (installing from `~/Downloads` works but prints a
harmless "couldn't be accessed by user '_apt'" notice):

```sh
cp ~/Downloads/MathBoard_*_amd64.deb /tmp/
sudo apt install /tmp/MathBoard_*_amd64.deb
```

## 5.2 Releasing a new version

```sh
npm run version:set -- 1.18.0
git commit -am "chore: release 1.18.0"
```

Merge that into `main`. The `release-desktop-fork.yml` workflow tests, tags,
builds and publishes the release by itself. Builds are Linux-only by default;
set the repository variable `DESKTOP_RELEASE_PLATFORMS` to `all` to add
Windows and macOS.

## 5.3 Turn on one-click updates (once)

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

Details: [`docs/desktop/FORK.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/desktop/FORK.md).

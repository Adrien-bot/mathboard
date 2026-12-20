# Texify: on-device model and MyScript keys

Texify (wand icon under **Text**, shortcut **X**) turns handwriting into a
formula. It has two recognizers, chosen with the **Recognizer settings** button
in the Texify suggestion popup:

| Recognizer | Setup | Privacy |
| --- | --- | --- |
| **On this device** (default) | None. The site downloads the model (about 80 MB) from Hugging Face on first use; the desktop app ships with it. | Ink never leaves the device. |
| **MyScript Cloud** | MyScript keys (below) | The strokes you select are sent to MyScript. |

MyScript is usually more accurate on messy handwriting and long expressions.

## 4.1 Get MyScript keys

The **?** next to the key fields in the recognizer settings shows these steps
in short, with links.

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

## 4.2 Use the keys: pick one of two ways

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

Details: [`docs/texify.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/texify.md), [`docs/live-viewing.md`](https://github.com/Adrien-bot/mathboard/blob/main/docs/live-viewing.md) ("MyScript keys kept on the
site").

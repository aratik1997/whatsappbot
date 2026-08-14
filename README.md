# WhatsApp Bulk Sender

A self-hosted web app to log in with your **WhatsApp Business** account (QR / Linked Devices) and:

- **Check numbers** — detect whether each number is a **Personal**, **Business**, or **No account** on WhatsApp.
- **Send bulk messages** — text **+ an optional photo**, personalized per recipient, under a WhatsApp-safe rate limit.
- **Manage phonebooks** — group numbers by audience with auto-generated member IDs.
- Runs on your own machine or **straight from a pendrive** — no installation required.

> ⚠️ **Please read.** This uses WhatsApp Web automation (`whatsapp-web.js`) — the only way to check
> account types and send free-form bulk messages. **Bulk / unsolicited messaging violates WhatsApp's
> Terms of Service and can get your number permanently banned.** Rate limiting reduces but does not
> eliminate the risk. Only message people who opted in, keep volumes low, and vary your text. Use at
> your own risk.

---

## Features

| | |
|---|---|
| **Numbers** | Paste (comma / space / newline), import CSV/Excel, or generate a serial sequence (`01746048080 → …081 → …082`). Auto-normalizes leading `0` to a country code, dedupes, flags invalid. |
| **Check accounts** | Personal / Business / No account for each number, from the working list, a pasted list, or a whole phonebook. Live counts you can click to filter, one-click removal of a category, and CSV export. |
| **Send messages** | Bulk text + optional photo (sent as image with caption). Pause / resume / stop, live progress, per-number log, and campaign history. |
| **Personalization** | `{name}`, `{number}`, and `{id}` (phonebook member ID) are filled in per recipient. Spintax `{Hi|Hello}` varies each message. |
| **Phonebooks** | Group numbers (Uttara, NSU, Family…). A number can be in many books. Each book has an **ID prefix** and **start suffix**, giving members auto IDs like `NSU-0001`, `NSU-0002`, … |
| **Templates** | Save and reuse message bodies. |
| **Rate limiting** | Configurable messages/min and checks/min, human-like jitter, and an automatic longer pause every 60 messages. |
| **Login** | Password-protected admin login (session stored locally). |
| **Storage** | Everything in a single **SQLite** file — no database server to set up. |

---

## Install

> **Cloning from GitHub?** The repo **does not include** `node_modules/`, the portable Node runtime
> (`runtime/`), or Chromium (`browser/`) — they're large and are listed in `.gitignore`. You install
> them with the commands below. (`data/`, `uploads/`, and `.env` are also ignored and are created on
> first run.)

You need **[Node.js](https://nodejs.org) 18 or newer** with npm to install. Then clone and install:

```bash
git clone https://github.com/aratik1997/whatsappbot.git
cd whatsappbot
npm install
```

`npm install` does two things:
1. downloads all app libraries into **`node_modules/`**, and
2. downloads a matching **headless Chromium** (~150 MB) that WhatsApp Web runs in.

That's everything needed to run with Node (Option B). To also build the **portable, no-install bundle**
(Option A), run the extra step in that section.

## Run it on any computer

### Option A — Portable (Windows, nothing to install) ⭐

Runs from a pendrive or any Windows 10/11 (64-bit) PC with **no Node.js and no database** installed.

1. **Build the bundle once** on a machine that has Node.js installed — double-click **`make-portable.bat`**
   (or run `npm install` then `make-portable.bat`). This creates:
   - `runtime/node.exe` — a portable Node.js, and
   - `browser/` — a copy of Chromium,
   so the folder becomes fully self-contained.
2. Copy the **whole project folder** (including `node_modules/`, `runtime/`, `browser/`) to the pendrive.
3. On any Windows PC, double-click **`start.bat`** → the browser opens **http://localhost:3000**.
4. Sign in (default **`admin` / `admin`**), click **Connect**, and scan the QR with
   **WhatsApp Business → Settings → Linked Devices**.
5. Keep the black window open while using the app. Close it to stop.

See **[PORTABLE.md](PORTABLE.md)** for details.

### Option B — With Node.js (Windows / macOS / Linux)

After `npm install` (above), just start it:

```bash
npm start
```

Then open **http://localhost:3000**, sign in, and connect as above.

---

## First-time workflow

1. **Sign in** and **Connect** (scan the QR once — the session is saved, so you stay logged in).
2. **Numbers tab** — add numbers by paste / file / generator, or load a phonebook.
3. **Check Accounts** *(optional)* — verify which numbers are on WhatsApp; remove "No account", then
   **Send remaining → working list**.
4. **Send Messages** — write your message (use `{name}` / `{id}` to personalize), attach a photo if you
   like, set messages-per-minute, and **Start sending**.

### Membership IDs (phonebooks)

Member IDs are generated **inside phonebooks** — you don't type them. Each phonebook has:

- an **ID prefix** (e.g. `NSU-`), and
- a **start suffix** (e.g. `0001`) that sets the starting number and the zero-padding width.

Members are numbered in the order they're added → `NSU-0001`, `NSU-0002`, … Change the prefix or suffix
anytime and every member's ID updates. Load a phonebook into the working list to use `{id}` in messages:

> `Hi {name}, your membership ID is {id}.` → *Hi Atikur Rahman, your membership ID is NSU-0001.*

---

## Configuration (optional)

All settings have sensible defaults. To change them, copy `.env.example` to `.env` and edit:

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | `3000` | HTTP port |
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / `admin` | Login credentials — **change these** |
| `SESSION_SECRET` | *(dev default)* | Cookie signing secret — set a long random string |
| `WA_CC` | `880` | Country code applied to numbers starting with `0` |
| `WA_MPM` | `12` | Messages per minute |
| `WA_CPM` | `20` | Number checks per minute |
| `PUPPETEER_EXECUTABLE_PATH` | *(auto)* | Override the Chromium path if needed |

---

## Data & backup

Everything lives inside the project folder:

- `data/app.db` — SQLite database (contacts, phonebooks, templates, campaigns, logs, settings).
- `data/wwebjs_auth/` — your WhatsApp login session (so you only scan the QR once).
- `uploads/` — photos you attach to campaigns.

Back up (or carry) the `data/` folder to keep your data and stay logged in. Delete it to reset.

---

## Rebuild the portable bundle (developers)

To recreate the bundled Node runtime and Chromium on a fresh machine (needs Node.js + npm installed):

```bash
# Windows
make-portable.bat
```

This installs dependencies, downloads Chromium into `browser/`, and a portable Node into `runtime/`.

---

## Tech stack

Node.js · Express · Socket.IO · [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) ·
better-sqlite3 · Puppeteer (Chromium) · vanilla JS front-end.

## Notes on the account check

- **No account** — the number is not registered on WhatsApp.
- **Business** — a WhatsApp Business account.
- **Personal** — registered, not flagged as business.

Detection relies on WhatsApp's own contact data and is best-effort.

## Disclaimer

This project is provided for legitimate messaging to opted-in contacts (e.g. your own customers or
members). You are responsible for complying with WhatsApp's Terms of Service and all applicable laws.
The authors are not liable for account bans or misuse.

## License

MIT — see [LICENSE](LICENSE).

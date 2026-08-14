# Running from a pendrive (portable)

This folder is **fully self-contained**. It runs on any **Windows 10/11 (64-bit)** PC with
**nothing installed** — no Node.js, no XAMPP, no database server.

## What's bundled
| Folder | What it is |
|--------|------------|
| `runtime\node.exe` | Portable Node.js (the app's engine) |
| `browser\` | Chromium (drives WhatsApp Web) |
| `node_modules\` | All app libraries (incl. the SQLite engine) |
| `data\` | Created on first run: your SQLite database **and** WhatsApp login session |

Everything you do — contacts, phonebooks, templates, campaign history, and the WhatsApp
login — is stored **inside this folder** (`data\app.db` and `data\wwebjs_auth`). Copy the whole
folder and your data comes with it.

## How to use it
1. Copy the entire `whatsappmsg` folder onto the pendrive.
2. On any Windows PC, open the folder and **double-click `start.bat`**.
3. Your browser opens **http://localhost:3000**.
4. **Sign in** — default `admin` / `admin`.
5. Click **Connect**, scan the QR with **WhatsApp Business → Linked Devices**.
6. Keep the black window open while you work. Close it to stop.

That's it. First launch takes a few extra seconds (it creates the database).

## Good to know
- **~700 MB** total (Chromium is most of it). Use a USB 3.0 drive for decent speed.
- **Windows 64-bit only.** The bundled Node and Chromium are Windows x64 builds; they won't run
  on Mac/Linux.
- **You stay logged in.** The WhatsApp session lives in `data\wwebjs_auth`, so you only scan the
  QR once per pendrive — even when moving between PCs.
- **Change the password:** create a `.env` file (copy `.env.example`) and set `ADMIN_USER` /
  `ADMIN_PASSWORD`.
- **Antivirus / SmartScreen** may prompt the first time you run `node.exe` or `start.bat` from a
  removable drive — allow it.
- **One PC at a time.** Don't run the same pendrive session on two computers simultaneously; the
  WhatsApp session is single-device.

## Rebuilding the bundle (developer)
If you ever set this up on a fresh machine and need to recreate the portable pieces, run
`make-portable.bat` — it re-installs dependencies, copies Chromium into `browser\`, and downloads
the portable Node runtime into `runtime\`.

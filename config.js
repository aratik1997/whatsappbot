// Central configuration. Values come from environment variables (.env in dev),
// with sensible fallbacks. Copy .env.example to .env to override.
require('dotenv').config();
const path = require('path');
const fs = require('fs');

// If a Chromium was bundled into ./browser (portable mode), find its .exe so we
// don't depend on Puppeteer's per-user cache. Falls back to null (Puppeteer's
// own resolution) when nothing is bundled.
function findBundledChromium() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const root = path.join(__dirname, 'browser');
  if (!fs.existsSync(root)) return null;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.name === 'chrome.exe' || e.name === 'chrome') return full;
    }
  }
  return null;
}

module.exports = {
  port: Number(process.env.PORT) || 3000,
  trustProxy: process.env.TRUST_PROXY === 'true',

  // ---- Admin login ------------------------------------------------------
  auth: {
    user: process.env.ADMIN_USER || 'admin',
    password: process.env.ADMIN_PASSWORD || 'admin',
    sessionSecret: process.env.SESSION_SECRET || 'please-change-this-session-secret',
  },

  // Country code applied to numbers starting with a leading "0" ("" disables).
  defaultCountryCode: process.env.WA_CC || '880',

  // ---- WhatsApp-safe throttling ----------------------------------------
  rate: {
    messagesPerMinute: Number(process.env.WA_MPM) || 12,
    checksPerMinute: Number(process.env.WA_CPM) || 20,
    jitterMs: Number(process.env.WA_JITTER_MS) || 1500,
    restEvery: Number(process.env.WA_REST_EVERY) || 60,
    restForMs: Number(process.env.WA_REST_MS) || 45000,
  },

  // Path to Chromium: env override > bundled ./browser > Puppeteer default.
  chromiumPath: findBundledChromium(),

  // Local disk storage (SQLite DB, WhatsApp session, uploaded images).
  dataDir: process.env.WA_DATA_DIR || path.join(__dirname, 'data'),
  uploadDir: process.env.WA_UPLOAD_DIR || path.join(__dirname, 'uploads'),
};

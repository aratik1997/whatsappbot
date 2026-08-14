// SQLite persistence (better-sqlite3). Synchronous under the hood, but every
// method is exposed as async so the rest of the app can `await` it unchanged.
// This keeps the whole app in one portable file — no database server needed.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const config = require('../config');

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new Database(path.join(config.dataDir, 'app.db'));
db.pragma('journal_mode = WAL');

async function init() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT, message TEXT, media_path TEXT,
      total INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0,
      status TEXT DEFAULT 'queued',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS send_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER, number TEXT, status TEXT, detail TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS check_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT, account_type TEXT, name TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY, value TEXT
    );
    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE, body TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS phonebooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      prefix TEXT DEFAULT '',
      id_start INTEGER DEFAULT 1,
      id_pad INTEGER DEFAULT 4,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS phonebook_numbers (
      phonebook_id INTEGER, number TEXT, name TEXT DEFAULT '', seq INTEGER,
      PRIMARY KEY (phonebook_id, number),
      FOREIGN KEY (phonebook_id) REFERENCES phonebooks(id) ON DELETE CASCADE
    );
  `);
  // Migrations for databases created before these columns existed.
  for (const stmt of [
    `ALTER TABLE phonebooks ADD COLUMN prefix TEXT DEFAULT ''`,
    `ALTER TABLE phonebooks ADD COLUMN id_start INTEGER DEFAULT 1`,
    `ALTER TABLE phonebooks ADD COLUMN id_pad INTEGER DEFAULT 4`,
    `ALTER TABLE phonebook_numbers ADD COLUMN seq INTEGER`,
  ]) {
    try {
      db.exec(stmt);
    } catch (_) {
      /* column already exists */
    }
  }
  // Backfill seq for any rows that predate the column.
  for (const b of db.prepare(`SELECT id FROM phonebooks`).all()) {
    let max = db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM phonebook_numbers WHERE phonebook_id = ?`)
      .get(b.id).m;
    const rows = db
      .prepare(`SELECT rowid FROM phonebook_numbers WHERE phonebook_id = ? AND seq IS NULL ORDER BY rowid`)
      .all(b.id);
    const upd = db.prepare(`UPDATE phonebook_numbers SET seq = ? WHERE rowid = ?`);
    for (const r of rows) upd.run(++max, r.rowid);
  }
}

// Compute a member's ID: prefix + zero-padded serial.
// The serial for the Nth-added member (seq) is start + (seq - 1), padded to `pad`.
function memberId(prefix, seq, start, pad) {
  const num = (start || 1) + ((seq || 1) - 1);
  return (prefix || '') + String(num).padStart(pad || 4, '0');
}

module.exports = {
  init,
  raw: () => db, // used by the session store

  // ---- Campaigns -----------------------------------------------------------
  async createCampaign({ name, message, mediaPath, total }) {
    return db
      .prepare(
        `INSERT INTO campaigns (name, message, media_path, total, status)
         VALUES (?, ?, ?, ?, 'queued')`
      )
      .run(name, message, mediaPath, total).lastInsertRowid;
  },
  async updateCampaign(id, fields) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    const set = keys.map((k) => `${k} = @${k}`).join(', ');
    db.prepare(`UPDATE campaigns SET ${set} WHERE id = @id`).run({ ...fields, id });
  },
  async getCampaign(id) {
    return db.prepare(`SELECT * FROM campaigns WHERE id = ?`).get(id);
  },
  async listCampaigns() {
    return db.prepare(`SELECT * FROM campaigns ORDER BY id DESC LIMIT 100`).all();
  },
  async logSend(campaignId, number, status, detail) {
    db.prepare(
      `INSERT INTO send_logs (campaign_id, number, status, detail) VALUES (?, ?, ?, ?)`
    ).run(campaignId, number, status, detail || '');
  },
  async campaignLogs(id) {
    return db.prepare(`SELECT * FROM send_logs WHERE campaign_id = ? ORDER BY id ASC`).all(id);
  },
  async saveCheck(number, accountType, name) {
    db.prepare(
      `INSERT INTO check_results (number, account_type, name) VALUES (?, ?, ?)`
    ).run(number, accountType, name || '');
  },

  // ---- Templates -----------------------------------------------------------
  async listTemplates() {
    return db.prepare(`SELECT * FROM templates ORDER BY name`).all();
  },
  async saveTemplate(name, body) {
    db.prepare(
      `INSERT INTO templates (name, body) VALUES (?, ?)
       ON CONFLICT(name) DO UPDATE SET body = excluded.body`
    ).run(name, body);
    return db.prepare(`SELECT * FROM templates WHERE name = ?`).get(name);
  },
  async deleteTemplate(id) {
    db.prepare(`DELETE FROM templates WHERE id = ?`).run(id);
  },

  // ---- Phonebooks ----------------------------------------------------------
  async createPhonebook(name, prefix = '', start = 1, pad = 4) {
    db.prepare(
      `INSERT OR IGNORE INTO phonebooks (name, prefix, id_start, id_pad) VALUES (?, ?, ?, ?)`
    ).run(name, prefix || '', start || 1, pad || 4);
    return db.prepare(`SELECT * FROM phonebooks WHERE name = ?`).get(name);
  },
  // Update the ID format. Only the provided fields change.
  async setPhonebookFormat(id, { prefix, start, pad }) {
    if (prefix !== undefined) db.prepare(`UPDATE phonebooks SET prefix = ? WHERE id = ?`).run(prefix || '', id);
    if (start !== undefined) db.prepare(`UPDATE phonebooks SET id_start = ? WHERE id = ?`).run(start || 1, id);
    if (pad !== undefined) db.prepare(`UPDATE phonebooks SET id_pad = ? WHERE id = ?`).run(pad || 4, id);
  },
  async listPhonebooks() {
    return db
      .prepare(
        `SELECT p.id, p.name, p.prefix, p.id_start, p.id_pad, p.created_at,
                (SELECT COUNT(*) FROM phonebook_numbers pn WHERE pn.phonebook_id = p.id) AS count
         FROM phonebooks p ORDER BY p.name`
      )
      .all();
  },
  async deletePhonebook(id) {
    db.prepare(`DELETE FROM phonebook_numbers WHERE phonebook_id = ?`).run(id);
    db.prepare(`DELETE FROM phonebooks WHERE id = ?`).run(id);
  },
  // Adds numbers, assigning each new one the next sequence number in the book.
  // Accepts an array of number strings or { number, name } objects.
  async addNumbersToPhonebook(id, entries) {
    const list = Array.isArray(entries) ? entries : [];
    const insert = db.prepare(
      `INSERT INTO phonebook_numbers (phonebook_id, number, name, seq) VALUES (?, ?, ?, ?)`
    );
    // Only fill an empty name for numbers already in the book (never renumber them).
    const fillName = db.prepare(
      `UPDATE phonebook_numbers SET name = ? WHERE phonebook_id = ? AND number = ? AND (name IS NULL OR name = '')`
    );
    const tx = db.transaction(() => {
      const existing = new Set(
        db.prepare(`SELECT number FROM phonebook_numbers WHERE phonebook_id = ?`).all(id).map((r) => r.number)
      );
      let maxSeq = db
        .prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM phonebook_numbers WHERE phonebook_id = ?`)
        .get(id).m;
      for (const e of list) {
        const number = typeof e === 'string' ? e : e.number;
        const name = typeof e === 'string' ? '' : e.name || '';
        if (!number) continue;
        if (existing.has(number)) {
          if (name) fillName.run(name, id, number);
        } else {
          insert.run(id, number, name, ++maxSeq);
          existing.add(number);
        }
      }
    });
    tx();
    return db
      .prepare(`SELECT COUNT(*) AS c FROM phonebook_numbers WHERE phonebook_id = ?`)
      .get(id).c;
  },
  async removeNumberFromPhonebook(id, number) {
    db.prepare(`DELETE FROM phonebook_numbers WHERE phonebook_id = ? AND number = ?`).run(
      id,
      number
    );
  },
  async phonebookContacts(id) {
    const pb = db.prepare(`SELECT prefix, id_start, id_pad FROM phonebooks WHERE id = ?`).get(id);
    const prefix = pb ? pb.prefix : '';
    const start = pb ? pb.id_start : 1;
    const pad = pb ? pb.id_pad : 4;
    return db
      .prepare(`SELECT number, name, seq FROM phonebook_numbers WHERE phonebook_id = ? ORDER BY seq`)
      .all(id)
      .map((r) => ({ number: r.number, name: r.name, membershipId: memberId(prefix, r.seq, start, pad) }));
  },

  // ---- Settings ------------------------------------------------------------
  async getSetting(key, fallback) {
    const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch (_) {
      return fallback;
    }
  },
  async setSetting(key, value) {
    db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, JSON.stringify(value));
  },
};

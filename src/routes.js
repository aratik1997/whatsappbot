// REST API routes.
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const xlsx = require('xlsx');
const config = require('../config');
const numbers = require('./numbers');
const wa = require('./whatsapp');
const worker = require('./worker');
const db = require('./db');

fs.mkdirSync(config.uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${file.originalname.replace(/[^\w.\-]/g, '_')}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const router = express.Router();

// ---- Connection ------------------------------------------------------------
router.get('/status', (_req, res) => res.json(wa.publicState()));

router.post('/connect', async (_req, res) => {
  try {
    await wa.start();
    res.json(wa.publicState());
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

router.post('/logout', async (_req, res) => {
  await wa.logout();
  res.json(wa.publicState());
});

// ---- Number ingestion ------------------------------------------------------
// Parse pasted text (comma / space / newline separated).
router.post('/parse-text', (req, res) => {
  const { text, countryCode } = req.body;
  res.json(numbers.parseText(text, countryCode || config.defaultCountryCode));
});

// Parse an uploaded CSV or XLSX file into numbers.
router.post('/parse-file', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    const wb = xlsx.readFile(req.file.path);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, blankrows: false });
    const result = numbers.parseRows(rows, req.body.countryCode || config.defaultCountryCode);
    fs.unlink(req.file.path, () => {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: 'Could not read file: ' + String(err.message || err) });
  }
});

// Generate a serial sequence.
router.post('/generate', (req, res) => {
  const { start, count, step, countryCode } = req.body;
  const c = Math.min(Number(count) || 0, 100000); // safety cap
  if (!start || c < 1) return res.status(400).json({ error: 'Provide a start number and count' });
  res.json(numbers.generateSerial(start, c, Number(step) || 1, countryCode || config.defaultCountryCode));
});

// ---- Bulk number checking --------------------------------------------------
router.post('/check', async (req, res) => {
  if (!wa.isReady()) return res.status(409).json({ error: 'WhatsApp not connected' });
  const raw = Array.isArray(req.body.numbers) ? req.body.numbers : [];
  const list = [...new Set(raw.map((n) => String(n)))]; // dedupe defensively
  if (!list.length) return res.status(400).json({ error: 'No numbers provided' });
  const jobId = Date.now();
  res.json({ jobId, total: list.length }); // respond immediately; progress via socket
  worker.runCheck(list, jobId).catch((e) => console.error('check error', e));
});

router.post('/check/stop', (_req, res) => {
  worker.stopCheck();
  res.json({ ok: true });
});

// ---- Campaigns (bulk send) -------------------------------------------------
router.post('/campaign', upload.single('media'), async (req, res) => {
  if (!wa.isReady()) return res.status(409).json({ error: 'WhatsApp not connected' });
  let list = [];
  let names = {};
  let ids = {};
  try {
    list = JSON.parse(req.body.numbers || '[]');
  } catch (_) {
    list = [];
  }
  try {
    names = JSON.parse(req.body.names || '{}'); // { number: name }
  } catch (_) {
    names = {};
  }
  try {
    ids = JSON.parse(req.body.ids || '{}'); // { number: membershipId }
  } catch (_) {
    ids = {};
  }
  if (!Array.isArray(list) || !list.length)
    return res.status(400).json({ error: 'No numbers provided' });

  const mediaPath = req.file ? req.file.path : null;
  const id = await db.createCampaign({
    name: req.body.name || `Campaign ${new Date().toLocaleString()}`,
    message: req.body.message || '',
    mediaPath,
    total: list.length,
  });

  res.json({ id, total: list.length });
  worker
    .runCampaign(id, list, { names, ids, fallback: req.body.fallbackName || '' })
    .catch((e) => console.error('campaign error', e));
});

router.post('/campaign/:id/pause', async (req, res) => {
  await worker.pauseCampaign(req.params.id);
  res.json({ ok: true });
});
router.post('/campaign/:id/resume', async (req, res) => {
  await worker.resumeCampaign(req.params.id);
  res.json({ ok: true });
});
router.post('/campaign/:id/stop', (req, res) => {
  worker.stopCampaign(req.params.id);
  res.json({ ok: true });
});
router.get('/campaigns', async (_req, res) => res.json(await db.listCampaigns()));
router.get('/campaign/:id/logs', async (req, res) =>
  res.json(await db.campaignLogs(Number(req.params.id)))
);

// ---- Templates -------------------------------------------------------------
router.get('/templates', async (_req, res) => res.json(await db.listTemplates()));
router.post('/templates', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Name required' });
  res.json(await db.saveTemplate(name, String(req.body.body || '')));
});
router.delete('/templates/:id', async (req, res) => {
  await db.deleteTemplate(Number(req.params.id));
  res.json({ ok: true });
});

// ---- Phonebooks ------------------------------------------------------------
router.get('/phonebooks', async (_req, res) => res.json(await db.listPhonebooks()));

// "0001" -> { start: 1, pad: 4 }; "0100" -> { start: 100, pad: 4 }. Empty/invalid -> {}.
function parseSuffix(suffix) {
  const s = String(suffix || '').trim();
  if (!s || !/^\d+$/.test(s)) return {};
  return { start: parseInt(s, 10), pad: s.length };
}

router.post('/phonebooks', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Name required' });
  const { start = 1, pad = 4 } = parseSuffix(req.body.suffix);
  const pb = await db.createPhonebook(name, String(req.body.prefix || ''), start, pad);
  // Optionally seed on creation (accepts numbers[] or contacts[{number,name}]).
  const seed = req.body.contacts || req.body.numbers;
  if (Array.isArray(seed) && seed.length) await db.addNumbersToPhonebook(pb.id, seed);
  const list = await db.listPhonebooks();
  res.json(list.find((p) => p.id === pb.id));
});

router.post('/phonebooks/:id/prefix', async (req, res) => {
  const fields = {};
  if (req.body.prefix !== undefined) fields.prefix = String(req.body.prefix || '');
  const suf = parseSuffix(req.body.suffix);
  if (suf.start !== undefined) {
    fields.start = suf.start;
    fields.pad = suf.pad;
  }
  await db.setPhonebookFormat(Number(req.params.id), fields);
  res.json({ ok: true });
});

router.post('/phonebooks/:id/add', async (req, res) => {
  const list = req.body.contacts || req.body.numbers || [];
  const count = await db.addNumbersToPhonebook(Number(req.params.id), list);
  res.json({ count });
});

router.post('/phonebooks/:id/remove', async (req, res) => {
  await db.removeNumberFromPhonebook(Number(req.params.id), String(req.body.number || ''));
  res.json({ ok: true });
});

router.get('/phonebooks/:id/numbers', async (req, res) => {
  const contacts = await db.phonebookContacts(Number(req.params.id));
  res.json({ numbers: contacts.map((c) => c.number), contacts });
});

router.delete('/phonebooks/:id', async (req, res) => {
  await db.deletePhonebook(Number(req.params.id));
  res.json({ ok: true });
});

// ---- Rate settings ---------------------------------------------------------
router.get('/rate', (_req, res) => res.json(worker.getRate()));
router.post('/rate', async (req, res) => res.json(await worker.setRate(req.body)));

module.exports = router;

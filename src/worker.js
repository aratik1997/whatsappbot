// Rate-limited job runner for bulk sending and bulk checking.
// Keeps WhatsApp actions spaced out so the account stays healthy.
const config = require('../config');
const db = require('./db');
const wa = require('./whatsapp');

let io = null;
function bind(socketIo) {
  io = socketIo;
}
function emit(event, payload) {
  if (io) io.emit(event, payload);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fill in per-recipient placeholders: {name}, {number}, {id}/{membership}.
// {name} falls back to `fallback` (e.g. "there") when no name is known.
function personalize(text, { name, number, membershipId, fallback }) {
  if (!text) return text;
  return text
    .replace(/\{name\}/gi, (name && name.trim()) || fallback || '')
    .replace(/\{number\}/gi, number || '')
    .replace(/\{(id|membership|membershipid)\}/gi, (membershipId && membershipId.trim()) || '');
}

// Expand spintax like "{Hi|Hello|Hey} there" into one random variant.
function spin(text) {
  if (!text) return text;
  let out = text;
  let guard = 0;
  while (/\{[^{}]*\|[^{}]*\}/.test(out) && guard++ < 100) {
    out = out.replace(/\{([^{}]*)\}/g, (_m, group) => {
      const opts = group.split('|');
      return opts[Math.floor(Math.random() * opts.length)];
    });
  }
  return out;
}

// Runtime-adjustable rate settings (seeded from config, overridable from UI).
const rate = {
  messagesPerMinute: config.rate.messagesPerMinute,
  checksPerMinute: config.rate.checksPerMinute,
  jitterMs: config.rate.jitterMs,
  restEvery: config.rate.restEvery,
  restForMs: config.rate.restForMs,
};

// Load any saved overrides from the DB. Call once after db.init().
async function initRate() {
  rate.messagesPerMinute = await db.getSetting('messagesPerMinute', rate.messagesPerMinute);
  rate.checksPerMinute = await db.getSetting('checksPerMinute', rate.checksPerMinute);
}

function getRate() {
  return { ...rate };
}
async function setRate({ messagesPerMinute, checksPerMinute }) {
  if (messagesPerMinute) {
    rate.messagesPerMinute = Math.max(1, Number(messagesPerMinute));
    await db.setSetting('messagesPerMinute', rate.messagesPerMinute);
  }
  if (checksPerMinute) {
    rate.checksPerMinute = Math.max(1, Number(checksPerMinute));
    await db.setSetting('checksPerMinute', rate.checksPerMinute);
  }
  return getRate();
}

function delayFor(perMinute) {
  const base = Math.ceil(60000 / perMinute);
  const jitter = Math.floor(Math.random() * rate.jitterMs);
  return base + jitter;
}

// ---- Bulk campaign sending -------------------------------------------------
const running = new Map(); // campaignId -> { stop: bool, paused: bool }

async function runCampaign(campaignId, numbers, opts = {}) {
  const names = opts.names || {}; // { number: name }
  const ids = opts.ids || {}; // { number: membershipId }
  const fallback = opts.fallback || '';
  const ctl = { stop: false, paused: false };
  running.set(campaignId, ctl);
  const campaign = await db.getCampaign(campaignId);
  await db.updateCampaign(campaignId, { status: 'running' });
  emit('campaign:update', await db.getCampaign(campaignId));

  let sent = 0;
  let failed = 0;

  for (let i = 0; i < numbers.length; i++) {
    if (ctl.stop) break;
    while (ctl.paused && !ctl.stop) await sleep(1000);
    if (ctl.stop) break;

    const number = numbers[i];
    try {
      const body = spin(
        personalize(campaign.message, {
          name: names[number],
          number,
          membershipId: ids[number],
          fallback,
        })
      );
      await wa.sendMessage(number, body, campaign.media_path);
      sent++;
      await db.logSend(campaignId, number, 'sent', '');
    } catch (err) {
      if (err.skip) {
        await db.logSend(campaignId, number, 'skipped', 'not on WhatsApp');
      } else {
        await db.logSend(campaignId, number, 'failed', String(err.message || err));
      }
      failed++;
    }

    await db.updateCampaign(campaignId, { sent, failed });
    emit('campaign:progress', {
      id: campaignId,
      number,
      index: i + 1,
      total: numbers.length,
      sent,
      failed,
    });

    const isLast = i === numbers.length - 1;
    if (!isLast) {
      // Occasional longer rest to look natural on big batches.
      if (rate.restEvery && (i + 1) % rate.restEvery === 0) {
        emit('campaign:resting', { id: campaignId, ms: rate.restForMs });
        await sleep(rate.restForMs);
      } else {
        await sleep(delayFor(rate.messagesPerMinute));
      }
    }
  }

  const status = ctl.stop ? 'stopped' : 'done';
  await db.updateCampaign(campaignId, { status });
  running.delete(campaignId);
  const finalRow = await db.getCampaign(campaignId);
  emit('campaign:update', finalRow);
  return finalRow;
}

async function pauseCampaign(id) {
  const c = running.get(Number(id));
  if (c) {
    c.paused = true;
    await db.updateCampaign(Number(id), { status: 'paused' });
    emit('campaign:update', await db.getCampaign(Number(id)));
  }
}
async function resumeCampaign(id) {
  const c = running.get(Number(id));
  if (c) {
    c.paused = false;
    await db.updateCampaign(Number(id), { status: 'running' });
    emit('campaign:update', await db.getCampaign(Number(id)));
  }
}
function stopCampaign(id) {
  const c = running.get(Number(id));
  if (c) c.stop = true;
}

// ---- Bulk number checking --------------------------------------------------
let checkJob = null; // { stop }

async function runCheck(numbers, jobId) {
  if (checkJob) checkJob.stop = true; // cancel any check already in flight
  const ctl = { stop: false };
  checkJob = ctl;
  const results = [];
  for (let i = 0; i < numbers.length; i++) {
    if (ctl.stop) break;
    const res = await wa.checkNumber(numbers[i]);
    await db.saveCheck(res.number, res.accountType, res.name);
    results.push(res);
    emit('check:progress', {
      jobId,
      index: i + 1,
      total: numbers.length,
      result: res,
    });
    if (i < numbers.length - 1) await sleep(delayFor(rate.checksPerMinute));
  }
  emit('check:done', { jobId, results });
  checkJob = null;
  return results;
}
function stopCheck() {
  if (checkJob) checkJob.stop = true;
}

module.exports = {
  bind,
  initRate,
  getRate,
  setRate,
  runCampaign,
  pauseCampaign,
  resumeCampaign,
  stopCampaign,
  runCheck,
  stopCheck,
};

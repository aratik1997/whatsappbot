// WhatsApp Web client wrapper (whatsapp-web.js).
// Handles QR login, number-type lookups, and message sending.
const path = require('path');
const fs = require('fs');
const qrcode = require('qrcode');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const config = require('../config');

let io = null; // set by server for realtime events
function bind(socketIo) {
  io = socketIo;
}
function emit(event, payload) {
  if (io) io.emit(event, payload);
}

const state = {
  status: 'disconnected', // disconnected | qr | authenticated | ready | auth_failure
  qrDataUrl: null,
  me: null, // { number, name, isBusiness }
};

let client = null;

function buildClient() {
  const puppeteer = {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  };
  // On a server you can point at a system Chromium instead of the bundled one.
  if (config.chromiumPath) puppeteer.executablePath = config.chromiumPath;

  return new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(config.dataDir, 'wwebjs_auth') }),
    puppeteer,
  });
}

async function start() {
  if (client) return;
  client = buildClient();

  client.on('qr', async (qr) => {
    state.status = 'qr';
    state.qrDataUrl = await qrcode.toDataURL(qr, { margin: 1, width: 300 });
    emit('wa:status', publicState());
  });

  client.on('authenticated', () => {
    state.status = 'authenticated';
    state.qrDataUrl = null;
    emit('wa:status', publicState());
  });

  client.on('auth_failure', (msg) => {
    state.status = 'auth_failure';
    emit('wa:status', { ...publicState(), error: String(msg) });
  });

  client.on('ready', async () => {
    state.status = 'ready';
    state.qrDataUrl = null;
    try {
      const info = client.info;
      state.me = {
        number: info?.wid?.user || null,
        name: info?.pushname || null,
        platform: info?.platform || null,
      };
    } catch (_) {
      /* ignore */
    }
    emit('wa:status', publicState());
  });

  client.on('disconnected', (reason) => {
    state.status = 'disconnected';
    state.me = null;
    emit('wa:status', { ...publicState(), reason: String(reason) });
    client = null; // allow re-init
  });

  await client.initialize();
}

async function logout() {
  if (!client) {
    state.status = 'disconnected';
    return;
  }
  try {
    await client.logout();
  } catch (_) {
    /* ignore */
  }
  try {
    await client.destroy();
  } catch (_) {
    /* ignore */
  }
  client = null;
  state.status = 'disconnected';
  state.me = null;
  state.qrDataUrl = null;
  emit('wa:status', publicState());
}

function publicState() {
  return { status: state.status, qr: state.qrDataUrl, me: state.me };
}

function ensureReady() {
  if (!client || state.status !== 'ready') {
    throw new Error('WhatsApp is not connected. Scan the QR code first.');
  }
}

/**
 * Determine whether a number has WhatsApp, and if so whether it is a
 * personal or business account.
 * Returns { number, accountType: 'personal'|'business'|'none'|'error', name }
 */
async function checkNumber(number) {
  ensureReady();
  try {
    const wid = await client.getNumberId(number); // null if not on WhatsApp
    if (!wid) return { number, accountType: 'none', name: '' };
    let accountType = 'personal';
    let name = '';
    try {
      const contact = await client.getContactById(wid._serialized);
      if (contact) {
        if (contact.isBusiness) accountType = 'business';
        name = contact.pushname || contact.name || contact.verifiedName || '';
      }
    } catch (_) {
      /* keep personal as best guess */
    }
    return { number, accountType, name };
  } catch (err) {
    return { number, accountType: 'error', name: String(err.message || err) };
  }
}

/** Send a text message, optionally with an image attached. */
async function sendMessage(number, text, mediaPath) {
  ensureReady();
  const wid = await client.getNumberId(number);
  if (!wid) {
    const e = new Error('Number is not on WhatsApp');
    e.skip = true;
    throw e;
  }
  const chatId = wid._serialized;
  if (mediaPath && fs.existsSync(mediaPath)) {
    const media = MessageMedia.fromFilePath(mediaPath);
    await client.sendMessage(chatId, media, { caption: text || '' });
  } else {
    await client.sendMessage(chatId, text || '');
  }
  return true;
}

module.exports = {
  bind,
  start,
  logout,
  publicState,
  checkNumber,
  sendMessage,
  isReady: () => state.status === 'ready',
};

// Entry point: Express + Socket.IO server wiring the WhatsApp bulk sender.
const path = require('path');
const http = require('http');
const express = require('express');
require('express-async-errors'); // route async rejections to the error handler
const { Server } = require('socket.io');
const config = require('./config');
const db = require('./src/db');
const auth = require('./src/auth');
const wa = require('./src/whatsapp');
const worker = require('./src/worker');
const api = require('./src/routes');

async function main() {
  await db.init(); // connect to MySQL + create tables
  await worker.initRate(); // load saved rate overrides

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' } });

  if (config.trustProxy) app.set('trust proxy', 1);

  // Give realtime emitters a socket handle.
  wa.bind(io);
  worker.bind(io);

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // --- Authentication ---
  const sessionMw = auth.sessionMiddleware();
  app.use(sessionMw);
  auth.mountRoutes(app); // /login, /logout (public)
  app.use(auth.requireAuth); // everything below requires a logged-in session

  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/api', api);

  // Central error handler so a thrown DB/route error returns JSON, not a hang.
  app.use((err, _req, res, _next) => {
    console.error('Route error:', err);
    res.status(500).json({ error: String(err.message || err) });
  });

  // Share the login session with Socket.IO so the QR isn't exposed to guests.
  io.engine.use((req, res, next) => sessionMw(req, res, next));
  io.use((socket, next) => {
    const sess = socket.request.session;
    if (sess && sess.user) return next();
    next(new Error('unauthorized'));
  });

  io.on('connection', (socket) => {
    socket.emit('wa:status', wa.publicState()); // current status to new browser
  });

  server.listen(config.port, () => {
    console.log('\n  WhatsApp Bulk Sender running:');
    console.log(`  →  http://localhost:${config.port}\n`);
    console.log('  Open the URL, click Connect, and scan the QR with');
    console.log('  WhatsApp Business → Settings → Linked Devices.\n');
  });
}

main().catch((err) => {
  console.error('\n  Failed to start:', err.message, '\n');
  process.exit(1);
});

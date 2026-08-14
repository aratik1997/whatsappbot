// Session-based admin authentication.
const path = require('path');
const crypto = require('crypto');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);
const config = require('../config');
const db = require('./db');

// Constant-time string compare to avoid timing attacks on the password.
function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function checkCredentials(user, password) {
  return safeEqual(user, config.auth.user) && safeEqual(password, config.auth.password);
}

// Session middleware, backed by the same SQLite database (sessions table
// auto-created). Sessions survive restarts and travel with the data folder.
function sessionMiddleware() {
  const store = new SqliteStore({
    client: db.raw(),
    expired: { clear: true, intervalMs: 15 * 60 * 1000 },
  });
  return session({
    key: 'wa_sid',
    secret: config.auth.sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.trustProxy, // true when served over HTTPS behind a proxy
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    },
  });
}

// Gate for protected requests. API calls get 401; page requests redirect.
function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.path.startsWith('/api')) return res.status(401).json({ error: 'Not authenticated' });
  return res.redirect('/login');
}

// Registers /login and /logout on the app. Call BEFORE requireAuth + static.
function mountRoutes(app) {
  const loginPage = path.join(__dirname, '..', 'public', 'login.html');

  app.get('/login', (req, res) => {
    if (req.session && req.session.user) return res.redirect('/');
    res.sendFile(loginPage);
  });

  app.post('/login', (req, res) => {
    const { username, password } = req.body;
    if (checkCredentials(username, password)) {
      req.session.user = String(username);
      return res.json({ ok: true });
    }
    res.status(401).json({ error: 'Invalid username or password' });
  });

  app.post('/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('wa_sid');
      res.json({ ok: true });
    });
  });
}

module.exports = { sessionMiddleware, requireAuth, mountRoutes, checkCredentials };

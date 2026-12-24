'use strict';

const http = require('node:http');
const {readFile} = require('node:fs/promises');
const {mkdirSync} = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const Wallet = require('../shared/model');
const Finance = require('../shared/finance');
const Agent = require('./agent');
const {createMailer} = require('./mailer');
const {QUESTION_LIMIT, MONTH_TOPICS, monthLabel, questionMonth, createFinancialAssistant, previousMonth, answerQuestion} = require('./assistant');
const {CassoError, readCasso, numericId} = require('./casso');
const {
  AuthError, PASSWORD_COST, normalizeEmail, validateNewPassword, validateLoginPassword,
  validateRegistration, validateLogin, validateProfile, hashPassword, verifyPassword,
  migrateAuthSchema, createAuthService
} = require('./auth-service');

const ROOT = path.resolve(__dirname, '../..');
const DEMO_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_COOKIE = 'vn_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_RATE_LIMIT = 20;
// A class often shares one public IP, so opening demos has its own, higher limit.
const DEMO_RATE_LIMIT = 120;
const INSERT_TRANSACTION = 'INSERT INTO "transactions" (user_id, id, type, category, amount, date, note, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
const BANK_PREVIEW_TTL = 5 * 60 * 1000;
const BANK_STATUS_DAYS = 30;
const BANK_CHECK_INTERVAL = 5 * 60 * 1000;
const BANK_CHECK_RETRY = 60 * 1000;

const STATIC_FILES = new Map([
  ['/favicon.svg', ['src/client/assets/favicon.svg', 'image/svg+xml']],
  ['/', ['src/client/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['src/client/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['src/client/js/app.js', 'text/javascript; charset=utf-8']],
  ['/finance.js', ['src/shared/finance.js', 'text/javascript; charset=utf-8']],
  ['/voice.js', ['src/client/js/voice.js', 'text/javascript; charset=utf-8']],
  ['/planning.js', ['src/client/js/planning.js', 'text/javascript; charset=utf-8']],
  ['/model.js', ['src/shared/model.js', 'text/javascript; charset=utf-8']],
  ['/api.js', ['src/client/js/api.js', 'text/javascript; charset=utf-8']],
  ['/icons.js', ['src/client/js/icons.js', 'text/javascript; charset=utf-8']],
  ['/fonts.css', ['src/client/styles/fonts.css', 'text/css; charset=utf-8']],
  ['/style.css', ['src/client/styles/style.css', 'text/css; charset=utf-8']],
  ['/docs/report.html', ['docs/report.html', 'text/html; charset=utf-8']],
  ['/docs/presentation.html', ['docs/presentation.html', 'text/html; charset=utf-8']],
  ['/docs/docs.css', ['docs/docs.css', 'text/css; charset=utf-8']],
  ['/docs/presentation.js', ['docs/presentation.js', 'text/javascript; charset=utf-8']],
  ['/docs/screenshots/dashboard.png', ['docs/screenshots/dashboard.png', 'image/png']],
  ['/docs/screenshots/mobile.png', ['docs/screenshots/mobile.png', 'image/png']],
  ['/docs/screenshots/reports.png', ['docs/screenshots/reports.png', 'image/png']],
  ['/docs/report.pdf', ['docs/report.pdf', 'application/pdf']],
  ['/docs/presentation.pdf', ['docs/presentation.pdf', 'application/pdf']],
  ['/docs/report.docx', ['docs/report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']],
  ['/docs/presentation.pptx', ['docs/presentation.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']]
]);

// Only publish the subsets bundled with the client.
for (const [family, weights, subsets] of [
  ['be-vietnam-pro', [400, 500, 600, 700], ['latin', 'latin-ext', 'vietnamese']],
  ['inter', ['wght'], ['latin', 'vietnamese']]
]) {
  for (const weight of weights) {
    for (const subset of subsets) {
      const file = family + '-' + subset + '-' + weight + '-normal.woff2';
      STATIC_FILES.set('/fonts/' + file, ['src/client/fonts/' + file, 'font/woff2']);
    }
  }
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()'
};

const DOCS_CSP = "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function nowIso(now) {
  return new Date(now()).toISOString();
}

function publicUser(row) {
  return {
    id: row.id, name: row.name, email: row.email,
    emailVerified: Boolean(row.emailVerified ?? row.email_verified),
    phone: row.phone ?? '', bio: row.bio ?? '',
    createdAt: row.createdAt ?? row.created_at,
    isDemo: Boolean(row.isDemo ?? row.is_demo)
  };
}

function safeJsonClone(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    throw new HttpError(400, 'invalid_state', 'Dữ liệu ví không hợp lệ.');
  }
}

function normalizeState(value) {
  const clone = safeJsonClone(value);
  try {
    const result = Wallet.validateState(clone);
    if (result === false) throw new Error('Invalid state');
    const normalized = result && typeof result === 'object' ? result : clone;
    if (normalized.version !== 2 || !Array.isArray(normalized.transactions) ||
        !Array.isArray(normalized.budgets) || !Array.isArray(normalized.goals) ||
        !Array.isArray(normalized.recurring)) throw new Error('Incomplete state');
    return safeJsonClone(normalized);
  } catch {
    throw new HttpError(400, 'invalid_state', 'Dữ liệu ví không hợp lệ.');
  }
}

function emptyState() {
  return normalizeState({version: 2, demo: false, transactions: [], budgets: [], goals: [], recurring: []});
}

function demoState() {
  const seeded = Wallet.seed(Wallet.localDate());
  return normalizeState({
    ...seeded,
    version: 2,
    demo: true,
    goals: seeded.goals ?? [],
    recurring: seeded.recurring ?? []
  });
}

function transactionTable(name) {
  return `CREATE TABLE IF NOT EXISTS "${name}" (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    type TEXT NOT NULL,
    category TEXT NOT NULL,
    amount INTEGER NOT NULL,
    date TEXT NOT NULL,
    note TEXT NOT NULL,
    source TEXT CHECK (source IN ('manual', 'recurring', 'demo', 'mb')),
    PRIMARY KEY (user_id, id)
  );`;
}

function migrateTransactionSource(db) {
  const sql = () => db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'transactions'").get().sql;
  if (sql().includes("'mb'")) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!sql().includes("'mb'")) {
      const hasSource = db.prepare("SELECT 1 FROM pragma_table_info('transactions') WHERE name = 'source'").get();
      db.exec(`
        ${transactionTable('transactions_migration')}
        INSERT INTO transactions_migration (rowid, user_id, id, type, category, amount, date, note, source)
          SELECT rowid, user_id, id, type, category, amount, date, note, ${hasSource ? 'source' : 'NULL'} FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_migration RENAME TO transactions;
        CREATE INDEX transactions_user_date ON transactions(user_id, date);
      `);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function createSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS wallet_meta (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      demo INTEGER NOT NULL CHECK (demo IN (0, 1))
    );
    ${transactionTable('transactions')}
    CREATE INDEX IF NOT EXISTS transactions_user_date ON "transactions"(user_id, date);
    CREATE TABLE IF NOT EXISTS finance_books (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bank_imports (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      transaction_id TEXT NOT NULL,
      PRIMARY KEY (user_id, transaction_id)
    );
    CREATE TABLE IF NOT EXISTS bank_monitor (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL,
      attempted_at INTEGER NOT NULL,
      checked_at INTEGER,
      candidate_ids TEXT NOT NULL DEFAULT '[]',
      partial INTEGER NOT NULL DEFAULT 0 CHECK (partial IN (0, 1)),
      error TEXT,
      PRIMARY KEY (user_id, account_id)
    );
    CREATE TABLE IF NOT EXISTS budgets (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      category TEXT NOT NULL,
      cap INTEGER NOT NULL,
      PRIMARY KEY (user_id, month, category)
    );
    CREATE TABLE IF NOT EXISTS goals (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      target INTEGER NOT NULL,
      saved INTEGER NOT NULL,
      deadline TEXT NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS recurring (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      amount INTEGER NOT NULL,
      note TEXT NOT NULL,
      day INTEGER NOT NULL,
      start_month TEXT NOT NULL,
      end_month TEXT,
      active INTEGER NOT NULL CHECK (active IN (0, 1)),
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_user_created ON audit(user_id, id DESC);
  `);
  migrateTransactionSource(db);
}

function cookieValues(header) {
  const values = Object.create(null);
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) values[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return values;
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('base64url');
}

function sessionCookie(token, secure) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}

function clearSessionCookie(secure) {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;
}

function trustedProxy(req, proxy) {
  return proxy.enabled && proxy.addresses.has(req.socket.remoteAddress ?? '');
}

function requestIsSecure(req, proxy) {
  if (proxy.publicDomain && req.headers.host?.toLowerCase() === proxy.publicDomain) return true;
  if (req.socket.encrypted) return true;
  return trustedProxy(req, proxy) && String(req.headers['x-forwarded-proto'] ?? '').split(',', 1)[0].trim() === 'https';
}

function clientAddress(req, proxy) {
  if (trustedProxy(req, proxy)) {
    const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',', 1)[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

// Only local hosts are accepted by default (DNS-rebinding protection). A deployment adds its own
// domain through ALLOWED_HOSTS, for example ALLOWED_HOSTS=vinho.example.com.
function assertAllowedHost(req, extraHosts) {
  const host = String(req.headers.host ?? '');
  let hostname;
  try { hostname = new URL(`http://${host}`).hostname.toLowerCase(); }
  catch { throw new HttpError(400, 'invalid_host', 'Máy chủ yêu cầu không hợp lệ.'); }
  if (!['127.0.0.1', 'localhost', '[::1]', ...extraHosts].includes(hostname)) {
    throw new HttpError(403, 'invalid_host', 'Máy chủ yêu cầu không hợp lệ.');
  }
}

function assertSameOrigin(req, proxy) {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers.host;
  if (!host) throw new HttpError(403, 'invalid_origin', 'Nguồn yêu cầu không hợp lệ.');
  const expected = `${requestIsSecure(req, proxy) ? 'https' : 'http'}://${host}`;
  if (origin !== expected) throw new HttpError(403, 'invalid_origin', 'Nguồn yêu cầu không hợp lệ.');
}

function assertJsonRequest(req) {
  const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw new HttpError(415, 'json_required', 'Yêu cầu phải dùng application/json.');
  }
}

function readBody(req, maxBytes) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw new HttpError(413, 'body_too_large', 'Dữ liệu gửi lên quá lớn.');
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        reject(new HttpError(413, 'body_too_large', 'Dữ liệu gửi lên quá lớn.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => {
      if (!settled) reject(new HttpError(400, 'request_error', 'Không đọc được yêu cầu.'));
    });
  });
}

async function readJson(req, maxBytes) {
  const text = (await readBody(req, maxBytes)).toString('utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'JSON không hợp lệ.');
  }
}

function setHeaders(res, extra = {}) {
  for (const [name, value] of Object.entries({...SECURITY_HEADERS, ...extra})) res.setHeader(name, value);
}

function sendJson(res, status, value, extraHeaders) {
  const body = JSON.stringify(value);
  setHeaders(res, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.statusCode = status;
  res.end(body);
}

function sendError(res, error) {
  const known = error instanceof HttpError || error instanceof AuthError;
  const status = known ? error.status : 500;
  const payload = {
    error: {
      code: known ? error.code : 'internal_error',
      message: known ? error.message : 'Máy chủ gặp lỗi. Vui lòng thử lại.'
    },
    ...(known && error.extra ? error.extra : {})
  };
  sendJson(res, status, payload);
}

function walletGoals(db, userId) {
  return db.prepare('SELECT id, name, target, saved, deadline FROM goals WHERE user_id = ? ORDER BY rowid').all(userId);
}

function financeBook(db, userId) {
  const record = db.prepare('SELECT payload FROM finance_books WHERE user_id = ?').get(userId);
  return record ? JSON.parse(record.payload) : null;
}

function databaseState(db, userId) {
  const finance = financeBook(db, userId);
  const meta = db.prepare('SELECT revision, demo FROM wallet_meta WHERE user_id = ?').get(userId);
  if (!meta) throw new HttpError(500, 'wallet_missing', 'Không tìm thấy dữ liệu ví.');
  return {
    state: {
      version: 2,
      demo: Boolean(meta.demo),
      ...(finance ? {finance} : {}),
      transactions: db.prepare('SELECT id, type, category, amount, date, note, source FROM "transactions" WHERE user_id = ? ORDER BY rowid')
        .all(userId).map(row => ({...row, source: Wallet.transactionSource(row)})),
      budgets: db.prepare('SELECT month, category, cap FROM budgets WHERE user_id = ? ORDER BY rowid').all(userId),
      goals: walletGoals(db, userId),
      recurring: db.prepare('SELECT id, type, category, amount, note, day, start_month AS startMonth, end_month AS endMonth, active FROM recurring WHERE user_id = ? ORDER BY rowid')
        .all(userId).map(row => ({...row, active: Boolean(row.active), ...(row.endMonth === null ? {endMonth: undefined} : {})}))
        .map(row => {
          if (row.endMonth === undefined) delete row.endMonth;
          return row;
        })
    },
    revision: meta.revision
  };
}

function assistantWallet(db, userId, month, topic) {
  if (['health','balance','debt','scenario','reduce','plan','allowance','forecast'].includes(topic)) return databaseState(db,userId).state;
  if (topic === 'goals') return {goals: walletGoals(db, userId)};
  const firstMonth = previousMonth(month) ?? month;
  return {
    transactions: db.prepare(`SELECT type, category, amount, date FROM "transactions"
      WHERE user_id = ? AND date BETWEEN ? AND ?`).all(userId, firstMonth + '-01', month + '-31'),
    budgets: db.prepare('SELECT month, category, cap FROM budgets WHERE user_id = ? AND month = ?').all(userId, month)
  };
}

function insertStateRows(db, userId, state) {
  if (state.finance) {
    db.prepare('INSERT INTO finance_books (user_id, payload) VALUES (?, ?)').run(userId, JSON.stringify(state.finance));
  }
  const tx = db.prepare(INSERT_TRANSACTION);
  const bank = db.prepare('INSERT OR IGNORE INTO bank_imports (user_id, transaction_id) VALUES (?, ?)');
  const budget = db.prepare('INSERT INTO budgets (user_id, month, category, cap) VALUES (?, ?, ?, ?)');
  const goal = db.prepare('INSERT INTO goals (user_id, id, name, target, saved, deadline) VALUES (?, ?, ?, ?, ?, ?)');
  const recurring = db.prepare('INSERT INTO recurring (user_id, id, type, category, amount, note, day, start_month, end_month, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const row of state.transactions) {
    tx.run(userId, row.id, row.type, row.category, row.amount, row.date, row.note, row.source);
    if (row.source === 'mb') bank.run(userId, row.id);
  }
  for (const row of state.budgets) budget.run(userId, row.month, row.category, row.cap);
  for (const row of state.goals) goal.run(userId, row.id, row.name, row.target, row.saved, row.deadline);
  for (const row of state.recurring) recurring.run(userId, row.id, row.type, row.category, row.amount, row.note, row.day, row.startMonth, row.endMonth ?? null, row.active ? 1 : 0);
}

function createWallet(db, userId, state, revision = 1) {
  db.prepare('INSERT INTO wallet_meta (user_id, revision, demo) VALUES (?, ?, ?)').run(userId, revision, state.demo ? 1 : 0);
  insertStateRows(db, userId, state);
}

function updateWallet(db, userId, expectedRevision, createdAt, action, change, maxStateBytes) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = db.prepare('SELECT revision FROM wallet_meta WHERE user_id = ?').get(userId);
    if (!current) throw new HttpError(500, 'wallet_missing', 'Không tìm thấy dữ liệu ví.');
    if (current.revision !== expectedRevision) {
      const latest = databaseState(db, userId);
      throw new HttpError(409, 'revision_conflict', 'Dữ liệu đã được thay đổi ở nơi khác.', latest);
    }
    const state = change();
    const revision = current.revision + 1;
    db.prepare('UPDATE wallet_meta SET revision = ? WHERE user_id = ?').run(revision, userId);
    const result = state ? {state, revision} : databaseState(db, userId);
    if (maxStateBytes !== undefined && Buffer.byteLength(JSON.stringify(result)) > maxStateBytes) {
      throw new HttpError(413, 'wallet_too_large', 'Sổ đã đạt giới hạn dung lượng. Hãy giảm dữ liệu trước khi thêm giao dịch.');
    }
    db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)').run(userId, action, createdAt);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function replaceWallet(db, userId, state, expectedRevision, createdAt, action = 'state_update', maxBytes) {
  return updateWallet(db, userId, expectedRevision, createdAt, action, () => {
    for (const table of ['transactions', 'budgets', 'goals', 'recurring', 'finance_books']) {
      db.prepare(`DELETE FROM "${table}" WHERE user_id = ?`).run(userId);
    }
    insertStateRows(db, userId, state);
    db.prepare('UPDATE wallet_meta SET demo = ? WHERE user_id = ?').run(state.demo ? 1 : 0, userId);
    return state;
  },maxBytes);
}

function assertRevision(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Number.isSafeInteger(body.revision) || body.revision < 0) {
    throw new HttpError(400, 'invalid_revision', 'Phiên bản dữ liệu không hợp lệ.');
  }
}

function saveTransaction(db, userId, method, body, createdAt, maxStateBytes) {
  if (method === 'DELETE') {
    if (typeof body.id !== 'string' || !body.id.length || body.id.length > 100) {
      throw new HttpError(400, 'invalid_transaction', 'Mã giao dịch không hợp lệ.');
    }
    return updateWallet(db, userId, body.revision, createdAt, 'transaction_deleted', () => {
      const book = financeBook(db, userId);
      if (book) {
        if (book.history.some(event => event.tx === body.id) || book.payments.some(p => p.tx === body.id)) {
          throw new HttpError(409, 'linked_transaction', 'Giao dịch đã gắn với quỹ hoặc công nợ.');
        }
        book.assignments = book.assignments.filter(item => item.tx !== body.id);
        db.prepare('UPDATE finance_books SET payload = ? WHERE user_id = ?').run(JSON.stringify(book), userId);
      }
      const {changes} = db.prepare('DELETE FROM "transactions" WHERE user_id = ? AND id = ?').run(userId, body.id);
      if (!changes) throw new HttpError(404, 'transaction_not_found', 'Không tìm thấy giao dịch.');
    });
  }

  let row;
  try { row = Wallet.normalizeTransaction(body.transaction); }
  catch (error) { throw new HttpError(400, 'invalid_transaction', error.message); }
  if (method === 'POST') {
    return updateWallet(db, userId, body.revision, createdAt, 'transaction_created', () => {
      if (db.prepare('SELECT 1 FROM "transactions" WHERE user_id = ? AND id = ?').get(userId, row.id)) {
        throw new HttpError(409, 'transaction_exists', 'Giao dịch này đã có trong sổ. Hãy tải lại dữ liệu.');
      }
      if (db.prepare('SELECT COUNT(*) AS count FROM "transactions" WHERE user_id = ?').get(userId).count >= Wallet.maxTransactions) {
        throw new HttpError(413, 'transaction_limit', 'Sổ đã đạt giới hạn số lượng giao dịch.');
      }
      db.prepare(INSERT_TRANSACTION).run(userId, row.id, row.type, row.category, row.amount, row.date, row.note, 'manual');
    }, maxStateBytes);
  }

  return updateWallet(db, userId, body.revision, createdAt, 'transaction_updated', () => {
    const book = financeBook(db, userId);
    if (book && (book.history.some(event => event.tx === row.id) || book.payments.some(p => p.tx === row.id))) {
      throw new HttpError(409, 'linked_transaction', 'Giao dịch đã gắn với quỹ hoặc công nợ.');
    }
    const {changes} = db.prepare('UPDATE "transactions" SET type = ?, category = ?, amount = ?, date = ?, note = ? WHERE user_id = ? AND id = ?')
      .run(row.type, row.category, row.amount, row.date, row.note, userId, row.id);
    if (!changes) throw new HttpError(404, 'transaction_not_found', 'Không tìm thấy giao dịch.');
  }, maxStateBytes);
}

function recordedBankId(db, userId) {
  const recorded = db.prepare(`SELECT 1 FROM bank_imports WHERE user_id = ? AND transaction_id = ?
    UNION ALL SELECT 1 FROM transactions WHERE user_id = ? AND id = ? LIMIT 1`);
  return id => Boolean(recorded.get(userId, id, userId, id));
}

function availableBankRows(db, userId, rows) {
  const recorded = recordedBankId(db, userId);
  return rows.filter(row => !recorded(row.id));
}

function importBankRows(db, userId, rows, revision, createdAt, maxStateBytes) {
  const pending = availableBankRows(db, userId, rows);
  if (!pending.length) return {...databaseState(db, userId), imported: 0, skipped: rows.length};
  const result = updateWallet(db, userId, revision, createdAt, 'bank_import', () => {
    const total = db.prepare('SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?').get(userId).count;
    if (total + pending.length > Wallet.maxTransactions) {
      throw new HttpError(413, 'transaction_limit', 'Sổ đã đạt giới hạn số lượng giao dịch.');
    }
    const add = db.prepare(INSERT_TRANSACTION);
    const remember = db.prepare('INSERT INTO bank_imports (user_id, transaction_id) VALUES (?, ?)');
    for (const row of pending) {
      add.run(userId, row.id, row.type, row.category, row.amount, row.date, row.note, row.source);
      remember.run(userId, row.id);
    }
  }, maxStateBytes);
  return {...result, imported: pending.length, skipped: rows.length - pending.length};
}

function bankTransaction(accountId, record) {
  const digest = crypto.createHash('sha256').update(accountId + ':' + record.id).digest('hex');
  return {id: 'casso-' + digest, source: 'mb', date: record.date, type: record.amount > 0 ? 'in' : 'out',
    category: 'Khác', amount: Math.abs(record.amount), note: record.description};
}

const financialKey = row => `${row.date}:${row.type}:${row.amount}`;

function createServerMailer(env) {
  try { return createMailer(env); }
  catch (error) {
    const httpMail = env.OTP_SCRIPT_URL?.trim() || env.OTP_SCRIPT_SECRET?.trim() ||
      env.BREVO_API_KEY?.trim() || env.BREVO_SENDER_EMAIL?.trim();
    if (error.code !== 'MAILER_CONFIGURATION_ERROR' || (!httpMail && env.NODE_ENV?.trim() === 'production')) throw error;
    process.emitWarning(error.message, {code: 'MAIL_CONFIGURATION_INVALID'});
    return createMailer({});
  }
}

function createApp(options = {}) {
  const mailer = options.mailer ?? createServerMailer(options.mailEnv ?? process.env);
  const scriptMail = Boolean(process.env.OTP_SCRIPT_URL?.trim());
  if (!options.mailer && !options.mailEnv && process.env.RAILWAY_SERVICE_ID && (scriptMail || process.env.BREVO_API_KEY) && mailer.isConfigured) {
    mailer.verify().then(
      () => console.info(scriptMail ? 'OTP_SCRIPT_READY' : 'BREVO_SENDER_READY'),
      () => process.emitWarning('Kiểm tra cấu hình dịch vụ email.', {code: scriptMail ? 'OTP_SCRIPT_CHECK_FAILED' : 'BREVO_CHECK_FAILED'})
    );
  }
  const dbPath = options.dbPath ?? process.env.VN_DB_PATH ?? path.join(ROOT, 'data', 'vinho.sqlite');
  const now = options.now ?? Date.now;
  const assistant = createFinancialAssistant({env: options.assistantEnv, fetcher: options.assistantFetch, now});
  const maxBodyBytes = options.maxBodyBytes ?? MAX_BODY_BYTES;
  const authRateLimit = options.authRateLimit ?? AUTH_RATE_LIMIT;
  const demoRateLimit = options.demoRateLimit ?? DEMO_RATE_LIMIT;
  const authWindowMs = options.authWindowMs ?? AUTH_WINDOW_MS;
  const authMaxBodyBytes = Math.min(options.authMaxBodyBytes ?? 32 * 1024, maxBodyBytes);
  const authResponseFloorMs = options.authResponseFloorMs ?? 500;
  const allowedHosts = (options.allowedHosts ?? String(process.env.ALLOWED_HOSTS ?? '').split(','))
    .map(host => String(host).trim().toLowerCase()).filter(Boolean);
  const demoTtlMs = options.demoTtlMs ?? DEMO_TTL_MS;
  const publicDomain = (options.publicDomain ?? process.env.RAILWAY_PUBLIC_DOMAIN ?? '').trim().toLowerCase();
  if (publicDomain) {
    if (!/^[a-z0-9.-]+$/.test(publicDomain)) throw new Error('Invalid public domain');
    allowedHosts.push(publicDomain, 'healthcheck.railway.app');
  }
  const proxy = {
    publicDomain,
    enabled: options.trustProxy ?? process.env.TRUST_PROXY === '1',
    addresses: new Set((options.trustedProxyIps ?? String(process.env.TRUSTED_PROXY_IPS ?? '127.0.0.1,::1,::ffff:127.0.0.1').split(','))
      .map(value => String(value).trim()).filter(Boolean))
  };
  if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), {recursive: true});
  const db = new DatabaseSync(dbPath);
  createSchema(db);
  migrateAuthSchema(db);
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');

  const bankEnv = options.cassoEnv ?? process.env;
  const bankAccount = numericId(bankEnv.CASSO_ACCOUNT_ID?.trim());
  const bankOwner = bankEnv.CASSO_OWNER_ID?.trim();
  const invitations = new Map();
  const bankConfigured = Boolean(bankAccount && bankOwner && bankEnv.CASSO_APP_ID?.trim() && bankEnv.CASSO_APP_SECRET?.trim());
  const bankBackground = bankConfigured && bankEnv.CASSO_BACKGROUND === '1';
  const bankPreviews = new Map();
  let bankRead, bankTimer, bankClosing = false;
  const rate = new Map();
  const authService = createAuthService({
    db, mailer, now, secret: options.otpSecret,
    ttlMs: options.otpTtlMs,
    cooldownMs: options.otpCooldownMs,
    windowMs: options.otpWindowMs,
    ipLimit: options.otpIpLimit,
    emailLimit: options.otpEmailLimit,
    onDeliveryFailure: options.onMailDeliveryFailure ?? (() => {
      process.emitWarning('Không gửi được email OTP. Kiểm tra dịch vụ email.', {code: 'OTP_MAIL_DELIVERY_FAILED'});
    })
  });
  const dummyPassword = hashPassword(crypto.randomBytes(24).toString('base64url'));

  function audit(userId, action) {
    db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)').run(userId, action, nowIso(now));
  }

  function consumeAuthAttempt(req, scope = 'auth', limit = authRateLimit) {
    const key = scope + ':' + clientAddress(req, proxy);
    const current = now();
    const entry = rate.get(key);
    if (!entry || current - entry.startedAt >= authWindowMs) {
      rate.set(key, {startedAt: current, count: 1});
      return;
    }
    entry.count += 1;
    if (entry.count > limit) throw new HttpError(429, 'rate_limited', 'Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại.');
  }

  // Demo workspaces are throwaway: remove them (and their data, via ON DELETE CASCADE) after a day.
  function purgeDemoUsers() {
    const cutoff = new Date(now() - demoTtlMs).toISOString();
    db.prepare('DELETE FROM users WHERE is_demo = 1 AND created_at < ?').run(cutoff);
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
  }
  purgeDemoUsers();

  function createSession(res, userId, req) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = now() + (db.prepare('SELECT is_demo FROM users WHERE id=?').get(userId)?.is_demo
      ? Math.min(demoTtlMs, SESSION_TTL_MS) : SESSION_TTL_MS);
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
    db.prepare('INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash(token), userId, expiresAt, nowIso(now));
    res.setHeader('Set-Cookie', sessionCookie(token, requestIsSecure(req, proxy)));
  }

  function requestSessionHash(req) {
    const token = cookieValues(req.headers.cookie)[SESSION_COOKIE];
    return token && token.length <= 200 ? tokenHash(token) : null;
  }

  function currentUser(req) {
    const token = cookieValues(req.headers.cookie)[SESSION_COOKIE];
    if (!token || token.length > 200) return null;
    const hash = tokenHash(token);
    const row = db.prepare(`SELECT users.id, users.name, users.email,
      users.email_verified AS emailVerified, users.phone, users.bio,
      users.created_at AS createdAt, users.is_demo AS isDemo, sessions.expires_at
      FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id_hash = ?`).get(hash);
    if (!row) return null;
    if (row.expires_at <= now()) {
      db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hash);
      return null;
    }
    return row;
  }

  function requireUser(req) {
    const user = currentUser(req);
    if (!user) throw new HttpError(401, 'authentication_required', 'Bạn cần đăng nhập.');
    return user;
  }

  function canUseBank(user) {
    return bankConfigured && user.id === bankOwner && !user.isDemo;
  }

  function clientUser(row) {
    const user = publicUser(row);
    if (user.id === bankOwner && !user.isDemo) user.canInvite = true;
    if (canUseBank(user)) user.bankEnabled = true;
    if (assistant.enabled && !user.isDemo) user.assistantAiEnabled = true;
    return user;
  }

  function requireBankOwner(req) {
    const user = requireUser(req);
    if (!canUseBank(user)) throw new HttpError(403, 'bank_unavailable', 'Kết nối MB chưa được cấp cho tài khoản này.');
    return user;
  }

  function bankOwnerExists() {
    return Boolean(db.prepare('SELECT 1 FROM users WHERE id = ? AND is_demo = 0').get(bankOwner));
  }

  function bankMonitorRow() {
    return db.prepare(`SELECT attempted_at, checked_at, candidate_ids, partial, error
      FROM bank_monitor WHERE user_id = ? AND account_id = ?`).get(bankOwner, bankAccount);
  }

  function rememberBankSample(sample) {
    db.prepare(`INSERT INTO bank_monitor (user_id, account_id, attempted_at, checked_at, candidate_ids, partial)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, account_id) DO UPDATE SET attempted_at = excluded.attempted_at,
        checked_at = excluded.checked_at, candidate_ids = excluded.candidate_ids, partial = excluded.partial, error = NULL
      WHERE excluded.attempted_at >= bank_monitor.attempted_at`)
      .run(bankOwner, bankAccount, sample.checkedAt, sample.checkedAt,
        JSON.stringify(sample.candidates.map(row => row.id)), sample.partial ? 1 : 0);
  }

  function rememberBankError(error) {
    db.prepare(`INSERT INTO bank_monitor (user_id, account_id, attempted_at, error) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id, account_id) DO UPDATE SET attempted_at = excluded.attempted_at, error = excluded.error
      WHERE excluded.attempted_at >= bank_monitor.attempted_at`).run(bankOwner, bankAccount, now(), error.message);
  }

  async function fetchBankSample(days) {
    let upstream;
    try {
      upstream = await readCasso({env: bankEnv, days, accountId: bankAccount,
        now: new Date(now()), fetcher: options.cassoFetch});
    } catch (error) {
      if (error instanceof CassoError) throw new HttpError(502, 'bank_provider', error.message);
      throw error;
    }
    const candidates = upstream.records.map(record => bankTransaction(bankAccount, record))
      .filter(row => Wallet.validAmount(row.amount) && Wallet.validDate(row.date));
    return {candidates, account: upstream.selected.account, fromDate: upstream.sample.fromDate,
      toDate: upstream.sample.toDate, checkedAt: now(),
      partial: !upstream.sample.completeForProviderResponse || candidates.length !== upstream.records.length};
  }

  function readBank(days) {
    if (bankRead) {
      if (bankRead.days === days) return bankRead.result;
      throw new HttpError(429, 'bank_in_progress', 'Đang tải giao dịch MB. Vui lòng đợi.');
    }
    const result = fetchBankSample(days).then(sample => {
      if (days === BANK_STATUS_DAYS && !bankClosing && bankOwnerExists()) rememberBankSample(sample);
      return sample;
    }, error => {
      if (days === BANK_STATUS_DAYS && error.code === 'bank_provider' && !bankClosing && bankOwnerExists()) {
        rememberBankError(error);
      }
      throw error;
    }).finally(() => { bankRead = undefined; });
    bankRead = {days, result};
    return result;
  }

  async function backgroundBankCheck() {
    try {
      if (bankRead || bankClosing || !bankOwnerExists()) return;
      const lastAttempt = bankMonitorRow()?.attempted_at;
      if (lastAttempt === undefined || now() - lastAttempt >= BANK_CHECK_INTERVAL) await readBank(BANK_STATUS_DAYS);
    } catch (error) {
      if (!bankClosing && error.code !== 'bank_provider') {
        process.emitWarning('Không cập nhật được trạng thái kiểm tra MB.', {code: 'BANK_MONITOR_FAILED'});
      }
    }
  }

  async function bankStatus(req, user, refresh) {
    const lastAttempt = bankMonitorRow()?.attempted_at;
    const interval = refresh ? BANK_CHECK_RETRY : BANK_CHECK_INTERVAL;
    let checking = false;
    if (lastAttempt === undefined || now() - lastAttempt >= interval) {
      try { await readBank(BANK_STATUS_DAYS); }
      catch (error) {
        if (error.code !== 'bank_provider' && error.code !== 'bank_in_progress') throw error;
        checking = error.code === 'bank_in_progress';
      }
    }
    requireBankOwner(req);
    const row = bankMonitorRow();
    const hasSample = row?.checked_at != null;
    const recorded = recordedBankId(db, user.id);
    return {
      days: BANK_STATUS_DAYS,
      pending: hasSample ? JSON.parse(row.candidate_ids).filter(id => !recorded(id)).length : null,
      checkedAt: hasSample ? new Date(row.checked_at).toISOString() : null,
      partial: Boolean(row?.partial),
      error: row?.error ?? null,
      checking,
      background: bankBackground
    };
  }

  async function previewBank(req, user, days) {
    const sample = await readBank(days);
    requireBankOwner(req);
    const sessionHash = requestSessionHash(req);
    const pending = availableBankRows(db, user.id, sample.candidates).map(row => ({...row}));
    const wallet = databaseState(db, user.id);
    for (const row of pending) row.category = Finance.suggest(row, wallet.state.transactions);
    const comparable = new Set(wallet.state.transactions.filter(row => row.source !== 'demo').map(financialKey));
    const previewId = crypto.randomUUID();
    const current = now();
    for (const [key, preview] of bankPreviews) {
      if (preview.expiresAt <= current) bankPreviews.delete(key);
    }
    bankPreviews.delete(sessionHash);
    if (bankPreviews.size >= 12) bankPreviews.delete(bankPreviews.keys().next().value);
    bankPreviews.set(sessionHash, {id: previewId, expiresAt: current + BANK_PREVIEW_TTL, rows: pending});
    return {previewId, account: sample.account, fromDate: sample.fromDate, toDate: sample.toDate,
      partial: sample.partial, recorded: sample.candidates.length - pending.length, demo: wallet.state.demo,
      rows: pending.map(row => ({...row, similar: comparable.has(financialKey(row))}))};
  }

  function selectedBankRows(req, body) {
    assertRevision(body);
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 200 ||
        !body.ids.every(Wallet.isBankTransactionId) || new Set(body.ids).size !== body.ids.length) {
      throw new HttpError(400, 'bank_invalid_selection', 'Hãy chọn các giao dịch muốn ghi vào sổ.');
    }
    const preview = bankPreviews.get(requestSessionHash(req));
    if (!preview || preview.id !== body.previewId || preview.expiresAt <= now()) {
      throw new HttpError(409, 'bank_preview_expired', 'Bản xem trước đã hết hiệu lực. Hãy tải lại giao dịch MB.');
    }
    const selected = new Set(body.ids);
    const rows = preview.rows.filter(row => selected.has(row.id));
    if (rows.length !== selected.size) throw new HttpError(400, 'bank_invalid_selection', 'Danh sách giao dịch hiện đã thay đổi.');
    return rows.map(row => {
      const category = body.categories?.[row.id] ?? row.category;
      if (!(row.type === 'in' ? Wallet.income : Wallet.expenses).includes(category)) {
        throw new HttpError(400, 'invalid_category', 'Danh mục MB không hợp lệ.');
      }
      return {...row, category};
    });
  }

  function insertUserWithWallet({id = crypto.randomUUID(), name, email, record, state, action, emailVerified = false, isDemo = false}) {
    const createdAt = nowIso(now);
    db.prepare(`INSERT INTO users
      (id, name, email, password_hash, password_salt, password_cost, email_verified, phone, bio, is_demo, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)`)
      .run(id, name, email, record.hash, record.salt, record.cost, emailVerified ? 1 : 0, isDemo ? 1 : 0, createdAt);
    createWallet(db, id, state);
    db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)').run(id, action, createdAt);
    return db.prepare(`SELECT id, name, email, email_verified AS emailVerified, phone, bio,
      created_at AS createdAt, is_demo AS isDemo FROM users WHERE id = ?`).get(id);
  }

  async function createUserWithWallet({name, email, password, state, action, emailVerified = false, isDemo = false}) {
    const record = await hashPassword(password);
    db.exec('BEGIN IMMEDIATE');
    try {
      const user = insertUserWithWallet({name, email, record, state, action, emailVerified, isDemo});
      db.exec('COMMIT');
      return user;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      if (/UNIQUE constraint failed: users\.email/i.test(String(error?.message))) {
        throw new HttpError(409, 'email_exists', 'Email này đã được đăng ký.');
      }
      throw error;
    }
  }

  function fullUser(userId) {
    return db.prepare(`SELECT id, name, email, email_verified AS emailVerified, phone, bio,
      created_at AS createdAt, is_demo AS isDemo FROM users WHERE id = ?`).get(userId);
  }

  function passwordUser(userId) {
    return db.prepare(`SELECT id, email, password_hash, password_salt, password_cost,
      email_verified AS emailVerified, is_demo AS isDemo FROM users WHERE id = ?`).get(userId);
  }

  function challengePayload(challenge, message) {
    return {...challenge, message};
  }

  async function enforceAuthFloor(startedAt) {
    const remaining = authResponseFloorMs - (now() - startedAt);
    if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
  }

  function invalidOtp() {
    return new AuthError(400, 'invalid_or_expired_otp', 'Mã xác minh không hợp lệ hoặc đã hết hạn.');
  }

  function requireSensitiveUser(user, message) {
    if (user.isDemo) throw new AuthError(403, 'demo_restricted', message);
    if (!user.emailVerified) {
      throw new AuthError(403, 'email_verification_required', 'Hãy xác minh email trước khi thực hiện thao tác này.');
    }
  }

  async function serveStatic(req, res, pathname) {
    const entry = STATIC_FILES.get(pathname);
    if (!entry) throw new HttpError(404, 'not_found', 'Không tìm thấy tài nguyên.');
    const [fileName, contentType] = entry;
    try {
      const content = await readFile(path.join(ROOT, fileName));
      setHeaders(res, {
        'Content-Type': contentType,
        'Content-Length': content.length,
        'Cache-Control': contentType === 'font/woff2' ? 'public, max-age=604800' : 'no-cache',
        ...(pathname.startsWith('/docs/') ? {'Content-Security-Policy': DOCS_CSP} : {})
      });
      res.statusCode = 200;
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (error?.code === 'ENOENT') throw new HttpError(404, 'not_found', 'Không tìm thấy tài nguyên.');
      throw error;
    }
  }

  const commands = new Map();
  function rememberCommand(req, record) {
    const key = requestSessionHash(req);
    for (const [id, item] of commands) if (item.expires <= now()) commands.delete(id);
    commands.delete(key);
    if (commands.size >= 24) commands.delete(commands.keys().next().value);
    const token = crypto.randomUUID();
    commands.set(key, {...record, token, expires:now()+300000});
    return token;
  }

  function commandFor(req, token) {
    const item = commands.get(requestSessionHash(req));
    if (!item || item.token !== token || item.expires <= now()) {
      throw new HttpError(409,'command_expired','Yêu cầu đã hết hạn hoặc đã được xử lý. Hãy gửi lại câu lệnh.');
    }
    return item;
  }

  function draftReply(req, body, user, intent, question, mode) {
    const previous = body.context ? commandFor(req,body.context) : null;
    const {state,revision} = databaseState(db,user.id);
    if (previous && (!previous.waiting || previous.month !== body.month || previous.revision !== revision)) {
      throw new HttpError(409,'stale_draft','Sổ đã thay đổi. Hãy gửi lại yêu cầu.');
    }
    const today = Wallet.localDate(new Date(now()));
    const draft = previous?.draft ?? Agent.start(intent.kind,question,today,state);
    const result = Agent.prepare(state,draft,today,body.month,question,body.choice);
    const response = {month:body.month,mode,message:result.message,facts:[]};
    if (result.next || draft.waiting) {
      const record = {revision,month:body.month,draft,waiting:Boolean(draft.waiting),destructive:!!result.destructive};
      if (result.next) record.state = normalizeState(result.next);
      response.token = rememberCommand(req,record);
      response.waiting = record.waiting;
      response.choices = result.choices;
      response.destructive = record.destructive;
      response.passwordRequired = record.destructive && !user.isDemo;
    }
    return response;
  }

  async function handleCommand(req,res,action) {
    assertSameOrigin(req,proxy);
    assertJsonRequest(req);
    requireUser(req);
    const body = await readJson(req,4096);
    const user = requireUser(req);
    const item = commandFor(req,body?.token);
    if (action === 'cancel') {
      commands.delete(requestSessionHash(req));
      return sendJson(res,200,{ok:true});
    }
    if (!item.state || Boolean(item.undo) !== (action === 'undo')) {
      throw new HttpError(400,'invalid_command','Thao tác chưa sẵn sàng.');
    }
    if (item.destructive && !user.isDemo) {
      consumeAuthAttempt(req);
      const credentials = passwordUser(user.id);
      if (typeof body.password !== 'string' || !body.password ||
          !await verifyPassword(body.password,credentials.password_salt,credentials.password_hash,credentials.password_cost)) {
        throw new HttpError(403,'invalid_password','Mật khẩu hiện tại chưa đúng.');
      }
      requireUser(req);
      commandFor(req,body.token);
    }
    const before = databaseState(db,user.id);
    const result = replaceWallet(db,user.id,item.state,item.revision,nowIso(now),
      item.undo ? 'assistant_undo' : 'assistant_' + item.draft.kind,maxBodyBytes);
    commands.delete(requestSessionHash(req));
    if (!item.undo) result.undoToken = rememberCommand(req,{undo:true,state:before.state,revision:result.revision});
    return sendJson(res,200,result);
  }

  async function route(req, res) {
    assertAllowedHost(req, allowedHosts);
    let pathname;
    try {
      pathname = new URL(req.url, 'http://local').pathname;
    } catch {
      throw new HttpError(400, 'invalid_url', 'Địa chỉ yêu cầu không hợp lệ.');
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/') && pathname !== '/health') {
      return serveStatic(req, res, pathname);
    }

    if (req.method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
      return sendJson(res, 200, {ok: true});
    }

    if (req.method === 'GET' && pathname === '/api/session') {
      const user = currentUser(req);
      if (!user) return sendJson(res, 200, {user: null});
      return sendJson(res, 200, {user: clientUser(user), ...databaseState(db, user.id)});
    }

    if (req.method === 'POST' && pathname === '/api/register') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const startedAt = now();
      const fields = validateRegistration(await readJson(req, authMaxBodyBytes));
      const record = await hashPassword(fields.password);
      const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(fields.email);
      const challenge = await authService.issueChallenge({
        purpose: 'register', email: fields.email, ip: clientAddress(req, proxy), deliver: !exists, background: true,
        pending: exists ? {} : {name: fields.name, passwordHash: record.hash, passwordSalt: record.salt, passwordCost: record.cost}
      });
      await enforceAuthFloor(startedAt);
      return sendJson(res, 202, challengePayload(challenge, 'Yêu cầu đã được tiếp nhận. Hãy kiểm tra hộp thư; nếu đã có tài khoản, vui lòng đăng nhập hoặc khôi phục mật khẩu.'));
    }

    if (req.method === 'POST' && pathname === '/api/register/verify') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const body = await readJson(req, authMaxBodyBytes);
      let user;
      try {
        user = authService.consumeChallenge({
          challengeId: body?.challengeId, code: body?.code, purpose: 'register',
          action: challenge => {
            if (!challenge.pending_name || !challenge.pending_password_hash || !challenge.pending_password_salt ||
                db.prepare('SELECT 1 FROM users WHERE email = ?').get(challenge.email)) throw invalidOtp();
            return insertUserWithWallet({
              name: challenge.pending_name, email: challenge.email,
              record: {hash: challenge.pending_password_hash, salt: challenge.pending_password_salt,
                cost: challenge.pending_password_cost || PASSWORD_COST},
              state: emptyState(), action: 'register', emailVerified: true, isDemo: false
            });
          }
        });
      } catch (error) {
        if (/UNIQUE constraint failed: users\.email/i.test(String(error?.message))) throw invalidOtp();
        throw error;
      }
      createSession(res, user.id, req);
      return sendJson(res, 201, {user: clientUser(user), ...databaseState(db, user.id)});
    }

    if (req.method === 'POST' && pathname === '/api/login') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const fields = validateLogin(await readJson(req, authMaxBodyBytes));
      const row = db.prepare(`SELECT id, name, email, password_hash, password_salt, password_cost,
        email_verified AS emailVerified, phone, bio, created_at AS createdAt, is_demo AS isDemo
        FROM users WHERE email = ?`).get(fields.email);
      const dummy = await dummyPassword;
      const matches = await verifyPassword(fields.password, row?.password_salt ?? dummy.salt,
        row?.password_hash ?? dummy.hash, row?.password_cost ?? dummy.cost);
      // Credentials can change while asynchronous scrypt is running. Never mint a new
      // session from a password snapshot invalidated by a concurrent reset/change.
      const latestCredentials = row && passwordUser(row.id);
      if (!row || !matches || !latestCredentials || latestCredentials.password_hash !== row.password_hash ||
          latestCredentials.password_salt !== row.password_salt) {
        throw new HttpError(401, 'invalid_credentials', 'Email hoặc mật khẩu không đúng.');
      }
      createSession(res, row.id, req);
      audit(row.id, 'login');
      return sendJson(res, 200, {user: clientUser(row), ...databaseState(db, row.id)});
    }

    if (req.method === 'POST' && pathname === '/api/team/invite') {
      assertSameOrigin(req,proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const body = await readJson(req,4096);
      const owner = requireUser(req);
      if (owner.isDemo || owner.id !== bankOwner) throw new HttpError(403,'owner_only','Chỉ chủ sổ được cấp mã.');
      const credentials = passwordUser(owner.id);
      if (typeof body?.password !== 'string' || !body.password ||
          !await verifyPassword(body.password,credentials.password_salt,credentials.password_hash,credentials.password_cost)) {
        throw new HttpError(403,'invalid_password','Mật khẩu chưa đúng.');
      }
      requireUser(req);
      const code = crypto.randomBytes(18).toString('base64url');
      for (const [key,item] of invitations) if (item.until <= now()) invitations.delete(key);
      if (invitations.size >= 20) throw new HttpError(429,'invite_limit','Đã có 20 mã đang chờ sử dụng.');
      invitations.set(tokenHash(code),{until:now()+600000,session:requestSessionHash(req),
        revision:databaseState(db,owner.id).revision});
      return sendJson(res,201,{code});
    }

    if (req.method === 'POST' && pathname === '/api/team/join') {
      assertSameOrigin(req,proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const body = await readJson(req,4096);
      const key = tokenHash(typeof body?.code === 'string' ? body.code.trim() : '');
      const invite = invitations.get(key);
      invitations.delete(key);
      if (!invite || invite.until <= now() || !db.prepare('SELECT 1 FROM sessions WHERE user_id=? AND id_hash=? AND expires_at>?')
        .get(bankOwner,invite.session,now())) throw new HttpError(403,'invalid_invite','Mã không hợp lệ hoặc đã hết hạn.');
      const snapshot = databaseState(db,bankOwner);
      if (snapshot.revision !== invite.revision) throw new HttpError(409,'changed','Sổ đã thay đổi. Hãy xin mã mới.');
      purgeDemoUsers();
      const user = await createUserWithWallet({
        name:'Bản thử của nhóm',email:'team-'+crypto.randomUUID()+'@local.invalid',
        password:crypto.randomBytes(32).toString('base64url'),
        state:{...snapshot.state,demo:true},action:'demo',emailVerified:true,isDemo:true
      });
      createSession(res,user.id,req);
      return sendJson(res,201,{user:clientUser(user),...databaseState(db,user.id)});
    }

    if (req.method === 'POST' && pathname === '/api/demo') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req, 'demo', demoRateLimit);
      await readJson(req, authMaxBodyBytes);
      purgeDemoUsers();
      const suffix = crypto.randomUUID();
      const state = demoState();
      const user = await createUserWithWallet({
        name: 'Khách demo',
        email: `demo-${suffix}@local.invalid`,
        password: crypto.randomBytes(32).toString('base64url'),
        state,
        action: 'demo',
        emailVerified: true,
        isDemo: true
      });
      createSession(res, user.id, req);
      return sendJson(res, 201, {user: clientUser(user), ...databaseState(db, user.id)});
    }

    if (req.method === 'POST' && pathname === '/api/logout') {
      assertSameOrigin(req, proxy);
      await readBody(req, maxBodyBytes);
      const token = cookieValues(req.headers.cookie)[SESSION_COOKIE];
      const user = currentUser(req);
      if (user) audit(user.id, 'logout');
      if (token) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(tokenHash(token));
      return sendJson(res, 200, {ok: true}, {'Set-Cookie': clearSessionCookie(requestIsSecure(req, proxy))});
    }

    if (req.method === 'POST' && pathname === '/api/password/forgot') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const startedAt = now();
      const body = await readJson(req, authMaxBodyBytes);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'invalid_request', 'Yêu cầu không hợp lệ.');
      const email = normalizeEmail(body.email);
      const row = db.prepare('SELECT id, is_demo AS isDemo FROM users WHERE email = ?').get(email);
      const eligible = row && !row.isDemo;
      const challenge = await authService.issueChallenge({
        purpose: 'password_reset', email, userId: eligible ? row.id : null,
        ip: clientAddress(req, proxy), deliver: Boolean(eligible), background: true
      });
      await enforceAuthFloor(startedAt);
      return sendJson(res, 202, challengePayload(challenge, 'Yêu cầu đã được tiếp nhận. Nếu email thuộc tài khoản, bạn sẽ nhận được mã khôi phục.'));
    }

    if (req.method === 'POST' && pathname === '/api/password/reset') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      consumeAuthAttempt(req);
      const body = await readJson(req, authMaxBodyBytes);
      const newPassword = validateNewPassword(body?.newPassword);
      const record = await hashPassword(newPassword);
      authService.consumeChallenge({
        challengeId: body?.challengeId, code: body?.code, purpose: 'password_reset',
        action: challenge => {
          const target = challenge.user_id && passwordUser(challenge.user_id);
          if (!target || target.isDemo || target.email !== challenge.email) throw invalidOtp();
          db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, password_cost = ? WHERE id = ?')
            .run(record.hash, record.salt, record.cost, target.id);
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
          db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)')
            .run(target.id, 'password_reset', nowIso(now));
          return true;
        }
      });
      return sendJson(res, 200, {ok: true}, {'Set-Cookie': clearSessionCookie(requestIsSecure(req, proxy))});
    }

    if (req.method === 'POST' && pathname === '/api/password/otp') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      requireSensitiveUser(user, 'Tài khoản demo không hỗ trợ thay đổi mật khẩu.');
      consumeAuthAttempt(req);
      const body = await readJson(req, authMaxBodyBytes);
      const currentPassword = validateLoginPassword(body?.currentPassword);
      const credentials = passwordUser(user.id);
      if (!await verifyPassword(currentPassword, credentials.password_salt, credentials.password_hash, credentials.password_cost)) {
        throw new HttpError(401, 'invalid_credentials', 'Mật khẩu hiện tại không đúng.');
      }
      const challenge = await authService.issueChallenge({
        purpose: 'password_change', email: user.email, userId: user.id,
        sessionHash: requestSessionHash(req), ip: clientAddress(req, proxy)
      });
      return sendJson(res, 202, challengePayload(challenge, 'Mã xác minh đã được gửi đến email của bạn.'));
    }

    if (req.method === 'POST' && pathname === '/api/password') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      requireSensitiveUser(user, 'Tài khoản demo không hỗ trợ thay đổi mật khẩu.');
      consumeAuthAttempt(req);
      const body = await readJson(req, authMaxBodyBytes);
      const currentPassword = validateLoginPassword(body?.currentPassword);
      const newPassword = validateNewPassword(body?.newPassword);
      const credentials = passwordUser(user.id);
      if (!await verifyPassword(currentPassword, credentials.password_salt, credentials.password_hash, credentials.password_cost)) {
        throw new HttpError(401, 'invalid_credentials', 'Mật khẩu hiện tại không đúng.');
      }
      const record = await hashPassword(newPassword);
      authService.consumeChallenge({
        challengeId: body?.challengeId, code: body?.code, purpose: 'password_change',
        boundUserId: user.id, boundSessionHash: requestSessionHash(req),
        action: () => {
          const latest = passwordUser(user.id);
          if (latest.password_hash !== credentials.password_hash || latest.password_salt !== credentials.password_salt) {
            throw new AuthError(409, 'credentials_changed', 'Mật khẩu đã được thay đổi. Vui lòng đăng nhập lại.');
          }
          db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, password_cost = ? WHERE id = ?')
            .run(record.hash, record.salt, record.cost, user.id);
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
          db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)')
            .run(user.id, 'password_change', nowIso(now));
          return true;
        }
      });
      return sendJson(res, 200, {ok: true}, {'Set-Cookie': clearSessionCookie(requestIsSecure(req, proxy))});
    }

    if (req.method === 'POST' && pathname === '/api/email/verification/request') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      if (user.isDemo) throw new AuthError(403, 'demo_restricted', 'Tài khoản demo không hỗ trợ xác minh email.');
      if (user.emailVerified) throw new AuthError(409, 'email_already_verified', 'Email đã được xác minh.');
      await readJson(req, authMaxBodyBytes);
      const challenge = await authService.issueChallenge({
        purpose: 'email_verification', email: user.email, userId: user.id,
        sessionHash: requestSessionHash(req), ip: clientAddress(req, proxy)
      });
      return sendJson(res, 202, challengePayload(challenge, 'Mã xác minh đã được gửi đến email của bạn.'));
    }

    if (req.method === 'POST' && pathname === '/api/email/verification/verify') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      if (user.isDemo) throw new AuthError(403, 'demo_restricted', 'Tài khoản demo không hỗ trợ xác minh email.');
      const body = await readJson(req, authMaxBodyBytes);
      authService.consumeChallenge({
        challengeId: body?.challengeId, code: body?.code, purpose: 'email_verification',
        boundUserId: user.id, boundSessionHash: requestSessionHash(req),
        action: () => {
          db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);
          db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)')
            .run(user.id, 'email_verified', nowIso(now));
          return true;
        }
      });
      return sendJson(res, 200, {user: clientUser(fullUser(user.id))});
    }

    if (req.method === 'GET' && pathname === '/api/profile') {
      const user = requireUser(req);
      return sendJson(res, 200, {user: clientUser(fullUser(user.id))});
    }

    if (req.method === 'PATCH' && pathname === '/api/profile') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      const profile = validateProfile(await readJson(req, authMaxBodyBytes));
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET name = ?, phone = ?, bio = ? WHERE id = ?')
          .run(profile.name, profile.phone, profile.bio, user.id);
        db.prepare('INSERT INTO audit (user_id, action, created_at) VALUES (?, ?, ?)')
          .run(user.id, 'profile_update', nowIso(now));
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch {}
        throw error;
      }
      return sendJson(res, 200, {user: clientUser(fullUser(user.id))});
    }

    if (req.method === 'POST' && pathname === '/api/account/delete') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      const body = await readJson(req, authMaxBodyBytes);
      if (!user.isDemo) {
        consumeAuthAttempt(req);
        const row = passwordUser(user.id);
        const password = typeof body?.password === 'string' ? body.password : '';
        if (!await verifyPassword(password, row.password_salt, row.password_hash, row.password_cost)) {
          throw new HttpError(401, 'invalid_credentials', 'Mật khẩu không đúng.');
        }
      }
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
      return sendJson(res, 200, {ok: true}, {'Set-Cookie': clearSessionCookie(requestIsSecure(req, proxy))});
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      const user = requireUser(req);
      return sendJson(res, 200, databaseState(db, user.id));
    }

    if (req.method === 'POST' && ['/api/assistant/confirm','/api/assistant/cancel','/api/assistant/undo'].includes(pathname)) {
      return handleCommand(req,res,pathname.split('/').pop());
    }

    if (req.method === 'POST' && pathname === '/api/assistant/ask') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      requireUser(req);
      const body = await readJson(req, Math.min(maxBodyBytes, 4 * 1024));
      if (!Wallet.validMonth(body?.month) || typeof body?.question !== 'string' ||
          (body.useAi !== undefined && typeof body.useAi !== 'boolean')) {
        throw new HttpError(400, 'invalid_assistant_request', 'Chọn tháng và nhập câu hỏi hợp lệ.');
      }
      const question = body.question.trim();
      if (!question || question.length > QUESTION_LIMIT) {
        throw new HttpError(400, 'invalid_assistant_question', `Nhập câu hỏi từ 1 đến ${QUESTION_LIMIT} ký tự.`);
      }
      const user = requireUser(req);
      const intent = Agent.detect(question);
      if (body.context) return sendJson(res,200,draftReply(req,body,user,intent,question,'local'));
      if (intent?.page) return sendJson(res,200,{page:intent.page,message:'Đang mở trang.',facts:[],mode:'local'});
      const today = Wallet.localDate(new Date(now()));
      const asked = intent ? {month: body.month, question} : questionMonth(question, body.month, today);
      const selection = await assistant.interpret(asked.question, body.useAi && !user.isDemo ? user.id : undefined, intent);
      requireUser(req);
      if (selection.kind) return sendJson(res,200,draftReply(req,body,user,selection,question,selection.mode));
      const monthly = MONTH_TOPICS.includes(selection.topic);
      if ((monthly || selection.topic === 'unsupported') && asked.unsupported) {
        return sendJson(res, 200, {month: body.month, mode: 'local', facts: [],
          message: asked.message ?? 'Trợ lý chỉ so sánh được hai tháng liền nhau. Xem trang Báo cáo để đối chiếu các tháng khác.'});
      }
      const targetMonth = monthly ? asked.month : body.month;
      const reply = answerQuestion(assistantWallet(db, user.id, targetMonth, selection.topic), targetMonth, selection, today);
      if (targetMonth !== body.month) reply.message = `Tháng ${monthLabel(targetMonth)}: ${reply.message}`;
      return sendJson(res, 200, reply);
    }

    if (req.method === 'POST' && ['/api/bank/status', '/api/bank/preview', '/api/bank/import'].includes(pathname)) {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      requireBankOwner(req);
      const body = await readJson(req, Math.min(maxBodyBytes, 64 * 1024));
      const user = requireBankOwner(req);
      if (pathname.endsWith('/status')) {
        return sendJson(res, 200, await bankStatus(req, user, body?.refresh === true));
      }
      if (pathname.endsWith('/preview')) {
        const days = body?.days ?? 30;
        if (![7, 30, 90].includes(days)) throw new HttpError(400, 'bank_invalid_period', 'Chọn khoảng 7, 30 hoặc 90 ngày.');
        return sendJson(res, 200, await previewBank(req, user, days));
      }
      return sendJson(res, 200, importBankRows(db, user.id, selectedBankRows(req, body),
        body.revision, nowIso(now), maxBodyBytes));
    }

    if (pathname === '/api/transactions' && ['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      const body = await readJson(req, Math.min(maxBodyBytes, 8 * 1024));
      assertRevision(body);
      return sendJson(res, req.method === 'POST' ? 201 : 200,
        saveTransaction(db, user.id, req.method, body, nowIso(now), maxBodyBytes));
    }

    if (req.method === 'PUT' && pathname === '/api/state') {
      assertSameOrigin(req, proxy);
      assertJsonRequest(req);
      const user = requireUser(req);
      const body = await readJson(req, maxBodyBytes);
      assertRevision(body);
      const state = normalizeState(body.state);
      return sendJson(res, 200, replaceWallet(db, user.id, state, body.revision, nowIso(now)));
    }

    if (req.method === 'GET' && pathname === '/api/audit') {
      const user = requireUser(req);
      const events = db.prepare('SELECT id, action, created_at AS createdAt FROM audit WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(user.id);
      return sendJson(res, 200, {events});
    }

    if (pathname.startsWith('/api/') || pathname === '/health') {
      throw new HttpError(404, 'not_found', 'Không tìm thấy API.');
    }
    throw new HttpError(405, 'method_not_allowed', 'Phương thức không được hỗ trợ.');
  }

  const server = http.createServer((req, res) => {
    Promise.resolve(route(req, res)).catch(error => {
      if (!res.headersSent) sendError(res, error);
      else res.destroy();
    });
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
  server.maxRequestsPerSocket = 100;
  if (bankBackground) {
    server.once('listening', () => {
      backgroundBankCheck();
      bankTimer = setInterval(backgroundBankCheck, BANK_CHECK_RETRY).unref();
    });
  }
  server.on('close', () => {
    bankClosing = true;
    clearInterval(bankTimer);
    authService.drain().finally(() => { try { db.close(); } catch {} });
  });
  server.database = db;
  return server;
}

module.exports = {createApp};

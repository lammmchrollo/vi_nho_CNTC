'use strict';

const crypto = require('node:crypto');
const {promisify} = require('node:util');

const scrypt = promisify(crypto.scrypt);
const OTP_PURPOSES = new Set(['register', 'password_reset', 'password_change', 'email_verification']);
const NEW_PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const PASSWORD_COST = 65536;
const LEGACY_PASSWORD_COST = 16384;
const scryptQueue = [];
let activeScrypt = 0;

class AuthError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function boundedScrypt(password, salt, length, options) {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeScrypt += 1;
      scrypt(password, salt, length, options).then(resolve, reject).finally(() => {
        activeScrypt -= 1;
        scryptQueue.shift()?.();
      });
    };
    if (activeScrypt < 2) run();
    else if (scryptQueue.length < 8) scryptQueue.push(run);
    else reject(new AuthError(503, 'server_busy', 'Máy chủ đang bận. Vui lòng thử lại sau.'));
  });
}

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLocaleLowerCase('en-US') : '';
  const asciiMailbox = /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
  const local = email.slice(0, email.lastIndexOf('@'));
  if (!email || email.length > 254 || !asciiMailbox.test(email) || local.length > 64 ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    throw new AuthError(400, 'invalid_email', 'Email không hợp lệ.');
  }
  return email;
}

function validateNewPassword(value) {
  if (typeof value !== 'string' || value.length < NEW_PASSWORD_MIN || value.length > PASSWORD_MAX) {
    throw new AuthError(400, 'weak_password', `Mật khẩu phải có từ ${NEW_PASSWORD_MIN} đến ${PASSWORD_MAX} ký tự.`);
  }
  return value;
}

function validateLoginPassword(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > PASSWORD_MAX) {
    throw new AuthError(400, 'invalid_request', 'Thông tin đăng nhập không hợp lệ.');
  }
  return value;
}

function validateName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || /[\r\n\u0000-\u001f\u007f]/u.test(name)) {
    throw new AuthError(400, 'invalid_name', 'Tên phải có từ 1 đến 80 ký tự và không chứa ký tự điều khiển.');
  }
  return name;
}

function validateRegistration(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'invalid_request', 'Yêu cầu không hợp lệ.');
  const email = normalizeEmail(body.email);
  if (email.endsWith('@local.invalid')) throw new AuthError(400, 'invalid_email', 'Email không hợp lệ.');
  return {name: validateName(body.name), email, password: validateNewPassword(body.password)};
}

function validateLogin(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'invalid_request', 'Yêu cầu không hợp lệ.');
  return {email: normalizeEmail(body.email), password: validateLoginPassword(body.password)};
}

function validateProfile(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'invalid_request', 'Yêu cầu không hợp lệ.');
  const keys = Object.keys(body);
  if (keys.length !== 3 || !['name', 'phone', 'bio'].every(key => Object.hasOwn(body, key)) ||
      keys.some(key => !['name', 'phone', 'bio'].includes(key))) {
    throw new AuthError(400, 'invalid_profile', 'Hồ sơ phải gồm tên, số điện thoại và giới thiệu.');
  }
  if (typeof body.phone !== 'string' || typeof body.bio !== 'string') {
    throw new AuthError(400, 'invalid_profile', 'Số điện thoại và giới thiệu phải là văn bản.');
  }
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
  if (phone.length > 30 || /[\r\n\u0000-\u001f\u007f]/u.test(phone) || !/^[0-9+(). -]*$/u.test(phone)) {
    throw new AuthError(400, 'invalid_phone', 'Số điện thoại không hợp lệ.');
  }
  if (bio.length > 300 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(bio)) {
    throw new AuthError(400, 'invalid_bio', 'Giới thiệu phải không quá 300 ký tự.');
  }
  return {name: validateName(body.name), phone, bio};
}

function costOptions(cost) {
  return cost === LEGACY_PASSWORD_COST
    ? {N: LEGACY_PASSWORD_COST, r: 8, p: 1, maxmem: 128 * 1024 * 1024}
    : {N: PASSWORD_COST, r: 8, p: 2, maxmem: 256 * 1024 * 1024};
}

async function hashPassword(password) {
  validateNewPassword(password);
  const salt = crypto.randomBytes(16);
  const hash = await boundedScrypt(password, salt, 64, costOptions(PASSWORD_COST));
  return {salt: salt.toString('base64url'), hash: Buffer.from(hash).toString('base64url'), cost: PASSWORD_COST};
}

async function verifyPassword(password, saltText, hashText, cost = LEGACY_PASSWORD_COST) {
  try {
    if (typeof password !== 'string' || password.length > PASSWORD_MAX) return false;
    const salt = Buffer.from(saltText, 'base64url');
    const expected = Buffer.from(hashText, 'base64url');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = Buffer.from(await boundedScrypt(password, salt, expected.length, costOptions(cost)));
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function addColumn(db, table, definition) {
  const name = definition.trim().split(/\s+/, 1)[0];
  const columns = db.prepare(`PRAGMA table_info("${table}")`).all();
  if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE "${table}" ADD COLUMN ${definition}`);
}

function migrateAuthSchema(db) {
  addColumn(db, 'users', 'email_verified INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'users', "phone TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'users', "bio TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'users', 'is_demo INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'users', `password_cost INTEGER NOT NULL DEFAULT ${LEGACY_PASSWORD_COST}`);
  // Compatibility migration relies on the server-created audit event, never an email suffix.
  db.prepare("UPDATE users SET is_demo = 1, email_verified = 1 WHERE id IN (SELECT user_id FROM audit WHERE action = 'demo')").run();
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_challenges (
      id TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      email TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT,
      code_nonce TEXT NOT NULL,
      code_hmac TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts_remaining INTEGER NOT NULL,
      resend_after INTEGER NOT NULL,
      consumed_at INTEGER,
      pending_name TEXT,
      pending_password_hash TEXT,
      pending_password_salt TEXT,
      pending_password_cost INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_challenges_lookup ON auth_challenges(purpose, email, consumed_at);
    CREATE INDEX IF NOT EXISTS auth_challenges_expiry ON auth_challenges(expires_at);
    CREATE TABLE IF NOT EXISTS auth_throttles (
      key_hash TEXT NOT NULL,
      purpose TEXT NOT NULL,
      window_started INTEGER NOT NULL,
      count INTEGER NOT NULL,
      last_issued_at INTEGER NOT NULL,
      PRIMARY KEY (key_hash, purpose)
    );
  `);
}

function createAuthService(options) {
  const {db, mailer} = options;
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 10 * 60 * 1000;
  const cooldownMs = options.cooldownMs ?? 60 * 1000;
  const windowMs = options.windowMs ?? 10 * 60 * 1000;
  const ipLimit = options.ipLimit ?? 20;
  const emailLimit = options.emailLimit ?? 5;
  const attempts = options.attempts ?? 5;
  const deliveries = new Set();
  const configuredSecret = options.secret ?? process.env.AUTH_OTP_SECRET;
  if (configuredSecret && Buffer.byteLength(configuredSecret) < 32) throw new Error('AUTH_OTP_SECRET must contain at least 32 bytes.');
  if (process.env.NODE_ENV === 'production' && !configuredSecret) throw new Error('AUTH_OTP_SECRET is required in production.');
  const secret = configuredSecret || crypto.randomBytes(32).toString('base64url');
  const invalidOtp = () => new AuthError(400, 'invalid_or_expired_otp', 'Mã xác minh không hợp lệ hoặc đã hết hạn.');
  const keyHash = value => crypto.createHash('sha256').update(String(value)).digest('base64url');
  const codeDigest = (id, purpose, email, nonce, code) => crypto.createHmac('sha256', secret)
    .update([id, purpose, email, nonce, code].join(':')).digest('base64url');

  function assertMailer() {
    if (!mailer?.isConfigured || typeof mailer.sendOtp !== 'function') {
      throw new AuthError(503, 'mail_not_configured', 'Chưa cấu hình dịch vụ gửi mã OTP. Tài khoản hiện có vẫn đăng nhập bằng mật khẩu.');
    }
  }

  function throttleRows(purpose, email, ip) {
    return [
      {hash: keyHash('email:' + email), limit: emailLimit, cooldown: true},
      {hash: keyHash('ip:' + ip), limit: ipLimit, cooldown: false}
    ].map(item => ({...item, row: db.prepare('SELECT window_started, count, last_issued_at FROM auth_throttles WHERE key_hash = ? AND purpose = ?').get(item.hash, purpose)}));
  }

  function assertCanIssue(purpose, email, ip) {
    const current = now();
    for (const item of throttleRows(purpose, email, ip)) {
      if (!item.row) continue;
      if (item.cooldown && current - item.row.last_issued_at < cooldownMs) {
        const wait = Math.ceil((cooldownMs - (current - item.row.last_issued_at)) / 1000);
        throw new AuthError(429, 'otp_cooldown', `Vui lòng đợi ${wait} giây trước khi yêu cầu mã mới.`, {retryAfter: wait});
      }
      if (current - item.row.window_started < windowMs && item.row.count >= item.limit) {
        throw new AuthError(429, 'rate_limited', 'Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau.');
      }
    }
  }

  function recordIssue(purpose, email, ip) {
    const current = now();
    for (const item of throttleRows(purpose, email, ip)) {
      const row = item.row;
      if (!row || current - row.window_started >= windowMs) {
        db.prepare(`INSERT INTO auth_throttles (key_hash, purpose, window_started, count, last_issued_at)
          VALUES (?, ?, ?, 1, ?) ON CONFLICT(key_hash, purpose) DO UPDATE SET
          window_started=excluded.window_started, count=1, last_issued_at=excluded.last_issued_at`)
          .run(item.hash, purpose, current, current);
      } else {
        db.prepare('UPDATE auth_throttles SET count = count + 1, last_issued_at = ? WHERE key_hash = ? AND purpose = ?')
          .run(current, item.hash, purpose);
      }
    }
  }

  async function issueChallenge(input) {
    const {purpose, email, userId = null, sessionHash = null, ip, deliver = true, pending = {}, background = false} = input;
    if (!OTP_PURPOSES.has(purpose)) throw new Error('Unsupported OTP purpose');
    assertMailer();
    assertCanIssue(purpose, email, ip);
    const id = crypto.randomUUID();
    const nonce = crypto.randomBytes(16).toString('base64url');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const current = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      assertCanIssue(purpose, email, ip);
      db.prepare('DELETE FROM auth_challenges WHERE expires_at < ? OR (consumed_at IS NOT NULL AND consumed_at < ?)')
        .run(current - 24 * 60 * 60 * 1000, current - 24 * 60 * 60 * 1000);
      db.prepare('DELETE FROM auth_throttles WHERE last_issued_at < ?').run(current - 7 * 24 * 60 * 60 * 1000);
      db.prepare('UPDATE auth_challenges SET consumed_at = ? WHERE purpose = ? AND email = ? AND consumed_at IS NULL')
        .run(current, purpose, email);
      db.prepare(`INSERT INTO auth_challenges
        (id, purpose, email, user_id, session_hash, code_nonce, code_hmac, expires_at,
         attempts_remaining, resend_after, consumed_at, pending_name, pending_password_hash,
         pending_password_salt, pending_password_cost, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`)
        .run(id, purpose, email, userId, sessionHash, nonce, codeDigest(id, purpose, email, nonce, code),
          current + ttlMs, attempts, current + cooldownMs, pending.name ?? null, pending.passwordHash ?? null,
          pending.passwordSalt ?? null, pending.passwordCost ?? null, new Date(current).toISOString());
      recordIssue(purpose, email, ip);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
    const dispatch = async () => {
      if (!deliver) return;
      try { await mailer.sendOtp({to: email, code, purpose, expiresInMinutes: Math.ceil(ttlMs / 60000)}); }
      catch {
        db.prepare('UPDATE auth_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL').run(now(), id);
        throw new AuthError(503, 'mail_unavailable', 'Chưa thể gửi email xác minh. Vui lòng thử lại sau.');
      }
    };
    if (background) {
      // Public recovery/registration responses never depend on SMTP delivery or account existence.
      // The code remains private and is invalidated if delivery fails. Configuration errors still
      // fail before queueing; a 202 response means accepted, not guaranteed inbox delivery.
      const delivery = Promise.resolve().then(dispatch).catch(() => {
        options.onDeliveryFailure?.({purpose, code: 'mail_delivery_failed'});
      });
      deliveries.add(delivery);
      delivery.finally(() => deliveries.delete(delivery));
    } else {
      await dispatch();
    }
    return {challengeId: id, expiresIn: Math.floor(ttlMs / 1000), resendAfter: Math.floor(cooldownMs / 1000)};
  }

  function consumeChallenge(input) {
    const {challengeId, code, purpose, boundUserId, boundSessionHash, action} = input;
    if (typeof challengeId !== 'string' || challengeId.length > 100 || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalidOtp();
    const current = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT * FROM auth_challenges WHERE id = ?').get(challengeId);
      const invalid = !row || row.purpose !== purpose || row.consumed_at !== null || row.expires_at <= current ||
        row.attempts_remaining <= 0 || (boundUserId !== undefined && row.user_id !== boundUserId) ||
        (boundSessionHash !== undefined && row.session_hash !== boundSessionHash);
      if (invalid) throw invalidOtp();
      const actual = Buffer.from(codeDigest(row.id, row.purpose, row.email, row.code_nonce, code), 'base64url');
      const expected = Buffer.from(row.code_hmac, 'base64url');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        db.prepare(`UPDATE auth_challenges SET attempts_remaining = attempts_remaining - 1,
          consumed_at = CASE WHEN attempts_remaining <= 1 THEN ? ELSE consumed_at END WHERE id = ?`).run(current, row.id);
        db.exec('COMMIT');
        throw invalidOtp();
      }
      const result = action(row);
      if (result && typeof result.then === 'function') throw new Error('OTP consume action must be synchronous.');
      const consumed = db.prepare('UPDATE auth_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL').run(current, row.id);
      if (consumed.changes !== 1) throw invalidOtp();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }

  return {issueChallenge, consumeChallenge, drain: () => Promise.allSettled([...deliveries])};
}

module.exports = {
  AuthError, NEW_PASSWORD_MIN, PASSWORD_MAX, PASSWORD_COST, LEGACY_PASSWORD_COST,
  normalizeEmail, validateNewPassword, validateLoginPassword, validateName,
  validateRegistration, validateLogin, validateProfile, hashPassword, verifyPassword,
  migrateAuthSchema, createAuthService
};

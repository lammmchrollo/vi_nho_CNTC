'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {createApp} = require('../server');
const {createWalletSnapshot} = require('../scripts/wallet-backup.cjs');

test('sao lưu cả WAL, phục hồi chữ ký MB và loại phiên xác thực khỏi bản sao', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vi-nho-backup-test-'));
  const source = path.join(dir, 'original.sqlite');
  const backup = path.join(dir, 'backup.sqlite');
  const restored = path.join(dir, 'restored.sqlite');
  const db = createApp({dbPath: source, cassoEnv: {}, mailer: {isConfigured: false},
    otpSecret: 'isolated-backup-test-secret-at-least-32-bytes'}).database;
  let copy;
  try {
    db.exec('PRAGMA wal_autocheckpoint = 0;');
    db.exec(`
      INSERT INTO users(id, name, email, password_hash, password_salt, created_at)
        VALUES ('owner', 'Ví thử', 'backup@example.test', 'fake-hash', 'fake-salt', '2026-11-25');
      INSERT INTO wallet_meta VALUES ('owner', 4, 0);
      INSERT INTO transactions(user_id, id, type, category, amount, date, note, source)
        VALUES ('owner', 'bank-present', 'in', 'Khác', 50000, '2026-11-25', 'Mẫu', 'mb');
      INSERT INTO bank_imports VALUES ('owner', 'bank-present'), ('owner', 'bank-deleted');
      INSERT INTO bank_monitor(user_id, account_id, attempted_at, checked_at, candidate_ids)
        VALUES ('owner', 'example', 5000, 5000, '["bank-present", "bank-deleted"]');
      INSERT INTO sessions VALUES ('session', 'owner', 99999, '2026-11-25');
      INSERT INTO auth_throttles VALUES ('key', 'register', 100, 1, 100);
      INSERT INTO auth_challenges(id, purpose, email, user_id, code_nonce, code_hmac,
        expires_at, attempts_remaining, resend_after, created_at)
        VALUES ('pending', 'register', 'backup@example.test', 'owner', 'nonce', 'hmac', 300, 5, 60, '2026-11-25');
    `);
    assert.ok(fs.statSync(source + '-wal').size > 0);
    const totals = {users: 1, transactions: 1, bankImports: 2, bankMonitor: 1};
    assert.deepEqual(createWalletSnapshot(source, backup), {file: backup, ...totals});
    assert.deepEqual(createWalletSnapshot(backup, restored), {file: restored, ...totals});

    copy = new DatabaseSync(restored, {readOnly: true});
    for (const table of ['users', 'wallet_meta', 'transactions', 'bank_imports', 'bank_monitor']) {
      const select = `SELECT * FROM "${table}" ORDER BY rowid`;
      assert.deepEqual(copy.prepare(select).all(), db.prepare(select).all(), table);
    }
    for (const table of ['sessions', 'auth_challenges', 'auth_throttles']) {
      const count = `SELECT COUNT(*) AS total FROM "${table}"`;
      assert.equal(copy.prepare(count).get().total, 0, table);
      assert.equal(db.prepare(count).get().total, 1, table);
    }
    assert.throws(() => createWalletSnapshot(backup, source), /đích đang được sử dụng/);
    db.exec("INSERT INTO users(id,name,email,password_hash,password_salt,created_at) VALUES ('other','Other','other@example.test','fake','fake','2026-11-25'); INSERT INTO wallet_meta VALUES ('other',1,0);");
    const target = path.join(dir,'owner.sqlite');
    assert.throws(() => createWalletSnapshot(source,target,''),/chủ sổ/);
    assert.deepEqual(createWalletSnapshot(source,target,'owner'),{file:target,...totals});
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n,2);
    assert.equal(db.prepare('SELECT revision FROM wallet_meta').get().revision, 4);
  } finally {
    copy?.close();
    db.close();
    for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
    fs.rmdirSync(dir);
  }
});

test('từ chối tệp ngoài Ví Nhỏ và đích đang có journal SQLite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vi-nho-backup-invalid-'));
  const source = path.join(dir, 'other.sqlite');
  const output = path.join(dir, 'new.sqlite');
  const db = new DatabaseSync(source);
  db.exec('CREATE TABLE unrelated(id TEXT);');
  db.close();
  try {
    assert.throws(() => createWalletSnapshot(source, output), /không phải cơ sở dữ liệu Ví Nhỏ/);
    assert.equal(fs.existsSync(output), false);
    fs.writeFileSync(output + '-wal', 'existing journal');
    assert.throws(() => createWalletSnapshot(source, output), /đích đang được sử dụng/);
    assert.equal(fs.readFileSync(output + '-wal', 'utf8'), 'existing journal');
  } finally {
    for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
    fs.rmdirSync(dir);
  }
});

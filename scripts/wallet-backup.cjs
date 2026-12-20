'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');

const dataDirectory = path.join(__dirname, '..', 'data');
const sidecars = ['-wal', '-shm', '-journal'];
const temporaryAuthTables = ['sessions', 'auth_challenges', 'auth_throttles'];

function walletTables(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
  if (['users', 'wallet_meta', 'transactions'].some(table => !tables.has(table))) {
    throw new Error('Tệp nguồn không phải cơ sở dữ liệu Ví Nhỏ.');
  }
  return tables;
}

function prepareSnapshot(file,ownerId) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; BEGIN IMMEDIATE;');
    const tables = walletTables(db);
    for (const table of temporaryAuthTables) {
      if (tables.has(table)) db.exec(`DELETE FROM "${table}"`);
    }
    if (ownerId !== undefined) {
      if (!ownerId || !db.prepare('SELECT 1 FROM users WHERE id=? AND is_demo=0').get(ownerId)) {
        throw new Error('Không xác định được chủ sổ cá nhân.');
      }
      db.prepare('DELETE FROM users WHERE id<>?').run(ownerId);
      for (const table of ['wallet_meta','transactions','finance_books','bank_imports','bank_monitor','budgets','goals','recurring','audit']) {
        if (tables.has(table) && db.prepare('SELECT 1 FROM "' + table + '" WHERE user_id<>?').get(ownerId)) {
          throw new Error('Bản sao còn chứa dữ liệu tài khoản khác.');
        }
      }
    }
    db.exec('COMMIT');
    if (ownerId !== undefined) db.exec('VACUUM');
    const checks = db.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok' ||
        db.prepare('SELECT 1 FROM pragma_foreign_key_check LIMIT 1').get()) {
      throw new Error('Bản sao không vượt qua kiểm tra toàn vẹn SQLite.');
    }
    const count = table => tables.has(table) ? db.prepare(`SELECT COUNT(*) AS total FROM "${table}"`).get().total : 0;
    return {users: count('users'), transactions: count('transactions'),
      bankImports: count('bank_imports'), bankMonitor: count('bank_monitor')};
  } finally {
    db.close();
  }
}

function createWalletSnapshot(source, destination, ownerId) {
  const input = path.resolve(source);
  const output = path.resolve(destination);
  if (!fs.statSync(input, {throwIfNoEntry: false})?.isFile()) {
    throw new Error('Không tìm thấy tệp SQLite nguồn.');
  }
  if (['', ...sidecars].some(suffix => fs.lstatSync(output + suffix, {throwIfNoEntry: false}))) {
    throw new Error('Đường dẫn đích đang được sử dụng. Hãy chọn một tên mới.');
  }

  fs.mkdirSync(path.dirname(output), {recursive: true, mode: 0o700});
  const staging = fs.mkdtempSync(path.join(path.dirname(output), '.vinho-snapshot-'));
  const file = path.join(staging, 'wallet.sqlite');
  try {
    const db = new DatabaseSync(input, {readOnly: true});
    try {
      db.exec('PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 5000;');
      walletTables(db);
      db.prepare('VACUUM INTO ?').run(file);
    } finally {
      db.close();
    }

    const summary = prepareSnapshot(file,ownerId);
    fs.chmodSync(file, 0o600);
    const descriptor = fs.openSync(file, 'r+');
    try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    // Publish the verified file in one filesystem operation and reject an existing destination.
    fs.linkSync(file, output);
    return {file: output, ...summary};
  } finally {
    for (const suffix of ['', ...sidecars]) fs.rmSync(file + suffix, {force: true});
    fs.rmdirSync(staging);
  }
}

function newSnapshotPath(folder) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return path.join(dataDirectory, folder, `vinho-${timestamp}-${randomUUID().slice(0, 8)}.sqlite`);
}

function main([mode, first, second, ...rest]) {
  if (mode === 'owner' && !first && !second && !rest.length) {
    return createWalletSnapshot(process.env.VN_DB_PATH || path.join(dataDirectory,'vinho.sqlite'),
      newSnapshotPath('private'),process.env.CASSO_OWNER_ID?.trim() || '');
  }
  if (mode === 'backup' && !second && !rest.length) {
    const source = process.env.VN_DB_PATH ?? path.join(dataDirectory, 'vinho.sqlite');
    if (!source || source === ':memory:') throw new Error('Sao lưu cần cơ sở dữ liệu SQLite trên đĩa.');
    return createWalletSnapshot(source, first || newSnapshotPath('backups'));
  }
  if (mode === 'restore' && first && !rest.length) {
    return createWalletSnapshot(first, second || newSnapshotPath('restores'));
  }
  throw new Error('Dùng npm.cmd run db:backup hoặc npm.cmd run db:restore -- <tệp-sao-lưu> [tệp-đích-mới].');
}

module.exports = {createWalletSnapshot};

if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

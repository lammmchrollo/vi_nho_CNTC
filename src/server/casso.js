'use strict';

const HOST = 'https://openapi.casso.vn';
const API = '/flow/v3';
const MB_BIN = '970422';
const PAGE_SIZE = 100;
const PAGE_LIMIT = 2;
const DAY_MS = 86_400_000;

class CassoError extends Error {}

function numericId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  return /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : null;
}

function vietnamDate(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function httpError(status, stage) {
  const hints = {
    401: 'Kiểm tra App ID, App Secret và trạng thái App trên Casso Open Platform.',
    402: 'Kiểm tra gói Casso Flow và quyền truy cập đang hiệu lực.',
    403: 'Kiểm tra scope đọc và tổ chức của App có gắn đúng một không gian Casso Flow.',
    404: 'Kiểm tra tài khoản đã liên kết trong Casso Flow.',
    429: 'Đã chạm hạn mức API. Chờ ít nhất một phút trước khi kiểm tra lại.'
  };
  return new CassoError(`${stage}: HTTP ${status}. ${hints[status] || 'Casso chưa trả kết quả thành công.'}`);
}

async function requestJson(fetcher, endpoint, stage, options = {}) {
  let response;
  try {
    response = await fetcher(new URL(endpoint, HOST), {
      ...options, redirect: 'error', signal: AbortSignal.timeout(12_000)
    });
  } catch {
    throw new CassoError(`${stage}: không kết nối được Casso qua HTTPS hoặc yêu cầu đã hết thời gian.`);
  }
  if (!response.ok) throw httpError(response.status, stage);
  try {
    return await response.json();
  } catch {
    throw new CassoError(`${stage}: phản hồi không phải JSON hợp lệ.`);
  }
}

function providerData(payload, stage) {
  if (payload?.error === 0) return payload.data;
  const code = Number.isSafeInteger(payload?.error) ? payload.error : null;
  const hint = {
    6: 'Kiểm tra tổ chức còn liên kết với không gian Casso Flow.',
    12: 'Kiểm tra quyền đọc và trạng thái liên kết của tài khoản.',
    91: 'Casso từ chối khoảng ngày được yêu cầu.'
  }[code];
  throw new CassoError(`${stage}: ${code === null ? 'phản hồi sai cấu trúc.' : `mã lỗi Casso ${code}.`}${hint ? ' ' + hint : ''}`);
}

function eligibleAccounts(rows) {
  if (!Array.isArray(rows)) throw new CassoError('Đọc tài khoản: phản hồi thiếu danh sách tài khoản.');
  const accounts = new Map();
  for (const row of rows) {
    if (String(row?.BIN) !== MB_BIN || row.serviceType !== 'personal' || row.currency !== 'VND') continue;
    const id = numericId(row.id);
    if (!id) throw new CassoError('Đọc tài khoản: tài khoản MB có mã Casso không hợp lệ.');
    const maskedNumber = typeof row.accountNumber === 'string' && /^\d{6,30}$/.test(row.accountNumber)
      ? `••••${row.accountNumber.slice(-4)}` : 'Đã ẩn';
    accounts.set(id, {cassoId: id, account: maskedNumber});
  }
  return [...accounts.values()];
}

async function readCasso({env = process.env, days = 7, accountId, listOnly = false, now = new Date(), fetcher = fetch} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw new CassoError('Số ngày kiểm tra phải là số nguyên từ 1 đến 90.');
  }
  if (accountId !== undefined && !numericId(accountId)) throw new CassoError('Mã tài khoản Casso phải là mã số hợp lệ.');
  const appId = env.CASSO_APP_ID?.trim();
  const appSecret = env.CASSO_APP_SECRET?.trim();
  if (!appId || !appSecret) {
    throw new CassoError('Chưa có CASSO_APP_ID và CASSO_APP_SECRET. Xem mục kiểm tra kết nối MB trong README.md.');
  }

  const credentials = await requestJson(fetcher, '/oauth/token', 'Cấp token V3', {
    method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'},
    body: JSON.stringify({app_id: appId, app_secret: appSecret})
  });
  const token = credentials?.access_token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new CassoError('Cấp token V3: phản hồi thiếu JWT hợp lệ.');
  }
  const read = {method: 'GET', headers: {Authorization: `Bearer ${token}`, Accept: 'application/json'}};
  const rawAccounts = await requestJson(fetcher, `${API}/accounts`, 'Đọc tài khoản', read);
  const accounts = eligibleAccounts(providerData(rawAccounts, 'Đọc tài khoản'));
  const report = {provider: 'Casso Flow V3', bank: 'MB cá nhân VND', accounts};
  if (accountId !== undefined && !accounts.some(account => account.cassoId === String(accountId))) {
    throw new CassoError('Không tìm thấy mã Casso này trong các tài khoản MB cá nhân VND được cấp quyền.');
  }
  if (accounts.length === 0) return {...report, status: 'no_mb_account'};
  if (listOnly) return {...report, status: 'accounts_only'};
  if (accounts.length > 1 && accountId === undefined) return {...report, status: 'choose_account'};
  const selected = accounts.find(account => account.cassoId === String(accountId)) ?? accounts[0];

  const toDate = vietnamDate(now);
  const fromDate = vietnamDate(new Date(now.getTime() - (days - 1) * DAY_MS));
  const seen = new Set();
  const records = [];
  let moneyIn = 0;
  let moneyOut = 0;
  let invalid = 0;
  let duplicate = 0;
  let outsideRange = 0;
  let oldest = null;
  let newest = null;
  let pagesRead = 0;
  let totalRecords = null;
  let changedTotal = false;
  let hasMore = false;

  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const query = new URLSearchParams({fromDate, toDate, sort: 'DESC', page: String(page), pageSize: String(PAGE_SIZE)});
    const stage = 'Đọc giao dịch MB';
    const payload = await requestJson(fetcher, `${API}/accounts/${selected.cassoId}/transactions?${query}`, stage, read);
    const data = providerData(payload, stage);
    if (!Array.isArray(data?.records) || data.records.length > PAGE_SIZE || data.page !== page ||
        !Number.isSafeInteger(data.totalPages) || data.totalPages < 0 ||
        !Number.isSafeInteger(data.totalRecords) || data.totalRecords < 0) {
      throw new CassoError('Đọc giao dịch MB: phản hồi phân trang không đúng định dạng V3.');
    }
    pagesRead++;
    if (totalRecords !== null && totalRecords !== data.totalRecords) changedTotal = true;
    totalRecords = data.totalRecords;
    hasMore = page < data.totalPages;
    for (const row of data.records) {
      const id = numericId(row?.privateId);
      const date = row?.transactionDate;
      const amount = row?.amount;
      if (!id || !isCalendarDate(date) || !Number.isSafeInteger(amount) || amount === 0) {
        invalid++;
        continue;
      }
      if (seen.has(id)) {
        duplicate++;
        continue;
      }
      seen.add(id);
      if (date < fromDate || date > toDate) {
        outsideRange++;
        continue;
      }
      const description = typeof row.description === 'string' ? row.description.trim().slice(0, 100) : '';
      records.push({id, date, amount, description});
      if (amount > 0) moneyIn++; else moneyOut++;
      if (oldest === null || date < oldest) oldest = date;
      if (newest === null || date > newest) newest = date;
    }
    if (!hasMore) break;
  }

  return {
    ...report, status: 'transactions_read', selected, records,
    sample: {
      fromDate, toDate, oldest, newest, pagesRead, totalRecords, moneyIn, moneyOut,
      invalid, duplicate, outsideRange, bothDirectionsObserved: moneyIn > 0 && moneyOut > 0,
      completeForProviderResponse: !hasMore && !changedTotal && !invalid && !duplicate && !outsideRange &&
        moneyIn + moneyOut === totalRecords
    }
  };
}

module.exports = {CassoError, readCasso, numericId};

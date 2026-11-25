'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {runProbe} = require('../scripts/check-casso.cjs');

const app = {CASSO_APP_ID: 'synthetic-id', CASSO_APP_SECRET: 'synthetic-secret'};
const now = new Date('2026-11-24T18:00:00Z');
const mb = {id: 21, BIN: 970422, currency: 'VND', serviceType: 'personal',
  accountNumber: '111122223333', accountName: 'Synthetic account holder'};
const acb = {...mb, id: 31, BIN: 970416};
const expense = {privateId: 7, transactionDate: '2026-11-25', amount: -1_500,
  description: 'Synthetic financial note', reference: 'private-reference'};
const income = {...expense, privateId: 8, amount: 2_500, transactionDate: '2026-11-19'};

function api({accounts = [mb, acb], pages = [], calls = []} = {}) {
  return async (url, options) => {
    assert.equal(url.origin, 'https://openapi.casso.vn');
    assert.equal(options.redirect, 'error');
    calls.push(`${options.method} ${url.pathname}`);
    if (url.pathname === '/oauth/token') {
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), {app_id: app.CASSO_APP_ID, app_secret: app.CASSO_APP_SECRET});
      return Response.json({access_token: 'synthetic.demo.jwt'});
    }
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer synthetic.demo.jwt');
    if (url.pathname === '/flow/v3/accounts') return Response.json({error: 0, data: accounts});
    assert.equal(url.pathname, '/flow/v3/accounts/21/transactions');
    assert.equal(url.searchParams.get('fromDate'), '2026-11-19');
    assert.equal(url.searchParams.get('toDate'), '2026-11-25');
    const page = Number(url.searchParams.get('page'));
    return Response.json({error: 0, data: {...pages[page - 1], page}});
  };
}

test('Casso V3 kiểm tra riêng tài khoản MB và tổng hợp hai chiều qua các trang', async () => {
  const calls = [];
  const result = await runProbe({env: app, now, fetcher: api({calls, pages: [
    {totalPages: 2, totalRecords: 2, records: [expense]},
    {totalPages: 2, totalRecords: 2, records: [income]}
  ]})});
  assert.deepEqual(calls, ['POST /oauth/token', 'GET /flow/v3/accounts',
    'GET /flow/v3/accounts/21/transactions', 'GET /flow/v3/accounts/21/transactions']);
  assert.deepEqual(result.accounts, [{cassoId: '21', account: '••••3333'}]);
  assert.deepEqual(result.sample, {fromDate: '2026-11-19', toDate: '2026-11-25',
    oldest: '2026-11-19', newest: '2026-11-25', pagesRead: 2, totalRecords: 2,
    moneyIn: 1, moneyOut: 1, invalid: 0, duplicate: 0, outsideRange: 0,
    bothDirectionsObserved: true, completeForProviderResponse: true});
  assert.doesNotMatch(JSON.stringify(result), /synthetic|111122223333|private-reference|1500|2500/i);
});

test('nhiều tài khoản MB yêu cầu chọn mã Casso; không truy vấn tài khoản khác', async () => {
  const calls = [];
  const fetcher = api({accounts: [mb, {...mb, id: 22}, acb], calls});
  assert.equal((await runProbe({env: app, now, fetcher})).status, 'choose_account');
  await assert.rejects(runProbe({env: app, now, accountId: '31', fetcher}), /Không tìm thấy mã Casso/);
  assert.ok(calls.every(call => !call.endsWith('/transactions')));
});

test('không coi mẫu giới hạn hoặc chứa giao dịch trùng/sai là đã đối chiếu đầy đủ', async () => {
  const result = await runProbe({env: app, now, accountId: '21', fetcher: api({pages: [
    {totalPages: 3, totalRecords: 5, records: [expense, {...income, amount: '999'}]},
    {totalPages: 3, totalRecords: 5, records: [expense, {...income, transactionDate: '2026-11-18'}]}
  ]})});
  assert.equal(result.sample.pagesRead, 2);
  assert.equal(result.sample.moneyOut, 1);
  assert.equal(result.sample.duplicate, 1);
  assert.equal(result.sample.invalid, 1);
  assert.equal(result.sample.outsideRange, 1);
  assert.equal(result.sample.completeForProviderResponse, false);
  assert.equal(result.sample.bothDirectionsObserved, false);
});

test('mẫu rỗng phân biệt với lỗi API và không xác nhận được hai chiều', async () => {
  const result = await runProbe({env: app, now, fetcher: api({pages: [
    {totalPages: 0, totalRecords: 0, records: []}
  ]})});
  assert.equal(result.status, 'transactions_read');
  assert.equal(result.sample.oldest, null);
  assert.equal(result.sample.bothDirectionsObserved, false);
  assert.equal(result.sample.completeForProviderResponse, true);
});

test('thiếu cấu hình không gọi mạng và lỗi Casso không trả nội dung nhạy cảm', async () => {
  await assert.rejects(runProbe({env: {}, fetcher: () => assert.fail('unexpected request')}), /Chưa có CASSO_APP_ID/);
  for (const status of [401, 402, 403, 429]) {
    await assert.rejects(runProbe({env: app, fetcher: async () => Response.json({message: app.CASSO_APP_SECRET}, {status})}),
      error => error.message.includes(`HTTP ${status}`) && !error.message.includes(app.CASSO_APP_SECRET));
  }
  await assert.rejects(runProbe({env: app, fetcher: async url => url.pathname === '/oauth/token'
    ? Response.json({access_token: 'synthetic.demo.jwt'})
    : Response.json({error: 6, message: app.CASSO_APP_SECRET})}),
  error => error.message.includes('mã lỗi Casso 6') && !error.message.includes(app.CASSO_APP_SECRET));
});

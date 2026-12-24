'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const {createApp} = require('../server');
const Wallet = require('../src/shared/model');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

function cookieFrom(response) {
  return response.headers.get('set-cookie')?.split(';', 1)[0] ?? '';
}

async function request(base, pathname, options = {}) {
  const headers = {...options.headers};
  if (options.cookie) headers.Cookie = options.cookie;
  let body;
  if ('json' in options) {
    headers['Content-Type'] ??= 'application/json';
    body = JSON.stringify(options.json);
  } else if ('raw' in options) {
    body = options.raw;
  }
  const response = await fetch(base + pathname, {method: options.method ?? 'GET', headers, body, redirect: 'manual'});
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return {response, data, cookie: cookieFrom(response)};
}

function rawRequest(base, pathname, headers) {
  const target = new URL(pathname, base);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'GET',
      headers
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode,
        data: JSON.parse(Buffer.concat(chunks).toString('utf8'))
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('MB chỉ mở cho chủ sổ và ghi giao dịch đã xác nhận đúng một lần', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'vi-nho-bank-'));
  const dbPath = path.join(directory, 'test.sqlite');
  const messages = [];
  let clock = Date.parse('2026-11-25T12:00:00Z');
  const config = {dbPath, now: () => clock, authResponseFloorMs: 0, authRateLimit: 100,
    mailer: {isConfigured: true, async sendOtp(message) { messages.push(message); }},
    otpSecret: 'bank-test-secret-at-least-32-characters', cassoEnv: {}};
  let server = createApp(config);
  let base = await listen(server);
  t.after(async () => {
    if (server.listening) await close(server);
    rmSync(directory, {recursive: true, force: true});
  });
  const account = {name: 'Chủ sổ', email: 'owner@example.test', password: 'bank owner test password'};
  const owner = await registeredAccount(base, account, messages);
  const visitor = await registeredAccount(base, {...account, email: 'visitor@example.test'}, messages);
  await close(server);

  const payload = data => Response.json({error: 0, data});
  let providerCalls = 0;
  let providerOffline = false;
  const cassoFetch = async (url, options) => {
    providerCalls++;
    if (providerOffline) return Response.json({}, {status: 503});
    if (url.pathname === '/oauth/token') return Response.json({access_token: 'mock.casso.jwt'});
    assert.equal(options.method, 'GET');
    if (url.pathname === '/flow/v3/accounts') return payload([
      {id: 11, BIN: 970422, serviceType: 'personal', currency: 'VND', accountNumber: '123456789012'},
      {id: 12, BIN: 970422, serviceType: 'personal', currency: 'VND', accountNumber: '987654321123'}
    ]);
    assert.equal(url.pathname, '/flow/v3/accounts/11/transactions');
    return payload({page: 1, totalPages: 1, totalRecords: 2, records: [
      {privateId: 1, amount: -25000, transactionDate: '2026-11-25', description: 'Thanh toán mẫu'},
      {privateId: 2, amount: 55000, transactionDate: '2026-11-24', description: 'Tiền vào mẫu'}
    ]});
  };
  const cassoEnv = {
    CASSO_APP_ID: 'synthetic-id', CASSO_APP_SECRET: 'synthetic-secret',
    CASSO_ACCOUNT_ID: '11', CASSO_OWNER_ID: owner.data.user.id
  };
  server = createApp({...config, cassoFetch, cassoEnv});
  base = await listen(server);
  const preview = cookie => request(base, '/api/bank/preview', {method: 'POST', cookie, json: {days: 30}});
  const status = (cookie, refresh = false) => request(base, '/api/bank/status', {method: 'POST', cookie, json: {refresh}});
  const importRows = (cookie, json) => request(base, '/api/bank/import', {method: 'POST', cookie, json});
  assert.equal((await preview()).response.status, 401);
  assert.equal((await preview(visitor.cookie)).response.status, 403);
  assert.equal((await status()).response.status, 401);
  assert.equal((await status(visitor.cookie)).response.status, 403);
  const demo = await request(base, '/api/demo', {method: 'POST', json: {}});
  assert.equal((await preview(demo.cookie)).response.status, 403);
  assert.equal((await status(demo.cookie)).response.status, 403);
  assert.equal(providerCalls, 0);
  assert.equal((await request(base, '/api/session', {cookie: owner.cookie})).data.user.bankEnabled, true);

  const manual = await request(base, '/api/transactions', {method: 'POST', cookie: owner.cookie, json: {
    revision: owner.data.revision, transaction: {
      id: 'similar-manual', type: 'out', amount: 25000, date: '2026-11-25', category: 'Khác', note: ''
    }
  }});
  assert.equal(manual.response.status, 201);
  await t.test('mã nhóm dùng một lần và tách biệt hoàn toàn với chủ sổ', async () => {
    const invite = (cookie,password=account.password) => request(base,'/api/team/invite',{method:'POST',cookie,json:{password}});
    const join = code => request(base,'/api/team/join',{method:'POST',json:{code}});
    assert.equal((await invite(visitor.cookie)).response.status,403);
    assert.equal((await invite(owner.cookie,'wrong')).response.status,403);
    const issued = await invite(owner.cookie);
    assert.equal(issued.response.status,201);
    const copy = await join(issued.data.code);
    assert.equal(copy.response.status,201);
    assert.equal(copy.data.user.isDemo,true);
    assert.notEqual(copy.data.user.email,account.email);
    assert.equal(copy.data.state.transactions[0].id,'similar-manual');
    assert.equal((await join(issued.data.code)).response.status,403);
    assert.equal((await preview(copy.cookie)).response.status,403);
    assert.equal((await invite(copy.cookie)).response.status,403);
    copy.data.state.transactions = [];
    const saved = await request(base,'/api/state',{method:'PUT',cookie:copy.cookie,
      json:{state:copy.data.state,revision:copy.data.revision}});
    assert.equal(saved.response.status,200);
    assert.equal((await request(base,'/api/state',{cookie:owner.cookie})).data.state.transactions.length,1);
    const expired = await invite(owner.cookie);
    const before = clock;
    clock += 600001;
    assert.equal((await join(expired.data.code)).response.status,403);
    clock = before;
  });
  const first = await preview(owner.cookie);
  assert.equal(first.response.status, 200);
  assert.equal(first.data.account, '••••9012');
  assert.deepEqual(first.data.rows.map(row => [row.type, row.amount, row.similar]), [['out', 25000, true], ['in', 55000, false]]);
  assert.doesNotMatch(JSON.stringify(first.data), /123456789012|987654321123|synthetic-secret|mock.casso.jwt/);
  const lastCheck = await status(owner.cookie);
  assert.equal(lastCheck.response.status, 200);
  assert.deepEqual(lastCheck.data, {days: 30, pending: 2, checkedAt: new Date(clock).toISOString(),
    partial: false, error: null, checking: false, background: false});
  assert.doesNotMatch(JSON.stringify(lastCheck.data), /Thanh toán mẫu|25000|9012/);
  assert.equal((await status(owner.cookie, true)).data.checkedAt, lastCheck.data.checkedAt);
  const body = {revision: manual.data.revision, previewId: first.data.previewId, ids: [first.data.rows[1].id]};
  const secondLogin = await request(base, '/api/login', {method: 'POST', json: account});
  assert.equal((await importRows(secondLogin.cookie, body)).data.error.code, 'bank_preview_expired');
  assert.equal((await importRows(owner.cookie, {...body, ids: ['casso-' + 'a'.repeat(64)]})).response.status, 400);
  assert.equal((await request(base, '/api/state', {cookie: owner.cookie})).data.state.transactions.length, 1);

  const badCategory = await importRows(owner.cookie, {...body,categories:{[body.ids[0]]:'Ăn uống'}});
  assert.equal(badCategory.response.status,400);
  body.categories = {[body.ids[0]]:'Lương'};
  const [a, b] = await Promise.all([importRows(owner.cookie, body), importRows(owner.cookie, body)]);
  assert.ok([a, b].every(result => result.response.status === 200));
  assert.deepEqual([a.data.imported, b.data.imported].sort(), [0, 1]);
  assert.equal(providerCalls, 3);
  assert.equal((await status(owner.cookie)).data.pending, 1);
  assert.equal(providerCalls, 3);
  const imported = a.data.state.transactions.find(row => row.source === 'mb');
  assert.deepEqual(imported, {id: body.ids[0], source: 'mb', note: 'Tiền vào mẫu', type: 'in',
    amount: 55000, date: '2026-11-24', category: 'Lương'});
  const deleted = await request(base, '/api/transactions', {method: 'DELETE', cookie: owner.cookie,
    json: {id: imported.id, revision: a.data.revision}});
  assert.equal(deleted.response.status, 200);
  const second = await preview(owner.cookie);
  assert.equal(second.data.recorded, 1);
  assert.deepEqual(second.data.rows.map(row => row.type), ['out']);
  clock += 5 * 60 * 1000;
  const expired = await importRows(owner.cookie, {previewId: second.data.previewId, ids: [second.data.rows[0].id], revision: deleted.data.revision});
  assert.equal(expired.data.error.code, 'bank_preview_expired');
  providerOffline = true;
  const offline = await status(owner.cookie);
  assert.match(offline.data.error, /HTTP 503/);
  assert.equal(offline.data.pending, 1);
  assert.equal(offline.data.checkedAt, lastCheck.data.checkedAt);
  assert.equal(providerCalls, 7);
  assert.equal((await status(owner.cookie, true)).data.error, offline.data.error);
  assert.equal(providerCalls, 7);
  providerOffline = false;
  clock += 60 * 1000;
  const recovered = await status(owner.cookie, true);
  assert.equal(recovered.data.error, null);
  assert.equal(recovered.data.pending, 1);
  assert.equal(recovered.data.checkedAt, new Date(clock).toISOString());
  assert.equal(providerCalls, 10);
  const audit = await request(base, '/api/audit', {cookie: owner.cookie});
  assert.equal(audit.data.events.filter(row => row.action === 'bank_import').length, 1);

  await close(server);
  clock += 5 * 60 * 1000;
  const backgroundEnv = {...cassoEnv, CASSO_BACKGROUND: '1'};
  t.mock.timers.enable({apis: ['setInterval']});
  server = createApp({...config, cassoFetch, cassoEnv: backgroundEnv});
  base = await listen(server);
  const readRun = server.database.prepare('SELECT attempted_at, checked_at, candidate_ids, error FROM bank_monitor WHERE user_id = ?');
  async function waitForRun() {
    for (let retry = 0; retry < 100; retry++) {
      const checkpoint = readRun.get(cassoEnv.CASSO_OWNER_ID);
      if (checkpoint?.attempted_at === clock) return checkpoint;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('background check did not finish');
  }
  const checkpoint = await waitForRun();
  assert.equal(checkpoint.checked_at, clock);
  assert.deepEqual(JSON.parse(checkpoint.candidate_ids), first.data.rows.map(row => row.id));
  assert.equal(providerCalls, 13);

  providerOffline = true;
  clock += 5 * 60 * 1000;
  t.mock.timers.tick(60 * 1000);
  const interrupted = await waitForRun();
  assert.equal(interrupted.checked_at, checkpoint.checked_at);
  assert.match(interrupted.error, /HTTP 503/);
  assert.equal(providerCalls, 14);

  providerOffline = false;
  clock += 5 * 60 * 1000;
  t.mock.timers.tick(60 * 1000);
  const resumed = await waitForRun();
  assert.equal(resumed.checked_at, clock);
  assert.equal(resumed.error, null);
  assert.equal(providerCalls, 17);
  assert.equal((await request(base, '/api/state', {cookie: owner.cookie})).data.revision, deleted.data.revision);

  await close(server);
  t.mock.timers.reset();
  server = createApp({...config, cassoFetch, cassoEnv: backgroundEnv});
  base = await listen(server);
  const afterRestart = await status(owner.cookie);
  assert.equal(afterRestart.data.background, true);
  assert.equal(afterRestart.data.pending, 1);
  assert.equal(afterRestart.data.checkedAt, new Date(clock).toISOString());
  assert.equal(providerCalls, 17);
});

async function registeredAccount(base, account, messages) {
  const requested = await request(base, '/api/register', {method:'POST',json:account});
  assert.equal(requested.response.status,202);
  const code = messages.filter(message => message.to === account.email).at(-1)?.code;
  assert.match(code || '', /^\d{6}$/);
  return request(base,'/api/register/verify',{method:'POST',json:{challengeId:requested.data.challengeId,code}});
}

test('trợ lý đọc đúng sổ và chỉ gửi câu hỏi đã che dữ liệu khi bật AI', async t => {
  const messages = [];
  const providerRequests = [];
  const server = createApp({dbPath: ':memory:', cassoEnv: {}, authRateLimit: 100, authResponseFloorMs: 0,
    otpSecret: 'assistant-test-secret-at-least-32-characters',
    mailer: {isConfigured: true, async sendOtp(message) { messages.push(message); }},
    assistantEnv: {GEMINI_API_KEY: 'synthetic-test-key'},
    assistantFetch: async (url, options) => {
      const body = JSON.parse(options.body);
      const input = body.contents[0].parts[0].text;
      providerRequests.push({url, body, input, headers: options.headers});
      const selection = input.includes('tăng thêm') ? {topic:'action:save', category:'none'}
        : input === 'Tôi đã để dành cho những việc gì?'
          ? {topic: 'goals', category: 'none'} : {topic: 'budget', category: 'Ăn uống'};
      return Response.json({candidates: [{finishReason: 'STOP',
        content: {parts: [{text: JSON.stringify(selection)}]}}]});
    }});
  const base = await listen(server);
  t.after(() => close(server));
  const month = '2026-11';
  const ask = (cookie, fields = {}, headers) => request(base, '/api/assistant/ask', {
    method: 'POST', cookie, headers, json: {month, question: 'Tháng này thu chi ra sao?', ...fields}
  });
  assert.equal((await ask('')).response.status, 401);
  const account = {name: 'Chủ sổ', email: 'assistant-owner@example.test', password: 'assistant test password'};
  const owner = await registeredAccount(base, account, messages);
  const other = await registeredAccount(base, {...account, email: 'assistant-other@example.test'}, messages);
  assert.equal(owner.response.status, 201);
  assert.equal(other.response.status, 201);
  assert.equal(owner.data.user.assistantAiEnabled, true);

  const state = owner.data.state;
  state.transactions.push(
    {id: 'manual-income', date: month + '-01', type: 'in', category: 'Lương', amount: 500000, note: 'Ghi chú sổ riêng'},
    {id: 'casso-' + 'a'.repeat(64), date: month + '-30', type: 'out', category: 'Ăn uống', amount: 125000,
      note: 'Ghi chú ngân hàng riêng', source: 'mb'},
    {id: 'next-month', date: '2026-12-01', type: 'out', category: 'Ăn uống', amount: 50000, note: ''}
  );
  state.budgets.push({month, category: 'Ăn uống', cap: 150000});
  state.goals.push({id: 'private-goal', name: 'Quỹ riêng cho mục tiêu', target: 800000, saved: 200000, deadline: '2027-06-30'});
  const saved = await request(base, '/api/state', {method: 'PUT', cookie: owner.cookie,
    json: {state, revision: owner.data.revision}});
  assert.equal(saved.response.status, 200);
  const local = await ask(owner.cookie);
  assert.equal(local.response.status, 200);
  assert.equal(local.data.mode, 'local');
  assert.deepEqual(local.data.facts.map(fact => fact.amount), [500000, 125000, 375000]);
  const isolated = await ask(other.cookie, {userId: owner.data.user.id});
  assert.equal(isolated.response.status, 200);
  assert.deepEqual(isolated.data.facts, []);

  const goalQuestion = {question: 'tôi có mục tiết kiệm nào không', month: '2000-01', useAi: true};
  const goals = await ask(owner.cookie, goalQuestion);
  assert.equal(goals.response.status, 200);
  assert.equal(goals.data.mode, 'local');
  assert.deepEqual(goals.data.goals, [
    {name: 'Quỹ riêng cho mục tiêu', target: 800000, saved: 200000, percent: 25, remaining: 600000}
  ]);
  const emptyGoals = await ask(other.cookie, {...goalQuestion, userId: owner.data.user.id});
  assert.equal(emptyGoals.response.status, 200);
  assert.deepEqual(emptyGoals.data.goals, []);
  assert.match(emptyGoals.data.message, /chưa tạo mục tiêu tiết kiệm/);
  assert.equal((await ask(owner.cookie, {}, {Origin: 'https://example.test'})).response.status, 403);
  assert.equal((await ask(owner.cookie, {month: '2026-13'})).response.status, 400);
  assert.equal((await ask(owner.cookie, {question: 'a'.repeat(241)})).response.status, 400);
  assert.equal((await ask(owner.cookie, {useAi: 'true'})).response.status, 400);

  const demo = await request(base, '/api/demo', {method: 'POST', json: {}});
  assert.equal(demo.response.status, 201);
  assert.equal(demo.data.user.assistantAiEnabled, undefined);
  assert.equal((await ask(demo.cookie, {useAi: true})).data.mode, 'local');
  assert.equal(providerRequests.length, 0);

  const ai = await ask(owner.cookie, {useAi: true,
    question: 'Đi chợ còn bao nhiêu? a@example.test 0123-456-789 https://example.test sk-synthetic-abcdef'});
  assert.equal(ai.response.status, 200);
  assert.equal(ai.data.mode, 'ai');
  assert.deepEqual(ai.data.facts.map(fact => fact.amount), [125000, 150000, 25000]);
  assert.equal(providerRequests.length, 1);
  const [{url, body, input, headers}] = providerRequests;
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
  assert.equal(headers['x-goog-api-key'], 'synthetic-test-key');
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.ok(body.generationConfig.responseJsonSchema.properties.topic.enum.includes('action:save'));
  assert.doesNotMatch(JSON.stringify(body), /synthetic-test-key/);
  assert.equal(input, 'Đi chợ còn bao nhiêu? [email] [số] [liên kết] [mã]');
  assert.doesNotMatch(JSON.stringify(body), /Ghi chú|125000|150000|assistant-owner|casso-aaa/);

  const aiGoals = await ask(owner.cookie, {useAi: true, question: 'Tôi đã để dành cho những việc gì?'});
  assert.equal(aiGoals.data.mode, 'ai');
  assert.deepEqual(aiGoals.data.goals, goals.data.goals);
  assert.equal(providerRequests.length, 2);
  assert.doesNotMatch(JSON.stringify(providerRequests[1].body), /Quỹ riêng|800000|200000|600000/);
  const command = await ask(owner.cookie,{useAi:true,question:'tại mục tiết kiệm để trả nợ tăng thêm 500 nghìn đồng'});
  assert.equal(command.data.mode,'ai');
  assert.equal(command.data.waiting,true);
  assert.equal(command.data.choices[0].id,'private-goal');
  const pick = await ask(owner.cookie,{useAi:true,question:'Quỹ riêng cho mục tiêu',choice:'private-goal',context:command.data.token});
  assert.match(pick.data.message,/Tích lũy thêm.*500.000.*700.000/);
  assert.equal(providerRequests.length,3);
  assert.doesNotMatch(JSON.stringify(providerRequests[2].body),/Quỹ riêng|500000|200000/);
  assert.equal((await request(base,'/api/state',{cookie:owner.cookie})).data.state.goals[0].saved,200000);
  const updated = await request(base,'/api/assistant/confirm',{method:'POST',cookie:owner.cookie,json:{token:pick.data.token}});
  assert.equal(updated.data.state.goals[0].saved,700000);
  assert.deepEqual(updated.data.state.finance.payments,[]);
});

test('trợ lý cần đúng mật khẩu trước khi xóa trong sổ cá nhân', async t => {
  const messages = [];
  const server = createApp({dbPath:':memory:',cassoEnv:{},assistantEnv:{},authRateLimit:100,authResponseFloorMs:0,
    otpSecret:'assistant-test-secret-at-least-32-characters',
    mailer:{isConfigured:true,async sendOtp(message){messages.push(message);}}});
  const base = await listen(server);
  t.after(() => close(server));
  const password = 'my test password 123';
  const {cookie} = await registeredAccount(base,{name:'Test',email:'test@example.test',password},messages);
  const post = async (path,json) => request(base,'/api/assistant/'+path,{method:'POST',cookie,json});
  const ask = async (question,context,choice) => (await post('ask',{question,month:Wallet.localDate().slice(0,7),context,choice})).data;
  const add = await ask('Chi ăn uống 50k tiền mặt');
  assert.equal((await post('confirm',{token:add.token})).response.status,200);
  const pick = await ask('Xóa giao dịch');
  const preview = await ask('Chọn',pick.token,pick.choices[0].id);
  assert.equal(preview.passwordRequired,true);
  const token = preview.token;
  assert.equal((await post('confirm',{token,password:'wrong'})).response.status,403);
  const result = await post('confirm',{token,password});
  assert.equal(result.response.status,200);
  assert.deepEqual(result.data.state.transactions,[]);
});

test('lệnh chuyển ví thuộc phiên, chỉ ghi khi xác nhận và không thể ghi lặp', async t => {
  const server = createApp({dbPath:':memory:', cassoEnv:{},assistantEnv:{},authRateLimit:100});
  const base = await listen(server);
  t.after(() => close(server));
  const demo = () => request(base,'/api/demo',{method:'POST',json:{}});
  const owner = await demo();
  const other = await demo();
  const state = owner.data.state;
  state.finance = require('../src/shared/finance').ledger(state);
  state.finance.accounts[1].opening = 200000;
  state.finance.accounts.push({id:'momo',name:'MoMo',opening:0,archived:false});
  const saved = await request(base,'/api/state',{method:'PUT',cookie:owner.cookie,json:{state,revision:owner.data.revision}});
  const ask = async () => request(base,'/api/assistant/ask',{method:'POST',cookie:owner.cookie,
    json:{question:'muốn chuyển tiền từ ví MB sang momo 50.000',month:'2026-12'}});
  const command = (action,token,cookie=owner.cookie) => request(base,'/api/assistant/'+action,{method:'POST',cookie,json:{token}});
  const preview = await ask();
  assert.match(preview.data.message,/50.000.*MB Bank.*MoMo/);
  assert.equal((await request(base,'/api/state',{cookie:owner.cookie})).data.revision,saved.data.revision);
  const token = preview.data.token;
  assert.equal((await command('confirm',token,other.cookie)).response.status,409);
  const result = await command('confirm',token);
  assert.equal(result.response.status,200);
  assert.equal(result.data.state.finance.transfers[0].amount,50000);
  assert.equal((await command('confirm',token)).response.status,409);
  const undo = await command('undo',result.data.undoToken);
  assert.deepEqual(undo.data.state.finance.transfers,[]);
  const pending = await ask();
  await command('cancel',pending.data.token);
  assert.equal((await command('confirm',pending.data.token)).response.status,409);
  const stale = await ask();
  await request(base,'/api/state',{method:'PUT',cookie:owner.cookie,json:{state,revision:undo.data.revision}});
  assert.equal((await command('confirm',stale.data.token)).response.status,409);
});

test('HTTP API bảo vệ tài khoản, tách dữ liệu và lưu bền vững', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'vi-nho-server-'));
  const dbPath = path.join(directory, 'test.sqlite');
  const messages = [];
  const mailer = {isConfigured:true, sendOtp:async message => { messages.push(message); }};
  const config = {dbPath, authRateLimit:100, mailer, authResponseFloorMs:0, otpSecret:'test-secret-for-server-tests-at-least-32-bytes'};
  let server = createApp(config);
  let base = await listen(server);
  t.after(async () => {
    if (server.listening) await close(server);
    rmSync(directory, {recursive: true, force: true});
  });

  await t.test('health, static allowlist và security headers', async () => {
    const health = await request(base, '/api/health');
    assert.equal(health.response.status, 200);
    assert.deepEqual(health.data, {ok: true});
    assert.equal(health.response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.response.headers.get('x-frame-options'), 'DENY');
    assert.doesNotMatch(health.response.headers.get('content-security-policy'), /unsafe-inline/);

    const page = await request(base, '/');
    assert.equal(page.response.status, 200);
    assert.match(page.response.headers.get('content-type'), /^text\/html/);
    assert.match(page.data, /<html lang="vi">/);

    assert.ok(page.data.includes('<title>Ví Nhỏ</title>'));
    assert.ok(page.data.includes('rel="icon" href="/favicon.svg"'));
    const icon = await request(base, '/favicon.svg');
    assert.equal(icon.response.status, 200);
    assert.equal(icon.response.headers.get('content-type'), 'image/svg+xml');
    assert.match(icon.data, /<svg /);

    const docsCss = await request(base, '/docs/docs.css');
    assert.equal(docsCss.response.status, 200);
    assert.match(docsCss.response.headers.get('content-type'), /^text\/css/);
    assert.match(docsCss.response.headers.get('content-security-policy'), /default-src 'none'/);
    assert.doesNotMatch(docsCss.response.headers.get('content-security-policy'), /unsafe-inline/);
    const presentationJs = await request(base, '/docs/presentation.js');
    assert.equal(presentationJs.response.status, 200);
    assert.match(presentationJs.response.headers.get('content-type'), /^text\/javascript/);
    for (const screenshot of ['dashboard.png', 'mobile.png', 'reports.png']) {
      const image = await request(base, '/docs/screenshots/' + screenshot);
      assert.equal(image.response.status, 200, screenshot);
      assert.equal(image.response.headers.get('content-type'), 'image/png');
    }

    const source = await request(base, '/server.js');
    assert.equal(source.response.status, 404);
    assert.doesNotMatch(JSON.stringify(source.data), /DatabaseSync|password_hash/);
    for (const privateDocument of [
      '/src/server/http.js', '/src/server/casso.js', '/.env', '/data/vinho.sqlite',
      '/docs/report.md', '/docs/presentation.md', '/docs/speaker-notes.md',
      '/docs/defense-kit.md', '/docs/test-evidence.json', '/docs/speaker-notes.html'
    ]) {
      assert.equal((await request(base, privateDocument)).response.status, 404, privateDocument);
    }
    const traversal = await request(base, '/%2e%2e%2fserver.js');
    assert.equal(traversal.response.status, 404);
    const rebinding = await rawRequest(base, '/api/health', {Host: 'attacker.example'});
    assert.equal(rebinding.status, 403);
    assert.equal(rebinding.data.error.code, 'invalid_host');
  });

  await t.test('yêu cầu chưa đăng nhập và CSRF/payload sai bị từ chối', async () => {
    const session = await request(base, '/api/session');
    assert.equal(session.response.status, 200);
    assert.deepEqual(session.data, {user: null});
    assert.equal((await request(base, '/api/state')).response.status, 401);

    const noJson = await request(base, '/api/register', {method: 'POST', raw: '{}'});
    assert.equal(noJson.response.status, 415);
    const badOrigin = await request(base, '/api/register', {
      method: 'POST',
      headers: {Origin: 'https://evil.example'},
      json: {name: 'Evil', email: 'evil@example.com', password: 'long-enough-password'}
    });
    assert.equal(badOrigin.response.status, 403);
    const malformed = await request(base, '/api/register', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, raw: '{'
    });
    assert.equal(malformed.response.status, 400);
    const weak = await request(base, '/api/register', {
      method: 'POST', json: {name: 'An', email: 'an@example.com', password: 'short'}
    });
    assert.equal(weak.response.status, 400);
    assert.equal(weak.data.error.code, 'weak_password');
  });

  const accountA = {name: 'Nguyễn An', email: "o'hara@example.com", password: 'correct horse battery'};
  let cookieA;
  let initialA;

  await t.test('đăng ký dùng prepared statements và phiên an toàn', async () => {
    const registered = await registeredAccount(base,accountA,messages);
    assert.equal(registered.response.status, 201);
    assert.equal(registered.data.user.email, accountA.email);
    assert.equal(registered.data.state.version, 2);
    assert.equal(registered.data.state.demo, false);
    assert.deepEqual(registered.data.state.transactions, []);
    assert.equal(registered.data.revision, 1);
    assert.ok(Array.isArray(registered.data.state.goals));
    assert.ok(Array.isArray(registered.data.state.recurring));
    assert.match(registered.response.headers.get('set-cookie'), /HttpOnly/i);
    assert.match(registered.response.headers.get('set-cookie'), /SameSite=Strict/i);
    assert.match(registered.response.headers.get('set-cookie'), /Path=\//i);
    cookieA = registered.cookie;
    initialA = registered.data;

    const duplicate = await request(base, '/api/register', {method: 'POST', json: accountA});
    assert.equal(duplicate.response.status, 429);
    assert.equal(duplicate.data.error.code, 'otp_cooldown');
    const session = await request(base, '/api/session', {cookie: cookieA});
    assert.equal(session.data.user.id, registered.data.user.id);
  });

  let savedState;
  let savedRevision;
  await t.test('validate toàn bộ state, cập nhật optimistic và phát hiện conflict', async () => {
    const invalid = structuredClone(initialA.state);
    invalid.transactions.push({
      id: crypto.randomUUID(), type: 'out', category: Wallet.expenses[0], amount: -1,
      date: Wallet.localDate(), note: 'Không hợp lệ'
    });
    const rejected = await request(base, '/api/state', {
      method: 'PUT', cookie: cookieA, json: {state: invalid, revision: initialA.revision}
    });
    assert.equal(rejected.response.status, 400);
    assert.equal(rejected.data.error.code, 'invalid_state');

    savedState = structuredClone(initialA.state);
    savedState.demo = false;
    savedState.transactions.push({
      id: 'owned-by-a', type: 'out', category: Wallet.expenses[0], amount: 123456,
      date: Wallet.localDate(), note: "Bữa trưa O'Hara"
    });
    const updated = await request(base, '/api/state', {
      method: 'PUT', cookie: cookieA, json: {state: savedState, revision: initialA.revision}
    });
    assert.equal(updated.response.status, 200);
    savedRevision = updated.data.revision;
    assert.equal(savedRevision, initialA.revision + 1);
    assert.ok(updated.data.state.transactions.some(row => row.id === 'owned-by-a'));

    const conflict = await request(base, '/api/state', {
      method: 'PUT', cookie: cookieA, json: {state: savedState, revision: initialA.revision}
    });
    assert.equal(conflict.response.status, 409);
    assert.equal(conflict.data.error.code, 'revision_conflict');
    assert.equal(conflict.data.revision, savedRevision);
    assert.ok(conflict.data.state.transactions.some(row => row.id === 'owned-by-a'));

    const audit = await request(base, '/api/audit', {cookie: cookieA});
    assert.equal(audit.response.status, 200);
    assert.ok(audit.data.events.some(event => event.action === 'state_update'));
    assert.ok(audit.data.events.length <= 30);
  });

  await t.test('mỗi tài khoản và mỗi phiên demo có ví riêng', async () => {
    const accountB = {name: 'Bình', email: 'binh@example.com', password: 'another safe password'};
    const registeredB = await registeredAccount(base,accountB,messages);
    assert.equal(registeredB.response.status, 201);
    assert.notEqual(registeredB.data.user.id, initialA.user.id);
    const stateB = await request(base, '/api/state', {cookie: registeredB.cookie});
    assert.equal(stateB.response.status, 200);
    assert.ok(!stateB.data.state.transactions.some(row => row.id === 'owned-by-a'));
    const auditB = await request(base, '/api/audit', {cookie: registeredB.cookie});
    assert.ok(!auditB.data.events.some(event => event.action === 'state_update'));

    const demo1 = await request(base, '/api/demo', {method: 'POST', json: {}});
    const demo2 = await request(base, '/api/demo', {method: 'POST', json: {}});
    assert.equal(demo1.response.status, 201);
    assert.equal(demo2.response.status, 201);
    assert.notEqual(demo1.data.user.id, demo2.data.user.id);
    assert.notEqual(demo1.cookie, demo2.cookie);
    assert.equal(demo1.data.state.demo, true);
    assert.ok(demo1.data.state.transactions.length > 0);
    assert.equal(demo2.data.revision, 1);
  });

  await t.test('ghi từng giao dịch theo tài khoản và kiểm tra phiên bản khi thử lại', async () => {
    const owner = await request(base, '/api/demo', {method: 'POST', json: {}});
    const other = await request(base, '/api/demo', {method: 'POST', json: {}});
    const endpoint = '/api/transactions';
    const initial = owner.data.state.transactions[0];
    const transaction = {...initial, id: 'scoped-manual-transaction', source: 'demo'};
    const body = {transaction, revision: owner.data.revision};
    const originalRow = () => server.database.prepare('SELECT rowid, source FROM transactions WHERE user_id = ? AND id = ?')
      .get(owner.data.user.id, initial.id);
    const before = originalRow();

    assert.equal((await request(base, endpoint, {method: 'POST', json: body})).response.status, 401);
    const created = await request(base, endpoint, {method: 'POST', cookie: owner.cookie, json: body});
    assert.equal(created.response.status, 201);
    assert.equal(created.data.revision, body.revision + 1);
    assert.equal(created.data.state.transactions.find(row => row.id === transaction.id).source, 'manual');
    assert.deepEqual(originalRow(), before);

    const replay = await request(base, endpoint, {method: 'POST', cookie: owner.cookie, json: body});
    assert.equal(replay.response.status, 409);
    assert.equal(replay.data.error.code, 'revision_conflict');
    assert.equal(replay.data.state.transactions.filter(row => row.id === transaction.id).length, 1);
    const duplicate = await request(base, endpoint, {method: 'POST', cookie: owner.cookie,
      json: {...body, revision: created.data.revision}});
    assert.equal(duplicate.data.error.code, 'transaction_exists');
    const crossWallet = await request(base, endpoint, {method: 'DELETE', cookie: other.cookie,
      json: {id: transaction.id, revision: other.data.revision}});
    assert.equal(crossWallet.response.status, 404);

    const updated = await request(base, endpoint, {method: 'PATCH', cookie: owner.cookie,
      json: {transaction: {...initial, note: 'Giao dịch mẫu đã sửa', source: 'manual'}, revision: created.data.revision}});
    assert.equal(updated.response.status, 200);
    assert.deepEqual(updated.data.state.transactions[0], {...initial, note: 'Giao dịch mẫu đã sửa'});
    assert.deepEqual(originalRow(), before);
    assert.deepEqual(updated.data.state.budgets, owner.data.state.budgets);
    const deleted = await request(base, endpoint, {method: 'DELETE', cookie: owner.cookie,
      json: {id: transaction.id, revision: updated.data.revision}});
    assert.equal(deleted.response.status, 200);
    assert.ok(!deleted.data.state.transactions.some(row => row.id === transaction.id));
    const audit = await request(base, '/api/audit', {cookie: owner.cookie});
    assert.deepEqual(audit.data.events.slice(0, 3).map(event => event.action),
      ['transaction_deleted', 'transaction_updated', 'transaction_created']);
  });

  await t.test('giới hạn dung lượng body và số lần thử xác thực', async () => {
    const limitedBodyServer = createApp({
      dbPath: path.join(directory, 'body-limit.sqlite'), maxBodyBytes: 64, authRateLimit: 100
    });
    const limitedBodyBase = await listen(limitedBodyServer);
    try {
      const tooLarge = await request(limitedBodyBase, '/api/register', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        raw: JSON.stringify({name: 'A'.repeat(100), email: 'large@example.com', password: 'long-enough-password'})
      });
      assert.equal(tooLarge.response.status, 413);
      assert.equal(tooLarge.data.error.code, 'body_too_large');
      const oversizedLogout = await request(limitedBodyBase, '/api/logout', {
        method: 'POST', raw: 'x'.repeat(65)
      });
      assert.equal(oversizedLogout.response.status, 413);
    } finally {
      await close(limitedBodyServer);
    }

    const rateServer = createApp({
      dbPath: path.join(directory, 'rate-limit.sqlite'), authRateLimit: 1, authWindowMs: 60_000
    });
    const rateBase = await listen(rateServer);
    try {
      const first = await request(rateBase, '/api/login', {
        method: 'POST', json: {email: 'nobody@example.com', password: 'long-enough-password'}
      });
      assert.equal(first.response.status, 401);
      const second = await request(rateBase, '/api/login', {
        method: 'POST', json: {email: 'nobody@example.com', password: 'long-enough-password'}
      });
      assert.equal(second.response.status, 429);
      assert.equal(second.data.error.code, 'rate_limited');
    } finally {
      await close(rateServer);
    }
  });

  await t.test('logout hủy phiên, login kiểm tra mật khẩu', async () => {
    const wrong = await request(base, '/api/login', {
      method: 'POST', json: {email: accountA.email, password: 'wrong password here'}
    });
    assert.equal(wrong.response.status, 401);
    assert.equal(wrong.data.error.code, 'invalid_credentials');

    const loggedOut = await request(base, '/api/logout', {method: 'POST', cookie: cookieA});
    assert.equal(loggedOut.response.status, 200);
    assert.match(loggedOut.response.headers.get('set-cookie'), /Max-Age=0/i);
    assert.equal((await request(base, '/api/state', {cookie: cookieA})).response.status, 401);

    const login = await request(base, '/api/login', {
      method: 'POST', json: {email: accountA.email.toUpperCase(), password: accountA.password}
    });
    assert.equal(login.response.status, 200);
    assert.ok(login.data.state.transactions.some(row => row.id === 'owned-by-a'));
    cookieA = login.cookie;
  });

  await t.test('SQLite giữ dữ liệu sau khi khởi động lại', async () => {
    await close(server);
    server = createApp(config);
    base = await listen(server);
    const login = await request(base, '/api/login', {
      method: 'POST', json: {email: accountA.email, password: accountA.password}
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.data.revision, savedRevision);
    assert.ok(login.data.state.transactions.some(row => row.id === 'owned-by-a' && row.amount === 123456));
    cookieA = login.cookie;
  });

  await t.test('đổi mật khẩu đăng xuất phiên khác, xóa tài khoản xóa toàn bộ dữ liệu', async () => {
    const other = await request(base, '/api/login', {method: 'POST', json: {email: accountA.email, password: accountA.password}});
    const wrong = await request(base, '/api/password', {method: 'POST', cookie: cookieA,
      json: {currentPassword: 'not the password', newPassword: 'brand new password 1'}});
    assert.equal(wrong.response.status, 401);
    const challenge = await request(base,'/api/password/otp',{method:'POST',cookie:cookieA,
      json:{currentPassword:accountA.password}});
    assert.equal(challenge.response.status,202);
    const code = messages.filter(message => message.to === accountA.email && message.purpose === 'password_change').at(-1).code;
    const changed = await request(base, '/api/password', {method: 'POST', cookie: cookieA,
      json: {challengeId:challenge.data.challengeId,code,currentPassword: accountA.password, newPassword: 'brand new password 1'}});
    assert.equal(changed.response.status, 200);
    assert.equal((await request(base, '/api/state', {cookie: other.cookie})).response.status, 401);
    assert.equal((await request(base, '/api/state', {cookie: cookieA})).response.status, 401);
    const newLogin = await request(base,'/api/login',{method:'POST',json:{email:accountA.email,password:'brand new password 1'}});
    assert.equal(newLogin.response.status,200);
    cookieA = newLogin.cookie;
    const audit = await request(base, '/api/audit', {cookie: cookieA});
    assert.ok(audit.data.events.some(event => event.action === 'password_change'));

    const refused = await request(base, '/api/account/delete', {method: 'POST', cookie: cookieA, json: {password: accountA.password}});
    assert.equal(refused.response.status, 401);
    const deleted = await request(base, '/api/account/delete', {method: 'POST', cookie: cookieA, json: {password: 'brand new password 1'}});
    assert.equal(deleted.response.status, 200);
    assert.match(deleted.response.headers.get('set-cookie'), /Max-Age=0/i);
    assert.equal((await request(base, '/api/state', {cookie: cookieA})).response.status, 401);
    const relogin = await request(base, '/api/login', {method: 'POST', json: {email: accountA.email, password: 'brand new password 1'}});
    assert.equal(relogin.response.status, 401);
    for (const table of ['transactions', 'wallet_meta', 'audit', 'sessions']) {
      const count = server.database.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE user_id = ?`).get(initialA.user.id).n;
      assert.equal(count, 0, table);
    }
  });

  await t.test('sổ demo tự dọn sau 24 giờ và tên miền triển khai cấu hình được', async () => {
    let clock = Date.parse('2026-11-12T00:00:00Z');
    const demoServer = createApp({dbPath: path.join(directory, 'demo.sqlite'), authRateLimit: 100, now: () => clock,
      allowedHosts: ['vinho.example.com']});
    const demoBase = await listen(demoServer);
    try {
      const first = await request(demoBase, '/api/demo', {method: 'POST', json: {}});
      assert.equal(first.response.status, 201);
      clock += 25 * 60 * 60 * 1000;
      const second = await request(demoBase, '/api/demo', {method: 'POST', json: {}});
      assert.equal(second.response.status, 201);
      const users = demoServer.database.prepare('SELECT id FROM users').all().map(row => row.id);
      assert.deepEqual(users, [second.data.user.id]);
      assert.equal((await request(demoBase, '/api/session', {cookie: first.cookie})).data.user, null);
      const demoDelete = await request(demoBase, '/api/account/delete', {method: 'POST', cookie: second.cookie, json: {}});
      assert.equal(demoDelete.response.status, 200);

      const port = new URL(demoBase).port;
      const allowed = await rawRequest(demoBase, '/health', {Host: 'vinho.example.com:' + port});
      assert.equal(allowed.status, 200);
      const blocked = await rawRequest(base, '/health', {Host: 'vinho.example.com'});
      assert.equal(blocked.status, 403);
    } finally {
      await close(demoServer);
    }
  });
});

test('trợ lý trả lời đúng tháng được hỏi trên sổ demo', async t => {
  const server = createApp({dbPath: ':memory:', cassoEnv: {}, assistantEnv: {}, now: () => Date.parse('2026-12-22T05:00:00Z')});
  const base = await listen(server);
  t.after(() => close(server));
  const demo = await request(base, '/api/demo', {method: 'POST', json: {}});
  const cookie = demo.cookie ?? demo.response.headers.get('set-cookie').split(';')[0];
  const month = demo.data.state.transactions.at(-1).date.slice(0, 7);
  const asked = require('../src/shared/model').trend([], month, 3)[0].month;
  const expected = demo.data.state.transactions.filter(row => row.type === 'out' && row.date.startsWith(asked))
    .reduce((sum, row) => sum + row.amount, 0);
  const label = asked.slice(5) + '/' + asked.slice(0, 4);
  const reply = await request(base, '/api/assistant/ask', {method: 'POST', headers: {Cookie: cookie},
    json: {month, question: `Tháng ${label} tôi chi bao nhiêu?`}});
  assert.equal(reply.response.status, 200);
  assert.equal(reply.data.month, asked);
  assert.ok(reply.data.message.startsWith('Tháng ' + label));
  assert.equal(reply.data.facts.find(item => item.label === 'Tổng chi').amount, expected);
});

test('mở demo có giới hạn riêng, không khóa đăng nhập của người cùng mạng', async t => {
  const server = createApp({dbPath: ':memory:', cassoEnv: {}, assistantEnv: {}, authRateLimit: 1, demoRateLimit: 3, authResponseFloorMs: 0});
  const base = await listen(server);
  t.after(() => close(server));
  const open = async () => (await request(base, '/api/demo', {method: 'POST', json: {}})).response.status;
  assert.deepEqual([await open(), await open(), await open(), await open()], [201, 201, 201, 429]);
  const login = () => request(base, '/api/login', {method: 'POST', json: {email: 'a@example.com', password: 'long-enough-password'}});
  assert.equal((await login()).response.status, 401);
  assert.equal((await login()).response.status, 429);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createFinancialAssistant, answerQuestion, previousMonth} = require('../src/server/assistant');

const month = '2026-11';
const wallet = {
  transactions: [
    {date: '2026-10-05', type: 'out', category: 'Ăn uống', amount: 500},
    {date: '2026-10-06', type: 'out', category: 'Mua sắm', amount: 250},
    {date: '2026-11-01', type: 'in', category: 'Lương', amount: 3000},
    {date: '2026-11-02', type: 'out', category: 'Ăn uống', amount: 900},
    {date: '2026-11-02', type: 'out', category: 'Mua sắm', amount: 400},
    {date: '2026-11-03', type: 'out', category: 'Di chuyển', amount: 100},
    {date: '2026-12-01', type: 'out', category: 'Ăn uống', amount: 900000}
  ],
  budgets: [
    {month, category: 'Ăn uống', cap: 1000},
    {month, category: 'Mua sắm', cap: 350},
    {month, category: 'Di chuyển', cap: 300},
    {month: '2026-10', category: 'Học tập', cap: 1}
  ]
};

test('trợ lý tính thu chi, nhóm chi, biến động và hạn mức theo tháng', async () => {
  const assistant = createFinancialAssistant({env: {}});
  const ask = async question => answerQuestion(wallet, month, await assistant.interpret(question));

  const cashflow = await ask('Tháng này mình thu chi ra sao?');
  assert.equal(cashflow.mode, 'local');
  assert.equal(cashflow.month, month);
  assert.deepEqual(cashflow.facts.map(fact => fact.amount), [3000, 1400, 1600]);
  assert.deepEqual((await ask('Danh muc nao chi nhieu nhat?')).facts, [{label: 'Ăn uống', amount: 900}]);
  assert.deepEqual((await ask('Tháng này chi cho di chuyển bao nhiêu?')).facts, [{label: 'Di chuyển', amount: 100}]);

  const change = await ask('Danh mục nào tăng nhiều nhất so với tháng trước?');
  assert.match(change.message, /Ăn uống/);
  assert.deepEqual(change.facts.map(fact => fact.amount), [1400, 750, 650, 400]);
  assert.deepEqual((await ask('Ngân sách nào sắp vượt?')).facts, [
    {label: 'Mua sắm · Đã vượt', amount: 50}, {label: 'Ăn uống · Còn lại', amount: 100}
  ]);
  assert.deepEqual((await ask('Ngân sách ăn uống còn bao nhiêu?')).facts.map(fact => fact.amount), [900, 1000, 100]);
  assert.match((await ask('Thời tiết hôm nay?')).message, /Bạn có thể hỏi/);
});

test('tháng trống và tháng đầu giai đoạn hỗ trợ trả lời đúng trạng thái', () => {
  assert.equal(previousMonth('2000-01'), undefined);
  assert.equal(previousMonth('2026-01'), '2025-12');
  const empty = answerQuestion(wallet, '2000-01', {topic: 'cashflow', mode: 'local'});
  assert.match(empty.message, /01\/2000 chưa có giao dịch/);
  assert.deepEqual(empty.facts, []);
  const comparison = answerQuestion(wallet, '2026-10', {topic: 'comparison', mode: 'local'});
  assert.match(comparison.message, /Cần có giao dịch/);
  assert.deepEqual(comparison.facts, []);
});

test('trợ lý đọc tiến độ mục tiêu hiện tại và trả lời rõ khi sổ chưa có mục tiêu', async () => {
  const assistant = createFinancialAssistant({env: {}});
  const selection = await assistant.interpret('tôi có mục tiết kiệm nào không');
  const goals = [
    {id: 'laptop', name: 'Mua laptop', target: 1000000, saved: 250000, deadline: '2027-06-30'},
    {id: 'travel', name: 'Đi du lịch', target: 400000, saved: 500000, deadline: '2026-01-01'}
  ];
  const result = answerQuestion({goals}, '2000-01', selection);
  assert.match(result.message, /hiện có 2 mục tiêu tiết kiệm/);
  assert.deepEqual(result.goals, [
    {name: 'Mua laptop', target: 1000000, saved: 250000, percent: 25, remaining: 750000},
    {name: 'Đi du lịch', target: 400000, saved: 500000, percent: 125, remaining: 0}
  ]);
  const empty = answerQuestion({goals: []}, month, await assistant.interpret('Toi co muc tieu tiet kiem nao?'));
  assert.match(empty.message, /chưa tạo mục tiêu tiết kiệm/);
  assert.deepEqual(empty.goals, []);
});

function geminiReply(result, finishReason = 'STOP') {
  return Response.json({candidates: [{finishReason, content: {parts: [{text: JSON.stringify(result)}]}}]});
}

test('Gemini thiếu khóa, sai khóa, hết hạn mức hoặc trả lời dở dang', async () => {
  const question = 'Tháng này thu chi ra sao?';
  let calls = 0;
  let reply;
  const fetcher = async () => { calls++; return reply; };
  const offline = createFinancialAssistant({env: {GEMINI_API_KEY: '  '}, fetcher});
  assert.equal(offline.enabled, false);
  assert.equal((await offline.interpret(question, 'u')).mode, 'local');
  assert.equal(calls, 0);
  const ai = createFinancialAssistant({env: {GEMINI_API_KEY: 'synthetic'}, fetcher});
  reply = Response.json({error: {details: [{reason: 'API_KEY_INVALID'}]}}, {status: 400});
  assert.equal((await ai.interpret(question, 'u')).mode, 'invalidKey');
  reply = new Response(null, {status: 429});
  assert.equal((await ai.interpret(question, 'u')).mode, 'limited');
  reply = geminiReply({topic: 'cashflow', category: 'none'}, 'MAX_TOKENS');
  assert.equal((await ai.interpret(question, 'u')).mode, 'fallback');
});

test('giới hạn gọi AI theo tài khoản và xử lý lỗi hoặc phản hồi sai schema', async () => {
  let clock = 0;
  let calls = 0;
  let result = {topic: 'cashflow', category: 'none'};
  const assistant = createFinancialAssistant({env: {GEMINI_API_KEY: 'synthetic'}, now: () => clock,
    fetcher: async () => {
      calls++;
      if (!result) throw new Error('offline');
      return geminiReply(result);
    }});
  const question = 'Tháng này thu chi ra sao?';
  assert.equal((await assistant.interpret(question)).mode, 'local');
  for (let index = 0; index < 6; index++) assert.equal((await assistant.interpret(question, 'a')).mode, 'ai');
  assert.equal((await assistant.interpret(question, 'a')).mode, 'limited');
  assert.equal(calls, 6);
  result = {topic: 'cashflow', category: 'none', amount: 123};
  assert.deepEqual(await assistant.interpret(question, 'b'), {topic: 'cashflow', category: null, mode: 'fallback'});
  clock += 60_000;
  result = null;
  assert.equal((await assistant.interpret(question, 'a')).mode, 'fallback');
  assert.equal(calls, 8);
});

test('AI chỉ được chọn loại lệnh trong danh sách cho phép', async () => {
  let args = {topic:'action:expense'};
  const assistant = createFinancialAssistant({env:{GEMINI_API_KEY:'synthetic'},fetcher:async () =>
    geminiReply({category:'none', ...args})});
  const ask = () => assistant.interpret('Ghi giúp bữa tối', 'user');
  assert.deepEqual(await ask(),{kind:'expense',mode:'ai'});
  args = {topic:'action:expense',amount:9000};
  assert.equal((await ask()).mode,'fallback');
  args = {topic:'action:eraseAll'};
  assert.equal((await ask()).mode,'fallback');
});

test('phân biệt tích lũy Trả nợ với trả nợ thật và câu hỏi về tiến độ', async () => {
  const Agent = require('../src/server/agent');
  const assistant = createFinancialAssistant({env:{}});
  const question = 'tại mục tiết kiệm để trả nợ tăng thêm 500 nghìn đồng';
  const state = {...wallet,goals:[
    {id:'a',name:'Trả nợ',saved:500000,target:2100000,deadline:'2027-06-01'},
    {id:'b',name:'Du lịch',saved:100000,target:800000,deadline:'2027-06-01'}
  ]};
  const today = '2026-11-01';
  assert.equal((await assistant.interpret(question)).kind,'save');
  const draft = Agent.start('save',question,today,state);
  const preview = Agent.prepare(state,draft,today,month);
  assert.deepEqual(preview.next.goals.map(g=>g.saved),[1000000,100000]);
  assert.equal(state.goals[0].saved,500000);
  assert.deepEqual(preview.next.finance.payments,[]);
  assert.deepEqual(preview.next.transactions,state.transactions);
  assert.equal(Agent.detect('Rút bớt 100k từ quỹ trả nợ').kind,'withdraw');
  assert.equal(Agent.detect('Trả nợ bạn A 100k').kind,'pay');
  const query = await assistant.interpret('Mục tiêu trả nợ còn thiếu bao nhiêu?');
  assert.equal(query.topic,'goals');
  assert.deepEqual(answerQuestion(state,month,query).goals.map(g=>g.remaining),[1600000]);
  assert.equal(Agent.detect('Nếu tăng thêm 500k vào quỹ trả nợ thì sao?'),null);
});

test('AI chỉ đề xuất đúng ngữ cảnh quỹ, lỗi xác thực vẫn có bản xem trước tại chỗ', async () => {
  const question = 'tại mục tiết kiệm để trả nợ tăng thêm 500 nghìn đồng';
  let kind = 'save';
  const inputs = [];
  const assistant = createFinancialAssistant({env:{GEMINI_API_KEY:'synthetic'},fetcher:async (_,options) => {
    inputs.push(JSON.parse(options.body).contents[0].parts[0].text);
    if (!kind) return new Response(null,{status:401});
    return geminiReply({topic:'action:' + kind, category:'none'});
  }});
  assert.equal((await assistant.interpret(question)).mode,'local');
  assert.equal(inputs.length,0);
  assert.deepEqual(await assistant.interpret(question,'u'),{kind:'save',mode:'ai'});
  assert.ok(!inputs[0].includes('500'));
  assert.deepEqual(await assistant.interpret('Cất hộ mình 500k vào quỹ trả nợ','u'),{kind:'save',mode:'ai'});
  kind = 'pay';
  assert.deepEqual(await assistant.interpret(question,'u'),{kind:'save',mode:'fallback'});
  kind = null;
  assert.deepEqual(await assistant.interpret(question,'u'),{kind:'save',mode:'invalidKey'});
});

test('phân biệt người vay khi gõ lệnh cho vay', () => {
  const Agent = require('../src/server/agent');
  for (const [question,kind,name] of [
    ['cho bạn A vay 50k','lend','bạn A'],
    ['Tôi cho bạn A vay 50.000','lend','bạn A'],
    ['Cho Lan mượn 50 nghìn','lend','Lan'],
    ['Bạn A cho tôi vay 50k','borrow','Bạn A'],
    ['Bạn A vay tôi 50k','lend','Bạn A']
  ]) {
    assert.equal(Agent.detect(question).kind,kind);
    const draft = Agent.start(kind,question,'2026-12-20',{});
    assert.equal(draft.name,name);
    assert.equal(draft.amount,50000);
  }
  assert.equal(Agent.detect('Có nên cho bạn A vay 50k?'),null);
});

test('lệnh tiếng Việt tạo bản xem trước hợp lệ và không sửa trực tiếp sổ', () => {
  const Agent = require('../src/server/agent');
  const Wallet = require('../src/shared/model');
  let state = {version:2,demo:false,transactions:[],budgets:[],goals:[],recurring:[]};
  const today = '2026-12-20';
  const run = question => {
    const draft = Agent.start(Agent.detect(question).kind,question,today,state);
    const before = structuredClone(state);
    const result = Agent.prepare(state,draft,today,'2026-12');
    assert.deepEqual(state,before);
    assert.ok(result.next,result.message);
    state = Wallet.validateState(result.next);
  };
  assert.equal(Agent.extractAmount('năm mươi nghìn').amount,50000);
  assert.equal(Agent.extractAmount('50k hoặc 60k').amount,undefined);
  assert.equal(Agent.extractAmount('một triệu rưỡi').amount,undefined);
  assert.equal(Agent.detect('Tôi nợ ai?'),null);
  run('Nhận lương 6 triệu tiền mặt');
  run('Chi ăn uống 50k tiền mặt');
  assert.deepEqual(state.transactions.map(tx => tx.amount),[6000000,50000]);
  run('Đặt ngân sách ăn uống 2 triệu');
  run('Tạo mục tiêu Du lịch 3 triệu cuối tháng');
  run('Thêm vào quỹ Du lịch 100k');
  run('Rút từ quỹ Du lịch 30k');
  assert.equal(state.goals[0].saved,70000);
  run('Thêm tôi nợ bạn A 1 triệu đồng tiền mặt cuối tháng');
  run('Trả nợ bạn A 200k tiền mặt');
  assert.equal(state.finance.payments[0].principal,200000);
  run('Thêm tôi nợ bạn A 1 triệu đồng tiền mặt cuối tháng');
  const draft = Agent.start('removeDebt','Xóa nợ bạn A',today,state);
  const choose = reply => Agent.prepare(state,draft,today,'2026-12',reply);
  const options = choose().choices;
  assert.equal(options.length,2);
  assert.equal(choose('bạn A').next,undefined);
  assert.equal(draft.waiting,'debt');
});

test('nhận tháng được hỏi trong câu và từ chối so sánh hai tháng cách nhau', () => {
  const {questionMonth} = require('../src/server/assistant');
  const ask = (text, today = '2026-12-22', selected = '2026-12') => questionMonth(text, selected, today);
  assert.equal(ask('Tháng 10 tôi chi bao nhiêu?').month, '2026-10');
  assert.equal(ask('Tháng 10/2025 chi bao nhiêu?').month, '2025-10');
  assert.equal(ask('Tháng 10 tôi chi bao nhiêu?', '2027-01-05', '2027-01').month, '2026-10');
  assert.equal(ask('Tháng trước chi bao nhiêu?').month, '2026-11');
  assert.equal(ask('So với tháng trước thì sao?').month, '2026-12');
  assert.equal(ask('Tháng 11 so với tháng 10 thế nào?').month, '2026-11');
  assert.equal(ask('Tháng 12 so với tháng 9 thế nào?').unsupported, true);
  assert.equal(ask('Mỗi tháng 5 triệu có đủ không?').month, '2026-12');
  assert.equal(ask('Danh mục nào chi nhiều nhất?').month, '2026-12');
});

test('thử khoản mua đọc đúng giá khi tên hàng có số', async () => {
  const assistant = createFinancialAssistant({env: {}});
  assert.equal((await assistant.interpret('Nếu mua iPhone 15 giá 20 triệu thì sao?')).amount, 20000000);
  assert.equal((await assistant.interpret('Nếu mua iPhone 15 thì sao?')).amount, null);
});

test('nhận câu hỏi về mức có thể chi, dự báo, điểm và tên gọi thường ngày của danh mục', async () => {
  const assistant = createFinancialAssistant({env: {}});
  const topic = async text => (await assistant.interpret(text)).topic;
  assert.equal(await topic('Hôm nay còn được chi bao nhiêu?'), 'allowance');
  assert.equal(await topic('Tôi có thể chi bao nhiêu mỗi ngày?'), 'allowance');
  assert.equal(await topic('Cuối tháng tôi sẽ chi bao nhiêu?'), 'forecast');
  assert.equal(await topic('Vì sao điểm 83?'), 'health');
  assert.equal(await topic('Khi nào mua được laptop?'), 'plan');
  assert.equal(await topic('Tháng này mình thu chi ra sao?'), 'cashflow');
  assert.deepEqual(await assistant.interpret('Tiền ăn tháng này bao nhiêu?'), {topic: 'spending', category: 'Ăn uống', mode: 'local'});
});

test('trợ lý trả mức có thể chi và dự báo trùng với trang Tổng quan', () => {
  const Wallet = require('../src/shared/model');
  const today = '2026-12-22', month = '2026-12', wallet = Wallet.seed(today);
  const {answerQuestion} = require('../src/server/assistant');
  const allowance = answerQuestion(wallet, month, {topic: 'allowance'}, today);
  assert.equal(allowance.facts[0].amount, 4428);
  assert.equal(allowance.facts[0].amount, Wallet.safeToSpend(wallet, month, today).perDay);
  assert.equal(answerQuestion(wallet, month, {topic: 'forecast'}, today).facts[0].amount, 5309545);
});

test('phân biệt khoản chi ngắn với câu hỏi có nên mua', () => {
  const Agent = require('../src/server/agent');
  assert.equal(Agent.detect('Trà sữa 45k')?.kind, 'expense');
  assert.equal(Agent.detect('Mua điện thoại 5 triệu được không?'), null);
  assert.equal(Agent.detect('Ăn sáng 35 nghìn')?.kind, 'expense');
});

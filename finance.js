'use strict';

(() => {
  const defaults = () => ({
    accounts: [
      {id: 'cash', name: 'Tiền mặt', opening: 0, archived: false},
      {id: 'mb', name: 'MB Bank', opening: 0, archived: false}
    ],
    assignments: [], transfers: [], debts: [], payments: [], history: []
  });
  const ledger = state => state.finance ?? defaults();
  const accountOf = (row, book) => row.source === 'mb' ? 'mb' :
    book.assignments.find(item => item.tx === row.id)?.account ?? 'cash';

  function validate(book, state) {
    const check = condition => {
      if (!condition) throw new Error('Dữ liệu ví, công nợ hoặc lịch sử tích lũy không hợp lệ.');
    };
    const text = value => typeof value === 'string' && value.trim() && value.length <= 100;
    const amount = value => Number.isSafeInteger(value) && value >= 0 && value <= 1e9;
    const date = value => typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
    const fields = (item, keys) => {
      check(item && typeof item === 'object' && !Array.isArray(item) &&
        Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key)));
    };
    fields(book, Object.keys(defaults()));
    for (const rows of Object.values(book)) check(Array.isArray(rows) && rows.length <= 10000);
    const accounts = new Set();
    for (const a of book.accounts) {
      fields(a, ['id','name','opening','archived']);
      check(text(a.id) && !accounts.has(a.id) && text(a.name) && amount(a.opening) && typeof a.archived === 'boolean');
      check(!a.archived || !['cash','mb'].includes(a.id));
      accounts.add(a.id);
    }
    check(accounts.has('cash') && accounts.has('mb') && accounts.size <= 100);
    const transactions = new Map(state.transactions.map(row => [row.id, row]));
    const assigned = new Set();
    for (const item of book.assignments) {
      fields(item, ['tx','account']);
      check(transactions.has(item.tx) && transactions.get(item.tx).source !== 'mb' &&
        !assigned.has(item.tx) && accounts.has(item.account));
      assigned.add(item.tx);
    }
    for (const move of book.transfers) {
      fields(move, ['from','to','amount','date']);
      check(accounts.has(move.from) && accounts.has(move.to) && move.from !== move.to &&
        amount(move.amount) && move.amount > 0 && date(move.date));
    }
    const balances = new Map();
    const contracts = new Map();
    const interestIds = new Set();
    for (const d of book.debts) {
      fields(d, ['id','name','kind','principal','deadline','account','date']);
      check(text(d.name) && text(d.id) && !balances.has(d.id) && ['borrow','lend'].includes(d.kind) &&
        amount(d.principal) && d.principal > 0 && date(d.deadline) && date(d.date) &&
        (d.account === null || accounts.has(d.account)));
      balances.set(d.id, d.principal);
      contracts.set(d.id, d);
    }
    for (const p of book.payments) {
      fields(p, ['debt','account','principal','interest','date','tx']);
      check(accounts.has(p.account) && date(p.date) && amount(p.principal) && amount(p.interest) &&
        p.principal + p.interest > 0 && balances.get(p.debt) >= p.principal);
      const debt = contracts.get(p.debt);
      check(p.date >= debt.date);
      if (p.interest) {
        const tx = transactions.get(p.tx);
        check(!interestIds.has(p.tx));
        interestIds.add(p.tx);
        check(tx?.amount === p.interest && tx.type === (debt.kind === 'borrow' ? 'out' : 'in') &&
          accountOf(tx, book) === p.account && tx.date === p.date);
      } else check(p.tx === null);
      balances.set(p.debt, balances.get(p.debt) - p.principal);
    }
    const linked = new Set();
    for (const event of book.history) {
      fields(event, ['goal','name','date','delta','reason','tx']);
      check(text(event.goal) && text(event.name) && date(event.date) && text(event.reason) && amount(Math.abs(event.delta)));
      if (event.tx !== null) {
        const tx = transactions.get(event.tx);
        check(tx?.type === 'out' && tx.amount === -event.delta && !linked.has(event.tx));
        linked.add(event.tx);
      }
    }
    return structuredClone(book);
  }

  function snapshot(state, today) {
    const book = ledger(state);
    const balances = new Map(book.accounts.map(a => [a.id, a.opening]));
    const assigned = new Map(book.assignments.map(item => [item.tx, item.account]));
    const adjust = (id, amount) => balances.set(id, balances.get(id) + amount);
    for (const row of state.transactions) {
      if (row.date > today) continue;
      const id = row.source === 'mb' ? 'mb' : assigned.get(row.id) ?? 'cash';
      adjust(id, row.type === 'in' ? row.amount : -row.amount);
    }
    for (const move of book.transfers) {
      if (move.date > today) continue;
      adjust(move.from, -move.amount);
      adjust(move.to, move.amount);
    }
    const debts = new Map();
    for (const d of book.debts) {
      if (d.date > today) continue;
      debts.set(d.id, {...d, remaining: d.principal});
      if (d.account) adjust(d.account, d.kind === 'borrow' ? d.principal : -d.principal);
    }
    for (const p of book.payments) {
      const debt = debts.get(p.debt);
      if (!debt || p.date > today) continue;
      debt.remaining -= p.principal;
      // Interest is already posted to income or expenses.
      adjust(p.account, debt.kind === 'borrow' ? -p.principal : p.principal);
    }
    let payable = 0, receivable = 0, due = 0;
    for (const debt of debts.values()) {
      if (debt.kind === 'lend') receivable += debt.remaining;
      else {
        payable += debt.remaining;
        if (debt.deadline.slice(0, 7) <= today.slice(0, 7)) due += debt.remaining;
      }
    }
    const cash = [...balances.values()].reduce((sum, value) => sum + value, 0);
    const reserved = state.goals.reduce((sum, goal) => sum + goal.saved, 0);
    return {balances, debts, cash, reserved, due, payable, receivable, netWorth: cash + receivable - payable};
  }

  function suggest(row, transactions) {
    const key = note => note.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd')
      .replace(/[^a-z]+/g, ' ').trim();
    const text = key(row.note);
    if (text.length < 3) return 'Khác';
    const previous = transactions.findLast(item => item.source === 'mb' && item.type === row.type && key(item.note) === text);
    if (previous) return previous.category;
    const rules = row.type === 'in' ? [[/\b(luong|salary|payroll)\b/, 'Lương'], [/hoc bong/, 'Học bổng']] : [
      [/grabfood|grab food|highlands|coffee|ca phe|nha hang/, 'Ăn uống'],
      [/grab|xanh sm|taxi|be bike|xang/, 'Di chuyển'], [/shopee|lazada|tiki/, 'Mua sắm'],
      [/tien dien|tien nuoc|evn|tien phong/, 'Nhà ở'], [/netflix|spotify|cgv/, 'Giải trí'],
      [/hoc phi|giao trinh/, 'Học tập'], [/nha thuoc|benh vien/, 'Sức khỏe']
    ];
    return rules.find(([pattern]) => pattern.test(text))?.[1] ?? 'Khác';
  }

  function health(state, today) {
    const month = today.slice(0,7);
    const totals = snapshot(state,today);
    const rows = state.transactions.filter(row => row.date.startsWith(month) && row.date <= today);
    const sum = type => rows.reduce((total,row) => total + (row.type === type ? row.amount : 0),0);
    const income = sum('in'), expense = sum('out');
    const budgets = state.budgets.filter(b => b.month === month);
    const alerts = [];
    let within = 0;
    for (const budget of budgets) {
      const spent = rows.reduce((total,row) => total + (row.type === 'out' && row.category === budget.category ? row.amount : 0),0);
      if (spent <= budget.cap) within++;
      if (spent >= budget.cap * 0.8) alerts.push(budget.category + ' đã dùng ' + Math.floor(spent * 100 / budget.cap) + '% ngân sách.');
    }
    for (const d of totals.debts.values()) {
      if (!d.remaining) continue;
      const days = (Date.parse(d.deadline) - Date.parse(today)) / 86400000;
      if (days <= 7) alerts.push(d.name + (days < 0 ? ' đã quá hạn.' : ' đến hạn sau ' + days + ' ngày.'));
    }
    for (const goal of state.goals) {
      if (goal.saved >= goal.target) alerts.push(goal.name + ' đã hoàn thành.');
      else if (goal.deadline < today) alerts.push(goal.name + ' đã quá hạn.');
      else if (goal.saved >= goal.target * 0.8) alerts.push(goal.name + ' đã đạt ít nhất 80%.');
    }
    const factors = [];
    function rate(label, weight, ratio) {
      factors.push({label,weight,points:Math.round(weight * Math.max(0,Math.min(1,ratio)))});
    }
    if (income) rate('Thặng dư đạt 20% thu nhập',30,(income-expense)/(income*0.2));
    if (budgets.length) rate('Tỷ lệ ngân sách trong hạn mức',25,within/budgets.length);
    if (totals.payable) rate('Số dư đủ trả gốc đến hạn',20,totals.due ? (totals.cash-totals.reserved)/totals.due : 1);
    if (expense) rate('Số dư tự do đủ bù chi đã ghi trong tháng',15,(totals.cash-totals.reserved)/expense);
    if (state.goals.length) rate('Tiến độ trung bình các mục tiêu',10,
      state.goals.reduce((sum,g) => sum + Math.min(1,g.saved/g.target),0)/state.goals.length);
    const weight = factors.reduce((sum,f) => sum + f.weight,0);
    const points = factors.reduce((sum,f) => sum + f.points,0);
    const score = income && factors.length >= 2 ? Math.round(points * 100 / weight) : null;
    return {score,factors,alerts,totals};
  }

  const api = {health, ledger, validate, snapshot, accountOf, suggest};
  if (typeof module === 'object') module.exports = api;
  else window.Finance = api;
})();

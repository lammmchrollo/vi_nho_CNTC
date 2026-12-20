'use strict';

function financeOverview() {
  const {score,factors,totals} = Finance.health(state,today());
  const detail = factors.map(f => f.label + ' · ' + f.points + '/' + f.weight);
  return `<section class="panel finance-summary">
    <div><small>Tài sản ròng hôm nay</small><strong>${money(totals.netWorth)}</strong>${jump('wallets','Đối chiếu ví')}</div>
    <div><small>Gốc phải trả</small><strong>${money(totals.payable)}</strong>${jump('debts','Xem công nợ')}</div>
    <details><summary>Sức khỏe tháng này · ${score === null ? 'Chưa đủ dữ liệu' : score + '/100'}</summary>
    <p>Điểm tham khảo nội bộ. Quy đổi theo trọng số các mục có dữ liệu. Cần có thu nhập và ít nhất hai tiêu chí.</p>${logList(detail)}</details>
    ${jump('assistant','Hỏi trợ lý')}</section>`;
}

function showNotices() {
  const {alerts} = Finance.health(state,today());
  const periods = Wallet.trend(state.transactions,today().slice(0,7),2);
  const previous = periods.at(-2)?.expense;
  const current = periods.at(-1).expense;
  if (previous && current > previous) alerts.push('Chi tháng này tăng ' + number((current/previous-1)*100) + '% so với tháng trước.');
  if (bankSnapshot?.pending) alerts.push(bankSnapshot.pending + ' giao dịch MB đang chờ duyệt.');
  openDialog('Thông báo', alerts.length ? logList(alerts) : '<p>Hiện chưa có thông báo mới.</p>');
}

function planningState() {
  const next = clone(state);
  next.finance = Finance.ledger(next);
  return next;
}

function accountField(label = 'Ví', name = 'account', selected = 'cash', locked = false) {
  const accounts = Finance.ledger(state).accounts.filter(a => !a.archived || a.id === selected);
  const items = accounts.map(a => `<option value="${esc(a.id)}"${a.id === selected ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  return `<label class="field">${label}<select name="${name}" ${locked ? 'disabled' : ''}>${items}</select></label>`;
}

function assignAccount(book, tx, account) {
  book.assignments = book.assignments.filter(item => item.tx !== tx);
  if (account !== 'cash') book.assignments.push({tx, account});
}

function postEntry(next, account, type, amount, category, note) {
  const id = uid();
  next.transactions.push({id, type, amount, category, date: today(), note: note.slice(0, 100), source: 'manual'});
  assignAccount(next.finance, id, account);
  return id;
}

function planningDialog(title, content, submit, change) {
  openDialog(title, `<form id="planning-form"><div class="form-grid">${content}</div>${errorMarkup}${actions(submit)}</form>`);
  bindForm('planning-form', async fields => {
    const next = planningState();
    change(next, fields);
    await commit(next, 'Đã lưu thay đổi.');
    $('dialog').close();
  });
}

function planButton(action, label, id = '', primary = false) {
  return `<button class="${primary ? 'primary' : 'secondary'}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
}

function logList(lines) {
  return lines.length ? `<ul class="finance-log">${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : '<p class="dialog-body">Chưa có bản ghi.</p>';
}

function walletsView() {
  const book = Finance.ledger(state);
  const totals = Finance.snapshot(state, today());
  const names = new Map(book.accounts.map(a => [a.id, a.name]));
  const cards = book.accounts.map(a => {
    const editable = !['cash','mb'].includes(a.id);
    const archive = editable ? planButton('archive-wallet', a.archived ? 'Khôi phục' : 'Lưu trữ', a.id) : '';
    return panel(esc(a.name), a.archived ? 'Đã lưu trữ' : 'Đầu kỳ ' + money(a.opening),
      `<strong class="goal-value">${money(totals.balances.get(a.id))}</strong>
       <div class="plan-actions">${planButton('edit-wallet','Điều chỉnh',a.id)}${archive}</div>`);
  }).join('');
  const transfers = book.transfers.slice().reverse().map(t =>
    `${dateText(t.date)} · ${names.get(t.from)} → ${names.get(t.to)} · ${money(t.amount)}`);
  return `<div class="metrics">${metric('Tổng số dư',money(totals.cash),'Theo sổ đến hôm nay','wallet',true)}
    ${metric('Phải thu',money(totals.receivable),'Gốc cho vay còn lại','in')}
    ${metric('Phải trả',money(totals.payable),'Gốc vay còn lại','out')}
    ${metric('Tài sản ròng',money(totals.netWorth),'Số dư + phải thu − phải trả','chart')}</div>
    <div class="cards-grid">${cards}</div>` +
    panel('Chuyển tiền giữa các ví','Chỉ ghi nhận trong sổ. Tổng tài sản được bảo toàn.',logList(transfers),planButton('transfer','Chuyển giữa ví','',true)) +
    '<p class="dialog-body">Số dư tính từ đầu kỳ và các khoản đã ghi đến hôm nay. Giao dịch MB đã duyệt vào ví MB. Giao dịch cũ khác và lịch định kỳ mặc định vào Tiền mặt. Đối chiếu với sao kê trước khi dùng hạn mức.</p>';
}

function walletDialog(id) {
  const account = Finance.ledger(state).accounts.find(a => a.id === id);
  const current = account && Finance.snapshot(state,today()).balances.get(id);
  planningDialog(account ? 'Điều chỉnh ví' : 'Thêm ví',
    `<label class="field wide">Tên ví<input name="name" maxlength="60" required value="${esc(account?.name)}"></label>
    ${amountField('Số dư đầu kỳ (VND)',account?.opening ?? 0,'opening',0)}
    <p class="dialog-body wide">Nhập số dư trước giao dịch đầu tiên trong sổ.${account ? ' Số dư hiện tại ' + money(current) + '.' : ''}</p>`,
    'Lưu ví', (next, fields) => {
      const name = fields.get('name').trim();
      const accounts = next.finance.accounts;
      if (!name || accounts.some(a => a.id !== id && a.name.toLowerCase() === name.toLowerCase())) throw new Error('Nhập tên ví riêng biệt.');
      const opening = Number(fields.get('opening'));
      if (account) Object.assign(accounts.find(a => a.id === id), {name, opening});
      else accounts.push({id: uid(), name, opening, archived: false});
    });
}

function transferDialog() {
  planningDialog('Chuyển tiền trong sổ', accountField('Từ ví','from') + accountField('Đến ví','to','mb') + amountField(),
    'Ghi chuyển tiền', (next, fields) => {
      const from = fields.get('from'), to = fields.get('to'), amount = Number(fields.get('amount'));
      if (from === to) throw new Error('Chọn hai ví khác nhau.');
      if (Finance.snapshot(next,today()).balances.get(from) < amount) throw new Error('Số dư ví chuyển chưa đủ.');
      next.finance.transfers.push({from, to, amount, date: today()});
    });
}

function debtsView() {
  const book = Finance.ledger(state);
  const totals = Finance.snapshot(state,today());
  if (!book.debts.length) return panel('Theo dõi công nợ','',empty('Bạn chưa có khoản vay nào','Thêm khoản vay hoặc cho vay để theo dõi gốc, lãi và ngày hẹn.', 'calendar'));
  return `<div class="cards-grid">${[...totals.debts.values()].map(d => {
    const borrowed = d.kind === 'borrow';
    const overdue = d.remaining && d.deadline < today();
    const log = book.payments.filter(p => p.debt === d.id).reverse().map(p =>
      `${dateText(p.date)} · Gốc ${money(p.principal)} · Lãi ${money(p.interest)} · ${book.accounts.find(a => a.id === p.account).name}`);
    return panel(esc(d.name), `${borrowed ? 'Phải trả' : 'Phải thu'} · ${overdue ? 'Quá hạn' : 'Hạn'} ${dateText(d.deadline)}`,
      `<strong class="goal-value">${money(d.remaining)}</strong><p>Gốc ban đầu ${money(d.principal)}</p>
       ${d.remaining ? planButton('pay-debt',borrowed ? 'Ghi trả nợ' : 'Ghi thu nợ',d.id,true) : '<strong>Đã tất toán</strong>'}
       ${logList(log)}`);
  }).join('')}</div>`;
}

function debtDialog() {
  planningDialog('Thêm công nợ', `<label class="field wide">Tên khoản vay hoặc đối tác<input name="name" maxlength="70" required></label>
    <label class="field">Loại<select name="kind"><option value="borrow">Tôi vay</option><option value="lend">Tôi cho vay</option></select></label>
    ${amountField('Tiền gốc (VND)')}${dateField('Ngày đến hạn','deadline',today())}${accountField()}
    <label class="checkbox wide"><input type="checkbox" name="move">Ghi nhận tiền gốc vào hoặc ra khỏi ví hôm nay</label>
    <small class="wide">Bỏ chọn nếu số dư ví đã bao gồm khoản vay này.</small>`, 'Lưu công nợ', (next,fields) => {
      const name = fields.get('name').trim();
      if (!name) throw new Error('Nhập tên khoản vay.');
      next.finance.debts.push({id: uid(), name, kind: fields.get('kind'), principal: Number(fields.get('amount')),
        deadline: fields.get('deadline'), date: today(), account: fields.has('move') ? fields.get('account') : null});
    });
}

function recordPayment(next, id, account, principal, interest) {
  const debt = Finance.snapshot(next,today()).debts.get(id);
  if (!debt || !debt.remaining || principal > debt.remaining || principal + interest <= 0) {
    throw new Error('Kiểm tra tiền gốc còn lại và số tiền thanh toán.');
  }
  const type = debt.kind === 'borrow' ? 'out' : 'in';
  const tx = interest ? postEntry(next, account, type, interest, 'Khác', 'Lãi · ' + debt.name) : null;
  next.finance.payments.push({debt: id, account, principal, interest, date: today(), tx});
}

function paymentDialog(id) {
  const debt = Finance.snapshot(state,today()).debts.get(id);
  planningDialog(debt.kind === 'borrow' ? 'Ghi trả nợ' : 'Ghi thu nợ',
    `<strong class="wide">${esc(debt.name)} · Còn ${money(debt.remaining)}</strong>
     ${amountField('Tiền gốc (VND)',debt.remaining,'principal',0)}${amountField('Tiền lãi (VND)',0,'interest',0)}
     ${accountField()}<small class="wide">Tiền gốc cập nhật ví và dư nợ. Tiền lãi được tính vào thu chi. Chỉ ghi nếu chưa nhập giao dịch tương ứng từ MB.</small>`,
    'Xác nhận', (next,fields) => recordPayment(next,id,fields.get('account'),Number(fields.get('principal')),Number(fields.get('interest'))));
}

function goalHistory(id) {
  const goal = state.goals.find(g => g.id === id);
  const rows = Finance.ledger(state).history.filter(item => item.goal === id).reverse();
  let balance = goal.saved;
  const lines = rows.map(item => {
    const line = `${dateText(item.date)} · ${item.reason} · ${item.delta > 0 ? '+' : ''}${money(item.delta)} · Còn ${money(balance)}`;
    balance -= item.delta;
    return line;
  });
  if (balance || !lines.length) lines.push('Tích lũy ban đầu ' + money(balance));
  openDialog('Lịch sử tích lũy', `<strong>${esc(goal.name)}</strong>${logList(lines)}`);
}

function goalUseFields() {
  const used = new Set(Finance.ledger(state).history.map(event => event.tx));
  const expenses = state.transactions.filter(row => row.type === 'out' && !used.has(row.id) && row.date <= today());
  const debts = [...Finance.snapshot(state,today()).debts.values()].filter(d => d.kind === 'borrow' && d.remaining);
  return `<div id="goal-use" hidden>
    <label class="field">Cách sử dụng<select name="reason">
      <option value="release">Giải phóng tiền về ví</option><option value="spend">Ghi khoản chi mới</option>
      <option value="link">Gắn khoản chi đã ghi</option><option value="debt">Trả gốc vay</option>
      <option value="adjust">Điều chỉnh số liệu</option></select></label>
    <div id="goal-wallet" hidden>${accountField()}</div>
    <label class="field" id="goal-category" hidden>Danh mục<select name="category">${options(Wallet.expenses)}</select></label>
    <label class="field" id="goal-linked" hidden>Khoản chi cùng số tiền<select name="tx"><option value="">Chọn giao dịch</option>
    ${expenses.reverse().map(row => `<option value="${esc(row.id)}">${dateText(row.date)} · ${esc(row.note || row.category)} · ${money(row.amount)}</option>`).join('')}</select></label>
    <label class="field" id="goal-debt" hidden>Khoản vay<select name="debt"><option value="">Chọn khoản vay</option>
    ${debts.map(d => `<option value="${esc(d.id)}">${esc(d.name)} · ${money(d.remaining)}</option>`).join('')}</select></label>
    <small id="goal-use-hint">Tiền đã nằm trong ví. Thao tác này chỉ giảm phần dành riêng.</small>
  </div>`;
}

function updateGoalUse(form) {
  const reason = form.elements.reason.value;
  $('goal-use').hidden = form.elements.operation.value !== 'subtract';
  $('goal-wallet').hidden = !['spend','debt'].includes(reason);
  $('goal-category').hidden = reason !== 'spend';
  $('goal-linked').hidden = reason !== 'link';
  $('goal-debt').hidden = reason !== 'debt';
  $('goal-use-hint').hidden = reason !== 'release';
}

function applyContribution(next, goal, fields, saved) {
  const delta = saved - goal.saved;
  const reason = delta > 0 ? 'add' : fields.get('reason');
  const labels = {add:'Tích lũy thêm', release:'Giải phóng về ví', spend:'Chi từ quỹ', link:'Gắn khoản chi', debt:'Trả gốc vay', adjust:'Điều chỉnh'};
  let tx = null;
  if (reason === 'spend') tx = postEntry(next,fields.get('account'),'out',-delta,fields.get('category'),'Chi từ quỹ ' + goal.name);
  if (reason === 'link') {
    tx = fields.get('tx');
    if (!next.transactions.some(row => row.id === tx && row.type === 'out' && row.amount === -delta)) {
      throw new Error('Chọn khoản chi có số tiền bằng số trừ khỏi quỹ.');
    }
  }
  if (reason === 'debt') recordPayment(next,fields.get('debt'),fields.get('account'),-delta,0);
  next.finance.history.push({goal: goal.id, name: goal.name, date: today(), delta, reason: labels[reason], tx});
  next.goals.find(row => row.id === goal.id).saved = saved;
}

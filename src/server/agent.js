'use strict';

const {randomUUID} = require('node:crypto');
const Wallet = require('../shared/model');
const Finance = require('../shared/finance');

const fold = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d')
  .replace(/[^\p{L}\d]+/gu,' ').trim();
const money = n => n.toLocaleString('vi-VN') + ' ₫';
const dateLabel = value => value.split('-').reverse().join('/');
const digits = ['khong','mot','hai','ba','bon','nam','sau','bay','tam','chin'];

function spokenAmount(words) {
  let total = 0, group = 0, digit = 0;
  for (const word of words.split(' ')) {
    if (digits.includes(word)) digit = digits.indexOf(word);
    else if (word === 'tu') digit = 4;
    else if (word === 'lam') digit = 5;
    else if (word === 'tram') { group += digit * 100; digit = 0; }
    else if (word === 'muoi') { group += (digit || 1) * 10; digit = 0; }
    else if (['nghin','ngan','trieu'].includes(word)) {
      total += (group + digit) * (word === 'trieu' ? 1000000 : 1000);
      group = digit = 0;
    }
  }
  return total + group + digit;
}

function extractAmount(input) {
  const text = input.normalize('NFC').replace(/\d{1,2}\/\d{1,2}(?:\/\d{4})?/g,' ');
  if (/(?:^|\s)-\s*\d|(?:^|\s)âm\s|\brưỡi(?=\s|$|[.,!?])/iu.test(text)) return {};
  const pattern = /(?<![\p{L}\d])(?:\d{1,3}(?:[., ]\d{3})+|\d+(?:[.,]\d{1,2})?)\s*(?:triệu|trieu|tr|nghìn|ngàn|nghin|ngan|k|vnd|đồng|đ)?(?![\p{L}\d])/giu;
  const parts = [...text.matchAll(pattern)];
  if (parts.length > 1) return {};
  if (parts.length) {
    const raw = parts[0][0].trim();
    const unit = /(?:triệu|trieu|tr|nghìn|ngàn|nghin|ngan|k)$/iu.test(raw);
    if (!unit && /[.,]\d{1,2}$/.test(raw)) return {};
    const normalized = raw.replace(/(?<=\d) (?=\d)/g,'');
    const amount = Wallet.parseQuick(normalized)?.amount;
    return {amount,raw};
  }
  const match = text.match(/(?:^|\s)((?:(?:không|một|mốt|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín|mười|mươi|trăm|linh|lẻ|triệu|nghìn|ngàn)\s+)*(?:triệu|nghìn|ngàn))(?=\s|$|[.,!?])/iu);
  return match ? {amount:spokenAmount(fold(match[1])),raw:match[1]} : {};
}

const pages = {home:'tong quan',transactions:'thu chi',wallets:'vi cua toi',goals:'muc tieu',budgets:'ngan sach',
  reports:'bao cao',debts:'cong no',profile:'ho so',settings:'cai dat',recurring:'giao dich dinh ky'};
const kinds = ['transfer','borrow','lend','pay','collect','removeDebt','income','expense','edit','remove','goal','save','withdraw','budget'];

function mentionsGoal(question) {
  const q = fold(question.normalize('NFC').replace(/quý/giu,'quarter'));
  return /\b(quy|muc tieu|muc tiet kiem|khoan tiet kiem|tich luy|so tiet kiem|tien tiet kiem|vao tiet kiem|tu tiet kiem|ke hoach tiet kiem)\b/.test(q);
}

function readOnly(question) {
  return /\b(neu|gia su|bao nhieu|tai sao|the nao|co nen|bao lau|khi nao|bao gio|duoc khong|nen mua|du bao|khong muon|dung|huy|no ai|con no gi|no nhung ai|no nao|duoc may|con thieu|tien do|ra sao|da tang|da giam|khong them|khong rut)\b/.test(fold(question));
}

function detect(question) {
  const q = fold(question);
  if (/^(?:hay |giup toi |toi muon )?(?:mo|vao|di den|chuyen den trang) /.test(q)) {
    if (/\b(vay va cho vay|vay cho vay)\b/.test(q)) return {page:'debts'};
    const page = Object.keys(pages).find(key => q.includes(pages[key]));
    if (page) return {page};
  }
  if (readOnly(question)) return null;
  if (/\b(tao|lap|them) (?:moi )?(muc tieu|quy moi)\b/.test(q)) return {kind:'goal'};
  // A goal name can itself contain an action, e.g. "Trả nợ" or "Mua xe".
  if (mentionsGoal(question)) {
    if (/\b(xoa|tang len|giam con|dat lai)\b/.test(q)) return null;
    if (/\b(rut|tru|bot|giam|lay ra)\b/.test(q)) return {kind:'withdraw'};
    if (/\b(them|nap|bo vao|de danh|tang|cong|gop|bo sung|cat vao)\b/.test(q)) return {kind:'save'};
    return null;
  }
  if (/\bxoa\b/.test(q)) {
    if (/\b(no|vay)\b/.test(q)) return {kind:'removeDebt'};
    if (/\b(giao dich|khoan chi|khoan thu)\b/.test(q)) return {kind:'remove'};
    return null;
  }
  if (/\b(sua|doi|dieu chinh) (?:so tien |khoan |giao dich)/.test(q)) return {kind:'edit'};
  if (/\bchuyen\b/.test(q) && /\b(sang|den|qua|vao|tu vi|giua vi)\b/.test(q)) return {kind:'transfer'};
  if (/\b(dat|tao|cap nhat|them)\b.*\b(ngan sach|han muc)\b/.test(q)) return {kind:'budget'};
  if (/\b(thu no|tra toi|tra minh|tra cho toi)\b/.test(q)) return {kind:'collect'};
  if (/\b(tra no|tra ban|tra goc|tra het|tat toan|toi tra|vua tra)\b/.test(q)) return {kind:'pay'};
  const loan = question.match(/(?:^|\s)cho\s+(.+?)\s+(?:vay|mượn)(?=\s|$|[:,.-])/iu);
  if (loan) return {kind:['toi','minh'].includes(fold(loan[1])) ? 'borrow' : 'lend'};
  if (/\b(vay toi|no toi|cho vay)\b/.test(q)) return {kind:'lend'};
  if (/\b(toi no|toi vay|minh no|them no|them khoan vay|ghi no|minh vay)\b/.test(q)) return {kind:'borrow'};
  if (/\b(them khoan thu|ghi thu|nhan luong|nhan duoc|thu nhap moi|vua nhan)\b/.test(q)) return {kind:'income'};
  if (/\b(ghi chi|them khoan chi|them chi tieu)\b/.test(q)) return {kind:'expense'};
  if (extractAmount(question).amount && (![null, 'Khác'].includes(Wallet.parseQuick(question)?.category ?? null) ||
    /\b(an|mua|het|chi|grab|uong|tra tien|xang|ca phe|luong)\b/.test(q))) {
    return {kind:Wallet.parseQuick(question)?.type === 'in' || /\bluong\b/.test(q) ? 'income' : 'expense'};
  }
  return null;
}

function deadline(text,today) {
  if (fold(text).includes('cuoi thang')) {
    const [year,month] = today.split('-').map(Number);
    return Wallet.localDate(new Date(year,month,0,12));
  }
  const parts = text.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  if (!parts) return;
  const date = (parts[3] || today.slice(0,4)) + '-' + parts[2].padStart(2,'0') + '-' + parts[1].padStart(2,'0');
  if (Wallet.validDate(date)) return date;
}

function named(items, text) {
  const q = ' ' + fold(text).replace(/\bmo mo\b/g,'momo').replace(/\bem bi\b/g,'mb') + ' ';
  const matches = items.filter(item => q.includes(' ' + fold(item.name) + ' ') ||
    (item.id === 'mb' && q.includes(' mb ')));
  return matches.length === 1 ? matches[0].id : undefined;
}

function start(kind, question, today, state) {
  const {amount,raw} = extractAmount(question);
  const draft = {kind,question,amount,deadline:deadline(question,today)};
  const accounts = Finance.ledger(state).accounts.filter(a => !a.archived);
  if (kind === 'transfer') {
    const [left,right] = fold(question).split(/\b(?:sang|den|qua|vao)\b/);
    draft.from = named(accounts,left);
    if (right) draft.to = named(accounts,right);
  } else draft.account = named(accounts,question);
  const prefix = (raw ? question.slice(0,question.indexOf(raw)) : question).trim();
  if (kind === 'goal') draft.name = prefix.replace(/^.*?(?:mục tiêu|quỹ mới)\s*/iu,'').trim();
  if (kind === 'borrow' || kind === 'lend') {
    draft.name = prefix.replace(/^(?:thêm |ghi |cho )?(?:tôi |mình )?(?:nợ|vay|cho vay|cho|khoản vay)\s+/iu,'')
      .replace(/\s+(?:vay tôi|nợ tôi|vay|số tiền)$/iu,'').trim();
    if (kind === 'lend') {
      const borrower = prefix.match(/(?:^|\s)cho\s+(.+?)\s+(?:vay|mượn)(?:\s+số tiền)?\s*[:,-]?$/iu);
      if (borrower) draft.name = borrower[1].trim();
    } else if (/\bcho (toi|minh) (vay|muon)$/.test(fold(prefix))) {
      draft.name = prefix.replace(/(?:^|\s)cho\s+(?:tôi|toi|mình|minh)\s+(?:vay|mượn)$/iu,'').trim();
    }
  }
  if (draft.name && (draft.name === prefix && kind !== 'lend' || draft.name.length > 80)) draft.name = '';
  return draft;
}

function prepare(state,draft,today,month,reply,choice) {
  const next = structuredClone(state);
  const book = next.finance = Finance.ledger(next);
  const totals = Finance.snapshot(next,today);
  const accounts = book.accounts.filter(a => !a.archived);
  const {kind,question} = draft;
  const ask = (key,message,options = []) => {
    draft.waiting = key;
    return {message,choices:options.map(item => ({id:item.id,label:item.label || item.name}))};
  };
  if (draft.waiting) {
    const key = draft.waiting;
    if (key === 'amount') draft.amount = extractAmount(reply).amount;
    else if (key === 'deadline') draft.deadline = deadline(reply,today);
    else if (key === 'name') draft.name = reply.trim().slice(0,80);
    else {
      const items = draft.options;
      const answer = fold(reply);
      const labels = choice ? [] : items.filter(item => fold(item.label) === answer);
      const id = choice || (labels.length === 1 ? labels[0].id : named(items,reply));
      const picked = items.find(item => item.id === id);
      if (!picked) return ask(key,'Hãy chọn một mục trong danh sách.',items);
      draft[key] = picked.id;
    }
    delete draft.waiting;
    delete draft.options;
  }
  const choose = (key,message,items) => {
    if (!items.length) return {message:'Sổ chưa có mục phù hợp để thực hiện thao tác này.'};
    draft.options = items.map(item => ({id:item.id,name:item.name,label:item.label || item.name}));
    return ask(key,message,draft.options);
  };
  const account = id => accounts.find(a => a.id === id);
  const preview = (message, destructive = false) => ({message,next,destructive});
  const {amount} = draft;
  if (kind === 'remove' || kind === 'edit') {
    const linked = new Set([...book.history,...book.payments].map(entry => entry.tx));
    const rows = next.transactions.filter(row => row.source === 'manual' && row.date.startsWith(month) &&
      !linked.has(row.id)).reverse();
    if (!draft.tx) return choose('tx','Chọn giao dịch nhập tay trong tháng báo cáo.',rows.map(row =>
      ({id:row.id,name:row.note || row.category,label:dateLabel(row.date) + ' · ' + (row.note || row.category) + ' · ' + money(row.amount)})));
    const tx = rows.find(row => row.id === draft.tx);
    if (!tx) return {message:'Giao dịch đã thay đổi.'};
    const label = (tx.note || tx.category) + ' · ' + dateLabel(tx.date) + ' · ' + money(tx.amount);
    if (kind === 'remove') {
      next.transactions = next.transactions.filter(row => row.id !== tx.id);
      book.assignments = book.assignments.filter(item => item.tx !== tx.id);
      return preview('Xóa giao dịch ' + label + '?',true);
    }
    if (!Wallet.validAmount(amount)) return ask('amount','Số tiền mới là bao nhiêu?');
    tx.amount = amount;
    return preview('Sửa giao dịch ' + label + ' thành ' + money(amount) + '.');
  }
  if (['pay','collect','removeDebt'].includes(kind)) {
    const debts = [...totals.debts.values()].filter(d => kind === 'removeDebt' ||
      (d.remaining && d.kind === (kind === 'pay' ? 'borrow' : 'lend')));
    draft.debt ??= named(debts,question);
    if (!draft.debt) return choose('debt','Bạn muốn xử lý khoản nào?',debts.map(d => ({...d,
      label:d.name + ' · ' + (d.kind === 'borrow' ? 'Vay' : 'Cho vay') + ' · ' + money(d.remaining) + ' · ' + dateLabel(d.deadline)})));
    const d = totals.debts.get(draft.debt);
    if (kind === 'removeDebt') {
      if (!draft.resolve) return choose('resolve','Bạn muốn xử lý khoản ' + d.name + ' thế nào?',[
        {id:'settle',name:'Đã thanh toán hết'},{id:'delete',name:'Xóa bản ghi nhập sai'}]);
      if (draft.resolve === 'delete') {
        if (book.payments.some(p => p.debt === d.id)) return {message:'Khoản này đã có lịch sử thanh toán. Ví Nhỏ giữ lại bản ghi để bảo toàn lịch sử.'};
        book.debts = book.debts.filter(item => item.id !== d.id);
        const impact = d.account ? ' Số dư ví ' + book.accounts.find(a=>a.id===d.account).name +
          ' sẽ thay đổi ' + money(d.kind === 'borrow' ? -d.principal : d.principal) + '.' : '';
        return preview('Xóa khoản ' + (d.kind === 'borrow' ? 'vay ' : 'cho vay ') + d.name + ' · ' + money(d.principal) + '?' + impact,true);
      }
    }
    const principal = draft.resolve === 'settle' || /\b(tra het|tat toan)\b/.test(fold(question)) ? d.remaining : amount;
    if (!d.remaining) return {message:'Khoản này đã tất toán.'};
    if (!Wallet.validAmount(principal) || principal > d.remaining) return ask('amount','Nhập tiền gốc tối đa ' + money(d.remaining) + '.');
    if (!draft.account) return choose('account','Chọn ví thanh toán.',accounts);
    book.payments.push({debt:d.id,account:draft.account,principal,interest:0,date:today,tx:null});
    return preview((d.kind === 'borrow' ? 'Trả gốc ' : 'Thu gốc ') + d.name + ' · ' + money(principal) + ' · ' +
      account(draft.account).name + '. Dư nợ còn ' + money(d.remaining-principal) + '.');
  }
  if (!Wallet.validAmount(amount)) return ask('amount','Bạn muốn ghi bao nhiêu tiền? Nhập một số tiền, ví dụ 50.000 đồng.');
  if (kind === 'transfer') {
    if (!draft.from) return choose('from','Chuyển từ ví nào?',accounts);
    if (!draft.to || draft.to === draft.from) return choose('to','Chuyển đến ví nào?',accounts.filter(a => a.id !== draft.from));
    const balance = totals.balances.get(draft.from);
    if (balance <= 0) return {message:'Ví ' + account(draft.from).name + ' đang có số dư ' + money(balance) + ' trong sổ. Hãy đối chiếu số dư trước khi ghi chuyển ví.'};
    if (amount > balance) return ask('amount','Ví ' + account(draft.from).name + ' còn ' + money(balance) + '. Hãy nhập số nhỏ hơn hoặc hủy.');
    book.transfers.push({from:draft.from,to:draft.to,date:today,amount});
    return preview('Ghi chuyển nội bộ ' + money(amount) + ' từ ' + account(draft.from).name + ' sang ' + account(draft.to).name +
      '. Sau chuyển hai ví lần lượt còn ' + money(balance-amount) + ' và ' + money(totals.balances.get(draft.to)+amount) + '. Chỉ cập nhật sổ.');
  }
  if (['goal','borrow','lend'].includes(kind)) {
    if (!draft.name) return ask('name',kind === 'goal' ? 'Bạn đặt tên mục tiêu là gì?' : 'Tên người hoặc khoản vay là gì?');
    if (!draft.deadline) return ask('deadline','Ngày đến hạn là ngày nào? Nhập ngày/tháng/năm hoặc nói “cuối tháng này”.');
    const label = draft.name + ' · ' + money(amount) + ' · hạn ' + dateLabel(draft.deadline);
    if (kind === 'goal') {
      next.goals.push({id:randomUUID(),name:draft.name,target:amount,saved:0,deadline:draft.deadline});
      return preview('Tạo mục tiêu ' + label + '.');
    }
    if (!draft.account) return choose('account','Ví nào ghi nhận khoản vay này?',[
      {id:'__existing',name:'Đã bao gồm trong số dư'},...accounts]);
    const id = draft.account === '__existing' ? null : draft.account;
    book.debts.push({id:randomUUID(),kind,name:draft.name,principal:amount,date:today,deadline:draft.deadline,account:id});
    return preview((kind === 'borrow' ? 'Ghi vay ' : 'Ghi cho vay ') + label + '. ' +
      (id ? account(id).name + (kind === 'borrow' ? ' tăng ' : ' giảm ') + money(amount) : 'Đã bao gồm trong số dư') + '.');
  }
  if (kind === 'save' || kind === 'withdraw') {
    if (!next.goals.length) return {message:'Bạn chưa có mục tiêu tiết kiệm. Hãy tạo mục tiêu trước khi cập nhật tích lũy.'};
    draft.goal ??= named(next.goals,question);
    if (!draft.goal) return choose('goal','Chọn mục tiêu tiết kiệm.',next.goals);
    const goal = next.goals.find(g => g.id === draft.goal);
    const delta = kind === 'save' ? amount : -amount;
    if (goal.saved + delta < 0 || goal.saved + delta > Wallet.limit) return ask('amount','Số tiền chưa hợp lệ. Quỹ đang có ' + money(goal.saved) + '.');
    goal.saved += delta;
    const reason = delta > 0 ? 'Tích lũy thêm' : 'Giải phóng về ví';
    book.history.push({goal:goal.id,name:goal.name,date:today,delta,reason,tx:null});
    return preview(reason + ' · ' + goal.name + ' · ' + money(amount) + '. Quỹ sau cập nhật ' + money(goal.saved) + '.');
  }
  const type = kind === 'income' ? 'in' : 'out';
  const categories = type === 'in' ? Wallet.income : Wallet.expenses;
  const quick = Wallet.parseQuick(question,today);
  draft.category ??= categories.find(c => (' '+fold(question)+' ').includes(' '+fold(c)+' '));
  if (!draft.category && quick?.type === type && quick.category !== 'Khác') draft.category = quick.category;
  if (!draft.category) return choose('category','Chọn danh mục.',categories.map(name => ({id:name,name})));
  if (kind === 'budget') {
    const target = fold(question).includes('thang nay') ? today.slice(0,7) : month;
    const old = next.budgets.find(b => b.month === target && b.category === draft.category);
    const before = old ? ' từ ' + money(old.cap) : '';
    if (old) old.cap = amount;
    else next.budgets.push({month:target,category:draft.category,cap:amount});
    return preview('Đặt ngân sách ' + draft.category + ' tháng ' + target + before + ' thành ' + money(amount) + '.');
  }
  if (!draft.account) return choose('account','Ghi vào ví nào?',accounts);
  const id = randomUUID();
  const date = quick?.date ?? today;
  next.transactions.push({id,type,date,amount,category:draft.category,note:question.slice(0,100),source:'manual'});
  if (draft.account !== 'cash') book.assignments.push({tx:id,account:draft.account});
  return preview((type === 'in' ? 'Thu ' : 'Chi ') + money(amount) + ' · ' + draft.category + ' · ' + account(draft.account).name + ' · ' + dateLabel(date) + '.');
}

module.exports = {detect,start,prepare,kinds,extractAmount,mentionsGoal,readOnly};

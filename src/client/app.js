'use strict';

// Views consume pure financial functions; wallet writes share the same revision.
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const money = value => new Intl.NumberFormat('vi-VN', {style:'currency',currency:'VND'}).format(value || 0);
const number = value => new Intl.NumberFormat('vi-VN', {maximumFractionDigits:1}).format(value);
const dateText = value => value.split('-').reverse().join('/');
const monthText = value => value.slice(5) + '/' + value.slice(0, 4);
const today = () => Wallet.localDate();
const uid = () => crypto.randomUUID();
const clone = value => structuredClone(value);
const options = (items, selected) => items.map(v => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(v)}</option>`).join('');
const categoryIcon = name => ({'Ăn uống':'food','Nhà ở':'home','Học tập':'book','Di chuyển':'swap','Lương':'wallet','Trợ cấp':'in'})[name] || 'wallet';
let state, user, revision = 0, saving = false, month = today().slice(0, 7), page = 'home', toastTimer;
let search = '', category = 'all', typeFilter = 'all', sourceFilter = 'all', sort = 'date-desc', tablePage = 1;
let pendingAuth = null, pendingSecurity = null, resendTimer = null, sensitiveTimer = null, dialogCleanup = null;
let bankSnapshot, bankStatusRequest;
let listening = null;
let readAloud = false;
let activeCommand = false;

const voiceAvailable = typeof bindVoice === "function";
let assistantChats = new Map(), assistantUseAi = false;
const assistantPrompts = [
  'Tháng này mình thu chi ra sao?',
  'Danh mục nào chi nhiều nhất?',
  'Danh mục nào tăng nhiều nhất so với tháng trước?',
  'Ngân sách nào sắp vượt?',
  'Tôi có mục tiêu tiết kiệm nào?',
  'Số dư và tài sản ròng của tôi?',
  'Sức khỏe tài chính của tôi ra sao?',
  'Nếu mua điện thoại 5 triệu thì sao?',
  'Tôi còn nợ bao nhiêu?',
  'Tôi nên cắt giảm khoản nào?',
  'Bao lâu để hoàn thành mục tiêu?'
];
const pageInfo = {
  wallets: ['Ví của tôi','Số dư và tài sản','Đối chiếu từng ví và theo dõi các khoản chuyển nội bộ.'],
  debts: ['Vay & cho vay','Các khoản công nợ','Theo dõi gốc, lãi và hạn thanh toán.'],
  assistant: ['Trợ lý tài chính','Hỏi về sổ của bạn','Chọn tháng để phân tích thu chi và thử các kịch bản.'],
  home: ['Tổng quan','Tổng quan tài chính','Một góc nhìn rõ ràng hơn về tiền và những kế hoạch của bạn.'],
  transactions: ['Thu & chi','Mỗi giao dịch, một câu chuyện','Ghi lại hôm nay để hiểu hơn về thói quen tài chính của mình.'],
  budgets: ['Ngân sách','Chi tiêu có kế hoạch','Đặt giới hạn phù hợp và dành chỗ cho những điều quan trọng.'],
  goals: ['Mục tiêu tiết kiệm','Biến dự định thành hiện thực','Từng khoản nhỏ hôm nay, từng bước gần hơn đến mục tiêu.'],
  recurring: ['Giao dịch định kỳ','Những khoản quen thuộc','Ghi nhận nhanh thu nhập và chi phí lặp lại mỗi tháng.'],
  reports: ['Báo cáo & phân tích','Hiểu những con số của bạn','Nhìn lại dòng tiền, nhận ra xu hướng và chủ động điều chỉnh.'],
  profile: ['Hồ sơ & bảo mật','Thông tin và bảo mật tài khoản','Cập nhật hồ sơ, xác minh email và kiểm soát mật khẩu của bạn.'],
  settings: ['Dữ liệu & tài khoản','Sổ tài chính của riêng bạn','Chủ động quản lý dữ liệu, bản sao lưu và quyền riêng tư.']
};

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = Icons(el.dataset.icon); });
}

function stopResendTimer() {
  clearInterval(resendTimer);
  resendTimer = null;
}

function clearPendingAuth() {
  stopResendTimer();
  clearTimeout(sensitiveTimer);
  sensitiveTimer = null;
  if (pendingAuth?.password) pendingAuth.password = '';
  pendingAuth = null;
}

function clearPendingSecurity() {
  stopResendTimer();
  clearTimeout(sensitiveTimer);
  sensitiveTimer = null;
  if (pendingSecurity?.currentPassword) pendingSecurity.currentPassword = '';
  pendingSecurity = null;
}

function armAuthExpiry() {
  clearTimeout(sensitiveTimer);
  const expected = pendingAuth;
  sensitiveTimer = setTimeout(() => {
    if (pendingAuth !== expected) return;
    const kind = pendingAuth?.kind;
    clearPendingAuth();
    if (kind === 'forgot') showForgot('Phiên xác minh đã hết hạn. Hãy yêu cầu mã mới.');
    else showAuth(true,'Phiên xác minh đã hết hạn. Hãy đăng ký lại.');
  }, Math.max(1, Number(pendingAuth?.expiresIn) || 600) * 1000);
}

function armSecurityExpiry() {
  clearTimeout(sensitiveTimer);
  const expected = pendingSecurity;
  sensitiveTimer = setTimeout(() => {
    if (pendingSecurity !== expected) return;
    clearPendingSecurity();
    if ($('dialog').open) $('dialog').close();
    toast('Phiên xác minh đã hết hạn. Hãy thực hiện lại yêu cầu.');
  }, Math.max(1, Number(pendingSecurity?.expiresIn) || 600) * 1000);
}

function challengeData(result) {
  if (!result || typeof result.challengeId !== 'string' || !result.challengeId ||
      !Number.isFinite(result.expiresIn) || !Number.isFinite(result.resendAfter)) {
    throw new Error('Máy chủ không trả về phiên xác minh hợp lệ. Vui lòng thử lại.');
  }
  return {challengeId: result.challengeId, expiresIn: result.expiresIn,
    resendAfter: result.resendAfter, message: typeof result.message === 'string' ? result.message : 'Mã xác minh đã được gửi.'};
}

function startResendCountdown(button, seconds) {
  stopResendTimer();
  let remaining = Math.max(0, Math.ceil(Number(seconds) || 0));
  const update = () => {
    if (!button.isConnected) return stopResendTimer();
    button.disabled = remaining > 0;
    button.textContent = remaining > 0 ? `Gửi lại sau ${remaining}s` : 'Gửi lại mã';
    if (remaining <= 0) stopResendTimer(); else remaining -= 1;
  };
  update();
  if (remaining >= 0 && button.disabled) resendTimer = setInterval(update, 1000);
}

const otpField = '<label class="field">Mã xác minh 6 số<input class="otp-input" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required aria-describedby="otp-help" placeholder="000000"></label>';
const passwordInput = (label, name, autocomplete, minimum = 12, placeholder = 'Tối thiểu 12 ký tự') =>
  `<label class="field">${label}<input name="${name}" type="password" data-password autocomplete="${autocomplete}" minlength="${minimum}" maxlength="128" required placeholder="${placeholder}"></label>`;
const passwordToggle = '<label class="checkbox password-toggle"><input type="checkbox" data-password-toggle>Hiện mật khẩu</label>';

function bindPasswordToggle(root) {
  const toggle = root.querySelector('[data-password-toggle]');
  if (!toggle) return;
  toggle.onchange = () => root.querySelectorAll('input[data-password]').forEach(input => {
    input.type = toggle.checked ? 'text' : 'password';
  });
}

function matchingPasswords(form) {
  const password = form.elements.newPassword?.value ?? form.elements.password?.value ?? '';
  const confirmation = form.elements.confirmPassword?.value ?? '';
  if (confirmation && password !== confirmation) throw new Error('Mật khẩu xác nhận chưa khớp.');
}

function initials(name) {
  return String(name || 'VN').trim().split(/\s+/).slice(-2).map(value => value[0] || '').join('').toUpperCase() || 'VN';
}

function updateUser(next) {
  user = next;
  $('user-name').textContent = user.name;
  $('user-avatar').textContent = initials(user.name);
}

function commit(next, message) {
  return saveWallet('state', 'PUT', {state: Wallet.validateState(next)}, message);
}

async function saveWallet(path, method, body, message = 'Đã lưu thay đổi.') {
  if (saving) throw new Error('Một thao tác đang được lưu. Vui lòng đợi.');
  saving = true;
  $('sync-status').textContent = 'Đang lưu…';
  try {
    const result = await Api.request(path, method, {...body, revision});
    state = result.state;
    revision = result.revision;
    assistantChats = new Map();
    render();
    toast(typeof message === 'function' ? message(result) : message);
    return result;
  } catch (error) {
    if (error.code === 'revision_conflict') {
      const fresh = await Api.request('state');
      state = fresh.state;
      revision = fresh.revision;
      $('dialog').close();
      render();
      toast('Sổ vừa thay đổi ở nơi khác. Đã tải bản mới nhất; hãy thực hiện lại thao tác.');
    }
    if (error.status === 401) showAuth(false, 'Phiên đã hết hạn. Vui lòng đăng nhập lại.');
    throw error;
  } finally {
    saving = false;
    $('sync-status').innerHTML = '<span class="status-dot"></span>Đã đồng bộ';
  }
}

function showAuth(register = false, message = '', messageKind = 'error', email = '') {
  if (voiceAvailable) stopVoice();
  readAloud = false;
  clearPendingAuth();
  clearPendingSecurity();
  bankSnapshot = undefined;
  bankStatusRequest = undefined;
  assistantChats = new Map();
  assistantUseAi = false;
  if ($('dialog').open) $('dialog').close();
  const isRegister = register === true || register === 'register';
  $('application').hidden = true;
  $('auth-screen').hidden = false;
  const success = message && messageKind === 'success' ? `<div class="auth-notice" role="status">${esc(message)}</div>` : '';
  $('auth-content').innerHTML = `<span class="eyebrow">CHÀO MỪNG ĐẾN VỚI VÍ NHỎ</span><h2>${isRegister ? 'Bắt đầu hành trình của bạn' : 'Rất vui được gặp bạn.'}</h2><p>${isRegister ? 'Tạo một không gian riêng cho tài chính cá nhân.' : 'Đăng nhập để tiếp tục chăm sóc tài chính của mình.'}</p>${success}
    <form class="auth-form" id="auth-form">${isRegister ? '<label class="field">Tên của bạn<input name="name" autocomplete="name" maxlength="80" required placeholder="Nguyễn Minh An"></label>' : ''}
      <label class="field">Email<input name="email" type="email" autocomplete="${isRegister ? 'email' : 'username'}" maxlength="254" required placeholder="ban@example.com" value="${esc(email)}"></label>
      ${passwordInput('Mật khẩu','password',isRegister ? 'new-password' : 'current-password',isRegister ? 12 : 1,isRegister ? 'Tối thiểu 12 ký tự' : 'Nhập mật khẩu Ví Nhỏ')}
      ${isRegister ? passwordInput('Xác nhận mật khẩu','confirmPassword','new-password',12,'Nhập lại mật khẩu mới') : ''}
      ${passwordToggle}<div class="error" id="auth-error" role="alert">${messageKind === 'error' ? esc(message) : ''}</div><button class="primary" type="submit">${isRegister ? 'Tiếp tục xác minh email' : 'Đăng nhập'} ${Icons('arrow')}</button>
    </form>${isRegister ? '' : '<button id="forgot-password" type="button" class="text-button auth-forgot">Quên mật khẩu?</button>'}<div class="auth-switch">${isRegister ? 'Đã có tài khoản?' : 'Lần đầu đến đây?'}<button id="auth-switch" class="text-button" type="button">${isRegister ? 'Đăng nhập' : 'Tạo tài khoản'}</button></div>
    <div class="auth-separator">hoặc trải nghiệm trước</div><button id="try-demo" class="secondary auth-demo">${Icons('sprout')} Khám phá với dữ liệu mẫu</button><p class="auth-privacy">${Icons('shield')} Sổ của mỗi tài khoản được lưu riêng trên máy chủ đang chạy ứng dụng. Demo tạo không gian mô phỏng riêng; không kết nối ngân hàng.</p>`;
  if (!isRegister) {
    $('auth-content').insertAdjacentHTML('beforeend',`<details><summary>Dùng mã thử sổ của nhóm</summary>
      <form id="team-join" class="auth-form">
        <label class="field">Mã dùng một lần<input name="code" autocomplete="off" required maxlength="32"></label>
        <div class="error" role="alert"></div><button class="secondary" type="submit">Mở bản sao riêng</button>
      </form></details>`);
    bindForm('team-join',async fields => {
      activate(await Api.request('team/join','POST',{code:fields.get('code')}));
      toast('Bạn đang thử trên bản sao riêng. Thay đổi không ảnh hưởng sổ gốc.');
    });
  }
  const form = $('auth-form');
  bindPasswordToggle(form);
  $('auth-switch').onclick = () => showAuth(!isRegister, '', 'error', form.elements.email.value);
  $('forgot-password')?.addEventListener('click', () => showForgot('', form.elements.email.value));
  bindForm('auth-form', async fields => {
    if (isRegister) matchingPasswords(form);
    const payload = {email: fields.get('email'), password: fields.get('password')};
    if (isRegister) payload.name = fields.get('name');
    if (!isRegister) return activate(await Api.request('login', 'POST', payload));
    const challenge = challengeData(await Api.request('register', 'POST', payload));
    pendingAuth = {kind: 'register', name: payload.name, email: payload.email, password: payload.password, ...challenge};
    armAuthExpiry();
    showRegistrationOtp();
  });
  $('try-demo').onclick = async event => {
    event.currentTarget.disabled = true;
    $('auth-error').textContent = '';
    try { activate(await Api.request('demo', 'POST', {})); }
    catch (error) { $('auth-error').textContent = error.message; }
    finally { if ($('try-demo')) $('try-demo').disabled = false; }
  };
  form.elements.email.focus();
}

function showRegistrationOtp() {
  if (pendingAuth?.kind !== 'register') return showAuth(true);
  $('auth-content').innerHTML = `<span class="eyebrow">XÁC MINH EMAIL</span><h2>Kiểm tra hộp thư của bạn</h2><p>Yêu cầu xác minh cho <strong>${esc(pendingAuth.email)}</strong> đã được tiếp nhận. Kiểm tra hộp thư và thư rác; mã có hiệu lực trong ${Math.ceil(pendingAuth.expiresIn / 60)} phút. Nếu email đã có tài khoản, hãy đăng nhập hoặc chọn quên mật khẩu.</p>
    <div class="auth-notice" id="otp-status" role="status">${esc(pendingAuth.message)}</div><form class="auth-form" id="otp-form">${otpField}<small id="otp-help" class="field-help">Không chia sẻ mã này với bất kỳ ai.</small><div class="error" role="alert"></div><button class="primary" type="submit">Xác minh và tạo tài khoản ${Icons('arrow')}</button></form>
    <div class="otp-actions"><button id="resend-code" class="secondary" type="button">Gửi lại mã</button><button id="otp-back" class="text-button" type="button">Quay lại đăng ký</button></div>`;
  bindForm('otp-form', async fields => {
    const code = fields.get('code').trim();
    if (!/^\d{6}$/.test(code)) throw new Error('Mã xác minh phải gồm đúng 6 chữ số.');
    const result = await Api.request('register/verify', 'POST', {challengeId: pendingAuth.challengeId, code});
    clearPendingAuth();
    activate(result);
  });
  const resend = $('resend-code');
  resend.onclick = async () => {
    resend.disabled = true;
    $('otp-form').querySelector('.error').textContent = '';
    try {
      const next = challengeData(await Api.request('register', 'POST', {
        name: pendingAuth.name, email: pendingAuth.email, password: pendingAuth.password
      }));
      Object.assign(pendingAuth, next);
      armAuthExpiry();
      $('otp-status').textContent = next.message;
      startResendCountdown(resend, next.resendAfter);
    } catch (error) {
      $('otp-form').querySelector('.error').textContent = error.message;
      resend.disabled = false;
    }
  };
  $('otp-back').onclick = () => showAuth(true);
  startResendCountdown(resend, pendingAuth.resendAfter);
  $('otp-form').elements.code.focus();
}

function showForgot(message = '', email = '') {
  clearPendingAuth();
  clearPendingSecurity();
  if ($('dialog').open) $('dialog').close();
  $('application').hidden = true;
  $('auth-screen').hidden = false;
  $('auth-content').innerHTML = `<span class="eyebrow">KHÔI PHỤC TÀI KHOẢN</span><h2>Quên mật khẩu?</h2><p>Nhập email tài khoản. Nếu có tài khoản phù hợp, bạn sẽ nhận được mã để đặt mật khẩu mới.</p>
    <form class="auth-form" id="forgot-form"><label class="field">Email<input name="email" type="email" autocomplete="email" maxlength="254" required placeholder="ban@example.com" value="${esc(email)}"></label><div class="error" role="alert">${esc(message)}</div><button class="primary" type="submit">Gửi mã khôi phục ${Icons('arrow')}</button></form><button id="forgot-back" type="button" class="text-button auth-back">Quay lại đăng nhập</button>`;
  bindForm('forgot-form', async fields => {
    const email = fields.get('email');
    const challenge = challengeData(await Api.request('password/forgot', 'POST', {email}));
    pendingAuth = {kind: 'forgot', email, ...challenge};
    armAuthExpiry();
    showResetPassword();
  });
  $('forgot-back').onclick = () => showAuth(false, '', 'error', $('forgot-form').elements.email.value);
  $('forgot-form').elements.email.focus();
}

function showResetPassword() {
  if (pendingAuth?.kind !== 'forgot') return showForgot();
  $('auth-content').innerHTML = `<span class="eyebrow">ĐẶT LẠI MẬT KHẨU</span><h2>Nhập mã xác minh</h2><p>Nếu email thuộc một tài khoản, mã 6 số đã được gửi. Mã có hiệu lực trong ${Math.ceil(pendingAuth.expiresIn / 60)} phút.</p>
    <div class="auth-notice" id="otp-status" role="status">${esc(pendingAuth.message)}</div><form class="auth-form" id="reset-form">${otpField}${passwordInput('Mật khẩu mới','newPassword','new-password')}${passwordInput('Xác nhận mật khẩu mới','confirmPassword','new-password',12,'Nhập lại mật khẩu mới')}${passwordToggle}<small id="otp-help" class="field-help">Mật khẩu mới có ít nhất 12 ký tự.</small><div class="error" role="alert"></div><button class="primary" type="submit">Đặt lại mật khẩu ${Icons('arrow')}</button></form>
    <div class="otp-actions"><button id="resend-code" class="secondary" type="button">Gửi lại mã</button><button id="reset-back" class="text-button" type="button">Dùng email khác</button></div>`;
  const form = $('reset-form');
  bindPasswordToggle(form);
  bindForm('reset-form', async fields => {
    matchingPasswords(form);
    const code = fields.get('code').trim();
    if (!/^\d{6}$/.test(code)) throw new Error('Mã xác minh phải gồm đúng 6 chữ số.');
    await Api.request('password/reset', 'POST', {challengeId: pendingAuth.challengeId, code,
      newPassword: fields.get('newPassword')});
    clearPendingAuth();
    showAuth(false, 'Mật khẩu đã được đặt lại. Hãy đăng nhập bằng mật khẩu mới.', 'success');
  });
  const resend = $('resend-code');
  resend.onclick = async () => {
    resend.disabled = true;
    form.querySelector('.error').textContent = '';
    try {
      const next = challengeData(await Api.request('password/forgot', 'POST', {email: pendingAuth.email}));
      Object.assign(pendingAuth, next);
      armAuthExpiry();
      $('otp-status').textContent = next.message;
      startResendCountdown(resend, next.resendAfter);
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
      resend.disabled = false;
    }
  };
  $('reset-back').onclick = () => showForgot();
  startResendCountdown(resend, pendingAuth.resendAfter);
  form.elements.code.focus();
}

function activate(result) {
  clearPendingAuth();
  clearPendingSecurity();
  assistantChats = new Map();
  assistantUseAi = false;
  updateUser(result.user);
  state = result.state;
  revision = result.revision;
  month = today().slice(0, 7);
  $('auth-screen').hidden = true;
  $('application').hidden = false;
  search = ''; category = 'all'; typeFilter = 'all'; tablePage = 1;
  go(pageInfo[location.hash.slice(1)] ? location.hash.slice(1) : 'home');
}

function panel(title, description, content, action = '', extraClass = '') {
  return `<section class="panel ${extraClass}"><div class="panel-head"><div><h2>${title}</h2><p>${description}</p></div>${action}</div>${content}</section>`;
}
function jump(target, label) { return `<button class="text-button" data-action="go" data-id="${target}">${label} ${Icons('arrow')}</button>`; }
function empty(title, copy, icon = 'sprout') { return `<div class="empty">${Icons(icon)}<strong>${title}</strong>${copy}</div>`; }
function metric(label, value, note, icon, dark = false) {
  return `<div class="metric${dark ? ' dark' : ''}"><span class="metric-top"><span class="metric-icon ${icon}">${Icons(icon)}</span>${label}</span><strong class="metric-value">${value}</strong><span class="metric-note">${note}</span></div>`;
}
function metrics(rows) {
  const totals = Wallet.summary(rows);
  return `<div class="metrics">${metric('Dòng tiền ròng', money(totals.net), 'Thu nhập − chi tiêu trong tháng', 'wallet', true)}${metric('Tổng thu nhập', money(totals.income), rows.filter(r => r.type === 'in').length + ' khoản thu trong tháng', 'in')}${metric('Tổng chi tiêu', money(totals.expense), rows.filter(r => r.type === 'out').length + ' khoản chi trong tháng', 'out')}${metric('Tỷ lệ tích lũy', totals.income ? number(totals.savingRate) + '%' : '—', totals.income ? '(Thu − chi) / thu nhập × 100%' : 'Chưa có thu nhập để tính tỷ lệ', 'sprout')}</div>`;
}

function cashflowChart() {
  const values = Wallet.trend(state.transactions, month, 6);
  const peak = Math.max(1000000, ...values.flatMap(v => [v.income, v.expense]));
  const scale = 10 ** Math.floor(Math.log10(peak));
  const top = Math.ceil(peak / scale) * scale;
  const compact = value => new Intl.NumberFormat('vi-VN', {notation:'compact',maximumFractionDigits:1}).format(value);
  const grid = [0, 1, 2, 3].map(i => {
    const y = 20 + i * 57;
    return `<line class="grid" x1="48" x2="590" y1="${y}" y2="${y}"/><text x="38" y="${y + 4}" text-anchor="end">${compact(top * (3-i)/3)}</text>`;
  }).join('');
  const bars = values.map((v, i) => {
    const x = 86 + i * 94;
    return ['income','expense'].map((key,j) => { const h = 171 * v[key] / top; return `<rect class="bar-${j ? 'out' : 'in'}" x="${x + j * 20 - 16}" y="${191 - h}" width="15" height="${h}" rx="3"><title>${monthText(v.month)} · ${j ? 'Chi' : 'Thu'} ${money(v[key])}</title></rect>`; }).join('') + `<text x="${x + 2}" y="215" text-anchor="middle">${v.month.slice(5)}/${v.month.slice(2,4)}</text>`;
  }).join('');
  return `<svg class="chart-svg" viewBox="0 0 610 230" role="img" aria-label="Biểu đồ thu chi sáu tháng. Số liệu chi tiết có trong trang báo cáo.">${grid}${bars}</svg>`;
}
const legend = '<div class="chart-legend"><span><i class="legend-dot"></i>Thu nhập</span><span><i class="legend-dot expense"></i>Chi tiêu</span></div>';

function budgetRows(rows, full = false) {
  const spending = Wallet.byCategory(rows);
  const entries = state.budgets.filter(r => r.month === month).map(r => ({...r, ...Wallet.budgetStatus(spending[r.category] || 0, r.cap)})).sort((a,b) => b.percent - a.percent);
  if (!entries.length) return empty('Một kế hoạch nhỏ, một thay đổi lớn', 'Đặt hạn mức đầu tiên để theo dõi chi tiêu theo danh mục.', 'chart');
  return `<div class="${full ? 'budget-full' : 'budget-list'}">${(full ? entries : entries.slice(0,3)).map(r => `<div class="budget-row"><div class="budget-top"><strong>${esc(r.category)}</strong><span class="budget-percent ${r.level}">${r.percent}%</span></div><progress class="${r.level}" max="100" value="${Math.min(r.percent,100)}" aria-label="${esc(r.category)} đã dùng ${r.percent}%"></progress><div class="budget-meta"><span>${money(r.spent)} / ${money(r.cap)}</span><span>${r.remaining < 0 ? 'Vượt ' : 'Còn '}${money(Math.abs(r.remaining))}</span></div>${full ? `<div class="budget-controls"><button class="text-button" data-action="edit-budget" data-id="${esc(r.category)}">Sửa hạn mức</button><button class="icon-button delete" data-action="delete-budget" data-id="${esc(r.category)}" aria-label="Xóa hạn mức ${esc(r.category)}">${Icons('trash')}</button></div>` : ''}</div>`).join('')}</div>${entries.some(r => r.level === 'over' || r.level === 'near') ? `<div class="alert">${Icons('warning')}<span>${entries.filter(r => r.level === 'over').length ? entries.filter(r => r.level === 'over').length + ' danh mục đã vượt hạn mức.' : 'Có danh mục đã sử dụng từ 80% ngân sách.'} Cùng xem lại kế hoạch nhé.</span></div>` : ''}`;
}

function transactionTable(rows, editable = false) {
  const book = Finance.ledger(state);
  const walletNames = new Map(book.accounts.map(a => [a.id,a.name]));
  if (!rows.length) return empty('Chưa có giao dịch phù hợp', 'Thêm giao dịch hoặc thử thay đổi tháng và bộ lọc.', 'swap');
  return `<div class="table-wrap"><table class="transactions"><thead><tr><th>Giao dịch</th><th class="category-col">Danh mục</th><th>Ngày</th><th class="amount">Số tiền</th>${editable ? '<th>Thao tác</th>' : ''}</tr></thead><tbody>${rows.map(r => `<tr><td><div class="row-name"><span class="item-icon ${r.type}">${Icons(r.type === 'in' ? 'in' : categoryIcon(r.category))}</span><span><strong>${esc(r.note || r.category)}</strong><small>${r.type === 'in' ? 'Khoản thu' : 'Khoản chi'} · ${Wallet.transactionSources[Wallet.transactionSource(r)]} · ${esc(walletNames.get(Finance.accountOf(r,book)))}</small></span></div></td><td class="category-col"><span class="tag">${esc(r.category)}</span></td><td>${dateText(r.date)}</td><td class="amount ${r.type}">${r.type === 'in' ? '+' : '−'}${money(r.amount)}</td>${editable ? `<td><button class="icon-button" data-action="edit-tx" data-id="${esc(r.id)}" aria-label="Sửa ${esc(r.note || r.category)}">${Icons('edit')}</button><button class="icon-button delete" data-action="delete-tx" data-id="${esc(r.id)}" aria-label="Xóa ${esc(r.note || r.category)}">${Icons('trash')}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

function insightCards() {
  return `<div class="insights">${Wallet.insights(state, month, today()).map(r => `<div class="insight ${esc(r.level)}">${Icons(r.level === 'warning' ? 'warning' : r.level === 'good' ? 'sprout' : 'info')}<div><strong>${esc(r.title)}</strong><p>${esc(r.detail)}</p></div></div>`).join('')}</div>`;
}

function expenseComposition(rows) {
  const amounts = Object.entries(Wallet.byCategory(rows)).filter(([,v]) => v > 0).sort((a,b) => b[1]-a[1]);
  const total = Wallet.totalSpent(rows);
  if (!total) return empty('Bức tranh chi tiêu đang chờ bạn', 'Ghi lại khoản chi đầu tiên để xem tỷ trọng từng danh mục.', 'chart');
  let start = -Math.PI / 2;
  const segments = amounts.map(([name,value],i) => {
    const end = start + value / total * Math.PI * 2;
    const x1 = 90 + 65 * Math.cos(start), y1 = 90 + 65 * Math.sin(start);
    const x2 = 90 + 65 * Math.cos(end), y2 = 90 + 65 * Math.sin(end);
    const path = value === total ? `<circle cx="90" cy="90" r="65" fill="none" stroke="#315f49" stroke-width="21"/>` : `<path class="palette-${i}" d="M90 90 L${x1} ${y1} A65 65 0 ${end-start > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z"><title>${esc(name)}: ${number(value/total*100)}%</title></path>`;
    start = end;
    return path;
  }).join('');
  return `<div class="donut-layout"><svg class="donut" viewBox="0 0 180 180" role="img" aria-label="Tỷ trọng chi tiêu theo danh mục">${segments}<circle cx="90" cy="90" r="49" fill="white"/><text x="90" y="85" text-anchor="middle" font-size="10">Tổng chi tiêu</text><text x="90" y="106" text-anchor="middle" font-size="17" font-weight="600">${number(total/1000000)} triệu</text></svg><div class="donut-key">${amounts.map(([name,value],i) => `<div><i class="swatch palette-${i}"></i><span>${esc(name)}</span><strong>${number(value/total*100)}%</strong></div>`).join('')}</div></div>`;
}

function forecastBox() {
  const result = Wallet.forecast(state.transactions, month, today(), state.recurring);
  const projected = result.projectedExpense;
  const explain = result.method === 'blended'
    ? `Cố định ${money(result.fixedExpense)} (tiền phòng, lịch định kỳ) được cộng nguyên. Chi linh hoạt ${money(result.variableExpense)} đến hôm nay được ngoại suy rồi lấy trung bình với mức ${money(result.historyAverage)}/tháng của các tháng trước. Quy tắc minh bạch, không phải AI.`
    : `Cố định ${money(result.fixedExpense)} được cộng nguyên; chi linh hoạt ${money(result.variableExpense)} ngoại suy theo số ngày đã qua. Chưa có lịch sử để đối chiếu nên ước tính có thể lệch.`;
  return `<div class="forecast-box"><div><small>ƯỚC TÍNH CHI TIÊU CUỐI THÁNG</small><strong>${projected == null ? 'Chưa đủ dữ liệu' : money(projected)}</strong></div><p>${month < today().slice(0,7) ? 'Tháng đã kết thúc: hiển thị tổng chi thực tế.' : month > today().slice(0,7) ? 'Chưa dự báo cho tháng tương lai.' : projected == null ? 'Chưa có khoản chi đã xảy ra trong tháng để ước tính. Hãy ghi nhận chi tiêu thực tế trước.' : explain}</p></div>`;
}

function safeToSpendStrip() {
  const result = Wallet.safeToSpend(state, month, today());
  if (!result) return '';
  const parts = [`Số dư theo sổ ${money(result.cash)}`];
  if (result.reserved) parts.push(`− đã dành riêng ${money(result.reserved)}`);
  if (result.due) parts.push(`− nợ đến hạn ${money(result.due)}`);

  if (result.pendingFixed) parts.push(`− chi cố định sắp tới ${money(result.pendingFixed)}`);
  if (result.goalReserve) parts.push(`− dành cho mục tiêu ${money(result.goalReserve)}`);
  if (result.pendingIncome) parts.push(`· Nếu nhận thêm ${money(result.pendingIncome)} theo lịch, dự kiến còn ${money(result.projected)}`);
  const tone = result.available >= 0 ? '' : ' warning';
  return `<section class="safe-strip${tone}" aria-label="Hạn mức chi mỗi ngày"><div class="safe-main"><small>HÔM NAY BẠN CÓ THỂ CHI</small><strong>${money(result.perDay)}<span>/ngày</span></strong></div><p>${result.available >= 0 ? `Còn ${money(result.available)} cho ${result.remainingDays} ngày còn lại của tháng` : `Kế hoạch tháng này đang thiếu ${money(Math.abs(result.available))}. Cân nhắc giảm chi linh hoạt hoặc giãn mục tiêu`}: ${parts.join(' ')}.</p></section>`;
}

function render() {
  if (voiceAvailable) stopVoice();
  if (!state || !user) return;
  const info = pageInfo[page];
  $('breadcrumb').textContent = info[0];
  $('page-title').textContent = info[1];
  $('page-copy').textContent = info[2];
  $('month').value = month;
  $('month').parentElement.hidden = ['goals','profile','settings','wallets','debts'].includes(page);
  $('add').hidden = ['profile','settings','assistant'].includes(page);
  $('add').innerHTML = Icons('plus') + ({wallets:'Thêm ví',debts:'Thêm công nợ',budgets:'Đặt ngân sách',goals:'Tạo mục tiêu',recurring:'Thêm lịch định kỳ'}[page] || 'Thêm giao dịch');
  $('mode-badge').textContent = state.demo ? 'Dữ liệu mô phỏng' : 'Sổ cá nhân';
  document.querySelectorAll('[data-page]').forEach(button => {
    if (button.dataset.page === page) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current');
  });
  const rows = Wallet.period(state.transactions,month).slice().reverse().sort((a,b) => b.date.localeCompare(a.date));
  const view = $('view');
  if (page === 'wallets') view.innerHTML = walletsView();
  if (page === 'debts') view.innerHTML = debtsView();
  if (page === 'assistant') {
    view.innerHTML = assistantPanel();
    bindAssistantPanel();
  }
  if (page === 'home') view.innerHTML = metrics(rows) + safeToSpendStrip() + financeOverview() + `<div class="dashboard-grid">${panel('Dòng tiền của bạn','Thu nhập và chi tiêu trong 6 tháng gần nhất',cashflowChart(),legend)}${panel('Ngân sách tháng này','Giữ kế hoạch của bạn trong tầm kiểm soát',budgetRows(rows),jump('budgets','Chi tiết'))}${panel('Giao dịch gần đây','Những khoản thu, chi mới nhất trong tháng',transactionTable(rows.slice(0,5)),jump('transactions','Xem tất cả'))}${panel('Góc nhìn tài chính','Một vài gợi ý từ dữ liệu bạn đã ghi',insightCards())}</div>`;
  if (page === 'transactions') {
    const showBankSource = user.bankEnabled || state.transactions.some(row => row.source === 'mb');
    if (!showBankSource && sourceFilter === 'mb') sourceFilter = 'all';
    const sources = Object.entries(Wallet.transactionSources)
      .filter(([key]) => key !== 'mb' || showBankSource)
      .map(([key, label]) => `<option value="${key}">${label}</option>`).join('');
    const bankButton = user.bankEnabled ? `<button class="primary" data-action="bank">${Icons('download')} Nhập từ MB</button>` : '';
    const bankStatus = user.bankEnabled ? `<div class="bank-status">
      <div role="status"><strong id="bank-status-text"></strong><small id="bank-status-detail"></small></div>
      <button class="text-button" data-action="check-bank" type="button" id="check-bank">Kiểm tra lại MB</button>
    </div>` : '';
    view.innerHTML = panel('Sổ giao dịch','Thu và chi trong tháng ' + monthText(month),`${bankStatus}<div class="filters"><label class="search-field">${Icons('search')}<input id="search" type="search" aria-label="Tìm giao dịch" placeholder="Tìm ghi chú, danh mục…"></label><select id="type-filter" aria-label="Loại giao dịch"><option value="all">Tất cả thu & chi</option><option value="in">Chỉ khoản thu</option><option value="out">Chỉ khoản chi</option></select><select id="category-filter" aria-label="Danh mục"><option value="all">Mọi danh mục</option>${options([...new Set([...Wallet.expenses,...Wallet.income])])}</select><select id="source-filter" aria-label="Nguồn giao dịch"><option value="all">Mọi nguồn</option>${sources}</select><select id="sort" aria-label="Sắp xếp"><option value="date-desc">Mới nhất</option><option value="date-asc">Cũ nhất</option><option value="amount-desc">Tiền nhiều nhất</option><option value="amount-asc">Tiền ít nhất</option></select></div><div id="table-results"></div>`,`<div class="bank-actions">${bankButton}<button class="secondary" data-action="csv">${Icons('download')} Xuất CSV</button></div>`);
    $('search').value = search; $('type-filter').value = typeFilter; $('category-filter').value = category; $('source-filter').value = sourceFilter; $('sort').value = sort;
    for (const id of ['search','type-filter','category-filter','source-filter','sort']) $(id).addEventListener(id === 'search' ? 'input' : 'change', event => {
      if (id === 'search') search = event.target.value;
      if (id === 'type-filter') typeFilter = event.target.value;
      if (id === 'category-filter') category = event.target.value;
      if (id === 'source-filter') sourceFilter = event.target.value;
      if (id === 'sort') sort = event.target.value;
      tablePage = 1; renderTable();
    });
    renderTable();
    renderBankStatus();
  }
  if (page === 'budgets') view.innerHTML = panel('Hạn mức theo danh mục','Cảnh báo từ 80% · Vượt hạn mức khi chi nhiều hơn ngân sách',budgetRows(rows,true),`<button class="secondary" data-action="copy-budgets">${Icons('repeat')} Sao chép từ tháng trước</button>`) + `<div class="alert info">${Icons('info')}<span>Ngân sách là giới hạn chi của từng danh mục trong tháng, không phải số dư tài khoản. Khoản thu không làm giảm phần ngân sách đã dùng.</span></div>`;
  if (page === 'goals') view.innerHTML = goalCards() + `<div class="alert info">${Icons('info')}<span>Số đã tích lũy là khoản bạn tự phân bổ cho mục tiêu. Chọn “Gắn khoản chi đã ghi” nếu giao dịch đã có trong sổ. Chỉ chọn “Ghi khoản chi mới” khi chưa ghi chi.</span></div>`;
  if (page === 'recurring') view.innerHTML = panel('Lịch thu chi hàng tháng','Chọn tháng rồi xác nhận để ghi nhận. Mỗi lịch chỉ tạo một giao dịch trong một tháng.',recurringTable(),`<button class="primary" data-action="generate-recurring">${Icons('repeat')} Ghi nhận tháng ${monthText(month)}</button>`) + `<div class="alert info">${Icons('clock')}<span>Ứng dụng không chạy ngầm và không tự thanh toán. Khoản tiền chỉ được ghi vào sổ sau khi bạn xác nhận. Nếu ngày 31 không tồn tại, hệ thống chọn ngày cuối tháng.</span></div>`;
  if (page === 'reports') {
    view.innerHTML = metrics(rows) + assistantPanel() + `<div class="dashboard-grid">${panel('Xu hướng thu chi','6 tháng tính đến ' + monthText(month),cashflowChart() + forecastBox(),legend)}${panel('Tiền của bạn đi đâu?','Tỷ trọng các khoản chi trong tháng',expenseComposition(rows))}${panel('Chi tiết dòng tiền','Số liệu từ các giao dịch đã ghi',trendTable(),'<button class="text-button" data-action="print">' + Icons('print') + ' In báo cáo</button>')}${panel('Gợi ý điều chỉnh','Các quy tắc minh bạch, không sử dụng mô hình AI',insightCards())}</div>`;
    bindAssistantPanel();
  }
  if (page === 'profile') { view.innerHTML = profileView(); bindProfileForm(); }
  if (page === 'settings') { view.innerHTML = settingsView(); loadAudit(); }
}

function filteredRows() {
  const query = search.trim().toLocaleLowerCase('vi');
  const rows = Wallet.period(state.transactions, month).filter(r =>
    (category === 'all' || r.category === category) &&
    (typeFilter === 'all' || r.type === typeFilter) &&
    (sourceFilter === 'all' || Wallet.transactionSource(r) === sourceFilter) &&
    (r.note + ' ' + r.category).toLocaleLowerCase('vi').includes(query));
  return rows.sort((a,b) => sort.startsWith('amount') ? (sort.endsWith('desc') ? b.amount-a.amount : a.amount-b.amount) : (sort.endsWith('desc') ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
}

function commandControls(reply) {
  if (reply.undoToken) return '<button type="button" data-command="undo" class="secondary">Hoàn tác</button>';
  if (!reply.token) return '';
  const choices = reply.choices?.length ? `<label class="field">Chọn câu trả lời
    <select id="command-choice"><option value="">Chọn một mục</option>${reply.choices.map(c =>
      `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</select></label>` : '';
  const password = reply.passwordRequired ? '<label class="field">Mật khẩu hiện tại để xác nhận xóa<input id="command-password" type="password" autocomplete="current-password"></label>' : '';
  const submit = reply.waiting ? '' : `<button type="button" class="${reply.destructive ? 'danger' : 'primary'}" data-command="confirm">${reply.destructive ? 'Xác nhận xóa' : 'Xác nhận'}</button>`;
  return `<div class="command-preview">${choices}${password}<div class="plan-actions">
    <button class="secondary" type="button" data-command="cancel">Hủy</button>${submit}</div></div>`;
}

function bindCommandControls(thread,entry) {
  const choice = $('command-choice');
  if (choice) choice.onchange = () => {
    if (listening) { choice.value = ''; return; }
    if (choice.value) askAssistant(choice.selectedOptions[0].textContent.slice(0,240),choice.value);
  };
  thread.onclick = async event => {
    const button = event.target.closest('[data-command]');
    if (!button || activeCommand || entry.pending || listening) return;
    const action = button.dataset.command;
    const reply = entry.reply;
    const chats = assistantChats;
    const token = action === 'undo' ? reply.undoToken : reply.token;
    const password = action === 'confirm' ? $('command-password')?.value : undefined;
    let spoken;
    activeCommand = true;
    entry.pending = true;
    renderAssistantThread();
    try {
      const result = await Api.request('assistant/' + action,'POST',{token,password});
      if (chats !== assistantChats) return;
      if (result.state) {
        state = result.state;
        revision = result.revision;
      }
      const message = {undo:'Đã hoàn tác thay đổi.',cancel:'Đã hủy yêu cầu.',confirm:'Đã cập nhật sổ.'}[action];
      entry.reply = {mode:'local',message,facts:[],undoToken:result.undoToken};
      spoken = message;
      if (!['assistant','reports'].includes(page)) toast(message);
    } catch (error) {
      if (chats !== assistantChats) return;
      if (error.status === 401) return showAuth(false,'Phiên đã hết hạn. Vui lòng đăng nhập lại.');
      if (error.status === 409) {
        entry.reply = {message:error.message,mode:'local',facts:[]};
        if (error.payload?.state) {
          state = error.payload.state;
          revision = error.payload.revision;
        }
      } else toast(error.message);
    } finally {
      activeCommand = false;
      entry.pending = false;
      if (chats === assistantChats) {
        render();
        if (voiceAvailable && spoken && ['assistant','reports'].includes(page)) speakReply(spoken);
      }
    }
  };
}

function assistantPanel() {
  const prompts = assistantPrompts.slice(0, page === 'reports' ? 5 : undefined).map(question => `<button type="button" class="secondary" data-assistant-prompt>${esc(question)}</button>`).join('');
  const aiControl = user.assistantAiEnabled ? `<label class="assistant-ai">
    <input type="checkbox" id="assistant-ai"${assistantUseAi ? ' checked' : ''}>
    <span>Dùng GPT-6 Luna để hiểu câu hỏi<small>Câu hỏi được gửi tới OpenAI sau khi Ví Nhỏ che email, số và chuỗi giống khóa API. Số liệu sổ được tính trong Ví Nhỏ.</small></span>
  </label>` : '';
  return panel('Trợ lý tài chính', `Sổ tài chính · Tháng báo cáo ${monthText(month)}`, `
    ${voiceAvailable ? `<div class="voice-tools">
      <label class="checkbox"><input type="checkbox" id="assistant-read">Đọc phản hồi</label>
      <small>Nhận dạng giọng nói có thể gửi âm thanh tới dịch vụ của trình duyệt.</small>
    </div>` : '<p role="status">Chưa tải được tính năng giọng nói. Bạn vẫn có thể gõ câu hỏi. Hãy khởi động lại máy chủ Ví Nhỏ và tải lại trang để dùng bản mới.</p>'}
    <div class="assistant-thread" id="assistant-thread" role="log" aria-label="Hỏi đáp tài chính" tabindex="0"></div>
    <details class="command-examples" open><summary>Gợi ý câu hỏi và lệnh</summary>
      <div class="assistant-prompts" aria-label="Câu hỏi gợi ý">${prompts}</div>
      <div class="assistant-prompts">${['Chuyển 50.000 từ MB sang MoMo','Thêm tôi nợ bạn A 1 triệu đồng','Ăn sáng 35 nghìn','Xóa nợ cũ của tôi','Mở trang báo cáo'].map(q =>
        `<button type="button" class="secondary" data-example>${q}</button>`).join('')}</div>
    </details>
    <form id="assistant-form" class="assistant-form">
      <label class="field">Câu hỏi<input id="assistant-question" name="question" type="text" maxlength="240" required
        autocomplete="off" placeholder="Nhập câu hỏi hoặc lệnh…"></label>
      ${voiceAvailable ? voiceControls() : ''}
      <button type="submit" class="primary" id="assistant-send">Gửi</button>
      <small id="voice-status" role="status">${voiceAvailable ? 'Bấm micro để nói. Mọi thay đổi đều cần bạn xác nhận.' : ''}</small>
      ${aiControl}
    </form>${page === 'reports' ? jump('assistant','Mở trợ lý') : ''}`, '', 'assistant-panel');
}

function assistantGoalPreview(goals) {
  const cards = goals.map(goal => {
    const status = goal.remaining === 0 ? 'Đã hoàn thành' : `${number(goal.percent)}% · Còn ${money(goal.remaining)}`;
    return `<div><dt>${esc(goal.name)}</dt><dd>Đã dành ${esc(money(goal.saved))} / ${esc(money(goal.target))}</dd>
      <dd class="assistant-goal-status">${esc(status)}</dd></div>`;
  }).join('');
  return `${cards ? `<dl class="assistant-facts assistant-goals">${cards}</dl>` : ''}
    <div class="assistant-goals-link">${jump('goals', 'Xem mục tiêu tiết kiệm')}</div>`;
}

function renderAssistantThread() {
  const thread = $('assistant-thread');
  if (!thread) return;
  const entries = assistantChats.get(month) ?? [];
  const modeLabels = {
    ai: 'Đã dùng GPT-6 Luna để hiểu câu hỏi',
    local: 'Phân tích tại chỗ',
    fallback: 'AI chưa phản hồi. Đã dùng phân tích tại chỗ.',
    limited: 'Đã đến giới hạn hỏi AI. Đã dùng phân tích tại chỗ.'
  };
  thread.innerHTML = entries.map(entry => {
    const {reply} = entry;
    let content = '<p>Đang đọc sổ tài chính…</p>';
    if (entry.error) content = `<p class="assistant-error">${esc(entry.error)}</p>`;
    if (reply) {
      const facts = reply.facts.length ? `<dl class="assistant-facts">${reply.facts.map(item =>
        `<div><dt>${esc(item.label)}</dt><dd>${esc(money(item.amount))}</dd></div>`).join('')}</dl>` : '';
      const goals = reply.goals ? assistantGoalPreview(reply.goals) : '';
      const controls = entry === entries.at(-1) && !entry.pending ? commandControls(reply) : '';
      content = `<p>${esc(reply.message)}</p>${facts}${goals}${controls}<small class="assistant-source">${esc(modeLabels[reply.mode] || '')}</small>`;
    }
    return `<article class="assistant-turn"><p class="assistant-question">${esc(entry.question)}</p>
      <div class="assistant-reply">${content}</div></article>`;
  }).join('');
  bindCommandControls(thread,entries.at(-1));
  thread.scrollTop = thread.scrollHeight;
  const pending = entries.at(-1)?.pending === true;
  $('assistant-send').disabled = pending || Boolean(listening);
  if (voiceAvailable) $('assistant-mic').disabled = pending || !(window.SpeechRecognition || window.webkitSpeechRecognition);
  $('assistant-question').disabled = pending;
  $('assistant-question').placeholder = entries.at(-1)?.reply?.waiting ? 'Trả lời câu hỏi ở trên…' : 'Nhập câu hỏi hoặc lệnh…';
  for (const button of $('view').querySelectorAll('[data-assistant-prompt]')) button.disabled = pending;
}

async function askAssistant(question,choice) {
  const selectedMonth = month;
  const chats = assistantChats;
  const entries = chats.get(selectedMonth) ?? [];
  if (!question || entries.at(-1)?.pending || activeCommand || listening) return;
  const last = entries.at(-1)?.reply;
  const context = last?.waiting ? last.token : undefined;
  if (last?.token && /^(?:hủy|huỷ|huy)(?: lệnh)?[.!]?$/iu.test(question)) {
    $('assistant-question').value = '';
    return $('assistant-thread').querySelector('[data-command="cancel"]')?.click();
  }
  if (last?.token && !last.waiting) return toast('Hãy xác nhận hoặc hủy bản xem trước trước khi gửi lệnh khác.');
  const entry = {question, pending: true};
  chats.set(selectedMonth, [...entries.slice(-4), entry]);
  $('assistant-question').value = '';
  renderAssistantThread();
  try {
    entry.reply = await Api.request('assistant/ask', 'POST', {month: selectedMonth, question, context, choice,
      useAi: user.assistantAiEnabled === true && assistantUseAi});
    if (chats === assistantChats && month === selectedMonth && ['reports','assistant'].includes(page)) {
      if (entry.reply.page && Object.hasOwn(pageInfo,entry.reply.page)) go(entry.reply.page);
      else if (voiceAvailable) speakReply([entry.reply.message,...entry.reply.facts.map(f => f.label + ' ' + f.amount + ' đồng')].join('. '));
    }
  } catch (error) {
    if (chats === assistantChats && error.status === 401) {
      showAuth(false, 'Phiên đã hết hạn. Vui lòng đăng nhập lại.');
    }
    entry.error = error.message;
  } finally {
    entry.pending = false;
    if (chats === assistantChats && ['reports','assistant'].includes(page) && month === selectedMonth) renderAssistantThread();
  }
}

function bindAssistantPanel() {
  const input = $('assistant-question');
  if (voiceAvailable) bindVoice(input);
  for (const button of $('view').querySelectorAll('[data-example]')) {
    button.onclick = () => { input.value = button.textContent; input.focus(); };
  }
  $('assistant-form').onsubmit = event => {
    event.preventDefault();
    askAssistant(input.value.trim());
  };
  const ai = $('assistant-ai');
  if (ai) ai.onchange = () => { assistantUseAi = ai.checked; };
  for (const button of $('view').querySelectorAll('[data-assistant-prompt]')) {
    button.onclick = () => askAssistant(button.textContent);
  }
  renderAssistantThread();
}
function renderTable() {
  const rows = filteredRows();
  const pages = Math.max(1,Math.ceil(rows.length/10));
  tablePage = Math.min(tablePage,pages);
  $('table-results').innerHTML = transactionTable(rows.slice((tablePage-1)*10,tablePage*10),true) + `<div class="pagination"><span>${rows.length} giao dịch · Trang ${tablePage}/${pages}</span><div><button class="secondary" data-action="previous"${tablePage === 1 ? ' disabled' : ''}>Trước</button><button class="secondary" data-action="next"${tablePage === pages ? ' disabled' : ''}>Sau</button></div></div>`;
}

function goalCards() {
  if (!state.goals.length) return panel('Gieo một mục tiêu mới','Điều bạn muốn thực hiện tiếp theo là gì?',empty('Một chuyến đi, một chiếc laptop, hay quỹ dự phòng?', 'Tạo mục tiêu đầu tiên và chia nhỏ hành trình tiết kiệm.', 'target'));
  return `<div class="cards-grid">${state.goals.map(g => {
    const status = Wallet.goalProgress(g,today());
    return `<article class="goal-card"><div class="budget-top"><span class="item-icon">${Icons('target')}</span><div><button class="icon-button" data-action="edit-goal" data-id="${esc(g.id)}" aria-label="Sửa mục tiêu ${esc(g.name)}">${Icons('edit')}</button><button class="icon-button delete" data-action="delete-goal" data-id="${esc(g.id)}" aria-label="Xóa mục tiêu ${esc(g.name)}">${Icons('trash')}</button></div></div><h3>${esc(g.name)}</h3><p>Thời hạn ${dateText(g.deadline)}</p><strong class="goal-value">${money(g.saved)} <span class="goal-sub">/ ${money(g.target)}</span></strong><progress max="100" value="${Math.min(100,status.percent)}" aria-label="Đã đạt ${status.percent}% mục tiêu"></progress><div class="budget-meta"><span>${number(status.percent)}% hoàn thành</span><span>Còn ${money(status.remaining)}</span></div><div class="alert info">${Icons('sprout')}<span>${status.remaining <= 0 ? 'Bạn đã hoàn thành mục tiêu. Chúc mừng!' : g.deadline < today() ? 'Đã qua thời hạn. Bạn có thể điều chỉnh kế hoạch.' : 'Cần khoảng ' + money(status.monthlyNeeded) + '/tháng để theo kịp kế hoạch.'}</span></div><button class="primary" data-action="contribute" data-id="${esc(g.id)}">${Icons('swap')} Cập nhật tích lũy</button><button class="text-button" data-action="goal-history" data-id="${esc(g.id)}">Lịch sử tích lũy</button></article>`;
  }).join('')}</div>`;
}

function recurringTable() {
  if (!state.recurring.length) return empty('Để những khoản quen thuộc dễ nhớ hơn','Thêm tiền phòng, lương hoặc các khoản thu chi lặp lại.','repeat');
  return `<div class="table-wrap"><table class="transactions"><thead><tr><th>Khoản định kỳ</th><th>Hàng tháng</th><th>Trạng thái</th><th class="amount">Số tiền</th><th>Thao tác</th></tr></thead><tbody>${state.recurring.map(r => `<tr><td><div class="row-name"><span class="item-icon ${r.type}">${Icons('repeat')}</span><span><strong>${esc(r.note || r.category)}</strong><small>${esc(r.category)} · từ ${monthText(r.startMonth)}${r.endMonth ? ' đến ' + monthText(r.endMonth) : ''}</small></span></div></td><td>Ngày ${r.day}</td><td><span class="tag">${r.active ? 'Đang dùng' : 'Tạm dừng'}</span></td><td class="amount ${r.type}">${r.type === 'in' ? '+' : '−'}${money(r.amount)}</td><td><button class="icon-button" data-action="edit-recurring" data-id="${esc(r.id)}" aria-label="Sửa lịch ${esc(r.note || r.category)}">${Icons('edit')}</button><button class="icon-button delete" data-action="delete-recurring" data-id="${esc(r.id)}" aria-label="Xóa lịch ${esc(r.note || r.category)}">${Icons('trash')}</button></td></tr>`).join('')}</tbody></table></div>`;
}
function trendTable() {
  return `<div class="table-wrap"><table class="transactions"><thead><tr><th>Tháng</th><th class="amount">Thu nhập</th><th class="amount">Chi tiêu</th><th class="amount">Dòng tiền ròng</th></tr></thead><tbody>${Wallet.trend(state.transactions,month,6).map(r => `<tr><td>${monthText(r.month)}</td><td class="amount in">${money(r.income)}</td><td class="amount out">${money(r.expense)}</td><td class="amount">${money(r.net)}</td></tr>`).join('')}</tbody></table></div>`;
}

function profileView() {
  const verified = user.emailVerified
    ? `<span class="verification-badge verified">${Icons('check')} Đã xác minh</span>`
    : '<span class="verification-badge pending">Chưa xác minh</span>';
  const joined = user.createdAt ? new Date(user.createdAt).toLocaleDateString('vi-VN') : '—';
  const emailActions = user.isDemo
    ? '<p class="profile-note">Tài khoản demo không gửi email và không hỗ trợ đổi mật khẩu. Bạn vẫn có thể thử chỉnh sửa hồ sơ trong phiên mô phỏng.</p>'
    : user.emailVerified
      ? '<p class="profile-note">Email đã được xác minh. Địa chỉ email không thể sửa trực tiếp để tránh mất quyền truy cập tài khoản.</p>'
      : `<p class="profile-note">Xác minh email để tăng độ tin cậy cho tài khoản.</p><button id="verify-email" class="secondary" type="button" data-action="verify-email">${Icons('shield')} Gửi mã xác minh</button>`;
  const accountId = user.isDemo ? '' : `<details><summary>Mã tài khoản Ví Nhỏ</summary><label class="field">Mã để cấu hình kết nối<input readonly value="${esc(user.id)}"></label></details>`;
  return `<div class="settings-grid profile-grid">
    ${user.canInvite ? panel('Chia sẻ sổ cho nhóm','Mỗi người nhận một bản sao riêng để thử trong tối đa 24 giờ.',`
      <form id="team-invite" class="profile-form">
        <p>Người có mã xem và có thể lưu toàn bộ số dư, ghi chú, công nợ và lịch sử giao dịch đã nhập, kể cả MB. Họ không thể sửa sổ gốc hay đồng bộ ngân hàng.</p>
        <label class="field">Mật khẩu hiện tại<input name="password" type="password" autocomplete="current-password" required></label>
        <div class="error" role="alert"></div>
        <button class="secondary" type="submit">Tạo mã chia sẻ dùng một lần</button>
        <label class="field" id="invite-output" hidden>Mã có hiệu lực 10 phút, đến khi bạn đăng xuất hoặc sửa sổ<input readonly autocomplete="off"></label>
      </form>`) : ''}
    ${panel('Hồ sơ cá nhân','Thông tin hiển thị trong không gian của bạn',`<form id="profile-form" class="profile-form"><label class="field">Họ tên<input name="name" autocomplete="name" maxlength="80" required value="${esc(user.name)}"></label><label class="field">Số điện thoại (không bắt buộc)<input name="phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(user.phone || '')}" placeholder="Ví dụ: 090 123 4567"></label><label class="field">Giới thiệu ngắn (không bắt buộc)<textarea name="bio" maxlength="300" rows="5" placeholder="Một vài điều về mục tiêu tài chính của bạn…">${esc(user.bio || '')}</textarea><small>Tối đa 300 ký tự.</small></label><div class="error" role="alert"></div><div class="settings-actions"><button class="primary" type="submit">Lưu hồ sơ</button><button class="secondary" type="button" data-action="refresh-profile">Tải lại hồ sơ</button></div></form>`)}
    ${panel('Email đăng nhập','Email đăng nhập được giữ cố định trong phiên bản này',`<div class="profile-email"><label class="field">Email<input type="email" readonly value="${esc(user.email)}" aria-label="Email đăng nhập chỉ đọc"></label>${verified}${emailActions}</div>`)}
    ${panel('Bảo mật mật khẩu','Các thay đổi quan trọng luôn cần xác minh qua email',user.isDemo ? '<p>Tài khoản demo không có mật khẩu có thể quản lý.</p>' : `<p>Đổi mật khẩu sẽ đăng xuất tài khoản khỏi tất cả thiết bị, kể cả thiết bị này. Bạn cần mật khẩu hiện tại và mã xác minh gửi qua email.</p><div class="settings-actions"><button class="secondary" data-action="change-password">${Icons('shield')} Đổi mật khẩu</button></div>`)}
    ${panel('Thông tin tài khoản','Thông tin kỹ thuật cơ bản',`<div class="account-detail"><div><span>Ngày tạo</span><strong>${esc(joined)}</strong></div><div><span>Loại tài khoản</span><strong>${user.isDemo ? 'Demo' : 'Cá nhân'}</strong></div><div><span>Xác minh email</span><strong>${user.emailVerified ? 'Đã xác minh' : 'Chưa xác minh'}</strong></div></div>${accountId}`)}
  </div>`;
}

function bindProfileForm() {
  if ($('team-invite')) bindForm('team-invite',async fields => {
    const output = $('invite-output');
    output.hidden = true;
    $('team-invite').reset();
    const result = await Api.request('team/invite','POST',{password:fields.get('password')});
    output.querySelector('input').value = result.code;
    output.hidden = false;
  });
  bindForm('profile-form', async fields => {
    const payload = {name: fields.get('name').trim(), phone: fields.get('phone').trim(), bio: fields.get('bio').trim()};
    if (!payload.name || payload.name.length > 80) throw new Error('Tên phải có từ 1 đến 80 ký tự.');
    if (payload.phone.length > 30) throw new Error('Số điện thoại không được quá 30 ký tự.');
    if (payload.bio.length > 300) throw new Error('Giới thiệu không được quá 300 ký tự.');
    const result = await Api.request('profile', 'PATCH', payload);
    updateUser(result.user);
    render();
    toast('Đã cập nhật hồ sơ.');
  });
}

function settingsView() {
  const ledgerCopy = user.bankEnabled
    ? 'Sổ ghi nhận các giao dịch bạn chọn từ MB, các khoản nhập tay và lịch định kỳ.'
    : 'Sổ ghi nhận các khoản nhập tay và lịch định kỳ bạn xác nhận.';
  return `<div class="settings-grid">${panel('Tài khoản của bạn','Dữ liệu được phân tách theo tài khoản',`<div class="account-detail"><div><span>Họ tên</span><strong>${esc(user.name)}</strong></div><div><span>Email</span><strong>${esc(user.email)}</strong></div><div><span>Trạng thái email</span><strong>${user.emailVerified ? 'Đã xác minh' : 'Chưa xác minh'}</strong></div><div><span>Giao dịch</span><strong>${state.transactions.length}</strong></div><div><span>Phiên bản dữ liệu</span><strong>${revision}</strong></div></div><div class="settings-actions"><button class="primary" data-action="go" data-id="profile">${Icons('shield')} Mở hồ sơ</button><button class="secondary" data-action="logout">${Icons('logout')} Đăng xuất</button><button class="secondary" data-action="refresh">${Icons('repeat')} Tải dữ liệu mới nhất</button></div>`)}
    ${panel('Sao lưu & khôi phục','JSON lưu sổ thu chi. CSV xuất giao dịch đang lọc.',`<p>Để chuyển cả tài khoản và dấu chống nhập trùng MB, dùng lệnh sao lưu SQLite trong README.</p><div class="settings-actions"><button class="primary" data-action="backup">${Icons('download')} Sao lưu JSON</button><button class="secondary" data-action="import">${Icons('upload')} Khôi phục JSON</button><input type="file" id="import-file" accept=".json,application/json" hidden></div>`)}
    ${panel('Dữ liệu mẫu & dữ liệu cũ','Bạn luôn được xem lại trước khi thay thế dữ liệu',`<p>Bộ mô phỏng bao gồm 6 tháng thu chi, ngân sách và mục tiêu. Sổ phiên bản cũ được nhập từ trình duyệt này và giữ nguyên khoản thu, chi.</p><div class="settings-actions"><button class="secondary" data-action="seed">${Icons('sprout')} Nạp dữ liệu mẫu</button><button class="secondary" data-action="legacy">Nhập sổ phiên bản cũ</button><button class="danger" data-action="clear">Xóa dữ liệu sổ</button></div>`)}
    ${panel('Quyền riêng tư & giới hạn','Một prototype minh bạch về khả năng của mình',`<p>Mật khẩu được băm bằng scrypt. Phiên đăng nhập dùng cookie HttpOnly. Dữ liệu thu chi nằm trong SQLite trên máy chủ chạy ứng dụng; chưa mã hóa nội dung cơ sở dữ liệu.</p><p>${ledgerCopy}</p><details><summary>Dòng tiền ròng khác số dư ngân hàng thế nào?</summary><p>Dòng tiền ròng = khoản thu − khoản chi đã ghi trong tháng. Số dư ví tính cả số dư đầu kỳ, chuyển nội bộ và tiền gốc vay. Bạn có thể đối chiếu với sao kê trong Ví của tôi.</p></details><details><summary>Tại sao số liệu mục tiêu không thay đổi thu chi?</summary><p>Mục tiêu là cách theo dõi số tiền đã dành riêng. Tự động ghi khoản chi khi phân bổ tiền sẽ làm sai dòng tiền, vì tiền chưa thực sự được chi.</p></details><details><summary>Khi hai tab cùng sửa dữ liệu?</summary><p>Máy chủ kiểm tra số phiên bản. Nếu có thay đổi mới, thao tác cũ bị từ chối và ứng dụng tải lại sổ để tránh ghi đè.</p></details>`)}
    ${panel('Bảo mật tài khoản','Quyền kiểm soát dữ liệu của chính bạn',`<p>Đổi mật khẩu yêu cầu mã email và sẽ đăng xuất tất cả thiết bị. Xóa tài khoản xóa vĩnh viễn toàn bộ dữ liệu trên máy chủ.</p><div class="settings-actions">${user.isDemo ? '' : `<button class="secondary" data-action="change-password">${Icons('shield')} Đổi mật khẩu</button>`}<button class="danger" data-action="delete-account">${Icons('trash')} Xóa tài khoản</button></div>`)}
    ${panel('Lịch sử hoạt động','Các lần thay đổi dữ liệu gần đây','<ul class="audit-list" id="audit-list"><li>Đang tải lịch sử…</li></ul>')}
    ${panel('Hồ sơ dự án FinTech','Đề tài: Hệ thống quản lý tài chính cá nhân',`<p>Báo cáo, slide thuyết trình, thiết kế và kịch bản demo được lưu trong thư mục docs của mã nguồn.</p><div class="settings-actions"><a class="secondary" href="https://github.com/lammmchrollo/vi_nho_CNTC/blob/main/docs/report.md" target="_blank" rel="noopener">${Icons('report')} Đọc báo cáo</a><a class="secondary" href="https://github.com/lammmchrollo/vi_nho_CNTC/blob/main/docs/presentation.md" target="_blank" rel="noopener">${Icons('chart')} Mở slide</a></div>`)}</div>`;
}
async function loadAudit() {
  const labels = {
    register: 'Tạo tài khoản', login: 'Đăng nhập', demo: 'Tạo sổ mô phỏng', update: 'Cập nhật sổ',
    assistant_transfer:'Trợ lý · Chuyển ví', assistant_borrow:'Trợ lý · Ghi vay', assistant_lend:'Trợ lý · Cho vay',
    assistant_pay:'Trợ lý · Trả gốc', assistant_collect:'Trợ lý · Thu gốc', assistant_removeDebt:'Trợ lý · Xử lý nợ',
    assistant_income:'Trợ lý · Ghi thu', assistant_expense:'Trợ lý · Ghi chi', assistant_edit:'Trợ lý · Sửa giao dịch',
    assistant_remove:'Trợ lý · Xóa giao dịch', assistant_goal:'Trợ lý · Tạo mục tiêu', assistant_save:'Trợ lý · Tích lũy',
    assistant_withdraw:'Trợ lý · Rút quỹ', assistant_budget:'Trợ lý · Ngân sách', assistant_undo:'Trợ lý · Hoàn tác',
    state_update: 'Cập nhật sổ', logout: 'Đăng xuất', password_change: 'Đổi mật khẩu',
    transaction_created: 'Thêm giao dịch', transaction_updated: 'Sửa giao dịch', transaction_deleted: 'Xóa giao dịch',
    bank_import: 'Nhập giao dịch MB'
  };
  try {
    const result = await Api.request('audit');
    if (page === 'settings' && $('audit-list')) $('audit-list').innerHTML = result.events.length ? result.events.map(r => `<li><span>${esc(labels[r.action] || r.action)}</span><time>${esc(new Date(r.createdAt).toLocaleString('vi-VN'))}</time></li>`).join('') : '<li>Chưa có hoạt động nào.</li>';
  } catch { if ($('audit-list')) $('audit-list').innerHTML = '<li>Chưa tải được lịch sử. Hãy thử tải lại dữ liệu.</li>'; }
}

function openDialog(title, content, cleanup) {
  if (!$('dialog').open) dialogCleanup = cleanup || null;
  else if (cleanup) dialogCleanup = cleanup;
  $('dialog-content').innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button id="close-dialog" class="icon-button" aria-label="Đóng">${Icons('x')}</button></div>${content}`;
  $('close-dialog').onclick = () => $('dialog').close();
  $('cancel-dialog')?.addEventListener('click', () => $('dialog').close());
  if (!$('dialog').open) $('dialog').showModal();
}
const errorMarkup = '<div class="error" id="form-error" role="alert"></div>';
const actions = (label, danger = false) => `<div class="dialog-actions"><button class="secondary" type="button" id="cancel-dialog">Hủy</button><button type="submit" class="${danger ? 'danger' : 'primary'}">${label}</button></div>`;
const amountField = (label = 'Số tiền (VND)', value = '', name = 'amount', min = 1) => `<label class="field">${label}<input name="${name}" type="number" inputmode="numeric" min="${min}" max="${Wallet.limit}" step="1" value="${esc(value)}" placeholder="300000" required></label>`;
const dateField = (label, name, value) => `<label class="field">${label}<input type="date" name="${name}" min="2000-01-01" max="2099-12-31" value="${esc(value)}" required></label>`;

function bindForm(id, handler) {
  const form = $(id);
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    const errorElement = form.querySelector('.error');
    errorElement.textContent = '';
    try { await handler(new FormData(form)); }
    catch (error) { if (errorElement.isConnected) errorElement.textContent = error.message; else toast(error.message); }
    finally { submit.disabled = false; }
  };
}

function transactionDialog(existing) {
  const book = Finance.ledger(state);
  const id = existing?.id || uid();
  if (book.history.some(e => e.tx === id) || book.payments.some(p => p.tx === id)) return toast('Giao dịch đã gắn với quỹ hoặc công nợ.');
  const account = existing ? Finance.accountOf(existing,book) : 'cash';
  const type = existing?.type || 'out';
  const date = existing?.date || (today().startsWith(month) ? today() : month + '-01');
  openDialog(existing ? 'Điều chỉnh giao dịch' : 'Thêm giao dịch mới', `<form id="tx-form">${existing ? '' : '<label class="field quick-field">Nhập nhanh<input id="quick-entry" maxlength="200" autocomplete="off" placeholder="Ví dụ: ăn trưa 35k · grab 50k hôm qua · +3tr lương"><small id="quick-hint">Gõ như ghi chú; ứng dụng tự điền số tiền, danh mục và ngày. Bạn vẫn kiểm tra trước khi lưu.</small></label>'}<div class="form-grid"><label class="field">Loại giao dịch<select name="type">${options(['out','in'],type).replace('>out<','>Khoản chi<').replace('>in<','>Khoản thu<')}</select></label>${amountField('Số tiền (VND)',existing?.amount)}<label class="field">Danh mục<select name="category">${options(type === 'out' ? Wallet.expenses : Wallet.income,existing?.category)}</select></label>${dateField('Ngày giao dịch','date',date)}${accountField('Ví','account',account,existing?.source === 'mb')}<label class="field wide">Ghi chú<input name="note" maxlength="100" placeholder="Ví dụ: Ăn trưa, lương tháng…" value="${esc(existing?.note)}"></label></div>${errorMarkup}${actions('Lưu giao dịch')}</form>`);
  const form = $('tx-form');
  form.elements.type.onchange = event => { form.elements.category.innerHTML = options(event.target.value === 'in' ? Wallet.income : Wallet.expenses); };
  $('quick-entry')?.addEventListener('input', event => {
    const parsed = Wallet.parseQuick(event.target.value, today());
    if (!parsed) { $('quick-hint').textContent = event.target.value.trim() ? 'Chưa nhận ra số tiền. Thử viết 35k, 1tr5 hoặc 120.000.' : 'Gõ như ghi chú; ứng dụng tự điền số tiền, danh mục và ngày.'; return; }
    form.elements.type.value = parsed.type;
    form.elements.category.innerHTML = options(parsed.type === 'in' ? Wallet.income : Wallet.expenses, parsed.category);
    form.elements.amount.value = parsed.amount;
    form.elements.date.value = parsed.date;
    form.elements.note.value = parsed.note;
    $('quick-hint').textContent = `${parsed.type === 'in' ? 'Khoản thu' : 'Khoản chi'} · ${parsed.category} · ${money(parsed.amount)} · ${dateText(parsed.date)}`;
  });
  bindForm('tx-form', async fields => {
    const row = {id,type:fields.get('type'),category:fields.get('category'),amount:Number(fields.get('amount')),date:fields.get('date'),note:fields.get('note').trim()};
    const selected = fields.get('account') ?? account;
    const message = existing ? 'Đã cập nhật giao dịch.' : 'Đã ghi nhận giao dịch mới.';
    if (selected !== account) {
      const next = planningState();
      assignAccount(next.finance,id,selected);
      if (existing) Object.assign(next.transactions.find(item => item.id === id),row);
      else next.transactions.push(row);
      await commit(next,message);
    } else await saveWallet('transactions', existing ? 'PATCH' : 'POST', {transaction: row}, message);
    month = row.date.slice(0,7); tablePage = 1;
    $('dialog').close(); render();
  });
  ($('quick-entry') || form.elements.amount).focus();
}

function bankDialog() {
  openDialog('Nhập giao dịch MB', `<form id="bank-load">
    <div class="bank-load"><label class="field">Khoảng thời gian<select name="days">
      <option value="7">7 ngày gần nhất</option><option value="30" selected>30 ngày gần nhất</option>
      <option value="90">90 ngày gần nhất</option>
    </select></label><button class="secondary" type="submit">Tải giao dịch</button></div>
    <div class="error" role="alert"></div></form><section id="bank-review" aria-live="polite"></section>`);
  bindForm('bank-load', async fields => {
    const review = $('bank-review');
    review.textContent = 'Đang tải giao dịch MB…';
    try {
      const result = await Api.request('bank/preview', 'POST', {days: Number(fields.get('days'))});
      if (review.isConnected && $('dialog').open) renderBankPreview(review, result);
      if (Number(fields.get('days')) === 30) refreshBankStatus();
    } catch (error) {
      review.textContent = '';
      throw error;
    }
  });
}

function renderBankPreview(review, result) {
  const {rows, recorded, partial, previewId} = result;
  const range = `<p class="dialog-body">MB ${esc(result.account)} · ${dateText(result.fromDate)} đến ${dateText(result.toDate)}</p>`;
  const notes = [
    recorded ? `Đã bỏ qua ${recorded} giao dịch có mã từng ghi vào sổ.` : '',
    partial ? 'Danh sách có thể thiếu giao dịch. Thử khoảng thời gian ngắn hơn.' : '',
    result.demo ? 'Sổ này có dữ liệu mô phỏng. Kiểm tra trước khi ghi giao dịch thật.' : ''
  ].filter(Boolean).map(note => `<p class="dialog-body">${note}</p>`).join('');
  if (!rows.length) {
    review.innerHTML = range + notes + '<p>Chưa có giao dịch mới để ghi vào sổ.</p>';
    return;
  }
  const list = rows.map(row => `<div class="bank-entry"><label class="bank-row">
    <input type="checkbox" name="tx" value="${esc(row.id)}">
    <span><strong>${esc(row.note || 'Giao dịch MB')}</strong><small>${dateText(row.date)} · ${row.type === 'in' ? 'Tiền vào' : 'Tiền ra'}</small>
    ${row.similar ? '<small class="bank-match">Có khoản cùng ngày, chiều và số tiền trong sổ</small>' : ''}</span>
    <strong class="amount ${row.type}">${row.type === 'in' ? '+' : '−'}${money(row.amount)}</strong>
  </label><label class="field">Danh mục ${row.type === 'in' ? 'thu' : 'chi'}
    <select name="cat-${esc(row.id)}">${options(row.type === 'in' ? Wallet.income : Wallet.expenses,row.category)}</select>
  </label></div>`).join('');
  review.innerHTML = range + notes + `<form id="bank-confirm"><fieldset class="bank-list">
    <legend>Chọn giao dịch và kiểm tra danh mục</legend>
    <label class="checkbox bank-select-all"><input id="bank-all" type="checkbox">Chọn tất cả
      <span id="bank-count"></span></label>
    <div>${list}</div></fieldset>
    ${errorMarkup}<div class="dialog-actions">
      <button class="secondary" type="button" id="bank-import-all">Nhập tất cả (${rows.length})</button>
      <button class="primary" type="submit">Ghi vào sổ</button>
    </div></form>`;
  const form = $('bank-confirm');
  const all = $('bank-all');
  const boxes = [...form.querySelectorAll('[name="tx"]')];
  function updateSelection() {
    const count = boxes.filter(box => box.checked).length;
    all.checked = count === boxes.length;
    all.indeterminate = count > 0 && count < boxes.length;
    $('bank-count').textContent = `Đã chọn ${count}/${boxes.length}`;
    form.querySelector('.error').textContent = '';
  }
  function selectAll(checked) {
    for (const box of boxes) box.checked = checked;
    updateSelection();
  }
  all.onchange = () => selectAll(all.checked);
  for (const box of boxes) box.onchange = updateSelection;
  $('bank-import-all').onclick = () => {
    selectAll(true);
    form.requestSubmit();
  };
  updateSelection();
  bindForm('bank-confirm', async fields => {
    const ids = fields.getAll('tx');
    if (!ids.length) throw new Error('Hãy chọn ít nhất một giao dịch.');
    const selected = rows.find(row => ids.includes(row.id));
    const changes = rows.filter(row => ids.includes(row.id) && fields.get('cat-' + row.id) !== row.category);
    const categories = Object.fromEntries(changes.map(row => [row.id,fields.get('cat-' + row.id)]));
    const controls = [form.querySelector('fieldset'), $('bank-import-all'), $('bank-load').querySelector('button')];
    for (const control of controls) control.disabled = true;
    let saved;
    try {
      saved = await saveWallet('bank/import', 'POST', {previewId, ids, ...(changes.length ? {categories} : {})},
        response => response.imported ? `Đã ghi ${response.imported} giao dịch MB.` : 'Các giao dịch đã được ghi trước đó.');
    } finally {
      for (const control of controls) control.disabled = false;
    }
    if (!form.isConnected || !$('dialog').open) return;
    if (saved.imported) {
      month = selected.date.slice(0, 7);
      search = ''; typeFilter = 'all'; category = 'all'; sourceFilter = 'mb'; tablePage = 1;
    }
    $('dialog').close();
    render();
    refreshBankStatus();
  });
}

function renderBankStatus() {
  const heading = $('bank-status-text');
  if (!heading) return;
  const latest = bankSnapshot ?? {};
  const checking = Boolean(bankStatusRequest || latest.checking);
  const checkedAt = latest.checkedAt ? new Date(latest.checkedAt).toLocaleString('vi-VN') : '';
  const count = latest.pending === null || latest.pending === undefined
    ? '' : `${latest.pending} giao dịch MB chờ duyệt`;
  if (checking) heading.textContent = 'Đang kiểm tra giao dịch MB…';
  else if (latest.error) heading.textContent = 'Chưa cập nhật được MB';
  else heading.textContent = count || 'Chưa kiểm tra giao dịch MB';
  $('bank-status-detail').textContent = [
    latest.background ? 'Kiểm tra nền đang bật' : '',
    latest.error,
    latest.error ? count : '',
    checkedAt ? `Lần đọc gần nhất ${checkedAt} · ${latest.days} ngày` : '',
    latest.partial ? 'Casso trả về một phần dữ liệu' : ''
  ].filter(Boolean).join(' · ');
  $('check-bank').disabled = Boolean(bankStatusRequest);
}

async function refreshBankStatus(refresh = false) {
  if (!user?.bankEnabled || !['transactions','home'].includes(page) || document.hidden || bankStatusRequest) return;
  const request = Api.request('bank/status', 'POST', {refresh});
  bankStatusRequest = request;
  renderBankStatus();
  try {
    const result = await request;
    if (bankStatusRequest === request) bankSnapshot = result;
  } catch (error) {
    if (bankStatusRequest === request) bankSnapshot = {...bankSnapshot, error: error.message, checking: false};
  } finally {
    if (bankStatusRequest === request) {
      bankStatusRequest = undefined;
      renderBankStatus();
    }
  }
}

function budgetDialog(categoryName) {
  const editingMonth = month;
  const existing = state.budgets.find(r => r.month === editingMonth && r.category === categoryName);
  const available = Wallet.expenses.filter(c => !state.budgets.some(r => r.month === editingMonth && r.category === c));
  if (!existing && !available.length) return toast('Tất cả danh mục đã có ngân sách. Hãy chỉnh sửa hạn mức hiện có.');
  openDialog(existing ? 'Điều chỉnh ngân sách' : 'Ngân sách mới',`<p class="dialog-body">Kế hoạch chi tiêu cho tháng ${monthText(editingMonth)}.</p><form id="budget-form"><div class="form-grid"><label class="field">Danh mục<select name="category">${options(existing ? [categoryName] : available,categoryName)}</select></label>${amountField('Hạn mức (VND)',existing?.cap)}</div>${errorMarkup}${actions('Lưu ngân sách')}</form>`);
  bindForm('budget-form', async fields => {
    const name = fields.get('category');
    const next = clone(state);
    next.budgets = next.budgets.filter(r => r.month !== editingMonth || r.category !== name);
    next.budgets.push({month:editingMonth,category:name,cap:Number(fields.get('amount'))});
    await commit(next,'Đã lưu kế hoạch ngân sách.');
    $('dialog').close();
  });
}

function goalDialog(existing) {
  const currentDate = today();
  const nextYear = Math.min(2099,Number(currentDate.slice(0,4))+1);
  const targetMonth = Number(currentDate.slice(5,7));
  const targetDay = Math.min(Number(currentDate.slice(8)),new Date(nextYear,targetMonth,0).getDate());
  const defaultDeadline = nextYear + '-' + String(targetMonth).padStart(2,'0') + '-' + String(targetDay).padStart(2,'0');
  openDialog(existing ? 'Điều chỉnh mục tiêu' : 'Gieo một mục tiêu mới',`<form id="goal-form"><div class="form-grid"><label class="field wide">Tên mục tiêu<input name="name" maxlength="80" required value="${esc(existing?.name)}" placeholder="Ví dụ: Quỹ dự phòng, laptop mới…"></label>${amountField('Số tiền mục tiêu (VND)',existing?.target,'target')}${amountField('Đã tích lũy (VND)',existing?.saved ?? 0,'saved',0)}${dateField('Thời hạn dự kiến','deadline',existing?.deadline || defaultDeadline)}</div>${errorMarkup}${actions('Lưu mục tiêu')}</form>`);
  bindForm('goal-form',async fields => {
    const row = {id:existing?.id || uid(),name:fields.get('name').trim(),target:Number(fields.get('target')),saved:Number(fields.get('saved')),deadline:fields.get('deadline')};
    const next = planningState();
    const delta = row.saved - (existing?.saved ?? 0);
    if (delta) next.finance.history.push({goal:row.id,name:row.name,date:today(),delta,reason:existing ? 'Điều chỉnh' : 'Tạo quỹ',tx:null});
    next.goals = existing ? next.goals.map(r => r.id === row.id ? row : r) : [...next.goals,row];
    await commit(next,'Đã lưu mục tiêu tiết kiệm.');
    $('dialog').close();
  });
}

function goalSavedAfterChange(saved, operation, amount) {
  if (!Wallet.validAmount(amount)) throw new Error('Nhập số tiền nguyên dương hợp lệ theo VND.');
  const updated = saved + (operation === 'subtract' ? -amount : amount);
  if (updated < 0) throw new Error(`Bạn có thể trừ tối đa ${money(saved)} đang có trong mục tiêu.`);
  if (updated > Wallet.limit) throw new Error(`Số tích lũy tối đa là ${money(Wallet.limit)}.`);
  return updated;
}

function contributeDialog(id) {
  const goal = state.goals.find(r => r.id === id);
  if (!goal) return;
  openDialog('Cập nhật tích lũy',`<p class="dialog-body">${esc(goal.name)} · Đã tích lũy ${money(goal.saved)}</p>
    <form id="contribute-form">
      <div class="form-grid">
        <label class="field">Thao tác<select name="operation"><option value="add">Thêm tiền</option>
          <option value="subtract">Trừ tiền đã dùng</option></select></label>
        ${amountField()}
      </div>
      ${goalUseFields()}
      <output class="alert info">${Icons('wallet')}<span>Số tích lũy sau cập nhật <strong id="goal-saved-preview">${money(goal.saved)}</strong></span></output>
      ${errorMarkup}${actions('Cập nhật tích lũy')}
    </form>`);
  const form = $('contribute-form');
  form.oninput = () => {
    updateGoalUse(form);
    const preview = $('goal-saved-preview');
    const error = form.querySelector('.error');
    error.textContent = '';
    const {operation, amount} = form.elements;
    try {
      const saved = amount.value ? goalSavedAfterChange(goal.saved, operation.value, amount.valueAsNumber) : goal.saved;
      preview.textContent = money(saved);
    } catch (inputError) {
      preview.textContent = '—';
      error.textContent = inputError.message;
    }
  };
  bindForm('contribute-form',async fields => {
    const current = state.goals.find(row => row.id === id);
    if (!current) throw new Error('Mục tiêu này đã được xóa.');
    const operation = fields.get('operation');
    const amount = Number(fields.get('amount'));
    const saved = goalSavedAfterChange(current.saved, operation, amount);
    const next = planningState();
    applyContribution(next,current,fields,saved);
    const message = operation === 'subtract' ? `Đã trừ ${money(amount)} khỏi mục tiêu.` : `Đã thêm ${money(amount)} vào mục tiêu.`;
    await commit(next, message);
    $('dialog').close();
  });
}

function recurringDialog(existing) {
  const type = existing?.type || 'out';
  openDialog(existing ? 'Điều chỉnh lịch định kỳ' : 'Một khoản định kỳ mới',`<form id="recurring-form"><div class="form-grid"><label class="field">Loại giao dịch<select name="type">${options(['out','in'],type).replace('>out<','>Khoản chi<').replace('>in<','>Khoản thu<')}</select></label>${amountField('Số tiền (VND)',existing?.amount)}<label class="field">Danh mục<select name="category">${options(type === 'in' ? Wallet.income : Wallet.expenses,existing?.category)}</select></label><label class="field">Ngày trong tháng<input type="number" name="day" min="1" max="31" step="1" required value="${existing?.day || 1}"></label><label class="field">Bắt đầu từ tháng<input type="month" name="startMonth" min="2000-01" max="2099-12" value="${existing?.startMonth || month}" required></label><label class="field">Kết thúc (không bắt buộc)<input type="month" name="endMonth" min="2000-01" max="2099-12" value="${existing?.endMonth || ''}"></label><label class="field wide">Ghi chú<input name="note" maxlength="100" value="${esc(existing?.note)}" placeholder="Ví dụ: Tiền phòng hàng tháng"></label><label class="checkbox"><input type="checkbox" name="active"${existing?.active !== false ? ' checked' : ''}>Sử dụng lịch này</label></div>${errorMarkup}${actions('Lưu lịch định kỳ')}</form>`);
  const form = $('recurring-form');
  form.elements.type.onchange = event => { form.elements.category.innerHTML = options(event.target.value === 'in' ? Wallet.income : Wallet.expenses); };
  bindForm('recurring-form',async fields => {
    const row = {id:existing?.id || uid(),type:fields.get('type'),category:fields.get('category'),amount:Number(fields.get('amount')),note:fields.get('note').trim(),day:Number(fields.get('day')),startMonth:fields.get('startMonth'),active:fields.has('active')};
    if (fields.get('endMonth')) row.endMonth = fields.get('endMonth');
    const next = clone(state);
    next.recurring = existing ? next.recurring.map(r => r.id === row.id ? row : r) : [...next.recurring,row];
    await commit(next,'Đã lưu lịch định kỳ.');
    $('dialog').close();
  });
}

function passwordDialog() {
  if (user.isDemo) return toast('Tài khoản demo không hỗ trợ đổi mật khẩu hoặc gửi email xác minh.');
  clearPendingSecurity();
  openDialog('Xác minh đổi mật khẩu',`<p class="dialog-body">Nhập mật khẩu hiện tại. Chúng tôi chỉ gửi mã sau khi máy chủ xác nhận mật khẩu đúng.</p><form id="password-otp-form"><div class="form-grid"><label class="field wide">Mật khẩu hiện tại<input name="currentPassword" type="password" data-password autocomplete="current-password" minlength="10" maxlength="128" required></label></div>${passwordToggle}<p class="dialog-body">Sau khi hoàn tất, tất cả phiên đăng nhập trên mọi thiết bị — kể cả thiết bị này — sẽ bị đăng xuất.</p>${errorMarkup}${actions('Gửi mã xác minh')}</form>`,clearPendingSecurity);
  const form = $('password-otp-form');
  bindPasswordToggle(form);
  bindForm('password-otp-form', async fields => {
    const currentPassword = fields.get('currentPassword');
    const challenge = challengeData(await Api.request('password/otp','POST',{currentPassword}));
    pendingSecurity = {kind:'password',currentPassword,...challenge};
    armSecurityExpiry();
    showPasswordOtp();
  });
  form.elements.currentPassword.focus();
}

function showPasswordOtp() {
  if (pendingSecurity?.kind !== 'password') return passwordDialog();
  openDialog('Đặt mật khẩu mới',`<p class="dialog-body">Mã 6 số đã được gửi tới email đăng nhập và có hiệu lực trong ${Math.ceil(pendingSecurity.expiresIn / 60)} phút.</p><div class="auth-notice" id="security-otp-status" role="status">${esc(pendingSecurity.message)}</div><form id="password-form"><div class="form-grid"><div class="wide">${otpField}</div><div class="wide">${passwordInput('Mật khẩu mới','newPassword','new-password')}</div><div class="wide">${passwordInput('Xác nhận mật khẩu mới','confirmPassword','new-password',12,'Nhập lại mật khẩu mới')}</div></div>${passwordToggle}<p id="otp-help" class="dialog-body">Mật khẩu mới cần ít nhất 12 ký tự. Hoàn tất sẽ đăng xuất tất cả thiết bị.</p>${errorMarkup}${actions('Đổi mật khẩu')}</form><div class="otp-actions"><button id="resend-password-code" class="secondary" type="button">Gửi lại mã</button></div>`,clearPendingSecurity);
  const form = $('password-form');
  bindPasswordToggle(form);
  bindForm('password-form', async fields => {
    matchingPasswords(form);
    const code = fields.get('code').trim();
    if (!/^\d{6}$/.test(code)) throw new Error('Mã xác minh phải gồm đúng 6 chữ số.');
    await Api.request('password','POST',{challengeId:pendingSecurity.challengeId,code,
      currentPassword:pendingSecurity.currentPassword,newPassword:fields.get('newPassword')});
    clearPendingSecurity();
    state = null; user = null; revision = 0;
    $('dialog').close();
    showAuth(false,'Mật khẩu đã được đổi. Tất cả thiết bị đã đăng xuất; hãy đăng nhập lại.','success');
  });
  const resend = $('resend-password-code');
  resend.onclick = async () => {
    resend.disabled = true;
    form.querySelector('.error').textContent = '';
    try {
      const next = challengeData(await Api.request('password/otp','POST',{currentPassword:pendingSecurity.currentPassword}));
      Object.assign(pendingSecurity,next);
      armSecurityExpiry();
      $('security-otp-status').textContent = next.message;
      startResendCountdown(resend,next.resendAfter);
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
      resend.disabled = false;
    }
  };
  startResendCountdown(resend,pendingSecurity.resendAfter);
  form.elements.code.focus();
}

async function requestEmailVerification(button) {
  if (user.isDemo) throw new Error('Tài khoản demo không hỗ trợ gửi email xác minh.');
  if (user.emailVerified) return toast('Email của bạn đã được xác minh.');
  clearPendingSecurity();
  button.disabled = true;
  try {
    const challenge = challengeData(await Api.request('email/verification/request','POST',{}));
    pendingSecurity = {kind:'email',...challenge};
    armSecurityExpiry();
    showEmailVerificationOtp();
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function showEmailVerificationOtp() {
  if (pendingSecurity?.kind !== 'email') return;
  openDialog('Xác minh email',`<p class="dialog-body">Nhập mã 6 số đã gửi tới ${esc(user.email)}. Mã có hiệu lực trong ${Math.ceil(pendingSecurity.expiresIn / 60)} phút.</p><div class="auth-notice" id="security-otp-status" role="status">${esc(pendingSecurity.message)}</div><form id="email-otp-form">${otpField}<p id="otp-help" class="dialog-body">Không chia sẻ mã xác minh với bất kỳ ai.</p>${errorMarkup}${actions('Xác minh email')}</form><div class="otp-actions"><button id="resend-email-code" class="secondary" type="button">Gửi lại mã</button></div>`,clearPendingSecurity);
  const form = $('email-otp-form');
  bindForm('email-otp-form',async fields => {
    const code = fields.get('code').trim();
    if (!/^\d{6}$/.test(code)) throw new Error('Mã xác minh phải gồm đúng 6 chữ số.');
    const result = await Api.request('email/verification/verify','POST',{challengeId:pendingSecurity.challengeId,code});
    updateUser(result.user);
    clearPendingSecurity();
    $('dialog').close();
    render();
    toast('Email đã được xác minh.');
  });
  const resend = $('resend-email-code');
  resend.onclick = async () => {
    resend.disabled = true;
    form.querySelector('.error').textContent = '';
    try {
      const next = challengeData(await Api.request('email/verification/request','POST',{}));
      Object.assign(pendingSecurity,next);
      armSecurityExpiry();
      $('security-otp-status').textContent = next.message;
      startResendCountdown(resend,next.resendAfter);
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
      resend.disabled = false;
    }
  };
  startResendCountdown(resend,pendingSecurity.resendAfter);
  form.elements.code.focus();
}

function deleteAccountDialog() {
  const demo = user.isDemo;
  openDialog('Xóa tài khoản?',`<form id="delete-form"><p class="dialog-body">Tài khoản ${esc(user.email)} cùng toàn bộ giao dịch, ngân sách, mục tiêu và lịch sử hoạt động sẽ bị xóa vĩnh viễn khỏi máy chủ. Không thể hoàn tác; hãy tải bản sao lưu JSON trước nếu cần.</p>${demo ? '' : '<label class="field">Nhập mật khẩu để xác nhận<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>'}${errorMarkup}${actions('Xóa vĩnh viễn',true)}</form>`);
  bindForm('delete-form', async fields => {
    await Api.request('account/delete','POST',demo ? {} : {password:fields.get('password')});
    $('dialog').close();
    state = null; user = null; revision = 0;
    showAuth(false,'Tài khoản đã được xóa.');
  });
}

function confirmChange(title, description, build, label = 'Xác nhận', danger = false, after) {
  confirmAction(title, description, () => commit(build()), label, danger, after);
}

function confirmAction(title, description, save, label, danger, after) {
  openDialog(title,`<p class="dialog-body">${description}</p><form id="confirm-form">${errorMarkup}${actions(label,danger)}</form>`);
  bindForm('confirm-form',async () => {
    await save();
    $('dialog').close();
    after?.();
  });
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text],{type}));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 2000000) return toast('Tệp quá lớn. Giới hạn nhập là 2 MB.');
  try {
    const parsed = JSON.parse(await file.text());
    const candidate = parsed.state || parsed;
    const normalized = candidate.version === 1 ? Wallet.migrateLegacy(candidate) : Wallet.validateState(candidate);
    confirmChange('Khôi phục bản sao lưu?',`Tệp hợp lệ: ${normalized.transactions.length} giao dịch, ${normalized.budgets.length} ngân sách, ${normalized.goals.length} mục tiêu và ${normalized.recurring.length} lịch. Toàn bộ sổ hiện tại sẽ được thay thế. Hãy tải bản sao lưu hiện tại trước nếu cần.`,() => normalized,'Khôi phục dữ liệu',true);
  } catch (error) { toast('Không nhập dữ liệu: ' + (error instanceof SyntaxError ? 'Tệp JSON không đúng định dạng.' : error.message)); }
}

async function logout() {
  try {
    await Api.request('logout','POST',{});
    clearPendingAuth();
    clearPendingSecurity();
    state = null; user = null; revision = 0;
    showAuth();
  } catch (error) { toast(error.message); }
}

function go(next) {
  if (!pageInfo[next]) return;
  page = next; tablePage = 1;
  if (location.hash !== '#' + page) history.replaceState(null,'','#' + page);
  render(); window.scrollTo(0,0);
  refreshBankStatus();
}

async function handleAction(button) {
  const {action,id} = button.dataset;
  if (action === 'go') go(id);
  if (action === 'edit-wallet') walletDialog(id);
  if (action === 'archive-wallet') {
    const next = planningState();
    const account = next.finance.accounts.find(a => a.id === id);
    if (!account.archived && Finance.snapshot(next,today()).balances.get(id) !== 0) throw new Error('Chuyển hết số dư trước khi lưu trữ ví.');
    account.archived = !account.archived;
    await commit(next);
  }
  if (action === 'transfer') transferDialog();
  if (action === 'pay-debt') paymentDialog(id);
  if (action === 'goal-history') goalHistory(id);
  if (action === 'bank') bankDialog();
  if (action === 'check-bank') await refreshBankStatus(true);
  if (action === 'edit-tx') transactionDialog(state.transactions.find(r => r.id === id));
  if (action === 'delete-tx') {
    const book = Finance.ledger(state);
    if (book.history.some(item => item.tx === id) || book.payments.some(item => item.tx === id)) {
      return toast('Giao dịch đã gắn với quỹ hoặc công nợ.');
    }
    const row = state.transactions.find(r => r.id === id);
    if (row) confirmAction('Xóa giao dịch?',`${esc(row.note || row.category)} · ${money(row.amount)}. Báo cáo và ngân sách sẽ được tính lại.`,
      () => saveWallet('transactions', 'DELETE', {id}, 'Đã xóa giao dịch.'), 'Xóa giao dịch', true);
  }
  if (action === 'edit-budget') budgetDialog(id);
  if (action === 'delete-budget') {
    const selectedMonth = month;
    confirmChange('Xóa hạn mức?',`Hạn mức ${esc(id)} trong tháng ${monthText(month)} sẽ được xóa. Các giao dịch vẫn còn trong sổ.`,() => ({...state,budgets:state.budgets.filter(r => r.month !== selectedMonth || r.category !== id)}),'Xóa hạn mức',true);
  }
  if (action === 'copy-budgets') {
    const selectedMonth = month;
    let previous;
    try { previous = Wallet.validMonth(selectedMonth) && selectedMonth > '2000-01' ? new Date(Number(selectedMonth.slice(0,4)), Number(selectedMonth.slice(5)) - 2, 1) : null; } catch { previous = null; }
    if (!previous) return toast('Không có tháng trước để sao chép.');
    const fromMonth = previous.getFullYear() + '-' + String(previous.getMonth() + 1).padStart(2,'0');
    const result = Wallet.copyBudgets(state, fromMonth, selectedMonth);
    if (!result.added.length) return toast(`Tháng ${monthText(fromMonth)} không có hạn mức nào còn thiếu ở tháng này.`);
    confirmChange('Sao chép ngân sách?',`Thêm ${result.added.length} hạn mức từ tháng ${monthText(fromMonth)}: ${result.added.map(r => esc(r.category) + ' ' + money(r.cap)).join(', ')}. Hạn mức đã đặt cho tháng ${monthText(selectedMonth)} được giữ nguyên.`,() => result.state,'Sao chép hạn mức');
  }
  if (action === 'verify-email') await requestEmailVerification(button);
  if (action === 'refresh-profile') {
    button.disabled = true;
    try {
      const result = await Api.request('profile');
      updateUser(result.user);
      render();
      toast('Đã tải hồ sơ mới nhất.');
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }
  if (action === 'change-password') passwordDialog();
  if (action === 'delete-account') deleteAccountDialog();
  if (action === 'edit-goal') goalDialog(state.goals.find(r => r.id === id));
  if (action === 'contribute') contributeDialog(id);
  if (action === 'delete-goal') confirmChange('Xóa mục tiêu?', 'Chỉ xóa kế hoạch theo dõi. Các giao dịch không thay đổi.',() => ({...state,goals:state.goals.filter(r => r.id !== id)}),'Xóa mục tiêu',true);
  if (action === 'edit-recurring') recurringDialog(state.recurring.find(r => r.id === id));
  if (action === 'delete-recurring') confirmChange('Xóa lịch định kỳ?', 'Các giao dịch đã tạo vẫn được giữ lại. Lịch này sẽ không tạo thêm giao dịch mới.',() => ({...state,recurring:state.recurring.filter(r => r.id !== id)}),'Xóa lịch',true);
  if (action === 'generate-recurring') {
    const selectedMonth = month;
    const result = Wallet.applyRecurring(state,selectedMonth);
    const skippedNote = result.skipped.length ? ` Bỏ qua ${result.skipped.length} lịch vì tháng này đã có giao dịch cùng loại, danh mục và số tiền.` : '';
    if (!result.added.length) return toast('Không có giao dịch mới: các lịch đã được ghi nhận, chưa đến kỳ hoặc đang tạm dừng.' + skippedNote);
    confirmChange('Ghi nhận giao dịch định kỳ?',`Sẽ tạo ${result.added.length} giao dịch cho tháng ${monthText(selectedMonth)}: ${result.added.map(r => esc(r.note || r.category) + ' ' + money(r.amount)).join(', ')}.${skippedNote} Đây là ghi sổ, không phải thanh toán.`,() => Wallet.applyRecurring(state,selectedMonth).state,'Ghi nhận giao dịch');
  }
  if (action === 'next' || action === 'previous') { tablePage += action === 'next' ? 1 : -1; renderTable(); }
  if (action === 'csv') download('vi-nho-giao-dich-' + month + '.csv','\ufeff' + Wallet.toCSV(filteredRows()),'text/csv;charset=utf-8');
  if (action === 'print') window.print();
  if (action === 'backup') download('vi-nho-sao-luu-' + today() + '.json',JSON.stringify({application:'Ví Nhỏ',exportedAt:new Date().toISOString(),state},null,2),'application/json');
  if (action === 'import') $('import-file').click();
  if (action === 'seed') confirmChange('Nạp bộ dữ liệu mô phỏng?', 'Sổ hiện tại sẽ được thay bằng bộ dữ liệu mẫu. Hãy sao lưu trước nếu có dữ liệu cần giữ.',() => Wallet.seed(today()),'Nạp dữ liệu mẫu',true,() => {month=today().slice(0,7);render();});
  if (action === 'clear') confirmChange('Bắt đầu với sổ trống?', 'Tất cả ví, công nợ, lịch sử tích lũy, giao dịch, ngân sách, mục tiêu và lịch định kỳ của tài khoản này sẽ bị xóa. Tài khoản đăng nhập vẫn được giữ. Chỉ có thể khôi phục bằng bản sao lưu của bạn.',() => ({version:2,demo:false,transactions:[],budgets:[],goals:[],recurring:[]}),'Xóa dữ liệu sổ',true);
  if (action === 'legacy') {
    try {
      const raw = localStorage.getItem('vi-nho-wallet-v1');
      if (!raw) return toast('Không tìm thấy sổ phiên bản cũ ở địa chỉ web và trình duyệt này. Bạn có thể khôi phục bằng tệp JSON cũ.');
      const legacy = Wallet.migrateLegacy(JSON.parse(raw));
      confirmChange('Nhập sổ phiên bản cũ?',`Tìm thấy ${legacy.transactions.length} giao dịch và ${legacy.budgets.length} ngân sách. Sổ hiện tại sẽ được thay thế; bản lưu cũ trong trình duyệt vẫn giữ nguyên.`,() => legacy,'Nhập sổ cũ',true);
    } catch (error) { toast('Không đọc được sổ cũ: ' + error.message); }
  }
  if (action === 'logout') await logout();
  if (action === 'refresh') {
    const result = await Api.request('state');
    state = result.state; revision = result.revision; render(); toast('Đã tải dữ liệu mới nhất.');
  }
}

hydrateIcons();
document.querySelectorAll('[data-page]').forEach(button => { button.onclick = () => go(button.dataset.page); });
$('add').onclick = () => {
  if (page === 'wallets') walletDialog();
  else if (page === 'debts') debtDialog();
  else if (page === 'budgets') budgetDialog();
  else if (page === 'goals') goalDialog();
  else if (page === 'recurring') recurringDialog();
  else transactionDialog();
};
$('notices').onclick = showNotices;
$('logout').onclick = logout;
$('month').onchange = event => { if (Wallet.validMonth(event.target.value)) { month = event.target.value; tablePage = 1; } render(); };
$('view').addEventListener('click',event => {
  const button = event.target.closest('[data-action]');
  if (button && !button.disabled) handleAction(button).catch(error => toast(error.message));
});
$('view').addEventListener('change',event => { if (event.target.id === 'import-file') importFile(event.target.files[0]); });
$('dialog').addEventListener('close',() => {
  const cleanup = dialogCleanup;
  dialogCleanup = null;
  cleanup?.();
});
window.addEventListener('hashchange',() => { if (state) go(location.hash.slice(1)); });
document.addEventListener('visibilitychange', () => refreshBankStatus());
setInterval(() => refreshBankStatus(), 60_000);

(async () => {
  if (location.protocol === 'file:') return showAuth(false,'Hãy chạy npm start trong thư mục dự án rồi mở http://127.0.0.1:3000.');
  try {
    const session = await Api.request('session');
    if (session.user) activate(session); else showAuth();
  } catch (error) { showAuth(false,error.message); }
})();

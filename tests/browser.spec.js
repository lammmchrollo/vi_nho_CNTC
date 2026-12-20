'use strict';

const {test, expect} = require('@playwright/test');
const path = require('node:path');
const {mkdirSync, readFileSync} = require('node:fs');

const screenshotDir = path.join(__dirname, '..', 'docs', 'screenshots');
const pageErrors = new WeakMap();

test.beforeEach(async ({page}) => {
  const errors = [];
  pageErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    const expectedClientError = /Failed to load resource:.*\b4\d\d\b/.test(message.text());
    if (message.type() === 'error' && !message.text().includes('favicon.ico') && !expectedClientError) errors.push('console: ' + message.text());
  });
  page.on('requestfailed', request => {
    if (!request.url().endsWith('/favicon.ico')) errors.push('requestfailed: ' + request.url());
  });
  page.on('response', response => {
    if (response.status() >= 500) errors.push(`HTTP ${response.status()}: ${response.url()}`);
  });
});

test.afterEach(async ({page}) => {
  expect(pageErrors.get(page), 'Không được có JavaScript pageerror').toEqual([]);
});

async function openDemo(page) {
  await page.goto('/');
  await expect(page.locator('#try-demo')).toBeVisible();
  await page.locator('#try-demo').click();
  await expect(page.locator('#application')).toBeVisible();
  await expect(page.locator('#auth-screen')).toBeHidden();
  await expect(page.locator('#sync-status')).toContainText('Đã đồng bộ');
}

async function navigate(page, destination) {
  await page.locator(`[data-page="${destination}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`#${destination}$`));
}

async function assertNoHorizontalOverflow(page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    body: document.body.scrollWidth
  }));
  expect(dimensions.content, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.viewport + 1);
  expect(dimensions.body, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.viewport + 1);
}

async function register(page, label = 'e2e') {
  const nonce = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const account = {name: `Người dùng ${label}`, email: `${label}-${nonce}@example.test`, password: 'Mat-khau-E2E-2026!'};
  await page.goto('/');
  await page.locator('#auth-switch').click();
  const form = page.locator('#auth-form');
  await form.locator('[name="name"]').fill(account.name);
  await form.locator('[name="email"]').fill(account.email);
  await form.locator('[name="password"]').fill(account.password);
  if (await form.locator('[name="confirmPassword"]').count()) await form.locator('[name="confirmPassword"]').fill(account.password);
  await form.locator('[type="submit"]').click();
  await expect(page.locator('#otp-form')).toBeVisible();
  await expect(page.locator('#application')).toBeHidden();
  const code = await latestOtp(account.email);
  await page.locator('#otp-form [name="code"]').fill(code);
  await page.locator('#otp-form [type="submit"]').click();
  await expect(page.locator('#application')).toBeVisible();
  return account;
}

async function latestOtp(email) {
  let code;
  await expect.poll(() => {
    try {
      const rows = readFileSync(process.env.VN_TEST_MAILBOX, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      code = rows.filter(row => row.to.toLowerCase() === email.toLowerCase()).at(-1)?.code;
      return /^\d{6}$/.test(String(code || ''));
    } catch { return false; }
  }, {message: 'OTP phải được gửi qua private test mailer'}).toBe(true);
  return code;
}

async function login(page, email, password) {
  const form = page.locator('#auth-form');
  await form.locator('[name="email"]').fill(email);
  await form.locator('[name="password"]').fill(password);
  await form.locator('[type="submit"]').click();
}

async function addTransaction(page, {type = 'out', amount, category, note, date}, {expectSuccess = true} = {}) {
  await page.locator('#add').click();
  const form = page.locator('#tx-form');
  await expect(form).toBeVisible();
  await form.locator('[name="type"]').selectOption(type);
  await form.locator('[name="amount"]').fill(String(amount));
  await form.locator('[name="category"]').selectOption(category);
  if (date) await form.locator('[name="date"]').fill(date);
  await form.locator('[name="note"]').fill(note);
  await form.getByRole('button', {name: 'Lưu giao dịch'}).click();
  await expect(page.locator('#dialog')).toBeHidden();
  if (expectSuccess) await expect(page.locator('#toast')).toContainText('Đã ghi nhận giao dịch mới.');
}

async function confirmDialog(page, buttonName) {
  const dialog = page.locator('#dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', {name: buttonName, exact: true}).click();
  await expect(dialog).toBeHidden();
}

async function streamText(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

test('tiêu đề từng tab chỉ có tên mục trên máy tính và điện thoại', async ({page}) => {
  await openDemo(page);
  const tabs = await page.locator('nav [data-page], .sidebar-bottom [data-page]').evaluateAll(
    buttons => buttons.map(button => [button.dataset.page, button.textContent.trim()]));
  expect(tabs).toHaveLength(11);
  for (const width of [1440, 360]) {
    await page.setViewportSize({width, height: 900});
    for (const [id, label] of tabs) {
      await navigate(page, id);
      const title = page.locator('.page-head h1');
      await expect(title).toHaveText(label);
      await expect(page.locator('.page-head p, .page-head .eyebrow')).toHaveCount(0);
      expect(await title.evaluate(el => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))), id).toBe(true);
    }
  }
});

test('demo hiển thị dashboard, báo cáo và responsive không tràn ngang', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 1000});
  await openDemo(page);
  await expect(page.locator('#mode-badge')).toHaveText('Dữ liệu mô phỏng');
  await expect(page.locator('.metrics .metric')).toHaveCount(4);
  await expect(page.getByText('8.500.000', {exact: false}).first()).toBeVisible();
  await assertNoHorizontalOverflow(page);

  mkdirSync(screenshotDir, {recursive: true});
  await page.screenshot({path: path.join(screenshotDir, 'dashboard.png'), fullPage: true, animations: 'disabled'});

  await navigate(page, 'reports');
  await expect(page.locator('#page-title')).toHaveText('Báo cáo & phân tích');
  await expect(page.getByRole('img', {name: /Biểu đồ thu chi sáu tháng/})).toBeVisible();
  await expect(page.getByText('ƯỚC TÍNH CHI TIÊU CUỐI THÁNG')).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({path: path.join(screenshotDir, 'reports.png'), fullPage: true, animations: 'disabled'});

  await page.setViewportSize({width: 390, height: 844});
  await navigate(page, 'home');
  await assertNoHorizontalOverflow(page);
  await page.screenshot({path: path.join(screenshotDir, 'mobile.png'), fullPage: true, animations: 'disabled'});
  for (const destination of ['transactions', 'budgets', 'goals', 'recurring', 'reports', 'settings']) {
    await navigate(page, destination);
    await assertNoHorizontalOverflow(page);
  }
});

test('chatbox tự bật Gemini khi máy chủ báo có AI, không hiện ô chọn', async ({page}) => {
  await page.route('**/api/demo', async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.user.assistantAiEnabled = true;
    await route.fulfill({response, json});
  });
  await openDemo(page);
  await navigate(page, 'assistant');
  await expect(page.locator('#assistant-ai')).toHaveCount(0);
  await expect(page.getByText('Dùng AI để hiểu câu hỏi và lệnh')).toHaveCount(0);
  const request = page.waitForRequest('**/api/assistant/ask');
  await page.getByRole('button', {name: 'Tháng này mình thu chi ra sao?'}).click();
  expect((await request).postDataJSON().useAi).toBe(true);
  // The real demo session stays local even with a simulated client capability.
  await expect(page.locator('#assistant-thread')).toContainText('Phân tích tại chỗ');
});

test('chatbox báo cáo trả lời trên điện thoại và giữ lịch sử riêng theo tháng', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await openDemo(page);
  await navigate(page, 'reports');
  await expect(page.getByRole('heading', {name: 'Trợ lý tài chính'})).toBeVisible();
  const period = page.locator('#month');
  const initialMonth = await period.inputValue();
  const thread = page.locator('#assistant-thread');
  const cashflow = page.getByRole('button', {name: 'Tháng này mình thu chi ra sao?'});
  await cashflow.click();
  await expect(thread.locator('dd').first()).toContainText('8.500.000');
  await expect(thread).toContainText('Phân tích tại chỗ');
  const question = page.getByRole('textbox', {name: 'Câu hỏi'});
  await question.fill('Ngân sách ăn uống còn bao nhiêu?');
  await question.press('Enter');
  await expect(thread.locator('.assistant-reply').last()).toContainText('Ăn uống');
  await assertNoHorizontalOverflow(page);

  await period.fill('2000-01');
  await period.dispatchEvent('change');
  await expect(thread).toBeHidden();
  await cashflow.click();
  await expect(thread).toContainText('Tháng 01/2000 chưa có giao dịch đã ghi.');
  await period.fill(initialMonth);
  await period.dispatchEvent('change');
  await expect(thread.locator('.assistant-turn')).toHaveCount(2);
  await expect(thread.locator('dd').first()).toContainText('8.500.000');

  await question.fill('tôi có mục tiết kiệm nào không');
  await question.press('Enter');
  const reply = thread.locator('.assistant-reply').last();
  await expect(reply).toContainText('hiện có 2 mục tiêu tiết kiệm');
  await expect(reply).toContainText('Mua laptop mới');
  await expect(reply).toContainText('6.000.000');
  await expect(reply).toContainText('9.000.000');
  await expect(reply).toContainText('Quỹ khẩn cấp');
  await assertNoHorizontalOverflow(page);
  await reply.getByRole('button', {name: 'Xem mục tiêu tiết kiệm'}).click();
  await expect(page).toHaveURL(/#goals$/);
});

test('đăng ký bắt đầu bằng sổ trống, đăng xuất rồi đăng nhập vẫn giữ dữ liệu', async ({page}) => {
  const account = await register(page, 'persistence');
  await expect(page.locator('#mode-badge')).toHaveText('Sổ cá nhân');
  await expect(page.getByText('0 khoản thu trong tháng')).toBeVisible();
  await expect(page.getByText('0 khoản chi trong tháng')).toBeVisible();

  await navigate(page, 'transactions');
  await addTransaction(page, {type: 'out', amount: 456789, category: 'Học tập', note: 'Giáo trình E2E bền vững'});
  await page.locator('#logout').click();
  await expect(page.locator('#auth-screen')).toBeVisible();

  const form = page.locator('#auth-form');
  await form.locator('[name="email"]').fill(account.email);
  await form.locator('[name="password"]').fill('sai-mat-khau');
  await form.getByRole('button', {name: /Đăng nhập/}).click();
  await expect(page.locator('#auth-error')).toContainText('Email hoặc mật khẩu không đúng.');
  await form.locator('[name="password"]').fill(account.password);
  await form.getByRole('button', {name: /Đăng nhập/}).click();
  await expect(page.locator('#application')).toBeVisible();

  await navigate(page, 'transactions');
  await page.locator('#search').fill('Giáo trình E2E bền vững');
  await expect(page.locator('#table-results')).toContainText('Giáo trình E2E bền vững');
});

test('CRUD thu chi, tìm kiếm, bộ lọc, CSV và chống XSS', async ({page}) => {
  await openDemo(page);
  await navigate(page, 'transactions');
  await page.evaluate(() => { window.__xssExecuted = 0; });
  const attack = 'XSS E2E <img src=x onerror="window.__xssExecuted=1">';
  await addTransaction(page, {type: 'out', amount: 123456, category: 'Sức khỏe', note: attack});
  await addTransaction(page, {type: 'in', amount: 2500000, category: 'Kinh doanh', note: 'Thu nhập E2E freelance'});

  await page.locator('#search').fill('XSS E2E');
  await page.locator('#type-filter').selectOption('out');
  await page.locator('#category-filter').selectOption('Sức khỏe');
  const attackRow = page.locator('#table-results tbody tr').filter({hasText: 'XSS E2E'});
  await expect(attackRow).toHaveCount(1);
  await expect(attackRow).toContainText('Nhập tay');
  await page.getByRole('combobox', {name: 'Nguồn giao dịch'}).selectOption('demo');
  await expect(attackRow).toHaveCount(0);
  await page.getByRole('combobox', {name: 'Nguồn giao dịch'}).selectOption('manual');
  await expect(attackRow).toHaveCount(1);
  expect(await page.evaluate(() => window.__xssExecuted)).toBe(0);
  await expect(page.locator('img[src="x"]')).toHaveCount(0);

  await attackRow.locator('[data-action="edit-tx"]').click();
  const edit = page.locator('#tx-form');
  await edit.locator('[name="amount"]').fill('234567');
  await edit.locator('[name="note"]').fill('Chi phí y tế E2E đã sửa');
  await edit.getByRole('button', {name: 'Lưu giao dịch'}).click();
  await expect(page.locator('#dialog')).toBeHidden();
  await page.locator('#search').fill('đã sửa');
  await expect(page.locator('#table-results tbody tr').filter({hasText: 'Chi phí y tế E2E đã sửa'})).toHaveCount(1);

  await page.locator('#search').fill('Thu nhập E2E');
  await page.locator('#type-filter').selectOption('in');
  await page.locator('#category-filter').selectOption('Kinh doanh');
  await expect(page.locator('#table-results tbody tr').filter({hasText: 'Thu nhập E2E freelance'})).toHaveCount(1);
  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-action="csv"]').click()
  ]);
  expect(csvDownload.suggestedFilename()).toMatch(/^vi-nho-giao-dich-\d{4}-\d{2}\.csv$/);
  const csv = await streamText(csvDownload);
  expect(csv).toContain('Thu nhập E2E freelance');
  expect(csv).not.toContain('Chi phí y tế E2E đã sửa');

  await page.locator('#type-filter').selectOption('all');
  await page.locator('#category-filter').selectOption('all');
  await page.locator('#search').fill('Chi phí y tế E2E đã sửa');
  const editedRow = page.locator('#table-results tbody tr').filter({hasText: 'Chi phí y tế E2E đã sửa'});
  await editedRow.locator('[data-action="delete-tx"]').click();
  await confirmDialog(page, 'Xóa giao dịch');
  await expect(page.locator('#table-results')).toContainText('Chưa có giao dịch phù hợp');
});

test('chi mới làm vượt ngân sách hiện tại và cảnh báo đúng số tiền', async ({page}) => {
  await openDemo(page);
  await navigate(page, 'transactions');
  await addTransaction(page, {type: 'out', amount: 300000, category: 'Ăn uống', note: 'Bữa ăn vượt hạn mức E2E'});
  await navigate(page, 'budgets');
  const food = page.locator('.budget-row').filter({hasText: 'Ăn uống'});
  await expect(food).toContainText('103%');
  await expect(food).toContainText(/Vượt\s+60\.000/);
  await expect(page.locator('.alert').filter({hasText: '1 danh mục đã vượt hạn mức'})).toBeVisible();
});

test('xem trước MB, chọn giao dịch và hiển thị nguồn sau ghi sổ', async ({page}) => {
  await register(page, 'bank-preview');
  const confirmations = [];
  await page.route('**/api/bank/status', route => route.fulfill({json: {
    days: 30, pending: confirmations.length ? 0 : 1, checkedAt: new Date().toISOString(),
    partial: false, error: null, checking: false, background: true
  }}));
  await page.route('**/api/session', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({response, json: {...data, user: {...data.user, bankEnabled: true}}});
  });
  await page.reload();
  await navigate(page, 'transactions');
  await expect(page.locator('#bank-status-text')).toHaveText('1 giao dịch MB chờ duyệt');
  await expect(page.locator('#bank-status-detail')).toContainText('Kiểm tra nền đang bật');
  const month = await page.locator('#month').inputValue();
  const date = month + '-01';
  const row = {id: 'casso-' + 'f'.repeat(64), type: 'in', source: 'mb', category: 'Khác',
    date, amount: 25000, note: 'Giao dịch MB xem trước'};
  await page.route('**/api/bank/preview', route => route.fulfill({json: {
    previewId: 'test-preview', fromDate: date, toDate: date, account: '••••0017', recorded: 0, partial: false,
    rows: [{...row, similar: false}, {...row, id: 'casso-' + 'a'.repeat(64), type: 'out', note: 'Chi đi chợ', similar: true}]
  }}));
  await page.route('**/api/bank/import', route => {
    confirmations.push(route.request().postDataJSON());
    return route.fulfill({json: {imported: 1, skipped: 0, revision: 2,
      state: {version: 2, demo: false, transactions: [row], budgets: [], goals: [], recurring: []}}});
  });
  await page.getByRole('button', {name: 'Nhập từ MB'}).click();
  await page.getByRole('button', {name: 'Tải giao dịch'}).click();
  const checkbox = page.getByRole('checkbox', {name: /Giao dịch MB xem trước/});
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await page.getByRole('button', {name: 'Ghi vào sổ'}).click();
  await expect(page.getByRole('alert')).toContainText('Hãy chọn ít nhất một giao dịch.');
  expect(confirmations).toHaveLength(0);
  const all = page.getByRole('checkbox',{name:/Chọn tất cả/});
  await all.check();
  await expect(page.locator('#bank-count')).toHaveText('Đã chọn 2/2');
  await all.uncheck();
  await checkbox.check();
  await expect(page.locator('#bank-count')).toHaveText('Đã chọn 1/2');
  await page.getByRole('button', {name: 'Ghi vào sổ'}).click();
  await expect(page.locator('#dialog')).toBeHidden();
  expect(confirmations).toEqual([{previewId: 'test-preview', ids: [row.id], revision: 1}]);
  await expect(page.getByRole('combobox', {name: 'Nguồn giao dịch'})).toHaveValue('mb');
  await expect(page.locator('#table-results')).toContainText('Giao dịch MB xem trước');
  await expect(page.locator('#bank-status-text')).toHaveText('0 giao dịch MB chờ duyệt');
  await page.getByRole('button', {name:'Nhập từ MB'}).click();
  await page.getByRole('button', {name:'Tải giao dịch'}).click();
  await page.getByRole('combobox',{name:'Danh mục thu'}).selectOption('Lương');
  await page.getByRole('combobox',{name:'Danh mục chi'}).selectOption('Ăn uống');
  await page.getByRole('button',{name:/Nhập tất cả/}).click();
  await expect(page.locator('#dialog')).toBeHidden();
  const outgoing = 'casso-' + 'a'.repeat(64);
  expect(confirmations[1]).toEqual({previewId:'test-preview',revision:2,ids:[row.id,outgoing],
    categories:{[row.id]:'Lương',[outgoing]:'Ăn uống'}});
  expect(confirmations).toHaveLength(2);
});

test('tạo mục tiêu, thêm và trừ tích lũy với số tiền hợp lệ, rồi xóa', async ({page}) => {
  await openDemo(page);
  await navigate(page, 'goals');
  await page.locator('#add').click();
  const form = page.locator('#goal-form');
  await form.locator('[name="name"]').fill('Quỹ du lịch E2E');
  await form.locator('[name="target"]').fill('3000000');
  await form.locator('[name="saved"]').fill('500000');
  await form.locator('[name="deadline"]').fill('2027-12-31');
  await form.getByRole('button', {name: 'Lưu mục tiêu'}).click();
  await expect(page.locator('#dialog')).toBeHidden();

  const card = page.locator('.goal-card').filter({hasText: 'Quỹ du lịch E2E'});
  await expect(card).toBeVisible();
  const adjust = card.getByRole('button', {name: 'Cập nhật tích lũy'});
  await adjust.click();
  const contribution = page.locator('#contribute-form');
  const amount = contribution.locator('[name="amount"]');
  const operation = contribution.getByRole('combobox', {name: 'Thao tác'});
  const preview = contribution.locator('#goal-saved-preview');
  const applyChange = contribution.getByRole('button', {name: 'Cập nhật tích lũy'});
  await amount.fill('750000');
  await expect(preview).toContainText('1.250.000');
  await applyChange.click();
  await expect(page.locator('#dialog')).toBeHidden();
  await expect(card.locator('.goal-value')).toContainText('1.250.000');

  await page.setViewportSize({width: 390, height: 844});
  await adjust.click();
  await operation.selectOption({label: 'Trừ tiền đã dùng'});
  await amount.fill('1250001');
  await applyChange.click();
  await expect(contribution).toBeVisible();
  await expect(contribution.getByRole('alert')).toContainText('Bạn có thể trừ tối đa 1.250.000');
  await expect(card.locator('.goal-value')).toContainText('1.250.000');
  await assertNoHorizontalOverflow(page);

  await amount.fill('250000');
  await expect(preview).toContainText('1.000.000');
  await applyChange.click();
  await expect(page.locator('#dialog')).toBeHidden();
  await expect(card.locator('.goal-value')).toContainText('1.000.000');
  await page.reload();
  await expect(card.locator('.goal-value')).toContainText('1.000.000');

  await adjust.click();
  await operation.selectOption('subtract');
  await amount.fill('1000000');
  await applyChange.click();
  await expect(page.locator('#dialog')).toBeHidden();
  await expect(card.getByText('0% hoàn thành', {exact: true})).toBeVisible();

  await card.locator('[data-action="delete-goal"]').click();
  await confirmDialog(page, 'Xóa mục tiêu');
  await expect(card).toHaveCount(0);
});

test('chuyển ví, ghi nợ, trả gốc và lãi, kiểm tra tài sản sau khi tải lại', async ({page}) => {
  await register(page,'ledger');
  await navigate(page,'wallets');
  const form = page.locator('#planning-form');
  await page.locator('#add').click();
  await form.locator('[name=name]').fill('Ví du lịch');
  await form.locator('[name=opening]').fill('3000000');
  await confirmDialog(page,'Lưu ví');
  await page.getByRole('button',{name:'Chuyển giữa ví'}).click();
  await form.locator('[name=from]').selectOption({label:'Ví du lịch'});
  await form.locator('[name=amount]').fill('1000000');
  await confirmDialog(page,'Ghi chuyển tiền');
  await expect(page.locator('.metric-value').last()).toContainText('3.000.000');
  await navigate(page,'debts');
  await page.locator('#add').click();
  await form.locator('[name=name]').fill('Khoản vay A');
  await form.locator('[name=amount]').fill('500000');
  await form.locator('[name=move]').check();
  await confirmDialog(page,'Lưu công nợ');
  await page.getByRole('button',{name:'Ghi trả nợ'}).click();
  await form.locator('[name=principal]').fill('100000');
  await form.locator('[name=interest]').fill('15000');
  await confirmDialog(page,'Xác nhận');
  await page.reload();
  await expect(page.locator('#view')).toContainText('400.000');
  await navigate(page,'wallets');
  await expect(page.locator('.metric-value').last()).toContainText('2.985.000');
  await page.setViewportSize({width:390,height:844});
  await assertNoHorizontalOverflow(page);
  await navigate(page,'assistant');
  await page.getByRole('button',{name:'Tôi còn nợ bao nhiêu?'}).click();
  await expect(page.locator('#assistant-thread')).toContainText('400.000');
  await page.getByRole('button',{name:'Nếu mua điện thoại 5 triệu thì sao?'}).click();
  await expect(page.locator('#assistant-thread')).toContainText('5.000.000');
  await page.locator('#notices').click();
  await expect(page.locator('#dialog')).toContainText('Khoản vay A');
});

test('chi từ tích lũy và gắn giao dịch cũ chỉ tính chi đúng một lần', async ({page}) => {
  await openDemo(page);
  await navigate(page,'goals');
  const card = page.locator('.goal-card').first();
  const form = page.locator('#contribute-form');
  for (const reason of ['spend','link']) {
    await card.locator('[data-action=contribute]').click();
    await form.locator('[name=operation]').selectOption('subtract');
    await form.locator('[name=reason]').selectOption(reason);
    if (reason === 'link') await form.locator('[name=tx]').selectOption({index:1});
    await form.locator('[name=amount]').fill(reason === 'spend' ? '125000' : '380000');
    await confirmDialog(page,'Cập nhật tích lũy');
  }
  await card.locator('[data-action=goal-history]').click();
  await expect(page.locator('#dialog')).toContainText('Gắn khoản chi');
  await page.locator('#close-dialog').click();
  await navigate(page,'home');
  await expect(page.locator('.metric-value').nth(2)).toContainText('4.145.000');
});

test('font tiếng Việt và tiền tệ được tải tại chỗ, số tiền rõ trên màn hình hẹp', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await openDemo(page);
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() => Array.from(document.fonts)
    .filter(face => face.status === 'loaded').map(face => face.family.replaceAll('"','')));
  expect(loaded).toEqual(expect.arrayContaining(['Be Vietnam Pro','Inter']));
  await expect(page.locator('.metric-value').first()).toHaveCSS('font-variant-numeric','tabular-nums');
  await page.evaluate(() => {
    document.querySelector('.metrics').innerHTML = metric('Tổng số dư','−1.234.567.890.123 ₫','Theo sổ','wallet');
  });
  const lines = await page.locator('.metric-value').first().evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
  expect(lines).toBeLessThan(1.1);
  await navigate(page,'transactions');
  const table = page.locator('#table-results .table-wrap');
  expect(await table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await assertNoHorizontalOverflow(page);
});

test('thiếu voice.js vẫn đăng nhập demo và dùng trợ lý bằng văn bản', async ({page}) => {
  await page.route('**/voice.js', route => route.fulfill({status:404,body:''}));
  await openDemo(page);
  const errors = pageErrors.get(page);
  const expected = errors.indexOf('requestfailed: ' + new URL('/voice.js',page.url()).href);
  if (expected !== -1) errors.splice(expected,1);
  await navigate(page,'assistant');
  await expect(page.locator('#assistant-mic')).toHaveCount(0);
  await expect(page.locator('#view')).toContainText('Chưa tải được tính năng giọng nói');
  await page.locator('#assistant-question').fill('Tháng này thu chi ra sao?');
  await page.locator('#assistant-send').click();
  await expect(page.locator('#assistant-thread')).toContainText('Tổng thu');
});

test('gõ cho bạn A vay 50k và xác nhận khoản cho vay', async ({page}) => {
  await openDemo(page);
  await navigate(page,'assistant');
  const input = page.locator('#assistant-question');
  const thread = page.locator('#assistant-thread');
  await input.fill('cho bạn A vay 50k');
  await page.locator('#assistant-send').click();
  await expect(thread).toContainText('Ngày đến hạn');
  await input.fill('cuối tháng');
  await input.press('Enter');
  await page.locator('#command-choice').selectOption({label:'Tiền mặt'});
  await expect(thread).toContainText('Ghi cho vay bạn A · 50.000');
  await expect(thread).toContainText('Tiền mặt giảm 50.000');
  await thread.getByRole('button',{name:'Xác nhận'}).click();
  await expect(thread).toContainText('Đã cập nhật sổ');
  await navigate(page,'debts');
  await expect(page.locator('#view')).toContainText('bạn A');
});

test('micro điền lệnh, trợ lý hỏi thêm, xác nhận, hoàn tác và điều hướng', async ({page}) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        this.onresult({results:[[{transcript:'Thêm tôi nợ bạn A một triệu đồng'}]]});
        this.onend();
      }
      abort() {}
    };
  });
  await openDemo(page);
  await navigate(page,'assistant');
  const input = page.locator('#assistant-question');
  const thread = page.locator('#assistant-thread');
  const send = async text => {
    await input.fill(text);
    await input.press('Enter');
  };
  await page.locator('#assistant-mic').click();
  await expect(input).toHaveValue('Thêm tôi nợ bạn A một triệu đồng');
  await expect(thread).toBeEmpty();
  await input.press('Enter');
  await expect(thread).toContainText('Ngày đến hạn');
  await send('cuối tháng này');
  await page.locator('#command-choice').selectOption({label:'Đã bao gồm trong số dư'});
  await expect(thread).toContainText('Ghi vay bạn A · 1.000.000');
  await thread.getByRole('button',{name:'Xác nhận'}).click();
  await expect(thread).toContainText('Đã cập nhật sổ');
  await send('Xóa nợ cũ của tôi đi');
  await page.locator('#command-choice').selectOption({index:1});
  await page.locator('#command-choice').selectOption({label:'Xóa bản ghi nhập sai'});
  await thread.getByRole('button',{name:'Xác nhận xóa'}).click();
  await thread.getByRole('button',{name:'Hoàn tác'}).click();
  await expect(thread).toContainText('Đã hoàn tác');
  await send('Mở trang công nợ');
  await expect(page).toHaveURL(/#debts$/);
  await expect(page.locator('#view')).toContainText('bạn A');
});

test('giao dịch định kỳ chỉ được ghi một lần cho cùng tháng', async ({page}) => {
  await openDemo(page);
  await navigate(page, 'recurring');
  // Demo data already records this month's allowance and rent, so nothing may be added twice.
  await page.locator('[data-action="generate-recurring"]').click();
  await expect(page.locator('#toast')).toContainText('Không có giao dịch mới');
  await navigate(page, 'transactions');
  await page.locator('#search').fill('Tiền phòng hàng tháng');
  await expect(page.locator('#table-results tbody tr')).toHaveCount(1);
  await expect(page.locator('#table-results')).toContainText('1 giao dịch');
});

test('nhập nhanh tự điền giao dịch từ ghi chú tiếng Việt', async ({page}) => {
  await openDemo(page);
  await navigate(page, 'transactions');
  await page.locator('#add').click();
  await page.locator('#quick-entry').fill('grab 50k hôm qua');
  const form = page.locator('#tx-form');
  await expect(form.locator('[name="amount"]')).toHaveValue('50000');
  await expect(form.locator('[name="category"]')).toHaveValue('Di chuyển');
  await form.getByRole('button', {name: 'Lưu giao dịch'}).click();
  await expect(page.locator('#toast')).toContainText('Đã ghi nhận giao dịch mới.');
  await navigate(page, 'home');
  await expect(page.locator('.safe-strip')).toContainText('HÔM NAY BẠN CÓ THỂ CHI');
});

test('sao lưu, từ chối JSON sai, khôi phục JSON đúng và trạng thái rỗng trên báo cáo', async ({page}) => {
  await openDemo(page);
  await navigate(page, 'settings');
  const [backupDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-action="backup"]').click()
  ]);
  const backupText = await streamText(backupDownload);
  const backup = JSON.parse(backupText);
  expect(backup.application).toBe('Ví Nhỏ');
  expect(backup).not.toHaveProperty('password');
  expect(backup.state.transactions.length).toBeGreaterThan(0);

  const input = page.locator('#import-file');
  await input.setInputFiles({name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{sai json')});
  await expect(page.locator('#toast')).toContainText('Tệp JSON không đúng định dạng');

  const invalid = structuredClone(backup.state);
  invalid.fieldNotAllowed = true;
  await input.setInputFiles({name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalid))});
  await expect(page.locator('#toast')).toContainText('không được hỗ trợ');

  const currentMonth = await page.locator('#month').inputValue();
  backup.state.demo = false;
  backup.state.transactions.push({id: 'e2e-imported', type: 'in', category: 'Đầu tư', amount: 765432,
    date: currentMonth + '-01', note: 'Khoản nhập JSON E2E'});
  await input.setInputFiles({name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup))});
  await expect(page.locator('#dialog')).toContainText('Tệp hợp lệ');
  await confirmDialog(page, 'Khôi phục dữ liệu');
  await navigate(page, 'transactions');
  await page.locator('#search').fill('Khoản nhập JSON E2E');
  await expect(page.locator('#table-results')).toContainText('Khoản nhập JSON E2E');

  await navigate(page, 'settings');
  await page.locator('[data-action="clear"]').click();
  await confirmDialog(page, 'Xóa dữ liệu sổ');
  await navigate(page, 'reports');
  await expect(page.getByText('Bức tranh chi tiêu đang chờ bạn')).toBeVisible();
  await expect(page.getByText('Chưa có khoản thu')).toBeVisible();
  await expect(page.locator('.metric-value').first()).toContainText('0');
});

test('tháng biên 2000-01 vẫn render báo cáo mà không truy cập năm 1999', async ({page}) => {
  await openDemo(page);
  const period = page.locator('#month');
  await period.fill('2000-01');
  await period.dispatchEvent('change');
  await navigate(page, 'reports');
  await expect(page.locator('#view')).toContainText('01/2000');
  await expect(page.locator('#view')).not.toContainText('1999');
  await expect(page.getByText('Bức tranh chi tiêu đang chờ bạn')).toBeVisible();
});

test('hai tab phát hiện revision conflict, tải bản mới rồi cho phép thử lại', async ({page, context}) => {
  await register(page, 'conflict');
  const second = await context.newPage();
  const secondErrors = [];
  second.on('pageerror', error => secondErrors.push(error.message));
  await second.goto('/#transactions');
  await expect(second.locator('#application')).toBeVisible();

  await navigate(page, 'transactions');
  await addTransaction(page, {type: 'out', amount: 111111, category: 'Khác', note: 'Thay đổi từ tab một'});
  await addTransaction(second, {type: 'out', amount: 222222, category: 'Khác', note: 'Thay đổi xung đột tab hai'}, {expectSuccess: false});
  await expect(second.locator('#toast')).toContainText(/thay đổi ở nơi khác|thay đổi ở nơi khác/i);
  await second.locator('#search').fill('Thay đổi từ tab một');
  await expect(second.locator('#table-results')).toContainText('Thay đổi từ tab một');
  await second.locator('#search').fill('Thay đổi xung đột tab hai');
  await expect(second.locator('#table-results')).toContainText('Chưa có giao dịch phù hợp');

  await addTransaction(second, {type: 'out', amount: 222222, category: 'Khác', note: 'Thay đổi sau khi tải mới'});
  await second.locator('#search').fill('Thay đổi sau khi tải mới');
  await expect(second.locator('#table-results')).toContainText('Thay đổi sau khi tải mới');
  expect(secondErrors).toEqual([]);
  await second.close();
});

test('đăng ký cần OTP email, hồ sơ cập nhật an toàn và tồn tại sau tải lại', async ({page}) => {
  const account = {name:'Hồ sơ ban đầu',email:`profile-${Date.now()}@example.test`,password:'Profile-password-2026!'};
  await page.goto('/');
  await page.locator('#auth-switch').click();
  const form = page.locator('#auth-form');
  await form.locator('[name="name"]').fill(account.name);
  await form.locator('[name="email"]').fill(account.email);
  await form.locator('[name="password"]').fill(account.password);
  if (await form.locator('[name="confirmPassword"]').count()) await form.locator('[name="confirmPassword"]').fill(account.password);
  const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/register') && r.request().method() === 'POST');
  await form.locator('[type="submit"]').click();
  const response = await responsePromise;
  expect(response.status()).toBe(202);
  const challenge = await response.json();
  expect(challenge).not.toHaveProperty('code');
  expect(challenge).not.toHaveProperty('otp');
  expect(challenge).not.toHaveProperty('user');
  await expect(page.locator('#otp-form')).toBeVisible();
  await expect(page.locator('#application')).toBeHidden();
  expect((await page.request.get('/api/state')).status()).toBe(401);
  await expect(page.locator('#resend-code')).toBeDisabled();
  const code = await latestOtp(account.email);
  await page.locator('#otp-form [name="code"]').fill(code === '000000' ? '111111' : '000000');
  await page.locator('#otp-form [type="submit"]').click();
  await expect(page.locator('#otp-form .error')).not.toBeEmpty();
  await expect(page.locator('#application')).toBeHidden();
  await page.locator('#otp-form [name="code"]').fill(code);
  await page.locator('#otp-form [type="submit"]').click();
  await expect(page.locator('#application')).toBeVisible();

  await navigate(page,'profile');
  const profile = page.locator('#profile-form');
  await profile.locator('[name="name"]').fill('Nguyễn Minh An');
  await profile.locator('[name="phone"]').fill('+84912345678');
  await profile.locator('[name="bio"]').fill('<img src=x onerror=alert(1)> Chỉ là văn bản hồ sơ.');
  await profile.locator('[type="submit"]').click();
  await expect(page.locator('#user-name')).toHaveText('Nguyễn Minh An');
  await page.reload();
  await expect(page.locator('#profile-form [name="phone"]')).toHaveValue('+84912345678');
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  const result = await (await page.request.get('/api/profile')).json();
  expect(result.user.emailVerified).toBe(true);
  expect(result.user.name).toBe('Nguyễn Minh An');
  await page.setViewportSize({width:390,height:844});
  await assertNoHorizontalOverflow(page);
  await page.screenshot({path:path.join(screenshotDir,'profile-security.png'),fullPage:true});
});

test('form đăng nhập chấp nhận mật khẩu cũ ngắn và giữ email khi chuyển sang khôi phục', async ({page}) => {
  const submitted = [];
  await page.route('**/api/login', route => {
    submitted.push(route.request().postDataJSON());
    return route.fulfill({status: 401, json: {error: {code: 'invalid_credentials', message: 'Email hoặc mật khẩu không đúng.'}}});
  });
  await page.goto('/');
  const form = page.locator('#auth-form');
  await form.locator('[name="email"]').fill('legacy@example.test');
  await form.locator('[name="password"]').fill('old-pass');
  await form.getByRole('button', {name: 'Đăng nhập'}).click();
  await expect(form.getByRole('alert')).toContainText('Email hoặc mật khẩu không đúng.');
  expect(submitted).toEqual([{email: 'legacy@example.test', password: 'old-pass'}]);
  await page.getByRole('button', {name: 'Quên mật khẩu?'}).click();
  await expect(page.locator('#forgot-form [name="email"]')).toHaveValue('legacy@example.test');
  await page.getByRole('button', {name: 'Quay lại đăng nhập'}).click();
  await expect(form.locator('[name="email"]')).toHaveValue('legacy@example.test');
});

test('quên mật khẩu yêu cầu OTP và hủy cả phiên còn mở', async ({page,context}) => {
  const account = await register(page,'password-reset');
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator('#application')).toBeVisible();
  await page.locator('#logout').click();
  await page.locator('#forgot-password').click();
  await page.locator('#forgot-form [name="email"]').fill(account.email);
  await page.locator('#forgot-form [type="submit"]').click();
  await expect(page.locator('#reset-form')).toBeVisible();
  const nextPassword = 'Reset-secure-password-2026!';
  await page.locator('#reset-form [name="code"]').fill(await latestOtp(account.email));
  await page.locator('#reset-form [name="newPassword"]').fill(nextPassword);
  await page.locator('#reset-form [name="confirmPassword"]').fill(nextPassword);
  await page.locator('#reset-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toBeVisible();
  await expect(page.locator('#application')).toBeHidden();
  expect((await second.request.get('/api/state')).status()).toBe(401);
  await login(page,account.email,account.password);
  await expect(page.locator('#auth-error')).toContainText('Email hoặc mật khẩu không đúng');
  await login(page,account.email,nextPassword);
  await expect(page.locator('#application')).toBeVisible();
  await second.close();
});

test('đổi mật khẩu cần mật khẩu hiện tại và OTP, đăng xuất mọi phiên', async ({page,context}) => {
  const account = await register(page,'password-change');
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator('#application')).toBeVisible();
  await navigate(page,'profile');
  await page.locator('[data-action="change-password"]').first().click();
  await page.locator('#password-otp-form [name="currentPassword"]').fill(account.password);
  await page.locator('#password-otp-form [type="submit"]').click();
  await expect(page.locator('#password-form')).toBeVisible();
  const nextPassword='Changed-secure-password-2026!';
  await page.locator('#password-form [name="code"]').fill(await latestOtp(account.email));
  await page.locator('#password-form [name="newPassword"]').fill(nextPassword);
  await page.locator('#password-form [name="confirmPassword"]').fill(nextPassword);
  await page.locator('#password-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toBeVisible();
  expect((await second.request.get('/api/state')).status()).toBe(401);
  await login(page,account.email,nextPassword);
  await expect(page.locator('#application')).toBeVisible();
  await second.close();
});

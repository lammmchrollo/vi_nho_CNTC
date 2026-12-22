'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createMailer} = require('../src/server/mailer');

const brevoEnv = {BREVO_API_KEY: 'fake-api-key', BREVO_SENDER_EMAIL: 'sender@example.org'};
const otp = {to: 'student@example.org', purpose: 'register', code: '023456', expiresInMinutes: 5};

test('Apps Script nhận yêu cầu đã ký, không gửi lại và không chuyển tiếp dữ liệu qua redirect', async () => {
  const env = {OTP_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec', OTP_SCRIPT_SECRET: 'a'.repeat(64)};
  const messages = [];
  const cache = new Map();
  const runtime = {
    PropertiesService: {getScriptProperties: () => ({getProperty: key => env[key]})},
    ContentService: {MimeType: {JSON: 'json'}, createTextOutput: s => ({setMimeType: () => JSON.parse(s)})},
    MailApp: {sendEmail: msg => messages.push(msg), getRemainingDailyQuota: () => 3},
    Utilities: {Charset: {UTF_8: 'utf8'}, base64Encode: b => b.toString('base64'),
      computeHmacSha256Signature: (s, k) => require('node:crypto').createHmac('sha256', k).update(s).digest()},
    CacheService: {getScriptCache: () => ({get: k => cache.get(k), put: k => cache.set(k, true)})},
    LockService: {getScriptLock: () => ({waitLock() {}, releaseLock() {}})}
  };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../scripts/ViNhoOTP.gs'), 'utf8'), runtime);
  let result, event;
  const fetcher = async (url, opts) => {
    if (url === env.OTP_SCRIPT_URL) {
      assert.ok(!opts.body.includes(env.OTP_SCRIPT_SECRET));
      event = {postData: {contents: opts.body}};
      result = runtime.doPost(event);
      return Response.redirect('https://script.googleusercontent.com/macros/echo');
    }
    assert.equal(opts.method, 'GET');
    assert.equal(opts.body, undefined);
    return Response.json(result);
  };
  const mailer = createMailer(env, {fetcher});
  await mailer.verify();
  assert.equal(messages.length, 0);
  await mailer.sendOtp(otp);
  assert.equal(messages[0].to, otp.to);
  assert.ok(messages[0].body.includes(otp.code));
  assert.equal(runtime.doPost(event).ok, false);
  const wrong = createMailer({...env, OTP_SCRIPT_SECRET: 'b'.repeat(64)}, {fetcher});
  await assert.rejects(wrong.sendOtp(otp), {code: 'MAIL_DELIVERY_FAILED'});
  assert.equal(messages.length, 1);
  assert.throws(() => createMailer({...env, OTP_SCRIPT_URL:'https://example.org/exec'}), {code:'MAILER_CONFIGURATION_ERROR'});
});

test('Brevo kiểm tra người gửi và gửi OTP qua HTTPS cho cả bốn luồng', async () => {
  const requests = [];
  const mailer = createMailer(smtpEnv(brevoEnv), {fetcher: async (url, options) => {
    requests.push({url, ...options});
    return options.method === 'GET'
      ? Response.json({senders: [{email: brevoEnv.BREVO_SENDER_EMAIL, active: true}]})
      : Response.json({messageId: 'queued'}, {status: 201});
  }});
  assert.equal(mailer.isConfigured, true);
  await mailer.verify();
  assert.equal(requests[0].url, 'https://api.brevo.com/v3/senders');
  for (const purpose of ['register', 'password_change', 'password_reset', 'email_verification']) {
    assert.deepEqual(await mailer.sendOtp({...otp, purpose}), {messageId: 'queued'});
    const request = requests.at(-1);
    assert.equal(request.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers['api-key'], brevoEnv.BREVO_API_KEY);
    assert.equal(request.redirect, 'error');
    const body = JSON.parse(request.body);
    assert.deepEqual(body.to, [{email: otp.to}]);
    assert.equal(body.sender.email, brevoEnv.BREVO_SENDER_EMAIL);
    assert.ok(body.htmlContent.includes(otp.code) && body.textContent.includes(otp.code));
    assert.ok(!request.body.includes(brevoEnv.BREVO_API_KEY));
  }
  await assert.rejects(mailer.sendOtp({...otp, to: 'bad'}), {code: 'INVALID_EMAIL_ADDRESS'});
  assert.equal(requests.length, 5);
});

test('Brevo từ chối cấu hình thiếu, người gửi chưa xác minh và lỗi gửi', async () => {
  for (const env of [{BREVO_API_KEY:'test'}, {BREVO_SENDER_EMAIL:'x@example.org'}, {...brevoEnv, BREVO_SENDER_EMAIL:'bad'}]) {
    assert.throws(() => createMailer(env), {code: 'MAILER_CONFIGURATION_ERROR'});
  }
  const mailer = createMailer(brevoEnv, {fetcher: async () =>
    Response.json({senders: [{email: brevoEnv.BREVO_SENDER_EMAIL, active: false}]})});
  await assert.rejects(mailer.verify(), {code: 'MAIL_VERIFICATION_FAILED'});
  await assert.rejects(mailer.sendOtp(otp), {code: 'MAIL_DELIVERY_FAILED'});
  for (const status of [401, 403, 429, 503]) {
    const failed = createMailer(brevoEnv, {fetcher: async () => Response.json(otp, {status})});
    await assert.rejects(failed.sendOtp(otp), e => e.code === 'MAIL_DELIVERY_FAILED' && !e.message.includes(otp.code));
    await assert.rejects(failed.verify(), {code: 'MAIL_VERIFICATION_FAILED'});
  }
});

const smtpEnv = (overrides = {}) => ({
  NODE_ENV: 'production',
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'true',
  SMTP_USER: 'mailer@example.com',
  SMTP_PASS: 'not-a-real-secret',
  MAIL_FROM: 'Ví Nhỏ <no-reply@example.com>',
  ...overrides
});

function captureTransport() {
  const messages = [];
  return {
    messages,
    transporter: {
      async sendMail(message) {
        messages.push(structuredClone(message));
        return {messageId: 'captured-message'};
      }
    }
  };
}

test('không có SMTP thì báo chưa cấu hình và tuyệt đối không giả gửi', async () => {
  const mailer = createMailer({NODE_ENV: 'development'});
  assert.equal(mailer.isConfigured, false);
  await assert.rejects(
    mailer.sendOtp({to: 'user@example.com', code: '123456', purpose: 'register', expiresInMinutes: 10}),
    error => error.code === 'MAILER_NOT_CONFIGURED' && !error.message.includes('123456')
  );
});

test('cấu hình STARTTLS an toàn và không tắt kiểm tra chứng thư', () => {
  let options;
  const fakeNodemailer = {
    createTransport(value) {
      options = structuredClone(value);
      return {sendMail: async () => ({messageId: 'ok'})};
    }
  };
  const mailer = createMailer(smtpEnv({SMTP_PASS: '  password-with-significant-spaces  '}), {nodemailer: fakeNodemailer});
  assert.equal(mailer.isConfigured, true);
  assert.equal(options.host, 'smtp.example.com');
  assert.equal(options.port, 587);
  assert.equal(options.secure, false);
  assert.equal(options.requireTLS, true);
  assert.deepEqual(options.auth, {user: 'mailer@example.com', pass: '  password-with-significant-spaces  '});
  assert.equal(options.tls.minVersion, 'TLSv1.2');
  assert.equal(Object.hasOwn(options.tls, 'rejectUnauthorized'), false);
  assert.equal(Object.hasOwn(options, 'ignoreTLS'), false);
  assert.equal(options.logger, false);
  assert.equal(options.debug, false);
  assert.equal(options.disableFileAccess, true);
  assert.equal(options.disableUrlAccess, true);
});

test('TLS trực tiếp trên cổng 465 được cấu hình đúng', () => {
  let options;
  createMailer(smtpEnv({SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_REQUIRE_TLS: 'false'}), {
    nodemailer: {
      createTransport(value) {
        options = value;
        return {sendMail: async () => ({})};
      }
    }
  });
  assert.equal(options.secure, true);
  assert.equal(options.requireTLS, false);
});

test('template tiếng Việt đúng cho bốn mục đích và không nhúng đầu vào nguy hiểm', async t => {
  const subjects = {
    register: 'Mã xác thực đăng ký Ví Nhỏ',
    password_reset: 'Mã đặt lại mật khẩu Ví Nhỏ',
    password_change: 'Mã xác nhận đổi mật khẩu Ví Nhỏ',
    email_verification: 'Mã xác minh email Ví Nhỏ'
  };
  for (const [purpose, subject] of Object.entries(subjects)) {
    await t.test(purpose, async () => {
      const capture = captureTransport();
      const mailer = createMailer(smtpEnv(), {transporter: capture.transporter});
      const result = await mailer.sendOtp({
        to: 'nguoi.dung+otp@example.com',
        code: '482901',
        purpose,
        expiresInMinutes: 10
      });
      assert.equal(result.messageId, 'captured-message');
      assert.equal(capture.messages.length, 1);
      const message = capture.messages[0];
      assert.equal(message.from, 'Ví Nhỏ <no-reply@example.com>');
      assert.equal(message.to, 'nguoi.dung+otp@example.com');
      assert.equal(message.subject, subject);
      assert.match(message.text, /482901/);
      assert.match(message.text, /10 phút/);
      assert.match(message.text, /Không chia sẻ/);
      assert.match(message.html, /<strong>482901<\/strong>/);
      assert.match(message.html, /10 phút/);
      assert.doesNotMatch(message.html, /nguoi\.dung/);
      assert.equal(message.disableFileAccess, true);
      assert.equal(message.disableUrlAccess, true);
    });
  }
});

test('chặn header injection, HTML injection và tham số OTP sai trước khi gửi', async () => {
  const capture = captureTransport();
  const mailer = createMailer(smtpEnv(), {transporter: capture.transporter});
  const base = {to: 'user@example.com', code: '123456', purpose: 'register', expiresInMinutes: 10};

  await assert.rejects(
    mailer.sendOtp({...base, to: 'user@example.com\r\nBcc: attacker@example.com'}),
    error => error.code === 'INVALID_EMAIL_ADDRESS'
  );
  await assert.rejects(
    mailer.sendOtp({...base, code: '<img src=x onerror=alert(1)>'}),
    error => error.code === 'INVALID_OTP'
  );
  await assert.rejects(
    mailer.sendOtp({...base, purpose: 'register\r\nBcc: attacker@example.com'}),
    error => error.code === 'INVALID_OTP_PURPOSE'
  );
  await assert.rejects(
    mailer.sendOtp({...base, expiresInMinutes: '10'}),
    error => error.code === 'INVALID_OTP_EXPIRY'
  );
  await assert.rejects(
    mailer.sendOtp({...base, expiresInMinutes: 61}),
    error => error.code === 'INVALID_OTP_EXPIRY'
  );
  assert.equal(capture.messages.length, 0);
});

test('chặn cấu hình thiếu, giá trị sai và MAIL_FROM chèn header mà không lộ secret', () => {
  const secret = 'a-secret-that-must-not-appear';
  assert.throws(
    () => createMailer({SMTP_HOST: 'smtp.example.com', SMTP_PASS: secret}),
    error => error.code === 'MAILER_CONFIGURATION_ERROR' && !error.message.includes(secret)
  );
  for (const overrides of [
    {SMTP_PORT: '0'},
    {SMTP_PORT: '70000'},
    {SMTP_PORT: 'not-a-port'},
    {SMTP_SECURE: 'yes'},
    {SMTP_REQUIRE_TLS: 'sometimes'},
    {SMTP_HOST: 'https://smtp.example.com'},
    {MAIL_FROM: 'Ví Nhỏ <no-reply@example.com>\r\nBcc: attacker@example.com'}
  ]) {
    assert.throws(() => createMailer(smtpEnv(overrides)), {code: 'MAILER_CONFIGURATION_ERROR'});
  }
});

test('SMTP từ chối cấu hình cho phép gửi thông tin xác thực ngoài TLS', () => {
  assert.throws(
    () => createMailer(smtpEnv({SMTP_REQUIRE_TLS: 'false'})),
    error => error.code === 'MAILER_CONFIGURATION_ERROR' && /TLS/.test(error.message)
  );
  assert.throws(
    () => createMailer(smtpEnv({SMTP_PORT: '465', SMTP_SECURE: 'false'})),
    {code: 'MAILER_CONFIGURATION_ERROR'}
  );

  assert.throws(() => createMailer(smtpEnv({NODE_ENV: 'development', SMTP_REQUIRE_TLS: 'false'})),
    {code: 'MAILER_CONFIGURATION_ERROR'});
});

test('kiểm tra SMTP chỉ xác thực kết nối và ẩn nội dung lỗi của nhà cung cấp', async () => {
  let verified = 0;
  const transporter = {
    async verify() { verified++; },
    async sendMail() { assert.fail('SMTP check must not send a message'); }
  };
  await createMailer(smtpEnv(), {transporter}).verify();
  assert.equal(verified, 1);
  transporter.verify = async () => {
    throw Object.assign(new Error('raw SMTP reply contains not-a-real-secret'), {code: 'EAUTH'});
  };
  await assert.rejects(createMailer(smtpEnv(), {transporter}).verify(),
    error => error.code === 'MAIL_VERIFICATION_FAILED' &&
      /App Password/.test(error.message) && !error.message.includes('not-a-real-secret'));
});

test('lỗi nhà cung cấp được trả về nhưng không ghi OTP hay secret ra console', async () => {
  const calls = [];
  const original = {log: console.log, warn: console.warn, error: console.error};
  console.log = (...args) => calls.push(['log', ...args]);
  console.warn = (...args) => calls.push(['warn', ...args]);
  console.error = (...args) => calls.push(['error', ...args]);
  try {
    const failure = Object.assign(new Error('SMTP unavailable'), {code: 'ECONNECTION'});
    const mailer = createMailer(smtpEnv(), {
      transporter: {sendMail: async () => { throw failure; }}
    });
    await assert.rejects(
      mailer.sendOtp({to: 'user@example.com', code: '890123', purpose: 'password_reset', expiresInMinutes: 10}),
      error => error.code === 'MAIL_DELIVERY_FAILED' &&
        !error.message.includes('SMTP unavailable') && !error.message.includes('890123')
    );
    assert.deepEqual(calls, []);
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  }
});

test('không coi là thành công khi SMTP trả kết quả từ chối người nhận', async () => {
  const mailer = createMailer(smtpEnv(), {
    transporter: {
      sendMail: async message => ({
        accepted: [],
        rejected: [message.to],
        response: '550 mailbox unavailable'
      })
    }
  });
  await assert.rejects(
    mailer.sendOtp({to: 'user@example.com', code: '123456', purpose: 'register', expiresInMinutes: 10}),
    error => error.code === 'MAIL_DELIVERY_REJECTED' &&
      !error.message.includes('user@example.com') && !error.message.includes('550')
  );
});

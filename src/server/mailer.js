'use strict';

const nodemailer = require('nodemailer');
const {createHmac, randomUUID} = require('node:crypto');

const SMTP_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'MAIL_FROM',
  'SMTP_REQUIRE_TLS'
];

const PURPOSES = Object.freeze({
  register: {
    subject: 'Mã xác thực đăng ký Ví Nhỏ',
    action: 'hoàn tất đăng ký tài khoản'
  },
  password_reset: {
    subject: 'Mã đặt lại mật khẩu Ví Nhỏ',
    action: 'đặt lại mật khẩu'
  },
  password_change: {
    subject: 'Mã xác nhận đổi mật khẩu Ví Nhỏ',
    action: 'xác nhận đổi mật khẩu'
  },
  email_verification: {
    subject: 'Mã xác minh email Ví Nhỏ',
    action: 'xác minh địa chỉ email'
  }
});

function configurationError(message) {
  const error = new Error(message);
  error.code = 'MAILER_CONFIGURATION_ERROR';
  return error;
}

function notConfiguredError() {
  const error = new Error('Dịch vụ gửi email chưa được cấu hình.');
  error.code = 'MAILER_NOT_CONFIGURED';
  return error;
}

function smtpVerificationError(code) {
  const messages = {
    EAUTH: 'SMTP từ chối xác thực. Kiểm tra địa chỉ gửi và App Password.',
    EDNS: 'Chưa phân giải được máy chủ SMTP. Kiểm tra SMTP_HOST và DNS.',
    ETLS: 'Không thiết lập được TLS với máy chủ SMTP.',
    ETIMEDOUT: 'Máy chủ SMTP phản hồi quá chậm. Kiểm tra kết nối mạng và cổng SMTP.'
  };
  const error = new Error(Object.hasOwn(messages, code) ? messages[code] : 'Không xác thực được kết nối SMTP. Kiểm tra mạng và cấu hình SMTP.');
  error.code = 'MAIL_VERIFICATION_FAILED';
  return error;
}

function value(env, key) {
  const current = env?.[key];
  return typeof current === 'string' ? current.trim() : '';
}

function rawValue(env, key) {
  const current = env?.[key];
  return typeof current === 'string' ? current : '';
}

function hasValue(env, key) {
  return key === 'SMTP_PASS' ? rawValue(env, key) !== '' : value(env, key) !== '';
}

function parseBoolean(raw, key, fallback) {
  if (raw === '') return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw configurationError(`${key} chỉ chấp nhận true/false hoặc 1/0.`);
}

function parsePort(raw) {
  if (!/^\d{1,5}$/.test(raw)) throw configurationError('SMTP_PORT không hợp lệ.');
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw configurationError('SMTP_PORT phải nằm trong khoảng 1–65535.');
  }
  return port;
}

function assertNoControl(valueToCheck, key, maximum) {
  if (!valueToCheck || valueToCheck.length > maximum || /[\u0000-\u001f\u007f]/.test(valueToCheck)) {
    throw configurationError(`${key} không hợp lệ.`);
  }
}

function validEmail(address) {
  if (typeof address !== 'string' || address.length > 254 || /[\r\n\u0000]/.test(address)) return false;
  const at = address.lastIndexOf('@');
  if (at < 1 || at > 64 || at === address.length - 1) return false;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  return labels.every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

function validMailbox(mailbox) {
  if (typeof mailbox !== 'string' || mailbox.length > 320 || /[\r\n\u0000]/.test(mailbox)) return false;
  if (validEmail(mailbox)) return true;
  const match = mailbox.match(/^([^<>]{1,100})\s*<([^<>]+)>$/);
  if (!match) return false;
  const displayName = match[1].trim().replace(/^"|"$/g, '').trim();
  return Boolean(displayName) && !/[\u0000-\u001f\u007f]/.test(displayName) && validEmail(match[2].trim());
}

function smtpConfiguration(env) {
  const configuredKeys = SMTP_KEYS.filter(key => hasValue(env, key));
  if (configuredKeys.length === 0) return null;

  const required = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'];
  const missing = required.filter(key => !hasValue(env, key));
  if (missing.length) {
    throw configurationError(`Thiếu cấu hình SMTP bắt buộc: ${missing.join(', ')}.`);
  }

  const host = value(env, 'SMTP_HOST');
  const user = value(env, 'SMTP_USER');
  const password = rawValue(env, 'SMTP_PASS');
  const from = value(env, 'MAIL_FROM');
  assertNoControl(host, 'SMTP_HOST', 253);
  if (!/^(?=.{1,253}$)[A-Za-z0-9.-]+$/.test(host) || host.startsWith('.') || host.endsWith('.')) {
    throw configurationError('SMTP_HOST phải là hostname hoặc địa chỉ IP, không kèm giao thức hay đường dẫn.');
  }
  assertNoControl(user, 'SMTP_USER', 320);
  assertNoControl(password, 'SMTP_PASS', 1024);
  if (!validMailbox(from)) throw configurationError('MAIL_FROM phải là địa chỉ email hợp lệ, có thể kèm tên hiển thị.');

  const port = parsePort(value(env, 'SMTP_PORT'));
  const secure = parseBoolean(value(env, 'SMTP_SECURE'), 'SMTP_SECURE', false);
  const requireTLS = parseBoolean(value(env, 'SMTP_REQUIRE_TLS'), 'SMTP_REQUIRE_TLS', true);

  if (!secure && port === 465) {
    throw configurationError('SMTP_PORT 465 phải dùng SMTP_SECURE=true.');
  }
  if (!secure && !requireTLS) {
    throw configurationError('SMTP phải dùng TLS trực tiếp hoặc bắt buộc STARTTLS.');
  }

  return {host, port, secure, requireTLS, user, password, from};
}

function messageFor({to, code, purpose, expiresInMinutes}, from) {
  if (!validEmail(to)) {
    const error = new TypeError('Địa chỉ email nhận không hợp lệ.');
    error.code = 'INVALID_EMAIL_ADDRESS';
    throw error;
  }
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    const error = new TypeError('Mã OTP phải gồm đúng 6 chữ số.');
    error.code = 'INVALID_OTP';
    throw error;
  }
  const template = PURPOSES[purpose];
  if (!template) {
    const error = new TypeError('Mục đích OTP không được hỗ trợ.');
    error.code = 'INVALID_OTP_PURPOSE';
    throw error;
  }
  if (!Number.isInteger(expiresInMinutes) || expiresInMinutes < 1 || expiresInMinutes > 60) {
    const error = new TypeError('Thời hạn OTP phải là số phút từ 1 đến 60.');
    error.code = 'INVALID_OTP_EXPIRY';
    throw error;
  }

  const action = template.action;
  const text = [
    'Ví Nhỏ',
    '',
    `Mã OTP để ${action}: ${code}`,
    `Mã có hiệu lực trong ${expiresInMinutes} phút.`,
    '',
    'Không chia sẻ mã này với bất kỳ ai. Nhân viên Ví Nhỏ sẽ không hỏi mã OTP của bạn.',
    'Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email và kiểm tra bảo mật tài khoản.'
  ].join('\n');
  const htmlBody = [
    '<!doctype html><html lang="vi"><body>',
    '<h1>Ví Nhỏ</h1>',
    `<p>Mã OTP để ${action}:</p>`,
    `<p><strong>${code}</strong></p>`,
    `<p>Mã có hiệu lực trong ${expiresInMinutes} phút.</p>`,
    '<p>Không chia sẻ mã này với bất kỳ ai. Nhân viên Ví Nhỏ sẽ không hỏi mã OTP của bạn.</p>',
    '<p>Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email và kiểm tra bảo mật tài khoản.</p>',
    '</body></html>'
  ].join('');

  return {
    from,
    to,
    subject: template.subject,
    text,
    html: htmlBody,
    disableFileAccess: true,
    disableUrlAccess: true
  };
}

function brevoMailer(env, fetcher) {
  const key = value(env, 'BREVO_API_KEY');
  const email = value(env, 'BREVO_SENDER_EMAIL');
  assertNoControl(key, 'BREVO_API_KEY', 1024);
  if (!validEmail(email)) throw configurationError('BREVO_SENDER_EMAIL phải là địa chỉ email đã xác minh.');

  async function request(path, body) {
    const response = await fetcher('https://api.brevo.com/v3/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json'},
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Brevo HTTP ' + response.status);
    return response.json();
  }

  return Object.freeze({
    isConfigured: true,
    verify: async () => {
      const {senders} = await request('senders').catch(() => {
        throw Object.assign(new Error('Không kiểm tra được Brevo. Kiểm tra khóa API, quyền đọc người gửi và mạng.'),
          {code: 'MAIL_VERIFICATION_FAILED'});
      });
      if (!Array.isArray(senders) || !senders.some(s => s?.active === true && s.email?.toLowerCase() === email.toLowerCase())) {
        throw Object.assign(new Error('Địa chỉ gửi chưa được kích hoạt trong Brevo.'), {code: 'MAIL_VERIFICATION_FAILED'});
      }
    },
    sendOtp: async options => {
      const message = messageFor(options ?? {}, email);
      try {
        const {messageId} = await request('smtp/email', {
          sender: {name: 'Ví Nhỏ', email}, to: [{email: message.to}],
          subject: message.subject, textContent: message.text, htmlContent: message.html
        });
        if (typeof messageId === 'string' && messageId.trim()) return {messageId};
      } catch {
        // Provider responses can contain recipient details. Never forward them to clients or logs.
      }
      throw Object.assign(new Error('Không thể gửi email xác thực qua Brevo.'), {code: 'MAIL_DELIVERY_FAILED'});
    }
  });
}

function scriptMailer(env, fetcher) {
  const url = value(env, 'OTP_SCRIPT_URL');
  const key = value(env, 'OTP_SCRIPT_SECRET');
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) || !/^[a-f0-9]{64}$/.test(key)) {
    throw configurationError('Kiểm tra OTP_SCRIPT_URL và OTP_SCRIPT_SECRET.');
  }

  async function request(data) {
    const payload = JSON.stringify({...data, time: Date.now(), nonce: randomUUID()});
    const signature = createHmac('sha256', key).update(payload).digest('base64');
    const signal = AbortSignal.timeout(20000);
    let response = await fetcher(url, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({payload, signature}), redirect: 'manual', signal
    });
    // ContentService returns a one-time URL. Follow it with a clean GET only.
    if ([302, 303].includes(response.status)) {
      const target = new URL(response.headers.get('location'));
      if (target.origin !== 'https://script.googleusercontent.com') return false;
      response = await fetcher(target.href, {method: 'GET', redirect: 'error', signal});
    }
    return response.ok && (await response.json())?.ok === true;
  }

  return Object.freeze({
    isConfigured: true,
    verify: async () => {
      if (!await request({action: 'check'}).catch(() => false)) {
        throw Object.assign(new Error('Kiểm tra URL, khóa, quyền và hạn mức Apps Script.'), {code: 'MAIL_VERIFICATION_FAILED'});
      }
    },
    sendOtp: async options => {
      const {to, subject, text} = messageFor(options ?? {}, '');
      if (!await request({action: 'otp', to, subject, text}).catch(() => false)) {
        throw Object.assign(new Error('Apps Script chưa xác nhận gửi OTP.'), {code: 'MAIL_DELIVERY_FAILED'});
      }
    }
  });
}

function createMailer(env = process.env, dependencies = {}) {
  if (value(env, 'OTP_SCRIPT_URL') || value(env, 'OTP_SCRIPT_SECRET')) {
    return scriptMailer(env, dependencies.fetcher ?? fetch);
  }
  if (value(env, 'BREVO_API_KEY') || value(env, 'BREVO_SENDER_EMAIL')) {
    return brevoMailer(env, dependencies.fetcher ?? fetch);
  }
  const config = smtpConfiguration(env);
  if (!config) {
    return Object.freeze({
      isConfigured: false,
      verify: async () => { throw notConfiguredError(); },
      sendOtp: async () => {
        throw notConfiguredError();
      }
    });
  }

  const transportOptions = {
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure && config.requireTLS,
    auth: {user: config.user, pass: config.password},
    tls: {minVersion: 'TLSv1.2'},
    logger: false,
    debug: false,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true
  };
  const provider = dependencies.nodemailer ?? nodemailer;
  const transporter = dependencies.transporter ?? provider.createTransport(transportOptions);
  if (!transporter || typeof transporter.sendMail !== 'function') {
    throw configurationError('SMTP transporter không hợp lệ.');
  }

  return Object.freeze({
    isConfigured: true,
    verify: async () => {
      try { await transporter.verify(); }
      catch (error) { throw smtpVerificationError(error?.code); }
    },
    sendOtp: async options => {
      const message = messageFor(options ?? {}, config.from);
      let info;
      try {
        info = await transporter.sendMail(message);
      } catch {
        const error = new Error('Không thể gửi email xác thực.');
        error.code = 'MAIL_DELIVERY_FAILED';
        throw error;
      }
      const rejected = Array.isArray(info?.rejected) ? info.rejected : [];
      const accepted = Array.isArray(info?.accepted) ? info.accepted : null;
      if (rejected.length > 0 || (accepted && accepted.length === 0)) {
        const error = new Error('Nhà cung cấp email từ chối gửi thư.');
        error.code = 'MAIL_DELIVERY_REJECTED';
        throw error;
      }
      return info;
    }
  });
}

module.exports = {createMailer};

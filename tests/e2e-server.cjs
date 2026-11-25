'use strict';

// Private fixture: OTP delivery is captured outside the web root, never exposed by an API.
// Production server.js does not import this file.
if (process.env.NODE_ENV !== 'test' || !process.env.VN_TEST_MAILBOX || !process.env.VN_DB_PATH) {
  throw new Error('This fixture requires an isolated test environment and explicit temporary paths.');
}
const {appendFileSync, writeFileSync} = require('node:fs');
const {createApp} = require('../server');
const mailbox = process.env.VN_TEST_MAILBOX;
writeFileSync(mailbox, '', {mode: 0o600});
const mailer = {
  isConfigured: true,
  async sendOtp(message) {
    appendFileSync(mailbox, JSON.stringify({...message, deliveredAt: Date.now()}) + '\n', {mode: 0o600});
  }
};
const app = createApp({dbPath: process.env.VN_DB_PATH, authRateLimit: 500, mailer});
app.listen(Number(process.env.PORT || 3007), '127.0.0.1', () => {
  console.log('Isolated browser-test server ready.');
});
process.on('SIGTERM', () => app.close(() => process.exit(0)));

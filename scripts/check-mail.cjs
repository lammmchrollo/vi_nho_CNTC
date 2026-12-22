'use strict';

const {createMailer} = require('../src/server/mailer');

async function main() {
  const mailer = createMailer();
  await mailer.verify();
  console.log('Đã kiểm tra dịch vụ gửi email. Có thể thử yêu cầu OTP trong Ví Nhỏ.');
}

main().catch(error => {
  const known = ['MAILER_CONFIGURATION_ERROR', 'MAILER_NOT_CONFIGURED', 'MAIL_VERIFICATION_FAILED'];
  console.error(known.includes(error?.code) ? error.message : 'Không thể kiểm tra cấu hình email.');
  process.exitCode = 1;
});

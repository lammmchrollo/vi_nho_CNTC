'use strict';

const {parseArgs} = require('node:util');
const {CassoError, readCasso} = require('../src/server/casso');

async function runProbe(options) {
  const {records, ...report} = await readCasso(options);
  return report;
}

async function main() {
  let values;
  try {
    ({values} = parseArgs({options: {days: {type: 'string'}, account: {type: 'string'},
      list: {type: 'boolean'}, help: {type: 'boolean'}}}));
  } catch {
    throw new CassoError('Tham số không hợp lệ. Dùng npm run bank:check -- --help.');
  }
  if (values.help) {
    console.log('npm run bank:check -- [--days 7] [--account ID_CASSO] [--list]\nĐọc kết quả tổng hợp từ Casso V3. Cấu hình App ID và App Secret trong .env.casso.');
    return;
  }
  const result = await runProbe({days: values.days === undefined ? 7 : Number(values.days),
    accountId: values.account, listOnly: values.list});
  console.log(JSON.stringify(result, null, 2));
}

module.exports = {runProbe};

if (require.main === module) main().catch(error => {
  console.error(error instanceof CassoError ? error.message : 'Không thể hoàn tất kiểm tra Casso.');
  process.exitCode = 1;
});

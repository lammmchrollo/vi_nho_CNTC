'use strict';

const {createApp} = require('./src/server/http');
module.exports = {createApp};

if (require.main === module) {
  const HOST = process.env.HOST || '127.0.0.1';
  if (process.env.RAILWAY_PROJECT_ID && (!process.env.RAILWAY_PUBLIC_DOMAIN ||
      process.env.RAILWAY_VOLUME_MOUNT_PATH !== '/data' || process.env.VN_DB_PATH !== '/data/vinho.sqlite')) {
    throw new Error('Railway requires a public domain and a persistent /data volume for /data/vinho.sqlite.');
  }
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    process.stderr.write('PORT must be an integer between 1 and 65535.\n');
    process.exitCode = 1;
  } else {
    const server = createApp();
    server.listen(port, HOST, () => {
      process.stdout.write(`Ví Nhỏ đang chạy tại http://${HOST}:${port}\n`);
    });
  }
}

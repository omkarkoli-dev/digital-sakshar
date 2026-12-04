'use strict';

const http = require('node:http');
const path = require('node:path');
const { createDatabase } = require('./src/db');
const { createRequestHandler } = require('./src/routes');

function createApp(options = {}) {
  const dbPath = options.dbPath || path.join(__dirname, 'data', 'digital-sakshar.db');
  const staticRoot = options.staticRoot || __dirname;
  const store = createDatabase(dbPath);
  const handler = createRequestHandler(store, staticRoot);
  const server = http.createServer(handler);

  const origClose = server.close.bind(server);
  server.close = (cb) => {
    origClose((err) => {
      try {
        store.close();
      } catch {
        // ignore double-close in tests
      }
      if (cb) cb(err);
    });
  };

  return { server, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createApp();

  server.listen(port, host, () => {
    console.log(`Digital Sakshar full-stack server running at http://${host}:${port}`);
  });

  const shutdown = () => {
    console.log('\nShutting down Digital Sakshar server...');
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };

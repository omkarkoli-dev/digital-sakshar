'use strict';

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('./src/db');
const { createRequestHandler } = require('./src/routes');

function createApp(options = {}) {
  const dbPath =
    options.dbPath ||
    process.env.DB_PATH ||
    (process.env.VERCEL
      ? path.join(os.tmpdir(), 'digital-sakshar.db')
      : path.join(__dirname, 'data', 'digital-sakshar.db'));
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

  return { server, store, handler };
}

let cachedHandler = null;

function appHandler(req, res) {
  if (!cachedHandler) {
    cachedHandler = createApp().handler;
  }
  return cachedHandler(req, res);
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

appHandler.createApp = createApp;
module.exports = appHandler;

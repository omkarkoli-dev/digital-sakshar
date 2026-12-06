'use strict';

const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('../src/db');
const { createRequestHandler } = require('../src/routes');

let cachedHandler = null;

function getHandler() {
  if (!cachedHandler) {
    const dbPath =
      process.env.DB_PATH ||
      (process.env.VERCEL
        ? path.join(os.tmpdir(), 'digital-sakshar.db')
        : path.join(__dirname, '..', 'data', 'digital-sakshar.db'));

    const store = createDatabase(dbPath);
    cachedHandler = createRequestHandler(store, path.join(__dirname, '..'));
  }
  return cachedHandler;
}

module.exports = (req, res) => {
  return getHandler()(req, res);
};

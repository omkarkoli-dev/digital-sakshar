'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BODY_BYTES = 64 * 1024;
const LEARNER_COOKIE = 'ds_learner_id';
const VALID_LEARNER_ID = /^[a-zA-Z0-9_-]{8,64}$/;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function resolveLearnerId(req) {
  const headerId = req.headers['x-learner-id'];
  if (typeof headerId === 'string' && VALID_LEARNER_ID.test(headerId.trim())) {
    return { learnerId: headerId.trim(), isNewCookie: false };
  }

  const cookies = parseCookies(req.headers.cookie);
  if (cookies[LEARNER_COOKIE] && VALID_LEARNER_ID.test(cookies[LEARNER_COOKIE])) {
    return { learnerId: cookies[LEARNER_COOKIE], isNewCookie: false };
  }

  return { learnerId: crypto.randomUUID(), isNewCookie: true };
}

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Request body too large.');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON payload.');
        err.status = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

const CLEANUP_SW_PATHS = new Set([
  '/sw.js',
  '/service-worker.js',
  '/serviceWorker.js',
  '/sw.mjs',
  '/registerSW.js'
]);

const CLEANUP_SW_SCRIPT = `'use strict';
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {}
    await self.registration.unregister();
    const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientsList) {
      client.navigate(client.url);
    }
  })());
});
`;

const STATIC_FILE_MAP = {
  'index.html': path.join(__dirname, '..', 'index.html'),
  'css/style.css': path.join(__dirname, '..', 'css', 'style.css'),
  'js/data.js': path.join(__dirname, '..', 'js', 'data.js'),
  'js/engine3d.js': path.join(__dirname, '..', 'js', 'engine3d.js'),
  'js/app.js': path.join(__dirname, '..', 'js', 'app.js')
};

function isAllowedStaticPath(relPath) {
  if (relPath === 'index.html') return true;
  if (relPath.startsWith('css/') || relPath.startsWith('js/')) {
    return !relPath.includes('..');
  }
  return false;
}

function serveStaticFile(res, staticRoot, pathname, req) {
  const isSwUpdate =
    CLEANUP_SW_PATHS.has(pathname) ||
    (req && String(req.headers['service-worker'] || '').toLowerCase() === 'script');

  if (isSwUpdate) {
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Service-Worker-Allowed': '/',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(CLEANUP_SW_SCRIPT);
    return;
  }

  const cleanPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const normalized = path.posix.normalize(cleanPath);

  if (!isAllowedStaticPath(normalized)) {
    sendJson(res, 404, { error: 'Not found.' });
    return;
  }

  const resolvedRoot = path.resolve(staticRoot);
  const defaultRoot = path.resolve(path.join(__dirname, '..'));
  const fullPath =
    resolvedRoot === defaultRoot && STATIC_FILE_MAP[normalized]
      ? STATIC_FILE_MAP[normalized]
      : path.resolve(resolvedRoot, normalized);
  if (!fullPath.startsWith(resolvedRoot + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden.' });
    return;
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      sendJson(res, 404, { error: 'File not found.' });
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  });
}

/**
 * Builds the unified HTTP request handler for both REST API routes
 * and static frontend assets.
 */
function createRequestHandler(store, staticRoot = path.join(__dirname, '..')) {
  const startedAt = Date.now();

  return async function handleRequest(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed.' });
        return;
      }
      serveStaticFile(res, staticRoot, pathname, req);
      return;
    }

    const { learnerId, isNewCookie } = resolveLearnerId(req);
    const isHttps = String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
    const cookieAttrs = `HttpOnly; Path=/; SameSite=Lax; Max-Age=31536000${isHttps ? '; Secure' : ''}`;
    const cookieHeader = isNewCookie
      ? { 'Set-Cookie': `${LEARNER_COOKIE}=${encodeURIComponent(learnerId)}; ${cookieAttrs}` }
      : {};

    try {
      if (method === 'GET' && pathname === '/api/health') {
        const stats = store.getPlatformStats();
        return sendJson(res, 200, {
          ok: true,
          service: 'digital-sakshar',
          database: store.engine || 'sqlite',
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
          topicsCount: stats.topicsCount,
          lessonsCount: stats.lessonsCount,
          timestamp: new Date().toISOString()
        });
      }

      if (method === 'GET' && pathname === '/api/bootstrap') {
        const curriculum = store.getCurriculum();
        const learner = store.getOrCreateLearner(learnerId);
        const stats = store.getPlatformStats();
        return sendJson(res, 200, { curriculum, learner, stats }, cookieHeader);
      }

      if (method === 'GET' && pathname === '/api/content') {
        return sendJson(res, 200, store.getCurriculum());
      }

      if (method === 'GET' && pathname === '/api/stats') {
        return sendJson(res, 200, store.getPlatformStats());
      }

      if (method === 'GET' && pathname === '/api/search') {
        const q = url.searchParams.get('q') || '';
        const lang = url.searchParams.get('lang') || 'en';
        return sendJson(res, 200, { query: q, results: store.searchContent(q, lang) });
      }

      if (method === 'GET' && pathname === '/api/learner') {
        const learner = store.getOrCreateLearner(learnerId);
        return sendJson(res, 200, { learner }, cookieHeader);
      }

      if (method === 'PATCH' && pathname === '/api/learner/preferences') {
        const body = await readJsonBody(req);
        const learner = store.updatePreferences(learnerId, body);
        return sendJson(res, 200, { learner }, cookieHeader);
      }

      if (method === 'PUT' && pathname === '/api/learner/profile') {
        const body = await readJsonBody(req);
        const learner = store.updateProfile(learnerId, body);
        return sendJson(res, 200, { learner }, cookieHeader);
      }

      if (method === 'POST' && pathname === '/api/progress/lessons') {
        const body = await readJsonBody(req);
        if (!body.lessonKey) {
          return sendJson(res, 400, { error: 'lessonKey is required.' }, cookieHeader);
        }
        const learner = store.completeLesson(learnerId, String(body.lessonKey));
        const stats = store.getPlatformStats();
        return sendJson(res, 200, { learner, stats }, cookieHeader);
      }

      if (method === 'DELETE' && pathname === '/api/progress') {
        const learner = store.deleteLearnerData(learnerId);
        const stats = store.getPlatformStats();
        return sendJson(res, 200, { learner, stats }, cookieHeader);
      }

      const checkMatch = pathname.match(/^\/api\/quizzes\/([a-z0-9-]+)\/check$/);
      if (method === 'POST' && checkMatch) {
        const body = await readJsonBody(req);
        const result = store.checkQuizAnswer(checkMatch[1], body.questionIndex, body.selectedId);
        return sendJson(res, 200, result, cookieHeader);
      }

      const submitMatch = pathname.match(/^\/api\/quizzes\/([a-z0-9-]+)\/submit$/);
      if (method === 'POST' && submitMatch) {
        const body = await readJsonBody(req);
        const result = store.submitQuiz(learnerId, submitMatch[1], body.answers);
        const stats = store.getPlatformStats();
        return sendJson(res, 200, { ...result, stats }, cookieHeader);
      }

      const certMatch = pathname.match(/^\/api\/certificates\/([a-zA-Z0-9-]+)$/);
      if (method === 'GET' && certMatch) {
        const certificate = store.verifyCertificate(certMatch[1]);
        if (!certificate) {
          return sendJson(res, 404, { valid: false, error: 'Certificate not found.' });
        }
        return sendJson(res, 200, { valid: true, certificate });
      }

      if (method === 'GET' && pathname === '/api/feedback') {
        const limit = url.searchParams.get('limit') || '10';
        return sendJson(res, 200, { items: store.listRecentFeedback(limit) });
      }

      if (method === 'POST' && pathname === '/api/feedback') {
        const body = await readJsonBody(req);
        const item = store.submitFeedback(learnerId, body);
        const stats = store.getPlatformStats();
        return sendJson(res, 201, { item, stats }, cookieHeader);
      }

      return sendJson(res, 404, { error: 'API endpoint not found.' });
    } catch (err) {
      const status = err.status || 500;
      const message = status >= 500 ? 'Internal server error.' : err.message;
      if (status >= 500) console.error('[API Error]', err);
      return sendJson(res, status, { error: message }, cookieHeader);
    }
  };
}

module.exports = { createRequestHandler };

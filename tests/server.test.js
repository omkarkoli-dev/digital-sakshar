'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');

describe('Digital Sakshar Full-Stack API & SQLite Integration', () => {
  let server;
  let baseUrl;
  let cookie;

  before(async () => {
    const app = createApp({ dbPath: ':memory:' });
    server = app.server;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (cookie && !headers.Cookie && !options.noCookie) {
      headers.Cookie = cookie;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie && !options.noCookie) {
      cookie = setCookie.split(';')[0];
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-JSON response (e.g. HTML)
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  it('serves static frontend and blocks access to server internals', async () => {
    const home = await request('/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.match(home.text, /Digital Sakshar/);

    const css = await request('/css/style.css');
    assert.equal(css.status, 200);

    const blockedServer = await request('/server.js');
    assert.equal(blockedServer.status, 404);

    const blockedPkg = await request('/package.json');
    assert.equal(blockedPkg.status, 404);

    const blockedDb = await request('/src/db.js');
    assert.equal(blockedDb.status, 404);

    const sw = await request('/sw.js');
    assert.equal(sw.status, 200);
    assert.match(sw.text, /self\.registration\.unregister/);

    const customSw = await request('/custom-learnlite-sw.js', {
      headers: { 'Service-Worker': 'script' }
    });
    assert.equal(customSw.status, 200);
    assert.match(customSw.text, /self\.registration\.unregister/);
  });

  it('reports database health and seeded curriculum counts', async () => {
    const health = await request('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.database, 'sqlite');
    assert.equal(health.json.topicsCount, 4);
    assert.equal(health.json.lessonsCount, 16);
  });

  it('bootstraps learner session, curriculum without leaked answers, and live stats', async () => {
    const boot = await request('/api/bootstrap');
    assert.equal(boot.status, 200);
    assert.ok(cookie && cookie.startsWith('ds_learner_id='));
    assert.equal(boot.json.curriculum.topics.length, 4);
    assert.equal(boot.json.curriculum.videos.length, 12);
    assert.equal(boot.json.curriculum.glossary.length, 6);

    const firstQ = boot.json.curriculum.quizzes['computer-basics'][0];
    assert.equal(firstQ.correct, undefined);
    assert.equal(firstQ.explanation, undefined);
    assert.equal(boot.json.stats.learnersCount, 1);
  });

  it('persists preferences and validates language codes', async () => {
    const bad = await request('/api/learner/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ lang: 'fr' })
    });
    assert.equal(bad.status, 400);

    const ok = await request('/api/learner/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ lang: 'hi', simpleMode: true })
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.learner.lang, 'hi');
    assert.equal(ok.json.learner.simpleMode, true);
  });

  it('records lesson completion and rejects unknown lessons', async () => {
    const missing = await request('/api/progress/lessons', {
      method: 'POST',
      body: JSON.stringify({ lessonKey: 'nonexistent/lesson' })
    });
    assert.equal(missing.status, 404);

    const done = await request('/api/progress/lessons', {
      method: 'POST',
      body: JSON.stringify({ lessonKey: 'computer-basics/parts-of-computer' })
    });
    assert.equal(done.status, 200);
    assert.deepEqual(done.json.learner.completedLessons, ['computer-basics/parts-of-computer']);
    assert.equal(done.json.stats.lessonsCompletedCount, 1);
  });

  it('grades quiz answers server-side, issues certificate, and verifies globally', async () => {
    const checkRight = await request('/api/quizzes/computer-basics/check', {
      method: 'POST',
      body: JSON.stringify({ questionIndex: 0, selectedId: 'b' })
    });
    assert.equal(checkRight.status, 200);
    assert.equal(checkRight.json.isCorrect, true);
    assert.equal(checkRight.json.correctId, 'b');

    const failSubmit = await request('/api/quizzes/computer-basics/submit', {
      method: 'POST',
      body: JSON.stringify({
        answers: [
          { questionIndex: 0, selectedId: 'a' },
          { questionIndex: 1, selectedId: 'a' },
          { questionIndex: 2, selectedId: 'b' },
          { questionIndex: 3, selectedId: 'a' },
          { questionIndex: 4, selectedId: 'a' }
        ]
      })
    });
    assert.equal(failSubmit.status, 200);
    assert.equal(failSubmit.json.passed, false);
    assert.equal(failSubmit.json.certificate, null);

    const passSubmit = await request('/api/quizzes/computer-basics/submit', {
      method: 'POST',
      body: JSON.stringify({
        answers: [
          { questionIndex: 0, selectedId: 'b' },
          { questionIndex: 1, selectedId: 'b' },
          { questionIndex: 2, selectedId: 'a' },
          { questionIndex: 3, selectedId: 'b' },
          { questionIndex: 4, selectedId: 'a' }
        ]
      })
    });
    assert.equal(passSubmit.status, 200);
    assert.equal(passSubmit.json.score, 4);
    assert.equal(passSubmit.json.pct, 80);
    assert.equal(passSubmit.json.passed, true);
    assert.ok(passSubmit.json.certificate);
    const certCode = passSubmit.json.certificate.code;

    // Update profile and ensure certificate learnerName updates in SQLite
    const prof = await request('/api/learner/profile', {
      method: 'PUT',
      body: JSON.stringify({ name: 'Asha Deshmukh', email: 'asha@example.com' })
    });
    assert.equal(prof.status, 200);
    assert.equal(prof.json.learner.certificates[0].learnerName, 'Asha Deshmukh');

    // Verify certificate without sending any cookie (cross-browser verification)
    const verify = await request(`/api/certificates/${certCode}`, { noCookie: true });
    assert.equal(verify.status, 200);
    assert.equal(verify.json.valid, true);
    assert.equal(verify.json.certificate.learnerName, 'Asha Deshmukh');
    assert.equal(verify.json.certificate.score, 80);
  });

  it('stores and lists feedback safely and supports content search', async () => {
    const invalidFb = await request('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 9, message: '' })
    });
    assert.equal(invalidFb.status, 400);

    const savedFb = await request('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 5, message: 'Very clear Marathi lessons!', email: 'secret@example.com' })
    });
    assert.equal(savedFb.status, 201);
    assert.equal(savedFb.json.item.rating, 5);

    const listFb = await request('/api/feedback?limit=5');
    assert.equal(listFb.status, 200);
    assert.equal(listFb.json.items.length, 1);
    assert.equal(listFb.json.items[0].email, undefined);
    assert.equal(listFb.json.items[0].message, 'Very clear Marathi lessons!');

    const searchRes = await request('/api/search?q=UPI&lang=en');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.json.results.length > 0);
  });

  it('deletes learner progress and certificates on request', async () => {
    const del = await request('/api/progress', { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.deepEqual(del.json.learner.completedLessons, []);
    assert.deepEqual(del.json.learner.certificates, []);
    assert.equal(del.json.learner.profile.name, '');
  });

  it('works cleanly with the Vercel serverless entrypoint and JSON fallback store', async () => {
    const http = require('node:http');
    const { createJsonStore } = require('../src/jsonStore');
    const { createRequestHandler } = require('../src/routes');

    const fallbackStore = createJsonStore(':memory:');
    const fallbackServer = http.createServer(createRequestHandler(fallbackStore));
    await new Promise((resolve) => fallbackServer.listen(0, '127.0.0.1', resolve));
    const port = fallbackServer.address().port;

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      const healthJson = await healthRes.json();
      assert.equal(healthRes.status, 200);
      assert.equal(healthJson.database, 'json-fallback');

      const bootRes = await fetch(`http://127.0.0.1:${port}/api/bootstrap`);
      const bootJson = await bootRes.json();
      assert.equal(bootRes.status, 200);
      assert.equal(bootJson.curriculum.topics.length, 4);

      const learnerCookie = bootRes.headers.get('set-cookie').split(';')[0];
      const submitRes = await fetch(`http://127.0.0.1:${port}/api/quizzes/computer-basics/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: learnerCookie },
        body: JSON.stringify({
          answers: [
            { questionIndex: 0, selectedId: 'b' },
            { questionIndex: 1, selectedId: 'b' },
            { questionIndex: 2, selectedId: 'a' },
            { questionIndex: 3, selectedId: 'b' },
            { questionIndex: 4, selectedId: 'b' }
          ]
        })
      });
      const submitJson = await submitRes.json();
      assert.equal(submitRes.status, 200);
      assert.equal(submitJson.passed, true);
      assert.ok(submitJson.certificate && submitJson.certificate.code);
    } finally {
      await new Promise((resolve) => fallbackServer.close(resolve));
    }

    // Verify both server.js and api/index.js export a valid (req, res) handler
    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = '1';
    try {
      const rootHandler = require('../server');
      const vercelHandler = require('../api/index');
      assert.equal(typeof rootHandler, 'function');
      assert.equal(typeof rootHandler.createApp, 'function');
      assert.equal(typeof vercelHandler, 'function');
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }
  });
});

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { loadSeedData, seedDatabase } = require('./seed');
const { createJsonStore } = require('./jsonStore');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}

const SUPPORTED_LANGS = new Set(['en', 'hi', 'mr']);
const PASS_MARK_PCT = 70;

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function nowIsoTimestamp() {
  return new Date().toISOString();
}

function computeUpdatedStreak(prevLastVisit, prevStreak, today) {
  if (!prevLastVisit) return 1;
  if (prevLastVisit === today) return prevStreak || 1;
  const diffDays = Math.round((new Date(today) - new Date(prevLastVisit)) / 86400000);
  return diffDays === 1 ? (prevStreak || 1) + 1 : 1;
}

function generateCertCode(topicSlug) {
  const prefix = String(topicSlug || 'DS').slice(0, 3).toUpperCase();
  const token = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
  return `DS-${prefix}-${token}`;
}

/**
 * Initializes the SQLite database schema, seeds curriculum tables,
 * and exposes high-level persistence & query operations.
 */
function createDatabase(dbPath) {
  const resolvedPath =
    dbPath ||
    process.env.DB_PATH ||
    (process.env.VERCEL
      ? path.join(os.tmpdir(), 'digital-sakshar.db')
      : path.join(__dirname, '..', 'data', 'digital-sakshar.db'));

  if (!DatabaseSync) {
    return createJsonStore(resolvedPath);
  }

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS topics (
      slug TEXT PRIMARY KEY,
      icon TEXT NOT NULL,
      gradient TEXT NOT NULL,
      title_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lessons (
      lesson_key TEXT PRIMARY KEY,
      topic_slug TEXT NOT NULL REFERENCES topics(slug) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      minutes INTEGER NOT NULL,
      title_json TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      safety_note_json TEXT,
      try_it TEXT,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      topic_slug TEXT NOT NULL REFERENCES topics(slug) ON DELETE CASCADE,
      youtube_id TEXT NOT NULL,
      duration TEXT NOT NULL,
      bg TEXT NOT NULL,
      title_json TEXT NOT NULL,
      desc_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_slug TEXT NOT NULL REFERENCES topics(slug) ON DELETE CASCADE,
      question_index INTEGER NOT NULL,
      prompt_json TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct TEXT NOT NULL,
      explanation_json TEXT NOT NULL,
      UNIQUE(topic_slug, question_index)
    );

    CREATE TABLE IF NOT EXISTS glossary (
      term TEXT PRIMARY KEY,
      meaning_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS learners (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL DEFAULT 'en',
      simple_mode INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 1,
      last_visit TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lesson_progress (
      learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      lesson_key TEXT NOT NULL REFERENCES lessons(lesson_key) ON DELETE CASCADE,
      completed_at TEXT NOT NULL,
      PRIMARY KEY (learner_id, lesson_key)
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      topic_slug TEXT NOT NULL REFERENCES topics(slug) ON DELETE CASCADE,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      pct INTEGER NOT NULL,
      passed INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      code TEXT PRIMARY KEY,
      learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      topic_slug TEXT NOT NULL REFERENCES topics(slug) ON DELETE CASCADE,
      topic_title TEXT NOT NULL,
      learner_name TEXT NOT NULL,
      score INTEGER NOT NULL,
      issued_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(learner_id, topic_slug)
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      learner_id TEXT REFERENCES learners(id) ON DELETE SET NULL,
      rating INTEGER NOT NULL,
      message TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  const seedMeta = loadSeedData();
  seedDatabase(db, seedMeta);

  function getCurriculum() {
    const topicRows = db.prepare('SELECT * FROM topics ORDER BY sort_order ASC').all();
    const lessonRows = db.prepare('SELECT * FROM lessons ORDER BY sort_order ASC').all();
    const videoRows = db.prepare('SELECT * FROM videos ORDER BY sort_order ASC').all();
    const questionRows = db
      .prepare('SELECT topic_slug, question_index, prompt_json, options_json FROM quiz_questions ORDER BY question_index ASC')
      .all();
    const glossaryRows = db.prepare('SELECT * FROM glossary ORDER BY sort_order ASC').all();

    const lessonsByTopic = new Map();
    for (const row of lessonRows) {
      if (!lessonsByTopic.has(row.topic_slug)) lessonsByTopic.set(row.topic_slug, []);
      const lesson = {
        slug: row.slug,
        minutes: row.minutes,
        title: JSON.parse(row.title_json),
        steps: JSON.parse(row.steps_json)
      };
      if (row.safety_note_json) lesson.safetyNote = JSON.parse(row.safety_note_json);
      if (row.try_it) lesson.tryIt = row.try_it;
      lessonsByTopic.get(row.topic_slug).push(lesson);
    }

    const topics = topicRows.map((row) => ({
      slug: row.slug,
      icon: row.icon,
      gradient: row.gradient,
      title: JSON.parse(row.title_json),
      summary: JSON.parse(row.summary_json),
      lessons: lessonsByTopic.get(row.slug) || []
    }));

    const videos = videoRows.map((row) => ({
      id: row.id,
      topic: row.topic_slug,
      youtubeId: row.youtube_id,
      duration: row.duration,
      bg: row.bg,
      title: JSON.parse(row.title_json),
      desc: JSON.parse(row.desc_json)
    }));

    const quizzes = {};
    for (const row of questionRows) {
      if (!quizzes[row.topic_slug]) quizzes[row.topic_slug] = [];
      quizzes[row.topic_slug].push({
        index: row.question_index,
        prompt: JSON.parse(row.prompt_json),
        options: JSON.parse(row.options_json)
      });
    }

    const glossary = glossaryRows.map((row) => ({
      term: row.term,
      meaning: JSON.parse(row.meaning_json)
    }));

    return {
      languages: seedMeta.languages,
      ui: seedMeta.ui,
      glossary,
      topics,
      videos,
      quizzes
    };
  }

  function hydrateLearner(row) {
    const completedRows = db
      .prepare('SELECT lesson_key FROM lesson_progress WHERE learner_id = ? ORDER BY completed_at ASC')
      .all(row.id);

    const bestScoreRows = db
      .prepare('SELECT topic_slug, MAX(pct) AS best_pct FROM quiz_attempts WHERE learner_id = ? GROUP BY topic_slug')
      .all(row.id);

    const certRows = db
      .prepare('SELECT code, topic_slug, topic_title, learner_name, score, issued_date FROM certificates WHERE learner_id = ? ORDER BY created_at ASC')
      .all(row.id);

    const quizScores = {};
    for (const r of bestScoreRows) {
      quizScores[r.topic_slug] = r.best_pct;
    }

    return {
      id: row.id,
      lang: row.lang,
      simpleMode: Boolean(row.simple_mode),
      completedLessons: completedRows.map((r) => r.lesson_key),
      quizScores,
      certificates: certRows.map((c) => ({
        code: c.code,
        topicSlug: c.topic_slug,
        topicTitle: c.topic_title,
        learnerName: c.learner_name,
        score: c.score,
        issuedDate: c.issued_date
      })),
      profile: {
        name: row.name,
        email: row.email
      },
      streak: row.streak,
      lastVisit: row.last_visit
    };
  }

  function getOrCreateLearner(learnerId) {
    const today = todayIsoDate();
    const now = nowIsoTimestamp();
    let row = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);

    if (!row) {
      db.prepare(`
        INSERT INTO learners (id, name, email, lang, simple_mode, streak, last_visit, created_at, updated_at)
        VALUES (?, '', '', 'en', 0, 1, ?, ?, ?)
      `).run(learnerId, today, now, now);
      row = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
    } else if (row.last_visit !== today) {
      const nextStreak = computeUpdatedStreak(row.last_visit, row.streak, today);
      db.prepare('UPDATE learners SET streak = ?, last_visit = ?, updated_at = ? WHERE id = ?').run(
        nextStreak,
        today,
        now,
        learnerId
      );
      row = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
    }

    return hydrateLearner(row);
  }

  function updatePreferences(learnerId, prefs = {}) {
    getOrCreateLearner(learnerId);
    const updates = [];
    const params = [];

    if (prefs.lang !== undefined) {
      if (!SUPPORTED_LANGS.has(prefs.lang)) {
        const err = new Error('Unsupported language code. Expected en, hi, or mr.');
        err.status = 400;
        throw err;
      }
      updates.push('lang = ?');
      params.push(prefs.lang);
    }

    if (prefs.simpleMode !== undefined) {
      updates.push('simple_mode = ?');
      params.push(prefs.simpleMode ? 1 : 0);
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIsoTimestamp());
      params.push(learnerId);
      db.prepare(`UPDATE learners SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    }

    return getOrCreateLearner(learnerId);
  }

  function updateProfile(learnerId, { name = '', email = '' }) {
    getOrCreateLearner(learnerId);
    const cleanName = String(name || '').trim().slice(0, 100);
    const cleanEmail = String(email || '').trim().slice(0, 140);
    const now = nowIsoTimestamp();

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE learners SET name = ?, email = ?, updated_at = ? WHERE id = ?').run(
        cleanName,
        cleanEmail,
        now,
        learnerId
      );

      if (cleanName) {
        db.prepare('UPDATE certificates SET learner_name = ? WHERE learner_id = ?').run(
          cleanName,
          learnerId
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return getOrCreateLearner(learnerId);
  }

  function completeLesson(learnerId, lessonKey) {
    getOrCreateLearner(learnerId);
    const lesson = db.prepare('SELECT lesson_key FROM lessons WHERE lesson_key = ?').get(lessonKey);
    if (!lesson) {
      const err = new Error('Lesson not found.');
      err.status = 404;
      throw err;
    }

    db.prepare(`
      INSERT OR IGNORE INTO lesson_progress (learner_id, lesson_key, completed_at)
      VALUES (?, ?, ?)
    `).run(learnerId, lessonKey, nowIsoTimestamp());

    return getOrCreateLearner(learnerId);
  }

  function checkQuizAnswer(topicSlug, questionIndex, selectedId) {
    const qRow = db
      .prepare('SELECT correct, explanation_json FROM quiz_questions WHERE topic_slug = ? AND question_index = ?')
      .get(topicSlug, Number(questionIndex));

    if (!qRow) {
      const err = new Error('Quiz question not found.');
      err.status = 404;
      throw err;
    }

    return {
      questionIndex: Number(questionIndex),
      selectedId: String(selectedId || ''),
      correctId: qRow.correct,
      isCorrect: String(selectedId || '') === qRow.correct,
      explanation: JSON.parse(qRow.explanation_json)
    };
  }

  function issueOrUpdateCertificate(learnerId, topicSlug, pct) {
    const learner = db.prepare('SELECT name FROM learners WHERE id = ?').get(learnerId);
    const topic = db.prepare('SELECT title_json FROM topics WHERE slug = ?').get(topicSlug);
    if (!topic) return null;

    const topicTitle = JSON.parse(topic.title_json).en || topicSlug;
    const learnerName = (learner && learner.name) || 'Digital Sakshar Learner';
    const existing = db
      .prepare('SELECT * FROM certificates WHERE learner_id = ? AND topic_slug = ?')
      .get(learnerId, topicSlug);

    if (existing) {
      const bestScore = Math.max(existing.score, pct);
      db.prepare('UPDATE certificates SET score = ?, learner_name = ? WHERE code = ?').run(
        bestScore,
        learnerName,
        existing.code
      );
      return db
        .prepare('SELECT code, topic_slug, topic_title, learner_name, score, issued_date FROM certificates WHERE code = ?')
        .get(existing.code);
    }

    const issuedDate = todayIsoDate();
    const createdAt = nowIsoTimestamp();
    let code = generateCertCode(topicSlug);
    while (db.prepare('SELECT 1 FROM certificates WHERE code = ?').get(code)) {
      code = generateCertCode(topicSlug);
    }

    db.prepare(`
      INSERT INTO certificates (code, learner_id, topic_slug, topic_title, learner_name, score, issued_date, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(code, learnerId, topicSlug, topicTitle, learnerName, pct, issuedDate, createdAt);

    return {
      code,
      topic_slug: topicSlug,
      topic_title: topicTitle,
      learner_name: learnerName,
      score: pct,
      issued_date: issuedDate
    };
  }

  function submitQuiz(learnerId, topicSlug, answers) {
    getOrCreateLearner(learnerId);
    const questions = db
      .prepare('SELECT question_index, correct, explanation_json FROM quiz_questions WHERE topic_slug = ? ORDER BY question_index ASC')
      .all(topicSlug);

    if (questions.length === 0) {
      const err = new Error('Quiz topic not found.');
      err.status = 404;
      throw err;
    }

    if (!Array.isArray(answers)) {
      const err = new Error('Answers array is required.');
      err.status = 400;
      throw err;
    }

    const answerMap = new Map();
    for (const item of answers) {
      if (item && item.questionIndex !== undefined) {
        answerMap.set(Number(item.questionIndex), String(item.selectedId || ''));
      }
    }

    let score = 0;
    const breakdown = questions.map((q) => {
      const selectedId = answerMap.get(q.question_index) || null;
      const isCorrect = selectedId === q.correct;
      if (isCorrect) score++;
      return {
        questionIndex: q.question_index,
        selectedId,
        correctId: q.correct,
        isCorrect,
        explanation: JSON.parse(q.explanation_json)
      };
    });

    const total = questions.length;
    const pct = Math.round((score / total) * 100);
    const passed = pct >= PASS_MARK_PCT;

    db.exec('BEGIN');
    let certRow = null;
    try {
      db.prepare(`
        INSERT INTO quiz_attempts (learner_id, topic_slug, score, total, pct, passed, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(learnerId, topicSlug, score, total, pct, passed ? 1 : 0, nowIsoTimestamp());

      if (passed) {
        certRow = issueOrUpdateCertificate(learnerId, topicSlug, pct);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const learner = getOrCreateLearner(learnerId);
    const certificate = certRow
      ? {
          code: certRow.code,
          topicSlug: certRow.topic_slug,
          topicTitle: certRow.topic_title,
          learnerName: certRow.learner_name,
          score: certRow.score,
          issuedDate: certRow.issued_date
        }
      : null;

    return {
      topicSlug,
      score,
      total,
      pct,
      passed,
      breakdown,
      certificate,
      learner
    };
  }

  function verifyCertificate(code) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return null;

    const row = db
      .prepare('SELECT code, topic_slug, topic_title, learner_name, score, issued_date FROM certificates WHERE UPPER(code) = ?')
      .get(cleanCode);

    if (!row) return null;
    return {
      code: row.code,
      topicSlug: row.topic_slug,
      topicTitle: row.topic_title,
      learnerName: row.learner_name,
      score: row.score,
      issuedDate: row.issued_date
    };
  }

  function deleteLearnerData(learnerId) {
    const today = todayIsoDate();
    const now = nowIsoTimestamp();
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM lesson_progress WHERE learner_id = ?').run(learnerId);
      db.prepare('DELETE FROM quiz_attempts WHERE learner_id = ?').run(learnerId);
      db.prepare('DELETE FROM certificates WHERE learner_id = ?').run(learnerId);
      db.prepare(`
        UPDATE learners
        SET name = '', email = '', streak = 1, last_visit = ?, updated_at = ?
        WHERE id = ?
      `).run(today, now, learnerId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return getOrCreateLearner(learnerId);
  }

  function submitFeedback(learnerId, { rating, message, email = '' }) {
    const numericRating = Number(rating);
    const cleanMsg = String(message || '').trim();
    const cleanEmail = String(email || '').trim().slice(0, 140);

    if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
      const err = new Error('Rating must be an integer between 1 and 5.');
      err.status = 400;
      throw err;
    }
    if (!cleanMsg || cleanMsg.length > 2000) {
      const err = new Error('Feedback message must be between 1 and 2000 characters.');
      err.status = 400;
      throw err;
    }

    getOrCreateLearner(learnerId);
    const createdAt = nowIsoTimestamp();
    const result = db.prepare(`
      INSERT INTO feedback (learner_id, rating, message, email, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(learnerId, numericRating, cleanMsg, cleanEmail, createdAt);

    return {
      id: Number(result.lastInsertRowid),
      rating: numericRating,
      message: cleanMsg,
      createdAt
    };
  }

  function listRecentFeedback(limit = 10) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 10));
    const rows = db
      .prepare('SELECT id, rating, message, created_at FROM feedback ORDER BY id DESC LIMIT ?')
      .all(safeLimit);

    return rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      message: r.message,
      createdAt: r.created_at
    }));
  }

  function getPlatformStats() {
    const topicsCount = db.prepare('SELECT COUNT(*) AS c FROM topics').get().c;
    const lessonsCount = db.prepare('SELECT COUNT(*) AS c FROM lessons').get().c;
    const videosCount = db.prepare('SELECT COUNT(*) AS c FROM videos').get().c;
    const learnersCount = db.prepare('SELECT COUNT(*) AS c FROM learners').get().c;
    const lessonsCompletedCount = db.prepare('SELECT COUNT(*) AS c FROM lesson_progress').get().c;
    const certificatesIssuedCount = db.prepare('SELECT COUNT(*) AS c FROM certificates').get().c;
    const quizAttemptsCount = db.prepare('SELECT COUNT(*) AS c FROM quiz_attempts').get().c;
    const feedbackCount = db.prepare('SELECT COUNT(*) AS c FROM feedback').get().c;

    return {
      topicsCount,
      lessonsCount,
      videosCount,
      languagesCount: seedMeta.languages.length,
      learnersCount,
      lessonsCompletedCount,
      certificatesIssuedCount,
      quizAttemptsCount,
      feedbackCount
    };
  }

  function searchContent(query, lang = 'en') {
    const term = String(query || '').trim().toLowerCase();
    const safeLang = SUPPORTED_LANGS.has(lang) ? lang : 'en';
    const hits = [];

    const topics = db.prepare('SELECT slug, icon, title_json FROM topics ORDER BY sort_order ASC').all();
    const topicTitleMap = new Map();

    for (const tp of topics) {
      const titles = JSON.parse(tp.title_json);
      const localTitle = titles[safeLang] || titles.en;
      topicTitleMap.set(tp.slug, localTitle);
      const matches = Object.values(titles).some((v) => String(v).toLowerCase().includes(term));
      if (!term || matches) {
        hits.push({
          type: 'topic',
          label: `${tp.icon} ${localTitle}`,
          sub: 'Topic',
          href: `#/learn/${tp.slug}`
        });
      }
    }

    const lessons = db
      .prepare('SELECT topic_slug, slug, title_json FROM lessons ORDER BY sort_order ASC')
      .all();

    for (const l of lessons) {
      const titles = JSON.parse(l.title_json);
      const localTitle = titles[safeLang] || titles.en;
      const matches = Object.values(titles).some((v) => String(v).toLowerCase().includes(term));
      if (!term || matches) {
        hits.push({
          type: 'lesson',
          label: `📖 ${localTitle}`,
          sub: topicTitleMap.get(l.topic_slug) || l.topic_slug,
          href: `#/learn/${l.topic_slug}/${l.slug}`
        });
      }
    }

    if (term) {
      const videos = db.prepare('SELECT id, title_json FROM videos ORDER BY sort_order ASC').all();
      for (const v of videos) {
        const titles = JSON.parse(v.title_json);
        const localTitle = titles[safeLang] || titles.en;
        const matches = Object.values(titles).some((val) => String(val).toLowerCase().includes(term));
        if (matches) {
          hits.push({
            type: 'video',
            label: `▶ ${localTitle}`,
            sub: 'Video',
            href: '#/videos',
            videoId: v.id
          });
        }
      }
    }

    return hits.slice(0, 12);
  }

  return {
    engine: 'sqlite',
    db,
    getCurriculum,
    getOrCreateLearner,
    updatePreferences,
    updateProfile,
    completeLesson,
    checkQuizAnswer,
    submitQuiz,
    verifyCertificate,
    deleteLearnerData,
    submitFeedback,
    listRecentFeedback,
    getPlatformStats,
    searchContent,
    close: () => db.close()
  };
}

module.exports = { createDatabase, PASS_MARK_PCT };

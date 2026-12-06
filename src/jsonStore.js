'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { loadSeedData } = require('./seed');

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
 * Pure-JS JSON-backed store fallback used when node:sqlite is unavailable
 * (e.g., on older Node.js serverless runtimes).
 */
function createJsonStore(storePath) {
  const seedMeta = loadSeedData();
  const isMemory = storePath === ':memory:';
  const jsonFilePath = isMemory ? null : storePath.replace(/\.db$/, '.json');

  let state = {
    learners: {},
    feedback: [],
    nextFeedbackId: 1
  };

  if (jsonFilePath && fs.existsSync(jsonFilePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonFilePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        state = {
          learners: parsed.learners || {},
          feedback: Array.isArray(parsed.feedback) ? parsed.feedback : [],
          nextFeedbackId: parsed.nextFeedbackId || 1
        };
      }
    } catch {
      // start fresh if file is corrupt
    }
  }

  function persist() {
    if (!jsonFilePath) return;
    fs.mkdirSync(path.dirname(jsonFilePath), { recursive: true });
    fs.writeFileSync(jsonFilePath, JSON.stringify(state), 'utf8');
  }

  function getCurriculum() {
    const quizzes = {};
    for (const [slug, qs] of Object.entries(seedMeta.quizzes)) {
      quizzes[slug] = qs.map((q, index) => ({
        index,
        prompt: q.prompt,
        options: q.options
      }));
    }
    return {
      languages: seedMeta.languages,
      ui: seedMeta.ui,
      glossary: seedMeta.glossary,
      topics: seedMeta.topics,
      videos: seedMeta.videos,
      quizzes
    };
  }

  function hydrateLearner(raw) {
    return {
      id: raw.id,
      lang: raw.lang,
      simpleMode: Boolean(raw.simpleMode),
      completedLessons: [...raw.completedLessons],
      quizScores: { ...raw.quizScores },
      certificates: raw.certificates.map((c) => ({ ...c })),
      profile: { ...raw.profile },
      streak: raw.streak,
      lastVisit: raw.lastVisit
    };
  }

  function getOrCreateLearner(learnerId) {
    const today = todayIsoDate();
    let raw = state.learners[learnerId];
    if (!raw) {
      raw = {
        id: learnerId,
        name: '',
        email: '',
        lang: 'en',
        simpleMode: false,
        completedLessons: [],
        quizScores: {},
        certificates: [],
        profile: { name: '', email: '' },
        streak: 1,
        lastVisit: today
      };
      state.learners[learnerId] = raw;
      persist();
    } else if (raw.lastVisit !== today) {
      raw.streak = computeUpdatedStreak(raw.lastVisit, raw.streak, today);
      raw.lastVisit = today;
      persist();
    }
    return hydrateLearner(raw);
  }

  function updatePreferences(learnerId, prefs = {}) {
    getOrCreateLearner(learnerId);
    const raw = state.learners[learnerId];
    if (prefs.lang !== undefined) {
      if (!SUPPORTED_LANGS.has(prefs.lang)) {
        const err = new Error('Unsupported language code. Expected en, hi, or mr.');
        err.status = 400;
        throw err;
      }
      raw.lang = prefs.lang;
    }
    if (prefs.simpleMode !== undefined) {
      raw.simpleMode = Boolean(prefs.simpleMode);
    }
    persist();
    return hydrateLearner(raw);
  }

  function updateProfile(learnerId, { name = '', email = '' }) {
    getOrCreateLearner(learnerId);
    const raw = state.learners[learnerId];
    const cleanName = String(name || '').trim().slice(0, 100);
    const cleanEmail = String(email || '').trim().slice(0, 140);
    raw.profile = { name: cleanName, email: cleanEmail };
    if (cleanName) {
      raw.certificates.forEach((c) => {
        c.learnerName = cleanName;
      });
    }
    persist();
    return hydrateLearner(raw);
  }

  function completeLesson(learnerId, lessonKey) {
    getOrCreateLearner(learnerId);
    const exists = seedMeta.topics.some((tp) =>
      tp.lessons.some((l) => `${tp.slug}/${l.slug}` === lessonKey)
    );
    if (!exists) {
      const err = new Error('Lesson not found.');
      err.status = 404;
      throw err;
    }
    const raw = state.learners[learnerId];
    if (!raw.completedLessons.includes(lessonKey)) {
      raw.completedLessons.push(lessonKey);
      persist();
    }
    return hydrateLearner(raw);
  }

  function checkQuizAnswer(topicSlug, questionIndex, selectedId) {
    const qs = seedMeta.quizzes[topicSlug] || [];
    const q = qs[Number(questionIndex)];
    if (!q) {
      const err = new Error('Quiz question not found.');
      err.status = 404;
      throw err;
    }
    return {
      questionIndex: Number(questionIndex),
      selectedId: String(selectedId || ''),
      correctId: q.correct,
      isCorrect: String(selectedId || '') === q.correct,
      explanation: q.explanation
    };
  }

  function submitQuiz(learnerId, topicSlug, answers) {
    getOrCreateLearner(learnerId);
    const qs = seedMeta.quizzes[topicSlug];
    if (!qs || qs.length === 0) {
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
    const breakdown = qs.map((q, idx) => {
      const selectedId = answerMap.get(idx) || null;
      const isCorrect = selectedId === q.correct;
      if (isCorrect) score++;
      return {
        questionIndex: idx,
        selectedId,
        correctId: q.correct,
        isCorrect,
        explanation: q.explanation
      };
    });

    const total = qs.length;
    const pct = Math.round((score / total) * 100);
    const passed = pct >= PASS_MARK_PCT;
    const raw = state.learners[learnerId];
    raw.quizScores[topicSlug] = Math.max(raw.quizScores[topicSlug] || 0, pct);

    let certificate = null;
    if (passed) {
      const existing = raw.certificates.find((c) => c.topicSlug === topicSlug);
      const learnerName = raw.profile.name || 'Digital Sakshar Learner';
      if (existing) {
        existing.score = Math.max(existing.score, pct);
        existing.learnerName = learnerName;
        certificate = { ...existing };
      } else {
        const topic = seedMeta.topics.find((t) => t.slug === topicSlug);
        certificate = {
          code: generateCertCode(topicSlug),
          topicSlug,
          topicTitle: (topic && topic.title && topic.title.en) || topicSlug,
          learnerName,
          score: pct,
          issuedDate: todayIsoDate()
        };
        raw.certificates.push(certificate);
      }
    }

    persist();
    return {
      topicSlug,
      score,
      total,
      pct,
      passed,
      breakdown,
      certificate,
      learner: hydrateLearner(raw)
    };
  }

  function verifyCertificate(code) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return null;
    for (const raw of Object.values(state.learners)) {
      const found = raw.certificates.find((c) => c.code.toUpperCase() === cleanCode);
      if (found) return { ...found };
    }
    return null;
  }

  function deleteLearnerData(learnerId) {
    const raw = state.learners[learnerId];
    if (raw) {
      raw.completedLessons = [];
      raw.quizScores = {};
      raw.certificates = [];
      raw.profile = { name: '', email: '' };
      raw.streak = 1;
      raw.lastVisit = todayIsoDate();
      persist();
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
    const item = {
      id: state.nextFeedbackId++,
      rating: numericRating,
      message: cleanMsg,
      email: cleanEmail,
      createdAt: nowIsoTimestamp()
    };
    state.feedback.push(item);
    persist();
    return { id: item.id, rating: item.rating, message: item.message, createdAt: item.createdAt };
  }

  function listRecentFeedback(limit = 10) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 10));
    return state.feedback
      .slice(-safeLimit)
      .reverse()
      .map((r) => ({ id: r.id, rating: r.rating, message: r.message, createdAt: r.createdAt }));
  }

  function getPlatformStats() {
    const learners = Object.values(state.learners);
    return {
      topicsCount: seedMeta.topics.length,
      lessonsCount: seedMeta.topics.reduce((sum, tp) => sum + tp.lessons.length, 0),
      videosCount: seedMeta.videos.length,
      languagesCount: seedMeta.languages.length,
      learnersCount: learners.length,
      lessonsCompletedCount: learners.reduce((sum, l) => sum + l.completedLessons.length, 0),
      certificatesIssuedCount: learners.reduce((sum, l) => sum + l.certificates.length, 0),
      quizAttemptsCount: learners.reduce((sum, l) => sum + Object.keys(l.quizScores).length, 0),
      feedbackCount: state.feedback.length
    };
  }

  function searchContent(query, lang = 'en') {
    const term = String(query || '').trim().toLowerCase();
    const safeLang = SUPPORTED_LANGS.has(lang) ? lang : 'en';
    const hits = [];

    for (const tp of seedMeta.topics) {
      const localTitle = tp.title[safeLang] || tp.title.en;
      if (!term || Object.values(tp.title).some((v) => String(v).toLowerCase().includes(term))) {
        hits.push({ type: 'topic', label: `${tp.icon} ${localTitle}`, sub: 'Topic', href: `#/learn/${tp.slug}` });
      }
      for (const l of tp.lessons) {
        const lTitle = l.title[safeLang] || l.title.en;
        if (!term || Object.values(l.title).some((v) => String(v).toLowerCase().includes(term))) {
          hits.push({ type: 'lesson', label: `📖 ${lTitle}`, sub: localTitle, href: `#/learn/${tp.slug}/${l.slug}` });
        }
      }
    }

    if (term) {
      for (const v of seedMeta.videos) {
        const vTitle = v.title[safeLang] || v.title.en;
        if (Object.values(v.title).some((val) => String(val).toLowerCase().includes(term))) {
          hits.push({ type: 'video', label: `▶ ${vTitle}`, sub: 'Video', href: '#/videos', videoId: v.id });
        }
      }
    }
    return hits.slice(0, 12);
  }

  return {
    engine: 'json-fallback',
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
    close: () => {}
  };
}

module.exports = { createJsonStore };

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DEFAULT_DATA_PATH = path.join(__dirname, '..', 'js', 'data.js');

/**
 * Loads the canonical trilingual curriculum from js/data.js inside an isolated
 * VM context so frontend offline fallback and SQLite seeding share one source.
 */
function loadSeedData(dataFilePath = DEFAULT_DATA_PATH) {
  const source = fs.readFileSync(dataFilePath, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox, { filename: dataFilePath });
  const data = sandbox.window.DS_DATA;
  if (!data || !Array.isArray(data.topics)) {
    throw new Error('Failed to load DS_DATA curriculum from js/data.js');
  }
  return data;
}

/**
 * Idempotently populates curriculum tables inside a single SQLite transaction.
 */
function seedDatabase(db, data = loadSeedData()) {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM topics').get();
  if (countRow && countRow.count > 0) {
    return false;
  }

  const insertTopic = db.prepare(`
    INSERT INTO topics (slug, icon, gradient, title_json, summary_json, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertLesson = db.prepare(`
    INSERT INTO lessons (lesson_key, topic_slug, slug, minutes, title_json, steps_json, safety_note_json, try_it, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertVideo = db.prepare(`
    INSERT INTO videos (id, topic_slug, youtube_id, duration, bg, title_json, desc_json, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertQuestion = db.prepare(`
    INSERT INTO quiz_questions (topic_slug, question_index, prompt_json, options_json, correct, explanation_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertGlossary = db.prepare(`
    INSERT INTO glossary (term, meaning_json, sort_order)
    VALUES (?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    data.topics.forEach((topic, tIdx) => {
      insertTopic.run(
        topic.slug,
        topic.icon,
        topic.gradient,
        JSON.stringify(topic.title),
        JSON.stringify(topic.summary),
        tIdx
      );

      topic.lessons.forEach((lesson, lIdx) => {
        insertLesson.run(
          `${topic.slug}/${lesson.slug}`,
          topic.slug,
          lesson.slug,
          lesson.minutes,
          JSON.stringify(lesson.title),
          JSON.stringify(lesson.steps),
          lesson.safetyNote ? JSON.stringify(lesson.safetyNote) : null,
          lesson.tryIt || null,
          lIdx
        );
      });
    });

    data.videos.forEach((video, vIdx) => {
      insertVideo.run(
        video.id,
        video.topic,
        video.youtubeId,
        video.duration,
        video.bg,
        JSON.stringify(video.title),
        JSON.stringify(video.desc),
        vIdx
      );
    });

    Object.entries(data.quizzes).forEach(([topicSlug, questions]) => {
      questions.forEach((q, qIdx) => {
        insertQuestion.run(
          topicSlug,
          qIdx,
          JSON.stringify(q.prompt),
          JSON.stringify(q.options),
          q.correct,
          JSON.stringify(q.explanation)
        );
      });
    });

    data.glossary.forEach((entry, gIdx) => {
      insertGlossary.run(entry.term, JSON.stringify(entry.meaning), gIdx);
    });

    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { loadSeedData, seedDatabase };

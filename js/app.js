/* ==========================================================================
   Digital Sakshar — Main Application Controller
   SPA Router (View Transitions), Trilingual i18n, Interactive Try-It Labs,
   LiteYouTube Modal, Quiz Engine, Progress Rings & Certificate Verification
   ========================================================================== */

(function () {
  let DATA = window.DS_DATA;
  const FX = window.DS_3D;
  const STORAGE_KEY = 'digital_sakshar_state_v1';

  const defaultState = {
    id: null,
    lang: 'en',
    simpleMode: false,
    completedLessons: [],
    quizScores: {},       // { topicSlug: bestScore }
    certificates: [],     // [{ code, topicSlug, topicTitle, learnerName, score, issuedDate }]
    profile: { name: '', email: '' },
    streak: 1,
    lastVisit: new Date().toISOString().slice(0, 10),
    featuredIdx: 0,
    videoFilter: 'all',
    feedbackList: []
  };

  let state = loadState();
  let quizSession = null;
  let speaking = false;
  let apiConnected = false;
  let platformStats = null;
  let recentFeedback = [];
  let feedbackLoaded = false;
  const remoteVerifyCache = {};

  async function apiRequest(url, options = {}) {
    if (window.location.protocol === 'file:') {
      throw new Error('Offline file protocol');
    }
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function applyServerLearner(learner) {
    if (!learner) return;
    state = {
      ...state,
      id: learner.id || state.id,
      lang: learner.lang || state.lang,
      simpleMode: Boolean(learner.simpleMode),
      completedLessons: Array.isArray(learner.completedLessons) ? learner.completedLessons : [],
      quizScores: learner.quizScores || {},
      certificates: Array.isArray(learner.certificates) ? learner.certificates : [],
      profile: learner.profile || { name: '', email: '' },
      streak: learner.streak || 1,
      lastVisit: learner.lastVisit || state.lastVisit
    };
    saveState();
  }

  async function bootstrapApp() {
    if (window.location.protocol === 'file:') {
      updateServerStatusPill(false);
      return;
    }
    try {
      const data = await apiRequest('/api/bootstrap', { method: 'GET' });
      apiConnected = true;
      if (data.curriculum) DATA = data.curriculum;
      if (data.learner) applyServerLearner(data.learner);
      if (data.stats) platformStats = data.stats;
      updateServerStatusPill(true);
    } catch {
      apiConnected = false;
      updateServerStatusPill(false);
    }
  }

  function updateServerStatusPill(connected) {
    const pill = document.getElementById('serverStatusPill');
    if (!pill) return;
    pill.classList.toggle('online', connected);
    pill.innerHTML = connected
      ? `<span class="status-dot"></span> Full-Stack Live (Node + SQLite)`
      : `<span class="status-dot"></span> Offline Local Mode`;
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      const merged = { ...defaultState, ...saved };
      const today = new Date().toISOString().slice(0, 10);
      if (merged.lastVisit !== today) {
        const diff = (new Date(today) - new Date(merged.lastVisit)) / 86400000;
        merged.streak = diff === 1 ? (merged.streak || 1) + 1 : 1;
        merged.lastVisit = today;
      }
      return merged;
    } catch {
      return { ...defaultState };
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch { /* ignore private mode quota errors */ }
  }

  function t(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    return obj[state.lang] || obj.en || '';
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    const wrap = document.getElementById('toastContainer');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    let timer = setTimeout(() => el.remove(), 3800);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => {
      timer = setTimeout(() => el.remove(), 1800);
    });
  }

  /* ------------------------------------------------------------------------
     Glossary Highlighter (auto-wraps Important Words with hover/tap tooltips)
     ------------------------------------------------------------------------ */
  function enrichGlossary(text) {
    let out = esc(text);
    DATA.glossary.forEach((g) => {
      const re = new RegExp(`\\b(${g.term})\\b`, 'i');
      if (re.test(out)) {
        out = out.replace(
          re,
          `<span class="glossary-term" tabindex="0">$1<span class="glossary-tip"><strong>${esc(g.term)}:</strong> ${esc(t(g.meaning))}</span></span>`
        );
      }
    });
    return out;
  }

  /* ------------------------------------------------------------------------
     Navigation & View Transitions
     ------------------------------------------------------------------------ */
  function parseRoute() {
    const raw = (window.location.hash || '#/').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    return parts;
  }

  function navigate(hash) {
    if (window.location.hash === hash) {
      renderRoute();
      return;
    }
    const go = () => {
      window.location.hash = hash;
    };
    if (document.startViewTransition && !state.simpleMode) {
      document.startViewTransition(go);
    } else {
      go();
    }
  }

  function updateChrome() {
    document.documentElement.lang = state.lang;
    document.body.classList.toggle('simple-mode', !!state.simpleMode);

    // Brand text
    const bn = document.getElementById('brandName');
    const bs = document.getElementById('brandSub');
    if (bn) bn.textContent = t(DATA.ui.brandName);
    if (bs) bs.textContent = t(DATA.ui.brandSub);

    // Pill Nav labels
    const navMap = {
      home: t(DATA.ui.nav.home),
      learn: t(DATA.ui.nav.learn),
      videos: t(DATA.ui.nav.videos),
      practice: t(DATA.ui.nav.practice),
      about: t(DATA.ui.nav.about)
    };
    document.querySelectorAll('.pill-nav a[data-nav]').forEach((a) => {
      a.textContent = navMap[a.dataset.nav] || a.textContent;
    });

    // Side dock tooltips
    const dockMap = {
      home: t(DATA.ui.nav.home),
      learn: t(DATA.ui.nav.learn),
      videos: t(DATA.ui.nav.videos),
      practice: t(DATA.ui.nav.practice),
      me: t(DATA.ui.nav.progress),
      feedback: t(DATA.ui.nav.feedback)
    };
    document.querySelectorAll('.side-dock a[data-dock]').forEach((a) => {
      const tip = a.querySelector('.dock-tooltip');
      if (tip) tip.textContent = dockMap[a.dataset.dock] || '';
      a.setAttribute('aria-label', dockMap[a.dataset.dock] || '');
    });

    const ctaBtn = document.getElementById('headerCtaText');
    if (ctaBtn) ctaBtn.textContent = t(DATA.ui.startLearning);

    const simpleBtn = document.getElementById('simpleModeBtn');
    if (simpleBtn) {
      simpleBtn.classList.toggle('active-toggle', !!state.simpleMode);
      simpleBtn.title = t(DATA.ui.simpleMode);
    }

    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === state.lang);
    });

    highlightActiveNav();
  }

  function highlightActiveNav() {
    const [first] = parseRoute();
    const activeKey = !first ? 'home' : first;

    document.querySelectorAll('.pill-nav a[data-nav]').forEach((a) => {
      const match = a.dataset.nav === activeKey;
      a.classList.toggle('active', match);
    });

    document.querySelectorAll('.side-dock a[data-dock]').forEach((a) => {
      const match = a.dataset.dock === activeKey;
      a.classList.toggle('active', match);
    });

    updateNavSlider();
  }

  function updateNavSlider() {
    const nav = document.querySelector('.pill-nav');
    const slider = document.querySelector('.nav-pill-slider');
    const active = nav ? nav.querySelector('a.active') : null;
    if (!nav || !slider) return;
    if (!active) {
      slider.style.opacity = '0';
      return;
    }
    slider.style.opacity = '1';
    slider.style.width = active.offsetWidth + 'px';
    slider.style.transform = `translateX(${active.offsetLeft - 5}px)`;
  }

  /* ------------------------------------------------------------------------
     Topic Progress Helpers
     ------------------------------------------------------------------------ */
  function getTopicProgress(topic) {
    const total = topic.lessons.length;
    const done = topic.lessons.filter((l) =>
      state.completedLessons.includes(`${topic.slug}/${l.slug}`)
    ).length;
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function totalLessonsCount() {
    return DATA.topics.reduce((acc, tp) => acc + tp.lessons.length, 0);
  }

  function svgRing(pct, size = 94, stroke = 8) {
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const off = c - (pct / 100) * c;
    return `
      <div class="ring-wrap" style="width:${size}px;height:${size}px;">
        <svg class="ring-svg" width="${size}" height="${size}">
          <circle class="ring-bg" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"></circle>
          <circle class="ring-fg" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"
            stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"></circle>
        </svg>
        <div class="ring-center" style="font-size:${size > 110 ? '1.8rem' : '1.15rem'}">${pct}%</div>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     VIEW 1: HOME
     ------------------------------------------------------------------------ */
  function renderHome() {
    const words = DATA.ui.heroWords[state.lang] || DATA.ui.heroWords.en;
    const accentIdx = DATA.ui.heroAccentIdx[state.lang] ?? 3;
    const keywords = DATA.ui.keywords[state.lang] || DATA.ui.keywords.en;

    const featTopic = DATA.topics[state.featuredIdx % DATA.topics.length];
    const featLesson = featTopic.lessons[0];
    const numStr = String((state.featuredIdx % DATA.topics.length) + 1).padStart(2, '0');
    const totStr = String(DATA.topics.length).padStart(2, '0');

    return `
      <div class="page-view">
        <section class="hero-grid">
          <div>
            <div class="hero-tagline">${esc(t(DATA.ui.tagline))}</div>
            <h1 class="hero-title">
              ${words
                .map(
                  (w, i) => `
                <span class="word-mask">
                  <span class="word-inner ${i === accentIdx ? 'accent-word' : ''}" style="--d:${(0.08 + i * 0.08).toFixed(2)}s">${esc(w)}</span>
                </span>`
                )
                .join('')}
            </h1>
            <p class="hero-desc">${esc(t(DATA.ui.heroDesc))}</p>
            <div class="hero-cta-row">
              <a href="#/learn" class="btn btn-dark">
                ${esc(t(DATA.ui.exploreTopics))}
                <span class="btn-arrow">→</span>
              </a>
              <a href="#/videos" class="btn btn-outline">▶ ${esc(t(DATA.ui.watchVideos))}</a>
            </div>
          </div>

          <div class="hero-3d-stage" aria-hidden="true">
            <canvas id="hero3dCanvas"></canvas>
            <div class="diorama-scene">
              <div class="diorama-plate plate-main">
                <div class="plate-badge">✦ ${esc(t(DATA.ui.brandName))}</div>
                <div>
                  <div class="plate-metric">${state.completedLessons.length}/${totalLessonsCount()} ${esc(t(DATA.ui.lessonsCount))}</div>
                  <div class="plate-mini-bar"><span style="width:${Math.max(12, Math.round((state.completedLessons.length / totalLessonsCount()) * 100))}%"></span></div>
                </div>
                <div style="font-size:0.78rem;color:var(--muted);">EN · हिन्दी · मराठी</div>
              </div>
              <div class="diorama-plate plate-float-1">
                <div class="plate-badge">🛡️ SAFE UPI</div>
                <div style="font-size:0.82rem;margin-top:4px;opacity:0.9;">PIN only to send, never to receive</div>
              </div>
              <div class="diorama-plate plate-float-2">
                <div class="plate-badge">🎓 VERIFIED</div>
                <div style="font-size:0.82rem;margin-top:4px;color:var(--muted);">${state.certificates.length} Certificates Earned</div>
              </div>
            </div>
          </div>

          <ul class="keyword-list">
            ${keywords
              .map((kw, i) => `<li style="--kd:${(0.28 + i * 0.09).toFixed(2)}s"><span>0${i + 1}</span>${esc(kw)}</li>`)
              .join('')}
          </ul>
        </section>

        <section class="bento-top-row reveal">
          <!-- Featured Lesson Carousel -->
          <div class="bento-card tilt-card" id="featuredCard">
            <div class="featured-header">
              <span class="featured-label">${esc(t(DATA.ui.featuredLesson))}</span>
              <div class="carousel-controls">
                <span class="odometer">
                  <span class="odometer-digit">${numStr}</span>/${totStr}
                </span>
                <button class="carousel-btn" id="featPrev" aria-label="Previous featured lesson">←</button>
                <button class="carousel-btn" id="featNext" aria-label="Next featured lesson">→</button>
              </div>
            </div>
            <div class="featured-slide" key="${state.featuredIdx}">
              <div style="font-size:0.8rem;color:var(--muted);margin-bottom:4px;">${featTopic.icon} ${esc(t(featTopic.title))}</div>
              <h3 class="featured-title">${esc(t(featLesson.title))}</h3>
              <p class="featured-summary">${esc(t(featTopic.summary))}</p>
              <a href="#/learn/${featTopic.slug}/${featLesson.slug}" class="btn btn-outline btn-sm">${esc(t(DATA.ui.openLesson))} →</a>
            </div>
            <div class="featured-dashes">
              ${DATA.topics.map((_, idx) => `<div class="featured-dash ${idx === state.featuredIdx % DATA.topics.length ? 'active' : ''}"></div>`).join('')}
            </div>
          </div>

          <!-- Real Database-Driven Stats Card -->
          <div class="bento-card tilt-card">
            <span class="featured-label">${esc(t(DATA.ui.platformStats))}</span>
            <div class="stats-grid">
              <div class="stat-box">
                <div class="stat-num count-up" data-target="${DATA.topics.length}">0</div>
                <div class="stat-label">${esc(t(DATA.ui.statLabels.topics))}</div>
              </div>
              <div class="stat-box">
                <div class="stat-num count-up" data-target="${totalLessonsCount()}">0</div>
                <div class="stat-label">${esc(t(DATA.ui.statLabels.lessons))}</div>
              </div>
              <div class="stat-box">
                <div class="stat-num count-up" data-target="${DATA.videos.length}">0</div>
                <div class="stat-label">${esc(t(DATA.ui.statLabels.videos))}</div>
              </div>
              <div class="stat-box">
                <div class="stat-num count-up" data-target="${DATA.languages.length}">0</div>
                <div class="stat-label">${esc(t(DATA.ui.statLabels.languages))}</div>
              </div>
            </div>
            ${
              platformStats
                ? `<div class="live-stats-strip">
                    <span>Learners: <strong>${platformStats.learnersCount}</strong></span>
                    <span>Lessons Done: <strong>${platformStats.lessonsCompletedCount}</strong></span>
                    <span>Certificates: <strong>${platformStats.certificatesIssuedCount}</strong></span>
                  </div>`
                : ''
            }
          </div>

          <!-- Dark CTA Card -->
          <a href="#/learn/computer-basics" class="bento-card cta-dark-card tilt-card" style="text-decoration:none;">
            <div>
              <span class="featured-label" style="color:var(--accent-soft);">START HERE</span>
              <h3>${esc(t(DATA.ui.darkCtaTitle))}</h3>
              <p>${esc(t(DATA.ui.darkCtaDesc))}</p>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:0.85rem;font-weight:600;color:var(--accent-soft);">Computer Basics</span>
              <span class="cta-arrow-circle">→</span>
            </div>
          </a>
        </section>

        <section class="reveal">
          <div class="section-head">
            <div>
              <h2>${esc(t(DATA.ui.allTopics))}</h2>
              <p class="section-sub">${esc(t(DATA.ui.allTopicsSub))}</p>
            </div>
            <a href="#/me" class="btn btn-outline btn-sm">★ ${esc(t(DATA.ui.nav.progress))}</a>
          </div>
          ${renderTopicGrid()}
        </section>
      </div>`;
  }

  function renderTopicGrid() {
    return `
      <div class="topic-grid">
        ${DATA.topics
          .map((tp, idx) => {
            const prog = getTopicProgress(tp);
            return `
              <a href="#/learn/${tp.slug}" class="topic-card tilt-card reveal" style="transition-delay:${idx * 70}ms">
                <div class="topic-card-top">
                  <div class="topic-icon-3d">${tp.icon}</div>
                  <span class="topic-pill-meta">${prog.done}/${prog.total} ${esc(t(DATA.ui.lessonsCount))}</span>
                </div>
                <div>
                  <h3>${esc(t(tp.title))}</h3>
                  <p>${esc(t(tp.summary))}</p>
                </div>
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:0.8rem;color:var(--muted);font-weight:600;">
                    <span>${prog.pct}% ${esc(t(DATA.ui.completed))}</span>
                    <span>${esc(t(DATA.ui.openLesson))} →</span>
                  </div>
                  <div class="progress-track"><div class="progress-fill" style="width:${prog.pct}%"></div></div>
                </div>
              </a>`;
          })
          .join('')}
      </div>`;
  }

  /* ------------------------------------------------------------------------
     VIEW 2: ALL TOPICS (/learn) & TOPIC DETAIL (/learn/:topic)
     ------------------------------------------------------------------------ */
  function renderLearnIndex() {
    return `
      <div class="page-view">
        <div class="section-head">
          <div>
            <h2>${esc(t(DATA.ui.allTopics))}</h2>
            <p class="section-sub">${esc(t(DATA.ui.allTopicsSub))}</p>
          </div>
        </div>
        ${renderTopicGrid()}
      </div>`;
  }

  function renderTopicDetail(slug) {
    const topic = DATA.topics.find((x) => x.slug === slug);
    if (!topic) return renderLearnIndex();
    const prog = getTopicProgress(topic);
    const vids = DATA.videos.filter((v) => v.topic === topic.slug);

    return `
      <div class="page-view">
        <div class="breadcrumb">
          <a href="#/">${esc(t(DATA.ui.nav.home))}</a> /
          <a href="#/learn">${esc(t(DATA.ui.nav.learn))}</a> /
          <span>${esc(t(topic.title))}</span>
        </div>

        <div class="bento-card" style="display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;margin-bottom:24px;">
          <div style="max-width:620px;">
            <div style="font-size:2.2rem;margin-bottom:6px;">${topic.icon}</div>
            <h1 style="font-family:var(--font-display);font-size:clamp(2rem,4vw,3rem);margin:0 0 8px;">${esc(t(topic.title))}</h1>
            <p style="margin:0;color:var(--muted);">${esc(t(topic.summary))}</p>
          </div>
          <div style="display:flex;align-items:center;gap:18px;">
            ${svgRing(prog.pct, 92, 8)}
            <a href="#/practice/${topic.slug}" class="btn btn-dark">${esc(t(DATA.ui.takeQuiz))} <span class="btn-arrow">→</span></a>
          </div>
        </div>

        <h2 style="font-family:var(--font-display);font-size:1.7rem;margin:0 0 12px;">${esc(t(DATA.ui.lessonsCount))} (${topic.lessons.length})</h2>
        <div class="lesson-list">
          ${topic.lessons
            .map((les, idx) => {
              const isDone = state.completedLessons.includes(`${topic.slug}/${les.slug}`);
              return `
                <a href="#/learn/${topic.slug}/${les.slug}" class="lesson-row ${isDone ? 'completed' : ''}">
                  <div style="display:flex;align-items:center;gap:14px;">
                    <span class="lesson-num">${isDone ? '✓' : idx + 1}</span>
                    <div>
                      <div style="font-weight:600;font-size:1.05rem;">${esc(t(les.title))}</div>
                      <div style="font-size:0.82rem;color:var(--muted);">⏱ ${les.minutes} min ${les.tryIt ? '· Interactive Try-It Lab' : ''}</div>
                    </div>
                  </div>
                  <span style="font-weight:600;color:var(--accent);">${isDone ? esc(t(DATA.ui.completed)) : 'Start →'}</span>
                </a>`;
            })
            .join('')}
        </div>

        <h2 style="font-family:var(--font-display);font-size:1.7rem;margin:26px 0 12px;">${esc(t(DATA.ui.nav.videos))}</h2>
        <div class="video-grid">
          ${vids.map((v) => renderVideoCard(v)).join('')}
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     VIEW 3: LESSON READER + INTERACTIVE TRY-IT LABS
     ------------------------------------------------------------------------ */
  function renderLessonReader(topicSlug, lessonSlug) {
    const topic = DATA.topics.find((x) => x.slug === topicSlug);
    if (!topic) return renderLearnIndex();
    const idx = topic.lessons.findIndex((l) => l.slug === lessonSlug);
    const lesson = topic.lessons[idx] || topic.lessons[0];
    const lessonKey = `${topic.slug}/${lesson.slug}`;
    const isDone = state.completedLessons.includes(lessonKey);
    const prev = topic.lessons[idx - 1];
    const next = topic.lessons[idx + 1];
    const speechSupported = 'speechSynthesis' in window;

    return `
      <div class="page-view lesson-reader">
        <div class="breadcrumb">
          <a href="#/">${esc(t(DATA.ui.nav.home))}</a> /
          <a href="#/learn/${topic.slug}">${esc(t(topic.title))}</a> /
          <span>${esc(t(lesson.title))}</span>
        </div>

        <div class="lesson-header-bar">
          <div>
            <span class="featured-label">${topic.icon} ${esc(t(topic.title))} · ${lesson.minutes} min</span>
            <h1 style="font-family:var(--font-display);font-size:clamp(2rem,4vw,2.85rem);margin:4px 0 0;line-height:1.12;">${esc(t(lesson.title))}</h1>
          </div>
          ${
            speechSupported
              ? `<button class="btn btn-outline btn-sm" id="readAloudBtn">🔊 ${esc(t(DATA.ui.readAloud))}</button>`
              : ''
          }
        </div>

        ${lesson.steps
          .map(
            (st, i) => `
            <article class="step-card reveal">
              <span class="step-badge">Step ${i + 1} / ${lesson.steps.length}</span>
              <h3>${esc(t(st.heading))}</h3>
              <p style="margin:0;">${enrichGlossary(t(st.body))}</p>
            </article>`
          )
          .join('')}

        ${
          lesson.safetyNote
            ? `<div class="safety-box reveal">
                <strong>🛡️ ${esc(t(DATA.ui.staySafe))}</strong>
                <div>${esc(t(lesson.safetyNote))}</div>
              </div>`
            : ''
        }

        ${lesson.tryIt ? renderTryItBlock(lesson.tryIt) : ''}

        <div class="bento-card" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-top:24px;">
          <button class="btn ${isDone ? 'btn-outline' : 'btn-accent'}" id="completeLessonBtn" data-key="${lessonKey}">
            ${isDone ? `✓ ${esc(t(DATA.ui.lessonDone))}` : `✓ ${esc(t(DATA.ui.markComplete))}`}
          </button>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            ${prev ? `<a href="#/learn/${topic.slug}/${prev.slug}" class="btn btn-outline btn-sm">← ${esc(t(DATA.ui.prevLesson))}</a>` : ''}
            ${
              next
                ? `<a href="#/learn/${topic.slug}/${next.slug}" class="btn btn-dark btn-sm">${esc(t(DATA.ui.nextLesson))} →</a>`
                : `<a href="#/practice/${topic.slug}" class="btn btn-dark btn-sm">${esc(t(DATA.ui.takeQuiz))} →</a>`
            }
          </div>
        </div>
      </div>`;
  }

  function renderTryItBlock(type) {
    if (type === 'keyboard') {
      const keys = ['D', 'I', 'G', 'I', 'T', 'A', 'L', 'SPACE', 'S', 'A', 'F', 'E', '⌫'];
      return `
        <div class="try-it-box reveal" id="tryItBox">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="featured-label">⌨️ ${esc(t(DATA.ui.tryIt))}</span>
            <span id="tryItCheck"></span>
          </div>
          <p style="margin:8px 0 10px;font-size:0.98rem;">Practice typing the word <strong>SAFE</strong> using your keyboard or the buttons below:</p>
          <input id="kbPracticeInput" class="input-field" placeholder="Type SAFE here..." autocomplete="off" />
          <div class="mini-keyboard">
            ${keys.map((k) => `<button type="button" class="mini-key" data-key="${k}">${k}</button>`).join('')}
          </div>
        </div>`;
    }
    if (type === 'upi') {
      return `
        <div class="try-it-box reveal" id="tryItBox">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="featured-label">📱 ${esc(t(DATA.ui.tryIt))} — Safe UPI Practice (No Real Money)</span>
            <span id="tryItCheck"></span>
          </div>
          <p style="margin:8px 0 14px;font-size:0.95rem;">Scenario: You are buying groceries worth <strong>₹120</strong> at <strong>Asha Kirana Store</strong>. Check the payee name and complete the safe mock payment.</p>
          <div class="upi-phone">
            <div style="font-size:0.78rem;color:var(--success);font-weight:700;">✓ VERIFIED MERCHANT QR</div>
            <div style="font-weight:700;font-size:1.15rem;margin:4px 0;">Asha Kirana Store</div>
            <div style="font-size:0.82rem;color:var(--muted);margin-bottom:12px;">UPI ID: ashakirana@okaxis</div>
            <label style="font-size:0.82rem;font-weight:600;display:block;margin-bottom:4px;">Amount (₹)</label>
            <input id="upiAmount" class="input-field" type="number" value="120" style="margin-bottom:10px;" />
            <label style="font-size:0.82rem;font-weight:600;display:block;margin-bottom:4px;">Practice 4-Digit PIN (Try 0000)</label>
            <input id="upiPin" class="input-field" type="password" maxlength="4" placeholder="••••" style="margin-bottom:12px;" />
            <button type="button" class="btn btn-dark btn-sm" id="upiPayBtn" style="width:100%;">Pay ₹120 (Demo)</button>
            <div id="upiStatus" style="margin-top:10px;font-size:0.88rem;font-weight:600;"></div>
          </div>
        </div>`;
    }
    if (type === 'password') {
      return `
        <div class="try-it-box reveal" id="tryItBox">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="featured-label">🔐 ${esc(t(DATA.ui.tryIt))} — Local Password Checker</span>
            <span id="tryItCheck"></span>
          </div>
          <p style="margin:8px 0 10px;font-size:0.95rem;">Test a sample password (runs 100% locally in your browser; never sent anywhere). Aim for <strong>Strong</strong>!</p>
          <input id="pwTestInput" class="input-field" type="text" placeholder="Try: Mango!River42#Tea" autocomplete="off" />
          <div class="pw-meter-bar"><div class="pw-meter-fill" id="pwMeterFill"></div></div>
          <div id="pwFeedback" style="font-size:0.9rem;color:var(--muted);">Type at least 12 characters with uppercase, lowercase, numbers & symbols.</div>
        </div>`;
    }
    if (type === 'phishing') {
      return `
        <div class="try-it-box reveal" id="tryItBox">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="featured-label">🎣 ${esc(t(DATA.ui.tryIt))} — Spot the Scam SMS</span>
            <span id="tryItCheck"></span>
          </div>
          <div style="background:#fff;border-radius:14px;padding:14px;border:1px solid rgba(31,30,28,0.12);margin:10px 0;">
            <div style="font-size:0.78rem;color:var(--muted);">From: +91-98XXX-XXXXX</div>
            <div style="margin-top:4px;font-size:0.96rem;">"URGENT! Your electricity connection will be disconnected tonight at 9 PM. Update bill now at http://bit.ly/elec-pay99"</div>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="phishSafeBtn">Looks Safe</button>
            <button type="button" class="btn btn-dark btn-sm" id="phishScamBtn">This is a Phishing Scam!</button>
          </div>
          <div id="phishResult" style="margin-top:10px;font-size:0.92rem;font-weight:600;"></div>
        </div>`;
    }
    return '';
  }

  function showTryItSuccess() {
    const box = document.getElementById('tryItBox');
    const chk = document.getElementById('tryItCheck');
    if (box) box.classList.add('done-pulse');
    if (chk) {
      chk.innerHTML = `<svg class="svg-check-draw" viewBox="0 0 28 28"><path d="M5 14 L11 20 L23 8"/></svg>`;
    }
  }

  function bindLessonInteractions(topicSlug, lessonSlug) {
    // Scroll reading progress bar
    const bar = document.getElementById('topProgressBar');
    const onScroll = () => {
      if (!bar) return;
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docH > 0 ? Math.min(100, Math.round((window.scrollY / docH) * 100)) : 100;
      bar.style.width = pct + '%';
    };
    window.onscroll = onScroll;
    onScroll();

    // Read Aloud (Web Speech API)
    const readBtn = document.getElementById('readAloudBtn');
    if (readBtn) {
      readBtn.onclick = () => {
        if (speaking) {
          window.speechSynthesis.cancel();
          speaking = false;
          readBtn.textContent = `🔊 ${t(DATA.ui.readAloud)}`;
          return;
        }
        const topic = DATA.topics.find((x) => x.slug === topicSlug);
        const lesson = topic.lessons.find((l) => l.slug === lessonSlug);
        const text =
          t(lesson.title) + '. ' + lesson.steps.map((s) => t(s.heading) + '. ' + t(s.body)).join(' ');
        const utt = new SpeechSynthesisUtterance(text);
        const langMeta = DATA.languages.find((l) => l.code === state.lang);
        utt.lang = langMeta ? langMeta.speechLang : 'en-IN';
        utt.onend = () => {
          speaking = false;
          readBtn.textContent = `🔊 ${t(DATA.ui.readAloud)}`;
        };
        speaking = true;
        readBtn.textContent = `⏹ ${t(DATA.ui.stopReading)}`;
        window.speechSynthesis.speak(utt);
      };
    }

    // Mark Complete
    const compBtn = document.getElementById('completeLessonBtn');
    if (compBtn) {
      compBtn.onclick = async () => {
        const key = compBtn.dataset.key;
        if (state.completedLessons.includes(key)) return;
        if (apiConnected) {
          compBtn.disabled = true;
          try {
            const res = await apiRequest('/api/progress/lessons', {
              method: 'POST',
              body: JSON.stringify({ lessonKey: key })
            });
            applyServerLearner(res.learner);
            if (res.stats) platformStats = res.stats;
            toast('✓ ' + t(DATA.ui.lessonDone));
            renderRoute();
            return;
          } catch (err) {
            toast(err.message || 'Could not save lesson progress.');
            compBtn.disabled = false;
            return;
          }
        }
        state.completedLessons.push(key);
        saveState();
        toast('✓ ' + t(DATA.ui.lessonDone));
        renderRoute();
      };
    }

    // Interactive Try-It: Keyboard
    const kbInput = document.getElementById('kbPracticeInput');
    if (kbInput) {
      const checkKb = () => {
        if (kbInput.value.trim().toUpperCase() === 'SAFE') {
          showTryItSuccess();
          toast('Great job! You typed SAFE accurately.');
        }
      };
      kbInput.addEventListener('input', checkKb);
      document.querySelectorAll('.mini-key').forEach((btn) => {
        btn.onclick = () => {
          const k = btn.dataset.key;
          if (k === '⌫') kbInput.value = kbInput.value.slice(0, -1);
          else if (k === 'SPACE') kbInput.value += ' ';
          else kbInput.value += k;
          kbInput.focus();
          checkKb();
        };
      });
    }

    // Interactive Try-It: UPI
    const upiBtn = document.getElementById('upiPayBtn');
    if (upiBtn) {
      upiBtn.onclick = () => {
        const pin = (document.getElementById('upiPin') || {}).value || '';
        const st = document.getElementById('upiStatus');
        if (pin.length < 4) {
          st.style.color = 'var(--danger)';
          st.textContent = 'Enter any 4 digits (e.g. 0000) to test the demo payment.';
          return;
        }
        st.style.color = 'var(--success)';
        st.textContent = '✓ Demo Payment of ₹120 to Asha Kirana Store succeeded! Notice you verified the name first.';
        showTryItSuccess();
      };
    }

    // Interactive Try-It: Password Strength (100% browser-only)
    const pwInput = document.getElementById('pwTestInput');
    if (pwInput) {
      pwInput.addEventListener('input', () => {
        const val = pwInput.value;
        let score = 0;
        if (val.length >= 8) score += 25;
        if (val.length >= 12) score += 20;
        if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score += 20;
        if (/\d/.test(val)) score += 15;
        if (/[^A-Za-z0-9]/.test(val)) score += 20;
        const fill = document.getElementById('pwMeterFill');
        const fb = document.getElementById('pwFeedback');
        fill.style.width = score + '%';
        if (score < 45) {
          fill.style.background = 'var(--danger)';
          fb.textContent = 'Weak — add more length, uppercase, numbers, and symbols.';
        } else if (score < 80) {
          fill.style.background = '#D48A5A';
          fb.textContent = 'Medium — almost there! Try 12+ characters with a symbol.';
        } else {
          fill.style.background = 'var(--success)';
          fb.textContent = 'Strong password! Hard to guess and checked 100% locally.';
          showTryItSuccess();
        }
      });
    }

    // Interactive Try-It: Phishing
    const pSafe = document.getElementById('phishSafeBtn');
    const pScam = document.getElementById('phishScamBtn');
    if (pSafe && pScam) {
      const res = document.getElementById('phishResult');
      pSafe.onclick = () => {
        res.style.color = 'var(--danger)';
        res.textContent = 'Careful! Real electricity boards do not threaten same-night cut-off from a personal mobile number with a bit.ly link.';
      };
      pScam.onclick = () => {
        res.style.color = 'var(--success)';
        res.textContent = '✓ Spot on! Fear, urgency, a personal number, and a shortened link are classic phishing signs.';
        showTryItSuccess();
      };
    }
  }

  /* ------------------------------------------------------------------------
     VIEW 4: VIDEOS LIBRARY (LiteYouTube Facade + Modal)
     ------------------------------------------------------------------------ */
  function renderVideoCard(v) {
    const topic = DATA.topics.find((x) => x.slug === v.topic);
    return `
      <article class="video-card tilt-card reveal" data-video-id="${v.id}" tabindex="0" role="button" aria-label="Play ${esc(t(v.title))}">
        <div class="video-thumb">
          <div class="video-thumb-bg" style="background:${v.bg};"></div>
          <div class="play-badge">▶</div>
          <span class="video-duration">${v.duration}</span>
        </div>
        <div class="video-info">
          <div style="font-size:0.76rem;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:0.08em;">
            ${topic ? topic.icon + ' ' + esc(t(topic.title)) : ''}
          </div>
          <h3>${esc(t(v.title))}</h3>
          <p style="margin:0;font-size:0.86rem;color:var(--muted);">${esc(t(v.desc))}</p>
        </div>
      </article>`;
  }

  function renderVideos() {
    const filtered =
      state.videoFilter === 'all'
        ? DATA.videos
        : DATA.videos.filter((v) => v.topic === state.videoFilter);

    return `
      <div class="page-view">
        <div class="section-head">
          <div>
            <h2>${esc(t(DATA.ui.nav.videos))}</h2>
            <p class="section-sub">Click any card to load the privacy-enhanced video player (fast, zero tracking before play).</p>
          </div>
        </div>
        <div class="filter-pills">
          <button class="filter-pill ${state.videoFilter === 'all' ? 'active' : ''}" data-vfilter="all">${esc(t(DATA.ui.allVideos))} (${DATA.videos.length})</button>
          ${DATA.topics
            .map(
              (tp) =>
                `<button class="filter-pill ${state.videoFilter === tp.slug ? 'active' : ''}" data-vfilter="${tp.slug}">${tp.icon} ${esc(t(tp.title))}</button>`
            )
            .join('')}
        </div>
        <div class="video-grid">
          ${filtered.map((v) => renderVideoCard(v)).join('')}
        </div>
      </div>`;
  }

  function openVideoModal(videoId) {
    const v = DATA.videos.find((x) => x.id === videoId);
    if (!v) return;
    const modalRoot = document.getElementById('modalRoot');
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="videoBackdrop">
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(t(v.title))}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <h3 style="margin:0;font-family:var(--font-display);font-size:1.5rem;">${esc(t(v.title))}</h3>
            <button class="icon-btn" id="closeModalBtn" aria-label="Close">✕</button>
          </div>
          <div style="position:relative;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#1F1E1C;">
            <iframe
              width="100%" height="100%"
              src="https://www.youtube-nocookie.com/embed/${v.youtubeId}?autoplay=1&rel=0"
              title="${esc(t(v.title))}"
              frameborder="0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowfullscreen>
            </iframe>
          </div>
          <p style="margin:14px 0 0;color:var(--muted);">${esc(t(v.desc))}</p>
        </div>
      </div>`;
    document.getElementById('closeModalBtn').onclick = closeModal;
    document.getElementById('videoBackdrop').onclick = (e) => {
      if (e.target.id === 'videoBackdrop') closeModal();
    };
  }

  function closeModal() {
    const modalRoot = document.getElementById('modalRoot');
    if (modalRoot) modalRoot.innerHTML = '';
  }

  /* ------------------------------------------------------------------------
     VIEW 5: PRACTICE / QUIZ ENGINE + 3D FLIP CERTIFICATE
     ------------------------------------------------------------------------ */
  function renderPracticeIndex() {
    return `
      <div class="page-view">
        <div class="section-head">
          <div>
            <h2>${esc(t(DATA.ui.nav.practice))}</h2>
            <p class="section-sub">${esc(t(DATA.ui.passMarkNote))}</p>
          </div>
        </div>
        <div class="topic-grid">
          ${DATA.topics
            .map((tp) => {
              const best = state.quizScores[tp.slug];
              const qs = DATA.quizzes[tp.slug] || [];
              return `
                <div class="topic-card tilt-card">
                  <div class="topic-card-top">
                    <div class="topic-icon-3d">${tp.icon}</div>
                    <span class="topic-pill-meta">${best != null ? `Best: ${best}%` : `${qs.length} Questions`}</span>
                  </div>
                  <div>
                    <h3>${esc(t(tp.title))}</h3>
                    <p>${esc(t(tp.summary))}</p>
                  </div>
                  <a href="#/practice/${tp.slug}" class="btn btn-dark btn-sm">${esc(t(DATA.ui.takeQuiz))} →</a>
                </div>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  function startQuizSession(topicSlug) {
    const qs = DATA.quizzes[topicSlug];
    if (!qs) return null;
    quizSession = {
      topicSlug,
      index: 0,
      score: 0,
      answered: false,
      selectedId: null,
      currentResult: null,
      answers: [],
      finished: false,
      submitting: false,
      finalResult: null
    };
    return quizSession;
  }

  function renderQuizView(topicSlug) {
    const topic = DATA.topics.find((x) => x.slug === topicSlug);
    const qs = DATA.quizzes[topicSlug];
    if (!topic || !qs) return renderPracticeIndex();

    if (!quizSession || quizSession.topicSlug !== topicSlug) {
      startQuizSession(topicSlug);
    }

    if (quizSession.finished) {
      const finalRes = quizSession.finalResult;
      const scoreVal = finalRes ? finalRes.score : quizSession.score;
      const totalVal = finalRes ? finalRes.total : qs.length;
      const pct = finalRes ? finalRes.pct : Math.round((scoreVal / totalVal) * 100);
      const passed = finalRes ? finalRes.passed : pct >= 70;
      const cert = (finalRes && finalRes.certificate) || state.certificates.find((c) => c.topicSlug === topicSlug);
      return `
        <div class="page-view quiz-shell">
          <div class="bento-card" style="text-align:center;padding:32px;">
            <span class="featured-label">${topic.icon} ${esc(t(topic.title))}</span>
            <h2 style="font-family:var(--font-display);font-size:2.2rem;margin:6px 0 18px;">
              ${passed ? '🎉 Congratulations! Quiz Passed' : 'Keep Going — Try Again'}
            </h2>
            ${svgRing(pct, 134, 11)}
            <p style="color:var(--muted);margin:14px 0 22px;">
              You answered <strong>${scoreVal} / ${totalVal}</strong> correctly (Pass mark: 70%).
            </p>
            <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">
              <button class="btn btn-outline" id="retryQuizBtn">↻ Retake Quiz</button>
              <a href="#/me" class="btn btn-dark">★ ${esc(t(DATA.ui.nav.progress))}</a>
            </div>
          </div>
          ${passed && cert ? renderCert3DCard(cert) : ''}
        </div>`;
    }

    const q = qs[quizSession.index];
    const check = quizSession.currentResult;
    const progressPct = Math.round(((quizSession.index + (quizSession.answered ? 1 : 0)) / qs.length) * 100);

    return `
      <div class="page-view quiz-shell">
        <div class="breadcrumb">
          <a href="#/practice">${esc(t(DATA.ui.nav.practice))}</a> /
          <span>${esc(t(topic.title))}</span>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:0.86rem;font-weight:600;color:var(--muted);">
          <span>Question ${quizSession.index + 1} of ${qs.length}</span>
          <span>${progressPct}%</span>
        </div>
        <div class="progress-track" style="margin-bottom:20px;"><div class="progress-fill" style="width:${progressPct}%"></div></div>

        <div class="quiz-card">
          <h2 style="font-family:var(--font-display);font-size:1.65rem;margin:0 0 20px;line-height:1.25;">${esc(t(q.prompt))}</h2>
          <div>
            ${q.options
              .map((opt) => {
                let cls = 'quiz-option';
                let icon = '';
                if (quizSession.answered && check) {
                  if (opt.id === check.correctId) {
                    cls += ' correct';
                    icon = `<svg class="svg-check-draw" viewBox="0 0 28 28"><path d="M5 14 L11 20 L23 8"/></svg>`;
                  } else if (opt.id === quizSession.selectedId) {
                    cls += ' wrong';
                    icon = '✕';
                  }
                }
                return `
                  <button class="${cls}" data-opt="${opt.id}" ${quizSession.answered ? 'disabled' : ''}>
                    <span>${esc(t(opt.text))}</span>
                    <span>${icon}</span>
                  </button>`;
              })
              .join('')}
          </div>

          ${
            quizSession.answered && check
              ? `<div class="explanation-panel">
                  <strong>${check.isCorrect ? '✓ Correct!' : '💡 Explanation:'}</strong>
                  <div>${esc(t(check.explanation))}</div>
                </div>
                <div style="margin-top:18px;text-align:right;">
                  <button class="btn btn-dark" id="nextQuestionBtn" ${quizSession.submitting ? 'disabled' : ''}>
                    ${quizSession.index + 1 < qs.length ? 'Next Question →' : quizSession.submitting ? 'Grading...' : 'See Results →'}
                  </button>
                </div>`
              : ''
          }
        </div>
      </div>`;
  }

  function issueCertificate(topicSlug, score) {
    const topic = DATA.topics.find((x) => x.slug === topicSlug);
    let existing = state.certificates.find((c) => c.topicSlug === topicSlug);
    if (existing) {
      existing.score = Math.max(existing.score, score);
      if (state.profile.name) existing.learnerName = state.profile.name;
      saveState();
      return existing;
    }
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    const code = `DS-${topicSlug.slice(0, 3).toUpperCase()}-${rand}`;
    const cert = {
      code,
      topicSlug,
      topicTitle: topic.title.en,
      learnerName: state.profile.name || 'Digital Sakshar Learner',
      score,
      issuedDate: new Date().toISOString().slice(0, 10)
    };
    state.certificates.push(cert);
    saveState();
    return cert;
  }

  function renderCert3DCard(cert) {
    return `
      <div class="cert-3d-wrap">
        <div class="cert-card tilt-card">
          <div class="cert-inner-border">
            <div>
              <div class="featured-label">CERTIFICATE OF COMPLETION</div>
              <h3 style="font-family:var(--font-display);font-size:2rem;margin:6px 0 4px;">${esc(cert.learnerName)}</h3>
              <p style="margin:0 0 10px;color:var(--muted);font-size:0.92rem;">
                Completed <strong>${esc(cert.topicTitle)}</strong> with <strong>${cert.score}%</strong> on ${cert.issuedDate}
              </p>
              <div style="font-size:0.8rem;color:var(--muted);margin-bottom:14px;">
                Code: <strong>${esc(cert.code)}</strong> · Course-completion certificate from Digital Sakshar learning website
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn btn-dark btn-sm download-cert-btn" data-code="${cert.code}">⬇ Download PNG</button>
                <a href="#/verify/${cert.code}" class="btn btn-outline btn-sm">✓ Verify Link</a>
              </div>
            </div>
            <div>${FX.generateQrSvg(cert.code, 98)}</div>
          </div>
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     VIEW 6: MY PROGRESS DASHBOARD (/me) & VERIFY (/verify/:code)
     ------------------------------------------------------------------------ */
  function renderDashboard() {
    const overallDone = state.completedLessons.length;
    const overallTotal = totalLessonsCount();
    const overallPct = Math.round((overallDone / overallTotal) * 100);

    return `
      <div class="page-view">
        <div class="section-head">
          <div>
            <h2>${esc(t(DATA.ui.nav.progress))}</h2>
            <p class="section-sub">Track completed lessons, quiz scores, daily streak, and earned certificates.</p>
          </div>
          <span class="topic-pill-meta" style="font-size:0.9rem;padding:8px 16px;">🔥 ${state.streak}-Day Streak · ${overallPct}% Overall</span>
        </div>

        <div class="dashboard-grid">
          ${DATA.topics
            .map((tp) => {
              const p = getTopicProgress(tp);
              return `
                <a href="#/learn/${tp.slug}" class="bento-card tilt-card" style="text-align:center;text-decoration:none;color:inherit;">
                  <div style="font-size:1.5rem;margin-bottom:6px;">${tp.icon}</div>
                  ${svgRing(p.pct, 88, 7)}
                  <div style="font-weight:700;margin-top:10px;">${esc(t(tp.title))}</div>
                  <div style="font-size:0.8rem;color:var(--muted);">${p.done}/${p.total} ${esc(t(DATA.ui.lessonsCount))}</div>
                </a>`;
            })
            .join('')}
        </div>

        <div class="bento-card" style="margin-bottom:24px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <h3 style="font-family:var(--font-display);font-size:1.5rem;margin:0;">Learner Profile (Guest → Personalised Certificates)</h3>
            ${state.id ? `<span class="learner-id-badge">Learner ID: ${esc(state.id.slice(0, 8))}</span>` : ''}
          </div>
          <p style="margin:0 0 14px;color:var(--muted);font-size:0.9rem;">
            ${
              apiConnected
                ? 'Optional: Enter your name so your earned certificates display it. Saved in SQLite and verifiable via link.'
                : 'Optional: Enter your name so your earned certificates display it. Stored locally in your browser.'
            }
          </p>
          <form id="profileForm" style="display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:center;">
            <input id="profName" class="input-field" placeholder="Your Full Name" value="${esc(state.profile.name)}" />
            <input id="profEmail" class="input-field" type="email" placeholder="Email (optional)" value="${esc(state.profile.email)}" />
            <button type="submit" class="btn btn-dark">Save Profile</button>
          </form>
        </div>

        <h3 style="font-family:var(--font-display);font-size:1.75rem;margin:0 0 12px;">Earned Certificates (${state.certificates.length})</h3>
        ${
          state.certificates.length
            ? state.certificates.map((c) => renderCert3DCard(c)).join('')
            : `<div class="bento-card" style="text-align:center;color:var(--muted);">No certificates yet — pass any topic quiz with 70%+ to unlock your 3D certificate! <div style="margin-top:12px;"><a href="#/practice" class="btn btn-dark btn-sm">Go to Quizzes →</a></div></div>`
        }

        <div style="margin-top:26px;text-align:right;">
          <button class="btn btn-outline btn-sm" id="deleteDataBtn" style="border-color:var(--danger);color:var(--danger);">🗑 ${apiConnected ? 'Delete My Account Data' : 'Delete My Local Data'}</button>
        </div>
      </div>`;
  }

  function renderVerify(code) {
    const remote = remoteVerifyCache[code];
    const localCert = state.certificates.find((c) => c.code.toUpperCase() === String(code).toUpperCase());
    const isChecking = apiConnected && (!remote || remote.loading);
    const cert = (remote && remote.cert) || (!apiConnected ? localCert : null);

    return `
      <div class="page-view quiz-shell">
        <div class="bento-card" style="text-align:center;padding:34px;">
          <div style="font-size:2.4rem;margin-bottom:8px;">${isChecking ? '⏳' : cert ? '✅' : '🔎'}</div>
          <h2 style="font-family:var(--font-display);font-size:2rem;margin:0 0 8px;">
            ${
              isChecking
                ? 'Verifying Certificate...'
                : cert
                  ? 'Valid Digital Sakshar Certificate'
                  : 'Certificate Code Not Found'
            }
          </h2>
          ${
            isChecking
              ? `<p style="color:var(--muted);">Checking verification registry for <strong>${esc(code)}</strong>...</p>`
              : cert
                ? `<p style="color:var(--muted);">Issued to <strong>${esc(cert.learnerName)}</strong> for <strong>${esc(cert.topicTitle)}</strong> (Score: ${cert.score}%, Date: ${cert.issuedDate}).</p>
                   <div style="margin:14px 0;">${FX.generateQrSvg(cert.code, 110)}</div>
                   <p style="font-size:0.82rem;color:var(--muted);">Code: <strong>${esc(cert.code)}</strong> — Verified against the Digital Sakshar SQLite certificate registry.</p>`
                : `<p style="color:var(--muted);">Code <strong>${esc(code)}</strong> was not found in the registry.</p>`
          }
          <a href="#/" class="btn btn-dark btn-sm" style="margin-top:10px;">← Back to Home</a>
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     VIEW 7: ABOUT & FEEDBACK
     ------------------------------------------------------------------------ */
  function renderAbout() {
    return `
      <div class="page-view">
        <div class="bento-card" style="margin-bottom:22px;">
          <span class="featured-label">ABOUT THE PLATFORM</span>
          <h1 style="font-family:var(--font-display);font-size:2.4rem;margin:6px 0 12px;">Digital Sakshar — Learn Digital. Live Safe.</h1>
          <p style="color:var(--muted);max-width:780px;">
            Digital Sakshar is a beginner-friendly digital literacy platform teaching Computer Basics, Internet Knowledge, Digital Payments (UPI), and Cyber Security in English, Hindi, and Marathi. Every topic pairs calm step-by-step lessons with hands-on practice simulators, privacy-friendly videos, quizzes, and verifiable completion certificates.
          </p>
        </div>

        <div class="bento-card">
          <h2 style="font-family:var(--font-display);font-size:1.75rem;margin:0 0 14px;">Important Words (Glossary)</h2>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;">
            ${DATA.glossary
              .map(
                (g) => `
                <div style="background:rgba(255,255,255,0.65);border-radius:14px;padding:14px;border:1px solid rgba(31,30,28,0.08);">
                  <strong style="color:var(--accent);">${esc(g.term)}</strong>
                  <p style="margin:4px 0 0;font-size:0.9rem;color:var(--muted);">${esc(t(g.meaning))}</p>
                </div>`
              )
              .join('')}
          </div>
        </div>
      </div>`;
  }

  function renderFeedback() {
    const items = apiConnected ? recentFeedback : state.feedbackList.slice().reverse();
    return `
      <div class="page-view quiz-shell">
        <div class="bento-card" style="margin-bottom:20px;">
          <span class="featured-label">SHARE FEEDBACK</span>
          <h2 style="font-family:var(--font-display);font-size:2rem;margin:6px 0 12px;">Help Us Improve Digital Sakshar</h2>
          <form id="feedbackForm" style="display:grid;gap:14px;">
            <div>
              <label style="font-weight:600;font-size:0.9rem;display:block;margin-bottom:6px;">Rating</label>
              <select id="fbRating" class="input-field">
                <option value="5">★★★★★ — Very helpful</option>
                <option value="4">★★★★☆ — Helpful</option>
                <option value="3">★★★☆☆ — Okay</option>
                <option value="2">★★☆☆☆ — Needs work</option>
              </select>
            </div>
            <div>
              <label style="font-weight:600;font-size:0.9rem;display:block;margin-bottom:6px;">Your Message *</label>
              <textarea id="fbMessage" class="textarea-field" rows="4" required placeholder="Which topic or feature would you like next?"></textarea>
            </div>
            <div>
              <label style="font-weight:600;font-size:0.9rem;display:block;margin-bottom:6px;">Email (optional)</label>
              <input id="fbEmail" class="input-field" type="email" placeholder="you@example.com" />
            </div>
            <button type="submit" class="btn btn-dark">Send Feedback →</button>
          </form>
        </div>

        <div class="bento-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <h3 style="font-family:var(--font-display);font-size:1.5rem;margin:0;">Recent Learner Feedback</h3>
            <span class="topic-pill-meta">${items.length} Recent</span>
          </div>
          ${
            items.length
              ? `<div class="feedback-list">
                  ${items
                    .map((fb) => {
                      const stars = '★'.repeat(Number(fb.rating) || 5) + '☆'.repeat(Math.max(0, 5 - (Number(fb.rating) || 5)));
                      const dt = (fb.createdAt || fb.date || '').slice(0, 10);
                      return `
                        <div class="feedback-item">
                          <div class="feedback-meta">
                            <span class="feedback-stars">${stars}</span>
                            <span>${esc(dt)}</span>
                          </div>
                          <div>${esc(fb.message)}</div>
                        </div>`;
                    })
                    .join('')}
                </div>`
              : `<p style="margin:12px 0 0;color:var(--muted);font-size:0.92rem;">No feedback submitted yet. Share your thoughts above!</p>`
          }
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     Global Search Modal ('/' Shortcut)
     ------------------------------------------------------------------------ */
  function openSearchModal() {
    const modalRoot = document.getElementById('modalRoot');
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="searchBackdrop">
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="Search">
          <div style="display:flex;gap:10px;align-items:center;margin-bottom:14px;">
            <input id="globalSearchInput" class="input-field" placeholder="${esc(t(DATA.ui.searchPlaceholder))}" autofocus />
            <button class="icon-btn" id="closeSearchBtn" aria-label="Close">✕</button>
          </div>
          <div id="searchResults" style="display:grid;gap:8px;max-height:55vh;overflow-y:auto;"></div>
        </div>
      </div>`;

    const input = document.getElementById('globalSearchInput');
    const resBox = document.getElementById('searchResults');
    document.getElementById('closeSearchBtn').onclick = closeModal;
    document.getElementById('searchBackdrop').onclick = (e) => {
      if (e.target.id === 'searchBackdrop') closeModal();
    };

    function renderSearchHits(hits) {
      resBox.innerHTML = hits.length
        ? hits
            .slice(0, 10)
            .map(
              (h) =>
                `<a href="${h.href}" class="lesson-row search-hit" style="padding:11px 14px;">
                  <strong>${esc(h.label)}</strong>
                  <span style="font-size:0.8rem;color:var(--muted);">${esc(h.sub)}</span>
                </a>`
            )
            .join('')
        : `<div style="padding:18px;text-align:center;color:var(--muted);">No matching topics, lessons, or videos found.</div>`;

      resBox.querySelectorAll('.search-hit').forEach((a) => {
        a.onclick = () => closeModal();
      });
    }

    let searchTimer = null;
    function runSearch(q) {
      const term = q.trim().toLowerCase();
      const hits = [];
      DATA.topics.forEach((tp) => {
        if (!term || t(tp.title).toLowerCase().includes(term)) {
          hits.push({ label: `${tp.icon} ${t(tp.title)}`, sub: 'Topic', href: `#/learn/${tp.slug}` });
        }
        tp.lessons.forEach((l) => {
          if (!term || t(l.title).toLowerCase().includes(term)) {
            hits.push({ label: `📖 ${t(l.title)}`, sub: t(tp.title), href: `#/learn/${tp.slug}/${l.slug}` });
          }
        });
      });
      DATA.videos.forEach((v) => {
        if (term && t(v.title).toLowerCase().includes(term)) {
          hits.push({ label: `▶ ${t(v.title)}`, sub: 'Video', href: `#/videos` });
        }
      });
      renderSearchHits(hits);

      if (apiConnected) {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(async () => {
          try {
            const res = await apiRequest(`/api/search?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(state.lang)}`);
            if (document.getElementById('globalSearchInput') === input && Array.isArray(res.results)) {
              renderSearchHits(res.results);
            }
          } catch { /* keep local results */ }
        }, 120);
      }
    }

    input.addEventListener('input', () => runSearch(input.value));
    runSearch('');
    setTimeout(() => input.focus(), 50);
  }

  /* ------------------------------------------------------------------------
     Main Route Renderer & Event Wiring
     ------------------------------------------------------------------------ */
  function renderRoute() {
    if (speaking && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      speaking = false;
    }
    window.onscroll = null;
    const bar = document.getElementById('topProgressBar');
    if (bar) bar.style.width = '0%';

    const parts = parseRoute();
    const stage = document.getElementById('mainStage');
    let html = '';

    if (parts.length === 0 || parts[0] === 'home') {
      html = renderHome();
    } else if (parts[0] === 'learn' && parts.length === 1) {
      html = renderLearnIndex();
    } else if (parts[0] === 'learn' && parts.length === 2) {
      html = renderTopicDetail(parts[1]);
    } else if (parts[0] === 'learn' && parts.length >= 3) {
      html = renderLessonReader(parts[1], parts[2]);
    } else if (parts[0] === 'videos') {
      html = renderVideos();
    } else if (parts[0] === 'practice' && parts.length === 1) {
      html = renderPracticeIndex();
    } else if (parts[0] === 'practice' && parts.length >= 2) {
      html = renderQuizView(parts[1]);
    } else if (parts[0] === 'me') {
      html = renderDashboard();
    } else if (parts[0] === 'verify' && parts[1]) {
      html = renderVerify(parts[1]);
    } else if (parts[0] === 'about') {
      html = renderAbout();
    } else if (parts[0] === 'feedback') {
      html = renderFeedback();
    } else {
      html = renderHome();
    }

    stage.innerHTML = html;
    updateChrome();
    FX.bindTiltCards(stage);
    FX.initScrollReveal(stage);
    FX.initCountUps(stage);

    if (parts.length === 0 || parts[0] === 'home') {
      FX.initHero3D();
      const prevBtn = document.getElementById('featPrev');
      const nextBtn = document.getElementById('featNext');
      if (prevBtn) {
        prevBtn.onclick = () => {
          state.featuredIdx = (state.featuredIdx - 1 + DATA.topics.length) % DATA.topics.length;
          renderRoute();
        };
      }
      if (nextBtn) {
        nextBtn.onclick = () => {
          state.featuredIdx = (state.featuredIdx + 1) % DATA.topics.length;
          renderRoute();
        };
      }
    }

    if (parts[0] === 'learn' && parts.length >= 3) {
      bindLessonInteractions(parts[1], parts[2]);
    }

    // Video card clicks + filter pills
    stage.querySelectorAll('.video-card').forEach((card) => {
      card.onclick = () => openVideoModal(card.dataset.videoId);
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openVideoModal(card.dataset.videoId);
        }
      };
    });
    stage.querySelectorAll('[data-vfilter]').forEach((btn) => {
      btn.onclick = () => {
        state.videoFilter = btn.dataset.vfilter;
        renderRoute();
      };
    });

    // Trigger background server lookups for verify & feedback views
    if (parts[0] === 'verify' && parts[1] && apiConnected) {
      const verifyCode = parts[1];
      if (!remoteVerifyCache[verifyCode]) {
        remoteVerifyCache[verifyCode] = { loading: true, cert: null };
        apiRequest(`/api/certificates/${encodeURIComponent(verifyCode)}`)
          .then((res) => {
            remoteVerifyCache[verifyCode] = { loading: false, cert: res.certificate || null };
          })
          .catch(() => {
            remoteVerifyCache[verifyCode] = { loading: false, cert: null };
          })
          .finally(() => {
            const cur = parseRoute();
            if (cur[0] === 'verify' && cur[1] === verifyCode) renderRoute();
          });
      }
    }

    if (parts[0] === 'feedback' && apiConnected && !feedbackLoaded) {
      feedbackLoaded = true;
      apiRequest('/api/feedback?limit=10')
        .then((res) => {
          if (Array.isArray(res.items)) recentFeedback = res.items;
          if (parseRoute()[0] === 'feedback') renderRoute();
        })
        .catch(() => { /* keep existing */ });
    }

    // Quiz interactions
    if (parts[0] === 'practice' && parts.length >= 2) {
      const topicSlug = parts[1];
      const qs = DATA.quizzes[topicSlug] || [];
      stage.querySelectorAll('.quiz-option').forEach((btn) => {
        btn.onclick = async (e) => {
          if (quizSession.answered) return;
          // Click ripple
          const dot = document.createElement('span');
          dot.className = 'ripple-dot';
          const rect = btn.getBoundingClientRect();
          dot.style.width = dot.style.height = Math.max(rect.width, rect.height) + 'px';
          dot.style.left = e.clientX - rect.left - rect.width / 2 + 'px';
          dot.style.top = e.clientY - rect.top - rect.height / 2 + 'px';
          btn.appendChild(dot);

          const optId = btn.dataset.opt;
          quizSession.answered = true;
          quizSession.selectedId = optId;

          if (apiConnected) {
            try {
              const check = await apiRequest(`/api/quizzes/${encodeURIComponent(topicSlug)}/check`, {
                method: 'POST',
                body: JSON.stringify({ questionIndex: quizSession.index, selectedId: optId })
              });
              quizSession.currentResult = check;
              if (check.isCorrect) quizSession.score++;
              quizSession.answers.push({ questionIndex: quizSession.index, selectedId: optId });
            } catch (err) {
              quizSession.answered = false;
              quizSession.selectedId = null;
              toast(err.message || 'Could not verify answer.');
              return;
            }
          } else {
            const q = qs[quizSession.index];
            const isCorrect = optId === q.correct;
            if (isCorrect) quizSession.score++;
            quizSession.currentResult = {
              correctId: q.correct,
              isCorrect,
              explanation: q.explanation
            };
          }
          setTimeout(() => renderRoute(), 140);
        };
      });

      const nextQ = document.getElementById('nextQuestionBtn');
      if (nextQ) {
        nextQ.onclick = async () => {
          if (quizSession.index + 1 < qs.length) {
            quizSession.index++;
            quizSession.answered = false;
            quizSession.selectedId = null;
            quizSession.currentResult = null;
            renderRoute();
            return;
          }

          if (apiConnected) {
            quizSession.submitting = true;
            renderRoute();
            try {
              const res = await apiRequest(`/api/quizzes/${encodeURIComponent(topicSlug)}/submit`, {
                method: 'POST',
                body: JSON.stringify({ answers: quizSession.answers })
              });
              quizSession.submitting = false;
              quizSession.finished = true;
              quizSession.finalResult = res;
              if (res.learner) applyServerLearner(res.learner);
              if (res.stats) platformStats = res.stats;
              if (res.certificate) remoteVerifyCache[res.certificate.code] = { loading: false, cert: res.certificate };
              if (res.passed) setTimeout(() => FX.fireConfetti(), 180);
            } catch (err) {
              quizSession.submitting = false;
              toast(err.message || 'Failed to submit quiz.');
            }
            renderRoute();
            return;
          }

          quizSession.finished = true;
          const pct = Math.round((quizSession.score / qs.length) * 100);
          state.quizScores[topicSlug] = Math.max(state.quizScores[topicSlug] || 0, pct);
          if (pct >= 70) {
            issueCertificate(topicSlug, pct);
            setTimeout(() => FX.fireConfetti(), 180);
          }
          saveState();
          renderRoute();
        };
      }

      const retryBtn = document.getElementById('retryQuizBtn');
      if (retryBtn) {
        retryBtn.onclick = () => {
          startQuizSession(topicSlug);
          renderRoute();
        };
      }
    }

    // Certificate PNG download buttons
    stage.querySelectorAll('.download-cert-btn').forEach((btn) => {
      btn.onclick = () => {
        const cert = state.certificates.find((c) => c.code === btn.dataset.code);
        if (cert) {
          FX.downloadCertificatePng(cert);
          toast('Certificate PNG downloaded!');
        }
      };
    });

    // Profile form
    const profForm = document.getElementById('profileForm');
    if (profForm) {
      profForm.onsubmit = async (e) => {
        e.preventDefault();
        const name = (document.getElementById('profName').value || '').trim();
        const email = (document.getElementById('profEmail').value || '').trim();
        if (apiConnected) {
          try {
            const res = await apiRequest('/api/learner/profile', {
              method: 'PUT',
              body: JSON.stringify({ name, email })
            });
            applyServerLearner(res.learner);
            toast('Profile saved to database! Your certificates are updated.');
            renderRoute();
            return;
          } catch (err) {
            toast(err.message || 'Could not save profile.');
            return;
          }
        }
        state.profile.name = name;
        state.profile.email = email;
        if (state.profile.name) {
          state.certificates.forEach((c) => (c.learnerName = state.profile.name));
        }
        saveState();
        toast('Profile saved! Your certificates are updated.');
        renderRoute();
      };
    }

    // Delete data privacy control
    const delBtn = document.getElementById('deleteDataBtn');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!window.confirm('Delete all your progress, profile, and certificates?')) return;
        if (apiConnected) {
          try {
            const res = await apiRequest('/api/progress', { method: 'DELETE' });
            localStorage.removeItem(STORAGE_KEY);
            applyServerLearner(res.learner);
            if (res.stats) platformStats = res.stats;
            Object.keys(remoteVerifyCache).forEach((k) => delete remoteVerifyCache[k]);
            toast('All your server and local data deleted.');
            renderRoute();
            return;
          } catch (err) {
            toast(err.message || 'Could not delete data.');
            return;
          }
        }
        localStorage.removeItem(STORAGE_KEY);
        state = { ...defaultState };
        toast('All local data deleted.');
        renderRoute();
      };
    }

    // Feedback form
    const fbForm = document.getElementById('feedbackForm');
    if (fbForm) {
      fbForm.onsubmit = async (e) => {
        e.preventDefault();
        const rating = Number(document.getElementById('fbRating').value);
        const msg = (document.getElementById('fbMessage').value || '').trim();
        const email = (document.getElementById('fbEmail').value || '').trim();
        if (!msg) return;
        if (apiConnected) {
          try {
            const res = await apiRequest('/api/feedback', {
              method: 'POST',
              body: JSON.stringify({ rating, message: msg, email })
            });
            if (res.item) recentFeedback = [res.item, ...recentFeedback].slice(0, 10);
            if (res.stats) platformStats = res.stats;
            fbForm.reset();
            toast('Thank you! Your feedback has been saved to SQLite.');
            renderRoute();
            return;
          } catch (err) {
            toast(err.message || 'Could not submit feedback.');
            return;
          }
        }
        state.feedbackList.push({
          rating,
          message: msg,
          email,
          date: new Date().toISOString()
        });
        saveState();
        fbForm.reset();
        toast('Thank you! Your feedback has been recorded.');
        renderRoute();
      };
    }

    window.scrollTo({ top: 0, behavior: state.simpleMode ? 'auto' : 'smooth' });
  }

  /* ------------------------------------------------------------------------
     Bootstrapping
     ------------------------------------------------------------------------ */
  document.addEventListener('DOMContentLoaded', async () => {
    // Clean up any stale Service Worker / caches left by previous apps on localhost:3000
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => reg.unregister());
      }).catch(() => {});
    }
    if ('caches' in window) {
      caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => {});
    }

    FX.initParallax();

    // Language switcher with smooth crossfade
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.onclick = () => {
        state.lang = btn.dataset.lang;
        saveState();
        if (apiConnected) {
          apiRequest('/api/learner/preferences', {
            method: 'PATCH',
            body: JSON.stringify({ lang: state.lang })
          }).catch(() => {});
        }
        const stage = document.getElementById('mainStage');
        stage.classList.remove('lang-fade');
        void stage.offsetWidth;
        stage.classList.add('lang-fade');
        renderRoute();
      };
    });

    // Simple Mode toggle
    const simpleBtn = document.getElementById('simpleModeBtn');
    if (simpleBtn) {
      simpleBtn.onclick = () => {
        state.simpleMode = !state.simpleMode;
        saveState();
        if (apiConnected) {
          apiRequest('/api/learner/preferences', {
            method: 'PATCH',
            body: JSON.stringify({ simpleMode: state.simpleMode })
          }).catch(() => {});
        }
        toast(state.simpleMode ? 'Simple Mode ON (solid surfaces, minimal motion)' : 'Simple Mode OFF (glass & 3D restored)');
        renderRoute();
      };
    }

    // Search trigger & '/' hotkey + Esc to close modal
    const searchBtn = document.getElementById('searchBtn');
    if (searchBtn) searchBtn.onclick = openSearchModal;

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        e.preventDefault();
        openSearchModal();
      } else if (e.key === 'Escape') {
        closeModal();
      }
    });

    // Smooth View Transition intercept for internal hash links
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a[href^="#/"]');
      if (link) {
        e.preventDefault();
        navigate(link.getAttribute('href'));
      }
    });

    window.addEventListener('hashchange', renderRoute);
    window.addEventListener('resize', updateNavSlider);

    await bootstrapApp();
    renderRoute();
  });
})();

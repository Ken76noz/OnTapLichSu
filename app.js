/* ==========================================================================
   Ôn tập Trắc nghiệm Đa môn — Application Logic (app.js)
   - Supports HTTP/HTTPS (fetch JSON) and file:// (window.QUIZ_BUNDLE fallback)
   - Per-subject localStorage persistence (no cross-subject collision)
   - Strict HTML escaping (no XSS), zero alert()/confirm()/prompt()
   - No countdown timer; calm, flexible review modes
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_THEME_KEY = 'quiz_app_theme';
  const STORAGE_SUBJECT_KEY = 'quiz_app_last_subject';
  const STORAGE_STATE_PREFIX = 'quiz_app_state_v1_';
  const MCQ_KEYS = ['A', 'B', 'C', 'D'];
  const TF_KEYS = ['a', 'b', 'c', 'd'];

  // --------------------------------------------------------------------------
  // Application State
  // --------------------------------------------------------------------------
  const state = {
    manifest: null,
    subjectsCache: {},      // { [subjectId]: subjectData }
    explanationsCache: {},  // { [subjectId]: explanationsMap }
    currentSubjectId: null,
    subjectData: null,
    explanations: {},       // { [questionId]: { options?, statements?, takeaway? } }
    topicMap: {},           // { [topicId]: { id, label, description } }
    questionMap: {},        // { [questionId]: questionObj }

    // Persisted per subject
    progress: createEmptyProgress(),

    // Navigation / Views: 'home' | 'quiz' | 'summary' | 'flashcard'
    view: 'home',

    // Active quiz session
    session: null,

    // Active flashcard state
    flashcard: {
      filter: 'all',
      deck: [],
      index: 0,
      flipped: false,
      shuffled: false,
    },

    // UI flags
    navOpen: false,
    modalType: null, // 'reset' | 'search' | 'preview' | null
    searchQuery: '',
    lastToastId: 0,
  };

  // Cached DOM references
  const dom = {};

  function createEmptyProgress() {
    return {
      history: {},       // { [qid]: { isCorrect, answeredAt, correctCount?, totalCount? } }
      wrongIds: [],      // string[]
      bookmarks: [],     // string[]
      prefs: {
        shuffleQuestions: false,
        shuffleOptions: false,
      },
    };
  }

  // --------------------------------------------------------------------------
  // Safe Helpers (HTML escaping, Vietnamese normalization, shuffle, icons)
  // --------------------------------------------------------------------------
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMultilineHtml(text) {
    return escapeHtml(text).replace(/\n/g, '<br>');
  }

  function normalizeVi(str) {
    if (!str) return '';
    return String(str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function highlightMatch(rawText, query) {
    const text = String(rawText || '');
    const trimmed = String(query || '').trim();
    if (!trimmed) return escapeHtml(text);

    const normQuery = normalizeVi(trimmed);
    if (!normQuery) return escapeHtml(text);

    // Map normalized character indices back to original string positions
    const normChars = [];
    const origStarts = [];
    const origEnds = [];
    let pos = 0;
    for (const ch of text) {
      const start = pos;
      const end = pos + ch.length;
      const norm = ch
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase();
      for (const nc of norm) {
        normChars.push(nc);
        origStarts.push(start);
        origEnds.push(end);
      }
      pos = end;
    }

    const normText = normChars.join('');
    const ranges = [];
    let searchFrom = 0;
    while (searchFrom < normText.length) {
      const idx = normText.indexOf(normQuery, searchFrom);
      if (idx === -1) break;
      const s = origStarts[idx];
      const e = origEnds[idx + normQuery.length - 1];
      if (ranges.length && s <= ranges[ranges.length - 1][1]) {
        ranges[ranges.length - 1][1] = Math.max(ranges[ranges.length - 1][1], e);
      } else {
        ranges.push([s, e]);
      }
      searchFrom = idx + normQuery.length;
    }

    if (!ranges.length) return escapeHtml(text);

    let out = '';
    let cursor = 0;
    for (const [s, e] of ranges) {
      if (s > cursor) out += escapeHtml(text.slice(cursor, s));
      out += '<mark>' + escapeHtml(text.slice(s, e)) + '</mark>';
      cursor = e;
    }
    if (cursor < text.length) out += escapeHtml(text.slice(cursor));
    return out;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function getPassageSnippet(passage, query, maxLen) {
    const limit = maxLen || 140;
    const clean = String(passage || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const normClean = normalizeVi(clean);
    const normQ = normalizeVi(String(query || '').trim());
    const idx = normQ ? normClean.indexOf(normQ) : -1;
    if (idx === -1 || clean.length <= limit) {
      return clean.length > limit ? clean.slice(0, limit).trim() + '…' : clean;
    }
    const start = Math.max(0, idx - Math.floor(limit * 0.35));
    const end = Math.min(clean.length, start + limit);
    return (start > 0 ? '…' : '') + clean.slice(start, end).trim() + (end < clean.length ? '…' : '');
  }

  function isBookmarked(qid) {
    return state.progress.bookmarks.includes(qid);
  }

  function isWrongSaved(qid) {
    return state.progress.wrongIds.includes(qid);
  }

  function getTopicLabel(topicId) {
    return (state.topicMap[topicId] && state.topicMap[topicId].label) || topicId;
  }

  function svgIcon(name, size = 18) {
    const s = Number(size) || 18;
    const attrs = `width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
    const paths = {
      arrowLeft: '<path d="m12 19-7-7 7-7"></path><path d="M19 12H5"></path>',
      arrowRight: '<path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path>',
      check: '<path d="M20 6 9 17l-5-5"></path>',
      x: '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>',
      star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>',
      starFilled: '<polygon fill="currentColor" points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>',
      chevronDown: '<path d="m6 9 6 6 6-6"></path>',
      bookOpen: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>',
      rotateCcw: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path>',
      alertCircle: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>',
      layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline>',
      fileText: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line>',
      trash: '<path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>',
      grid: '<rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect>',
      shuffle: '<path d="m18 14 4 4-4 4"></path><path d="m18 2 4 4-4 4"></path><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"></path><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"></path><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"></path>',
      search: '<circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path>',
      home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline>',
      info: '<circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path>',
      lightbulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"></path><path d="M9 18h6"></path><path d="M10 22h4"></path>',
    };
    const extraClass = name === 'chevronDown' ? ' class="chevron"' : '';
    return `<svg${extraClass} ${attrs}>${paths[name] || ''}</svg>`;
  }

  // --------------------------------------------------------------------------
  // Persistence (Theme & Per-Subject Progress)
  // --------------------------------------------------------------------------
  function loadTheme() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    updateThemeIcon(isDark);
  }

  function toggleTheme() {
    const currentlyDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const nextDark = !currentlyDark;
    if (nextDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    try {
      localStorage.setItem(STORAGE_THEME_KEY, nextDark ? 'dark' : 'light');
    } catch (e) {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', nextDark ? '#191C21' : '#FAF7F2');
    updateThemeIcon(nextDark);
  }

  function updateThemeIcon(isDark) {
    if (dom.iconMoon) dom.iconMoon.classList.toggle('hidden', isDark);
    if (dom.iconSun) dom.iconSun.classList.toggle('hidden', !isDark);
    if (dom.btnThemeToggle) {
      dom.btnThemeToggle.setAttribute(
        'aria-label',
        isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'
      );
      dom.btnThemeToggle.setAttribute(
        'title',
        isDark ? 'Chế độ sáng' : 'Chế độ tối'
      );
    }
  }

  function getProgressStorageKey(subjectId) {
    return STORAGE_STATE_PREFIX + subjectId;
  }

  function loadProgress(subjectId) {
    const base = createEmptyProgress();
    try {
      const raw = localStorage.getItem(getProgressStorageKey(subjectId));
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return base;
      return {
        history: parsed.history && typeof parsed.history === 'object' ? parsed.history : {},
        wrongIds: Array.isArray(parsed.wrongIds) ? parsed.wrongIds.filter((id) => typeof id === 'string') : [],
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks.filter((id) => typeof id === 'string') : [],
        prefs: {
          shuffleQuestions: Boolean(parsed.prefs && parsed.prefs.shuffleQuestions),
          shuffleOptions: Boolean(parsed.prefs && parsed.prefs.shuffleOptions),
        },
      };
    } catch (e) {
      return base;
    }
  }

  function saveProgress() {
    if (!state.currentSubjectId) return;
    try {
      localStorage.setItem(
        getProgressStorageKey(state.currentSubjectId),
        JSON.stringify(state.progress)
      );
    } catch (e) {}
  }

  function sanitizeProgressForSubject() {
    const validIds = state.questionMap;
    state.progress.wrongIds = state.progress.wrongIds.filter((id) => Boolean(validIds[id]));
    state.progress.bookmarks = state.progress.bookmarks.filter((id) => Boolean(validIds[id]));
    const cleanHistory = {};
    Object.keys(state.progress.history).forEach((id) => {
      if (validIds[id]) cleanHistory[id] = state.progress.history[id];
    });
    state.progress.history = cleanHistory;
  }

  // --------------------------------------------------------------------------
  // Data Loading (fetch JSON on HTTP/HTTPS, fallback to window.QUIZ_BUNDLE)
  // --------------------------------------------------------------------------
  async function fetchJsonOrNull(url) {
    if (window.location.protocol === 'file:') return null;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      return null;
    }
  }

  async function loadManifest() {
    const fetched = await fetchJsonOrNull('data/manifest.json');
    if (fetched && Array.isArray(fetched.subjects) && fetched.subjects.length) {
      return fetched;
    }
    if (window.QUIZ_BUNDLE && window.QUIZ_BUNDLE.manifest) {
      return window.QUIZ_BUNDLE.manifest;
    }
    throw new Error('Không tìm thấy dữ liệu đề cương (data/manifest.json hoặc data/bundle.js).');
  }

  async function loadSubjectBundle(subjectId) {
    if (state.subjectsCache[subjectId]) {
      return {
        subjectData: state.subjectsCache[subjectId],
        explanations: state.explanationsCache[subjectId] || {},
      };
    }

    const entry = state.manifest.subjects.find((s) => s.id === subjectId);
    if (!entry) throw new Error(`Không tìm thấy môn học: ${subjectId}`);

    let subjectData = await fetchJsonOrNull(entry.dataFile);
    if (!subjectData && window.QUIZ_BUNDLE && window.QUIZ_BUNDLE.subjects) {
      subjectData = window.QUIZ_BUNDLE.subjects[subjectId] || null;
    }
    if (!subjectData) {
      throw new Error(`Không thể tải dữ liệu câu hỏi cho môn "${entry.title || subjectId}".`);
    }

    let expData = null;
    if (entry.explanationsFile) {
      expData = await fetchJsonOrNull(entry.explanationsFile);
      if (!expData && window.QUIZ_BUNDLE && window.QUIZ_BUNDLE.explanations) {
        expData = window.QUIZ_BUNDLE.explanations[subjectId] || null;
      }
    }

    const explanationsMap = (expData && expData.explanations && typeof expData.explanations === 'object')
      ? expData.explanations
      : {};

    state.subjectsCache[subjectId] = subjectData;
    state.explanationsCache[subjectId] = explanationsMap;

    return { subjectData, explanations: explanationsMap };
  }

  async function activateSubject(subjectId) {
    const { subjectData, explanations } = await loadSubjectBundle(subjectId);
    state.currentSubjectId = subjectId;
    state.subjectData = subjectData;
    state.explanations = explanations;
    state.topicMap = {};
    state.questionMap = {};

    (subjectData.topics || []).forEach((t) => {
      state.topicMap[t.id] = t;
    });
    (subjectData.questions || []).forEach((q) => {
      state.questionMap[q.id] = q;
    });

    state.progress = loadProgress(subjectId);
    sanitizeProgressForSubject();
    saveProgress();

    try {
      localStorage.setItem(STORAGE_SUBJECT_KEY, subjectId);
    } catch (e) {}

    // Update header brand & title
    const entry = state.manifest.subjects.find((s) => s.id === subjectId);
    document.title = `${subjectData.title || (entry && entry.title) || 'Ôn tập Trắc nghiệm'}`;
    if (dom.brandSubtitle) {
      dom.brandSubtitle.textContent = (entry && entry.shortTitle) || subjectData.title || '';
    }
    if (dom.subjectSelect) {
      dom.subjectSelect.value = subjectId;
    }

    state.session = null;
    state.flashcard = {
      filter: 'all',
      deck: [],
      index: 0,
      flipped: false,
      shuffled: false,
    };

    renderHome();
  }

  function populateSubjectSelector() {
    if (!dom.subjectSelect || !state.manifest) return;
    const subjects = state.manifest.subjects || [];
    dom.subjectSelect.innerHTML = subjects
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.shortTitle || s.title)}</option>`)
      .join('');
    // Show selector even for 1 subject so multi-subject readiness is visible & clean
    if (dom.subjectSelectWrap) {
      dom.subjectSelectWrap.classList.remove('hidden');
    }
    dom.subjectSelect.disabled = subjects.length <= 1;
    dom.subjectSelect.title = subjects.length <= 1
      ? 'Hiện có 1 môn học — sẵn sàng mở rộng thêm môn mới'
      : 'Chuyển đổi môn học';
  }

  // --------------------------------------------------------------------------
  // Toast Notifications & Modals
  // --------------------------------------------------------------------------
  function showToast(message, variant = '') {
    if (!dom.toastContainer) return;
    const toast = document.createElement('div');
    toast.className = 'toast' + (variant ? ` is-${variant}` : '');
    const iconName = variant === 'success' ? 'check' : variant === 'error' ? 'alertCircle' : variant === 'warning' ? 'info' : 'info';
    toast.innerHTML = `${svgIcon(iconName, 17)}<span>${escapeHtml(message)}</span>`;
    dom.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('is-leaving');
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 240);
    }, 2800);
  }

  function openModal(type, contentHtml, large = false) {
    state.modalType = type;
    dom.modalDialog.className = 'modal-dialog' + (large ? ' modal-dialog-lg' : '');
    dom.modalDialog.innerHTML = contentHtml;
    dom.modalOverlay.classList.add('is-open');
    dom.modalOverlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    if (!state.modalType) return;
    state.modalType = null;
    dom.modalOverlay.classList.remove('is-open');
    dom.modalOverlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  function openResetConfirmModal() {
    const subjTitle = state.subjectData ? state.subjectData.title : '';
    const html = `
      <div class="modal-header">
        <h3 class="modal-title">Đặt lại tiến độ ôn tập?</h3>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Đóng">
          ${svgIcon('x', 18)}
        </button>
      </div>
      <div class="modal-body">
        <p style="margin-bottom: 12px; color: var(--ink-secondary); line-height: 1.6;">
          Toàn bộ lịch sử đã làm, danh sách <strong>${state.progress.wrongIds.length} câu sai</strong> và
          <strong>${state.progress.bookmarks.length} câu đã đánh dấu</strong> của môn
          <strong>${escapeHtml(subjTitle)}</strong> sẽ bị xóa khỏi trình duyệt này.
        </p>
        <p style="font-size: var(--text-sm); color: var(--ink-muted);">
          Hành động này không thể hoàn tác. Dữ liệu của các môn học khác (nếu có) sẽ không bị ảnh hưởng.
        </p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-action="close-modal">Hủy</button>
        <button type="button" class="btn btn-danger" data-action="confirm-reset">
          ${svgIcon('trash', 16)}
          <span>Xác nhận đặt lại</span>
        </button>
      </div>
    `;
    openModal('reset', html, false);
  }

  function performResetProgress() {
    const keepPrefs = { ...state.progress.prefs };
    state.progress = createEmptyProgress();
    state.progress.prefs = keepPrefs;
    saveProgress();
    closeModal();
    showToast('Đã đặt lại toàn bộ tiến độ của môn học hiện tại.', 'success');
    renderHome();
  }

  // --------------------------------------------------------------------------
  // Drawer (Mobile/Tablet Navigator)
  // --------------------------------------------------------------------------
  function setNavOpen(open) {
    state.navOpen = Boolean(open);
    const panel = document.getElementById('navigator-panel');
    if (panel) panel.classList.toggle('is-open', state.navOpen);
    if (dom.drawerBackdrop) dom.drawerBackdrop.classList.toggle('is-open', state.navOpen);
    if (state.navOpen) {
      document.body.style.overflow = 'hidden';
    } else if (!state.modalType) {
      document.body.style.overflow = '';
    }
  }

  function updateShellChrome() {
    const isQuiz = state.view === 'quiz';
    document.body.classList.toggle('is-quiz-view', isQuiz);
    if (dom.btnOpenNavHeader) {
      dom.btnOpenNavHeader.classList.toggle('hidden', !isQuiz);
    }
    if (!isQuiz) setNavOpen(false);
  }

  // --------------------------------------------------------------------------
  // Home View
  // --------------------------------------------------------------------------
  function computeOverallStats() {
    const questions = state.subjectData ? state.subjectData.questions : [];
    const total = questions.length;
    let answered = 0;
    let mastered = 0;
    questions.forEach((q) => {
      const h = state.progress.history[q.id];
      if (h) {
        answered++;
        if (h.isCorrect) mastered++;
      }
    });
    const pct = total ? Math.round((answered / total) * 100) : 0;
    return { total, answered, mastered, pct };
  }

  function computeTopicStats(topicId) {
    const qs = state.subjectData.questions.filter((q) => q.topic === topicId);
    let answered = 0;
    let correct = 0;
    qs.forEach((q) => {
      const h = state.progress.history[q.id];
      if (h) {
        answered++;
        if (h.isCorrect) correct++;
      }
    });
    return { total: qs.length, answered, correct };
  }

  function renderHome() {
    state.view = 'home';
    updateShellChrome();

    const data = state.subjectData;
    const overall = computeOverallStats();
    const wrongCount = state.progress.wrongIds.length;
    const bookmarkCount = state.progress.bookmarks.length;
    const tfCount = data.tfCount || data.questions.filter((q) => q.type === 'tf').length;
    const tfTotalStatements = data.questions
      .filter((q) => q.type === 'tf')
      .reduce((sum, q) => sum + Object.keys(q.statements || {}).length, 0);
    const mcqCount = data.mcqCount || data.questions.filter((q) => q.type === 'mcq').length;

    const topicsHtml = (data.topics || []).map((t) => {
      const st = computeTopicStats(t.id);
      const pct = st.total ? Math.round((st.correct / st.total) * 100) : 0;
      const isWide = t.id === 'tu-lieu-tf';
      return `
        <button type="button" class="topic-chip${isWide ? ' topic-chip-wide' : ''}" data-action="start-topic" data-topic="${escapeHtml(t.id)}">
          <div class="topic-chip-title">${escapeHtml(t.label)}</div>
          <div class="topic-chip-meta">
            <span>${st.total} câu</span>
            <span>Đúng ${st.correct}/${st.total}</span>
          </div>
          <div class="topic-chip-progress" aria-hidden="true">
            <span style="width: ${pct}%"></span>
          </div>
        </button>
      `;
    }).join('');

    const html = `
      <section class="view view-home" aria-label="Trang chủ ôn tập">
        <div class="home-hero">
          <div class="home-hero-copy">
            <h1>${escapeHtml(data.title)}</h1>
            <p>${escapeHtml((state.manifest.subjects.find((s) => s.id === state.currentSubjectId) || {}).description || 'Chọn tự do bất kỳ chủ đề hoặc chế độ ôn tập nào bạn muốn. Không giới hạn thời gian — học chậm, chắc và dễ nhớ.')}</p>
          </div>
          <div class="home-progress-strip">
            <div class="home-progress-meta">
              <span>Tiến độ đã luyện</span>
              <strong>${overall.answered}/${overall.total} câu (${overall.pct}%) • Vững ${overall.mastered}</strong>
            </div>
            <div class="progress-bar" role="progressbar" aria-valuenow="${overall.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Tiến độ đã luyện">
              <div class="progress-bar-fill" style="width: ${overall.pct}%"></div>
            </div>
          </div>
        </div>

        <div class="home-primary-grid">
          <div class="mode-card">
            <div class="mode-card-header">
              <h2 class="mode-card-title">Ôn theo chủ đề</h2>
              <p class="mode-card-desc">Chọn riêng từng mảng kiến thức hoặc phần Đúng/Sai tư liệu để luyện nhanh, không bắt buộc làm lần lượt.</p>
            </div>
            <div class="topic-list">
              ${topicsHtml}
            </div>
          </div>

          <div class="mode-card mode-card-featured">
            <div class="mode-card-header">
              <h2 class="mode-card-title">Ôn tập trung tất cả kiến thức</h2>
              <p class="mode-card-desc">Làm trọn bộ đề cương (${data.totalQuestions} câu gồm Phần I &amp; Phần II) hoặc luyện riêng ${mcqCount} câu trắc nghiệm 4 lựa chọn.</p>
            </div>

            <div class="mode-controls">
              <label class="switch-row">
                <span class="switch-label">
                  <span>Xáo trộn thứ tự câu hỏi</span>
                </span>
                <input type="checkbox" class="switch-input" id="pref-shuffle-questions"${state.progress.prefs.shuffleQuestions ? ' checked' : ''}>
                <span class="switch-track" aria-hidden="true"></span>
              </label>

              <label class="switch-row">
                <span class="switch-label">
                  <span>Xáo trộn vị trí đáp án A/B/C/D</span>
                </span>
                <input type="checkbox" class="switch-input" id="pref-shuffle-options"${state.progress.prefs.shuffleOptions ? ' checked' : ''}>
                <span class="switch-track" aria-hidden="true"></span>
              </label>
            </div>

            <div class="mode-cta-group">
              <button type="button" class="btn btn-primary btn-lg btn-block" data-action="start-all">
                <span>Làm toàn bộ ${data.totalQuestions} câu</span>
                ${svgIcon('arrowRight', 18)}
              </button>
              <button type="button" class="btn btn-secondary btn-block" data-action="start-mcq-only">
                <span>Chỉ luyện Phần I (${mcqCount} câu trắc nghiệm)</span>
              </button>
            </div>
          </div>
        </div>

        <div class="home-secondary-grid">
          <button type="button" class="option-card" data-action="start-tf-only">
            <div class="option-card-top">
              <span class="option-icon option-icon-accent" aria-hidden="true">${svgIcon('fileText', 20)}</span>
              <span class="badge badge-accent">${tfCount} câu / ${tfTotalStatements} ý</span>
            </div>
            <div class="option-card-title">Làm Phần II (Đúng/Sai)</div>
            <div class="option-card-desc">Đọc tư liệu lịch sử và chọn Đúng/Sai cho từng ý a, b, c, d. Chấm rõ số ý đúng / 4 ý.</div>
          </button>

          <button type="button" class="option-card${wrongCount === 0 ? ' is-empty' : ''}" data-action="start-wrong">
            <div class="option-card-top">
              <span class="option-icon option-icon-wrong" aria-hidden="true">${svgIcon('alertCircle', 20)}</span>
              <span class="badge ${wrongCount > 0 ? 'badge-wrong' : ''}">${wrongCount} câu</span>
            </div>
            <div class="option-card-title">Ôn tập câu sai</div>
            <div class="option-card-desc">${wrongCount > 0 ? 'Tự động gỡ khỏi danh sách ngay khi bạn làm đúng lại.' : 'Hiện chưa có câu sai nào. Rất tốt!'}</div>
          </button>

          <button type="button" class="option-card${bookmarkCount === 0 ? ' is-empty' : ''}" data-action="start-bookmarks">
            <div class="option-card-top">
              <span class="option-icon option-icon-brass" aria-hidden="true">${svgIcon('starFilled', 20)}</span>
              <span class="badge ${bookmarkCount > 0 ? 'badge-brass' : ''}">${bookmarkCount} câu</span>
            </div>
            <div class="option-card-title">Câu đã đánh dấu</div>
            <div class="option-card-desc">${bookmarkCount > 0 ? 'Xem và luyện lại các câu khó bạn đã gắn sao ⭐.' : 'Bấm biểu tượng ⭐ khi làm bài để lưu câu cần nhớ kỹ.'}</div>
          </button>

          <button type="button" class="option-card" data-action="open-flashcards">
            <div class="option-card-top">
              <span class="option-icon option-icon-correct" aria-hidden="true">${svgIcon('layers', 20)}</span>
              <span class="badge badge-correct">Học nhanh</span>
            </div>
            <div class="option-card-title">Flashcard ghi nhớ</div>
            <div class="option-card-desc">Lật thẻ xem nhanh đáp án đúng và toàn bộ giải thích ngắn để học thuộc trước giờ thi.</div>
          </button>
        </div>

        <div class="home-footer-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="open-search-modal">
            ${svgIcon('search', 16)}
            <span>Tìm kiếm từ khóa</span>
          </button>
          <button type="button" class="btn btn-danger-ghost btn-sm" data-action="open-reset-modal">
            ${svgIcon('trash', 16)}
            <span>Đặt lại tiến độ</span>
          </button>
        </div>
      </section>
    `;

    dom.main.innerHTML = html;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  // --------------------------------------------------------------------------
  // Quiz Session Builder & Logic
  // --------------------------------------------------------------------------
  function buildSession({ mode, label, questions, isWrongReview = false, respectShuffle = true }) {
    if (!questions.length) return false;

    const doShuffleQ = respectShuffle && state.progress.prefs.shuffleQuestions;
    const doShuffleOpt = respectShuffle && state.progress.prefs.shuffleOptions;

    const ordered = doShuffleQ ? shuffleArray(questions) : questions.slice();
    const optionMaps = {};
    ordered.forEach((q) => {
      if (q.type === 'mcq') {
        const origKeys = doShuffleOpt ? shuffleArray(MCQ_KEYS) : MCQ_KEYS.slice();
        optionMaps[q.id] = origKeys.map((origKey, idx) => ({
          displayKey: MCQ_KEYS[idx],
          origKey,
        }));
      }
    });

    state.session = {
      mode,
      label,
      isWrongReview,
      respectShuffle,
      questions: ordered,
      optionMaps,
      currentIndex: 0,
      responses: {}, // { [qid]: { selectedOrigKey?, tfChoices?: {a:bool,...}, confirmed: bool, isCorrect?: bool, correctCount?: number, totalCount?: number, showAllExp?: bool, showTakeaway?: bool } }
      startedAt: Date.now(),
    };

    state.view = 'quiz';
    updateShellChrome();
    renderQuiz();
    window.scrollTo({ top: 0, behavior: 'auto' });
    return true;
  }

  function startQuizByMode(mode, param) {
    const allQ = state.subjectData.questions;
    if (mode === 'all') {
      buildSession({
        mode: 'all',
        label: `Ôn tập trung (${allQ.length} câu)`,
        questions: allQ,
      });
    } else if (mode === 'mcq-only') {
      const qs = allQ.filter((q) => q.type === 'mcq');
      buildSession({
        mode: 'mcq-only',
        label: `Phần I — Trắc nghiệm (${qs.length} câu)`,
        questions: qs,
      });
    } else if (mode === 'tf-only') {
      const qs = allQ.filter((q) => q.type === 'tf');
      buildSession({
        mode: 'tf-only',
        label: `Phần II — Đúng/Sai tư liệu (${qs.length} câu)`,
        questions: qs,
      });
    } else if (mode === 'topic') {
      const qs = allQ.filter((q) => q.topic === param);
      if (!qs.length) {
        showToast('Chủ đề này chưa có câu hỏi.', 'warning');
        return;
      }
      buildSession({
        mode: `topic:${param}`,
        label: `Chủ đề: ${getTopicLabel(param)}`,
        questions: qs,
      });
    } else if (mode === 'wrong') {
      const qs = state.progress.wrongIds.map((id) => state.questionMap[id]).filter(Boolean);
      if (!qs.length) {
        showToast('Hiện bạn chưa có câu sai nào để ôn lại!', 'success');
        return;
      }
      buildSession({
        mode: 'wrong',
        label: `Ôn tập câu sai (${qs.length} câu)`,
        questions: qs,
        isWrongReview: true,
      });
    } else if (mode === 'bookmarks') {
      const qs = state.progress.bookmarks.map((id) => state.questionMap[id]).filter(Boolean);
      if (!qs.length) {
        showToast('Bạn chưa đánh dấu ⭐ câu hỏi nào.', 'warning');
        return;
      }
      buildSession({
        mode: 'bookmarks',
        label: `Câu đã đánh dấu (${qs.length} câu)`,
        questions: qs,
      });
    } else if (mode === 'single') {
      const q = state.questionMap[param];
      if (!q) return;
      buildSession({
        mode: 'all-from-search',
        label: `Ôn tập trung — Nhảy tới Câu ${q.number}`,
        questions: allQ,
        respectShuffle: false,
      });
      const targetIdx = state.session.questions.findIndex((item) => item.id === q.id);
      if (targetIdx >= 0) {
        state.session.currentIndex = targetIdx;
        renderQuiz();
      }
    }
  }

  function getOrCreateResponse(qid) {
    if (!state.session.responses[qid]) {
      state.session.responses[qid] = {
        selectedOrigKey: null,
        tfChoices: {},
        confirmed: false,
        isCorrect: false,
        correctCount: 0,
        totalCount: 0,
        showAllExp: false,
        showTakeaway: false,
      };
    }
    return state.session.responses[qid];
  }

  function getDisplayKeyForOrig(q, origKey) {
    const map = state.session && state.session.optionMaps[q.id];
    if (!map) return origKey;
    const found = map.find((m) => m.origKey === origKey);
    return found ? found.displayKey : origKey;
  }

  function confirmCurrentQuestion() {
    if (!state.session) return;
    const q = state.session.questions[state.session.currentIndex];
    const resp = getOrCreateResponse(q.id);
    if (resp.confirmed) return;

    if (q.type === 'mcq') {
      if (!resp.selectedOrigKey) {
        showToast('Hãy chọn một đáp án trước khi bấm Xác nhận.', 'warning');
        return;
      }
      const isCorrect = resp.selectedOrigKey === q.correctAnswer;
      resp.confirmed = true;
      resp.isCorrect = isCorrect;
      resp.correctCount = isCorrect ? 1 : 0;
      resp.totalCount = 1;

      state.progress.history[q.id] = {
        isCorrect,
        answeredAt: Date.now(),
      };

      if (!isCorrect) {
        if (!state.progress.wrongIds.includes(q.id)) {
          state.progress.wrongIds.push(q.id);
        }
      } else if (state.session.isWrongReview) {
        const idx = state.progress.wrongIds.indexOf(q.id);
        if (idx >= 0) {
          state.progress.wrongIds.splice(idx, 1);
          showToast('Tuyệt vời! Đã gỡ câu này khỏi danh sách câu sai.', 'success');
        }
      }
      saveProgress();
      renderQuiz();
    } else if (q.type === 'tf') {
      const chosenKeys = TF_KEYS.filter((k) => typeof resp.tfChoices[k] === 'boolean');
      if (chosenKeys.length === 0) {
        showToast('Hãy chọn Đúng hoặc Sai cho ít nhất 1 ý trước khi xác nhận.', 'warning');
        return;
      }

      let correctCount = 0;
      const totalCount = TF_KEYS.length;
      TF_KEYS.forEach((k) => {
        if (resp.tfChoices[k] === q.statements[k].answer) {
          correctCount++;
        }
      });

      const allRight = correctCount === totalCount;
      resp.confirmed = true;
      resp.isCorrect = allRight;
      resp.correctCount = correctCount;
      resp.totalCount = totalCount;

      state.progress.history[q.id] = {
        isCorrect: allRight,
        correctCount,
        totalCount,
        answeredAt: Date.now(),
      };

      if (!allRight) {
        // Save the ENTIRE TF question (4 statements + passage) if at least 1 statement is wrong
        if (!state.progress.wrongIds.includes(q.id)) {
          state.progress.wrongIds.push(q.id);
        }
        if (chosenKeys.length < totalCount) {
          showToast(`Đã xác nhận (${correctCount}/4 ý đúng). Các ý chưa chọn được tính là sai và lưu vào câu sai.`, 'warning');
        }
      } else if (state.session.isWrongReview) {
        const idx = state.progress.wrongIds.indexOf(q.id);
        if (idx >= 0) {
          state.progress.wrongIds.splice(idx, 1);
          showToast('Đúng trọn 4/4 ý! Đã gỡ câu tư liệu này khỏi danh sách câu sai.', 'success');
        }
      }
      saveProgress();
      renderQuiz();
    }
  }

  function renderQuiz() {
    if (!state.session) return renderHome();
    const sess = state.session;
    const total = sess.questions.length;
    const idx = sess.currentIndex;
    const q = sess.questions[idx];
    const resp = getOrCreateResponse(q.id);
    const exp = state.explanations[q.id] || {};
    const bookmarked = isBookmarked(q.id);

    const confirmedCount = sess.questions.filter((item) => sess.responses[item.id] && sess.responses[item.id].confirmed).length;
    const correctSessionCount = sess.questions.filter((item) => sess.responses[item.id] && sess.responses[item.id].confirmed && sess.responses[item.id].isCorrect).length;
    const wrongSessionCount = confirmedCount - correctSessionCount;
    const progressPct = total ? Math.round((confirmedCount / total) * 100) : 0;

    const indexText = q.number && q.number !== idx + 1
      ? `Câu ${idx + 1} / ${total} • Gốc: Câu ${q.number}`
      : `Câu ${idx + 1} / ${total}`;

    const partLabel = q.type === 'mcq' ? 'Phần I • MCQ' : 'Phần II • Đúng/Sai';

    const noteHtml = q.note
      ? `<div class="question-note">${svgIcon('info', 16)}<span>${escapeHtml(q.note)}</span></div>`
      : '';

    let bodyHtml = '';
    if (q.type === 'mcq') {
      bodyHtml = renderMcqBody(q, resp, exp);
    } else {
      bodyHtml = renderTfBody(q, resp, exp);
    }

    const isLast = idx === total - 1;
    let centerActionHtml = '';
    if (!resp.confirmed) {
      const canConfirm = q.type === 'mcq'
        ? Boolean(resp.selectedOrigKey)
        : TF_KEYS.some((k) => typeof resp.tfChoices[k] === 'boolean');
      centerActionHtml = `
        <button type="button" class="btn btn-primary btn-lg" data-action="confirm-answer"${canConfirm ? '' : ' disabled'}>
          ${svgIcon('check', 18)}
          <span>Xác nhận</span>
        </button>
      `;
    } else if (isLast) {
      centerActionHtml = `
        <button type="button" class="btn btn-primary btn-lg" data-action="open-summary">
          <span>Xem tổng kết</span>
          ${svgIcon('arrowRight', 18)}
        </button>
      `;
    } else {
      centerActionHtml = `
        <button type="button" class="btn btn-primary btn-lg" data-action="next-question">
          <span>Câu tiếp theo</span>
          ${svgIcon('arrowRight', 18)}
        </button>
      `;
    }

    const navCellsHtml = sess.questions.map((item, i) => {
      const r = sess.responses[item.id];
      const classes = ['nav-cell'];
      if (i === idx) classes.push('is-current');
      if (r && r.confirmed) {
        classes.push(r.isCorrect ? 'is-correct' : 'is-wrong');
      }
      if (isBookmarked(item.id)) classes.push('is-bookmarked');
      const titleParts = [`Câu ${i + 1}`];
      if (item.number && item.number !== i + 1) titleParts.push(`Đề gốc: Câu ${item.number}`);
      if (r && r.confirmed) titleParts.push(r.isCorrect ? 'Đúng' : 'Sai');
      if (isBookmarked(item.id)) titleParts.push('Đã đánh dấu');
      return `<button type="button" class="${classes.join(' ')}" data-action="jump-question" data-index="${i}" title="${escapeHtml(titleParts.join(' • '))}" aria-label="${escapeHtml(titleParts.join(', '))}">${i + 1}</button>`;
    }).join('');

    const html = `
      <section class="view view-quiz" aria-label="Màn hình làm bài">
        <div class="quiz-topbar">
          <div class="quiz-session-info">
            <span class="quiz-mode-label">${escapeHtml(sess.label)}</span>
            <span class="quiz-count-text">Đã xác nhận ${confirmedCount}/${total} câu • Đúng ${correctSessionCount}</span>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            <button type="button" class="btn btn-ghost btn-sm" data-action="go-home">
              ${svgIcon('home', 16)}
              <span class="btn-nav-label">Trang chủ</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="open-summary">
              <span>Tổng kết</span>
            </button>
          </div>
        </div>

        <div class="quiz-progress-wrap">
          <div class="progress-bar" role="progressbar" aria-valuenow="${progressPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Tiến độ phiên làm bài">
            <div class="progress-bar-fill" style="width: ${progressPct}%"></div>
          </div>
        </div>

        <div class="quiz-layout">
          <div class="quiz-main">
            <article class="question-card">
              <div class="question-meta">
                <div class="question-meta-left">
                  <span class="question-index">${escapeHtml(indexText)}</span>
                  <span class="topic-pill">${escapeHtml(getTopicLabel(q.topic))}</span>
                  <span class="question-part-pill">${escapeHtml(partLabel)}</span>
                </div>
                <button type="button" class="bookmark-btn${bookmarked ? ' is-bookmarked' : ''}" data-action="toggle-bookmark" data-qid="${escapeHtml(q.id)}" aria-label="${bookmarked ? 'Bỏ đánh dấu câu này' : 'Đánh dấu câu này'}" title="Đánh dấu câu khó (S / B)">
                  ${svgIcon(bookmarked ? 'starFilled' : 'star', 16)}
                  <span>${bookmarked ? 'Đã lưu' : 'Đánh dấu'}</span>
                </button>
              </div>

              <div class="question-stem">${escapeHtml(q.stem)}</div>
              ${noteHtml}
              ${bodyHtml}
            </article>

            <div class="quiz-actions">
              <button type="button" class="btn btn-secondary" data-action="prev-question"${idx === 0 ? ' disabled' : ''}>
                ${svgIcon('arrowLeft', 18)}
                <span class="btn-nav-label">Câu trước</span>
              </button>
              <div class="quiz-actions-center">
                ${centerActionHtml}
              </div>
              <button type="button" class="btn btn-secondary" data-action="next-question"${isLast ? ' disabled' : ''}>
                <span class="btn-nav-label">Câu sau</span>
                ${svgIcon('arrowRight', 18)}
              </button>
            </div>

            <div class="kbd-hint" aria-hidden="true">
              <span><kbd class="kbd">A</kbd>–<kbd class="kbd">D</kbd> / <kbd class="kbd">1</kbd>–<kbd class="kbd">4</kbd> chọn đáp án</span>
              <span><kbd class="kbd">Enter</kbd> xác nhận / tiếp</span>
              <span><kbd class="kbd">←</kbd> <kbd class="kbd">→</kbd> chuyển câu</span>
              <span><kbd class="kbd">S</kbd> đánh dấu ⭐</span>
            </div>
          </div>

          <aside id="navigator-panel" class="navigator-panel${state.navOpen ? ' is-open' : ''}" aria-label="Bảng chọn nhanh số câu">
            <div class="navigator-header">
              <h3 class="navigator-title">Lưới câu hỏi (${total})</h3>
              <button type="button" class="icon-btn navigator-close" data-action="close-nav" aria-label="Đóng bảng câu hỏi">
                ${svgIcon('x', 18)}
              </button>
            </div>

            <div class="navigator-stats">
              <span>Đã làm: <strong>${confirmedCount}</strong></span>
              <span style="color: var(--correct);">Đúng: <strong>${correctSessionCount}</strong></span>
              <span style="color: var(--wrong);">Sai: <strong>${wrongSessionCount}</strong></span>
            </div>

            <div class="navigator-grid">
              ${navCellsHtml}
            </div>

            <div class="navigator-legend">
              <span class="legend-item"><span class="legend-dot is-current"></span>Đang xem</span>
              <span class="legend-item"><span class="legend-dot is-correct"></span>Đúng</span>
              <span class="legend-item"><span class="legend-dot is-wrong"></span>Sai</span>
              <span class="legend-item"><span class="legend-dot is-bookmark"></span>Đánh dấu ⭐</span>
            </div>

            <button type="button" class="btn btn-soft btn-block btn-sm" style="margin-top: 14px;" data-action="open-summary">
              <span>Xem tổng kết phiên học</span>
            </button>
          </aside>
        </div>
      </section>
    `;

    dom.main.innerHTML = html;
  }

  function renderMcqBody(q, resp, exp) {
    const map = state.session.optionMaps[q.id] || MCQ_KEYS.map((k) => ({ displayKey: k, origKey: k }));
    const isShuffled = map.some((m) => m.displayKey !== m.origKey);

    const optionsHtml = map.map(({ displayKey, origKey }) => {
      const text = (q.options && q.options[origKey]) || '';
      const classes = ['option-item'];
      let statusIcon = '';

      if (!resp.confirmed) {
        if (resp.selectedOrigKey === origKey) classes.push('is-selected');
      } else {
        classes.push('is-locked');
        const isCorrectOpt = origKey === q.correctAnswer;
        const isChosenOpt = origKey === resp.selectedOrigKey;
        if (isCorrectOpt) {
          classes.push('is-correct');
          statusIcon = svgIcon('check', 18);
        } else if (isChosenOpt && !isCorrectOpt) {
          classes.push('is-wrong');
          statusIcon = svgIcon('x', 18);
        } else {
          classes.push('is-dimmed');
        }
      }

      return `
        <button type="button" class="${classes.join(' ')}" data-action="select-mcq" data-orig-key="${escapeHtml(origKey)}"${resp.confirmed ? ' disabled' : ''}>
          <span class="option-key">${escapeHtml(displayKey)}</span>
          <span class="option-text">${escapeHtml(text)}</span>
          <span class="option-status-icon" aria-hidden="true">${statusIcon}</span>
        </button>
      `;
    }).join('');

    let explanationHtml = '';
    if (resp.confirmed) {
      const optsExp = exp.options || {};
      const chosenOrig = resp.selectedOrigKey;
      const correctOrig = q.correctAnswer;
      const chosenDisp = getDisplayKeyForOrig(q, chosenOrig);
      const correctDisp = getDisplayKeyForOrig(q, correctOrig);
      const isRight = resp.isCorrect;

      const formatKeyBadge = (disp, orig) =>
        isShuffled && disp !== orig
          ? `Phương án ${escapeHtml(disp)} <span style="font-weight:400; color:var(--ink-muted);">(gốc ${escapeHtml(orig)})</span>`
          : `Phương án ${escapeHtml(disp)}`;

      // Default: ONLY show explanation of user's chosen option (+ correct option if wrong)
      let defaultItems = '';
      if (isRight) {
        defaultItems = `
          <div class="explanation-item">
            <div class="explanation-item-head" style="color: var(--correct);">
              ${svgIcon('check', 15)}
              <span>${formatKeyBadge(chosenDisp, chosenOrig)} — Chính xác</span>
            </div>
            <p>${escapeHtml(optsExp[chosenOrig] || 'Đáp án đúng theo đề cương.')}</p>
          </div>
        `;
      } else {
        defaultItems = `
          <div class="explanation-item">
            <div class="explanation-item-head" style="color: var(--wrong);">
              ${svgIcon('x', 15)}
              <span>Bạn chọn ${formatKeyBadge(chosenDisp, chosenOrig)} — Chưa đúng</span>
            </div>
            <p>${escapeHtml(optsExp[chosenOrig] || 'Phương án này chưa đúng.')}</p>
          </div>
          <div class="explanation-item">
            <div class="explanation-item-head" style="color: var(--correct);">
              ${svgIcon('check', 15)}
              <span>Đáp án đúng: ${formatKeyBadge(correctDisp, correctOrig)}</span>
            </div>
            <p>${escapeHtml(optsExp[correctOrig] || 'Đáp án đúng theo đề cương.')}</p>
          </div>
        `;
      }

      const allItems = map.map(({ displayKey, origKey }) => {
        const isCorrectOpt = origKey === correctOrig;
        const isChosenOpt = origKey === chosenOrig;
        const tag = isCorrectOpt
          ? `<span style="color: var(--correct);">Đáp án đúng</span>`
          : isChosenOpt
            ? `<span style="color: var(--wrong);">Bạn đã chọn</span>`
            : `<span style="color: var(--ink-muted);">Phương án sai</span>`;
        return `
          <div class="explanation-item">
            <div class="explanation-item-head">
              <span>${formatKeyBadge(displayKey, origKey)}</span>
              <span>•</span>
              ${tag}
            </div>
            <p>${escapeHtml(optsExp[origKey] || 'Chưa có giải thích cho phương án này.')}</p>
          </div>
        `;
      }).join('');

      const takeawayHtml = exp.takeaway
        ? `<div class="takeaway-box">${svgIcon('lightbulb', 16)}<div><strong>Mẹo nhớ:</strong> ${escapeHtml(exp.takeaway)}</div></div>`
        : '';

      explanationHtml = `
        <div class="explanation-box ${isRight ? 'is-correct' : 'is-wrong'}">
          <div class="explanation-header">
            <span class="explanation-verdict">
              ${svgIcon(isRight ? 'check' : 'x', 18)}
              <span>${isRight ? 'Chính xác!' : `Chưa chính xác — Đáp án đúng là ${correctDisp}`}</span>
            </span>
          </div>
          <div class="explanation-body">
            ${defaultItems}
            ${takeawayHtml}
          </div>

          <button type="button" class="explanation-expand-btn" data-action="toggle-all-exp" aria-expanded="${resp.showAllExp ? 'true' : 'false'}">
            <span>${resp.showAllExp ? 'Thu gọn giải thích tất cả đáp án' : 'Xem giải thích tất cả các đáp án'}</span>
            ${svgIcon('chevronDown', 18)}
          </button>
          <div class="accordion-panel${resp.showAllExp ? ' is-open' : ''}">
            <div class="accordion-inner">
              <div class="accordion-content">
                ${allItems}
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `<div class="options-list" role="group" aria-label="Các phương án trả lời">${optionsHtml}</div>${explanationHtml}`;
  }

  function renderTfBody(q, resp, exp) {
    const passageHtml = q.passage
      ? `
        <figure class="tf-passage">
          <div class="tf-passage-label">Tư liệu lịch sử</div>
          <blockquote class="tf-passage-text">${formatMultilineHtml(q.passage)}</blockquote>
          ${q.source ? `<figcaption class="tf-passage-source">${escapeHtml(q.source)}</figcaption>` : ''}
        </figure>
      `
      : '';

    let scoreBannerHtml = '';
    if (resp.confirmed) {
      const isPerfect = resp.correctCount === 4;
      scoreBannerHtml = `
        <div class="tf-score-banner ${isPerfect ? 'is-perfect' : 'is-partial'}">
          ${svgIcon(isPerfect ? 'check' : 'alertCircle', 20)}
          <span>Bạn trả lời đúng <strong>${resp.correctCount} / 4 ý</strong>${isPerfect ? ' — Tuyệt vời!' : ' — Câu này đã được lưu vào mục Ôn tập câu sai (đủ 4 ý & tư liệu).'}</span>
        </div>
      `;
    }

    const stmtsExp = exp.statements || {};
    const rowsHtml = TF_KEYS.map((key) => {
      const stmt = q.statements[key];
      const userVal = resp.tfChoices[key]; // true | false | undefined
      const rowClasses = ['tf-row'];

      let trueBtnCls = 'tf-btn';
      let falseBtnCls = 'tf-btn';
      let feedbackHtml = '';

      if (!resp.confirmed) {
        if (userVal === true) trueBtnCls += ' is-selected';
        if (userVal === false) falseBtnCls += ' is-selected';
      } else {
        const isStmtRight = userVal === stmt.answer;
        rowClasses.push(isStmtRight ? 'is-correct' : 'is-wrong');

        if (stmt.answer === true) {
          trueBtnCls += ' is-answer-correct';
          if (userVal === false) falseBtnCls += ' is-answer-wrong';
        } else {
          falseBtnCls += ' is-answer-correct';
          if (userVal === true) trueBtnCls += ' is-answer-wrong';
        }

        const userLabel = typeof userVal === 'boolean'
          ? (userVal ? 'Đúng' : 'Sai')
          : 'Chưa chọn';
        const ansLabel = stmt.answer ? 'Đúng' : 'Sai';

        feedbackHtml = `
          <div class="tf-row-feedback">
            <strong style="color: ${isStmtRight ? 'var(--correct)' : 'var(--wrong)'};">
              ${isStmtRight ? '✓ Đúng' : `✗ Sai (bạn chọn: ${userLabel} • đáp án: ${ansLabel})`}
            </strong>
            <span>${escapeHtml(stmtsExp[key] || '')}</span>
          </div>
        `;
      }

      return `
        <div class="${rowClasses.join(' ')}">
          <div class="tf-row-main">
            <div class="tf-row-content">
              <span class="tf-key">${escapeHtml(key)})</span>
              <span class="tf-text">${escapeHtml(stmt.text)}</span>
            </div>
            <div class="tf-toggle-group" role="group" aria-label="Mệnh đề ${escapeHtml(key)}">
              <button type="button" class="${trueBtnCls}" data-action="select-tf" data-stmt="${escapeHtml(key)}" data-value="true"${resp.confirmed ? ' disabled' : ''}>Đúng</button>
              <button type="button" class="${falseBtnCls}" data-action="select-tf" data-stmt="${escapeHtml(key)}" data-value="false"${resp.confirmed ? ' disabled' : ''}>Sai</button>
            </div>
          </div>
          ${feedbackHtml}
        </div>
      `;
    }).join('');

    let takeawayPanelHtml = '';
    if (resp.confirmed && exp.takeaway) {
      takeawayPanelHtml = `
        <div class="explanation-box ${resp.correctCount === 4 ? 'is-correct' : 'is-wrong'}">
          <button type="button" class="explanation-expand-btn" data-action="toggle-tf-takeaway" aria-expanded="${resp.showTakeaway ? 'true' : 'false'}">
            <span>${resp.showTakeaway ? 'Ẩn mẹo đọc hiểu tư liệu' : 'Xem mẹo nhớ & manh mối tư liệu'}</span>
            ${svgIcon('chevronDown', 18)}
          </button>
          <div class="accordion-panel${resp.showTakeaway ? ' is-open' : ''}">
            <div class="accordion-inner">
              <div class="accordion-content">
                <div class="takeaway-box">${svgIcon('lightbulb', 16)}<div><strong>Mẹo nhớ:</strong> ${escapeHtml(exp.takeaway)}</div></div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `${passageHtml}${scoreBannerHtml}<div class="tf-statements">${rowsHtml}</div>${takeawayPanelHtml}`;
  }

  // --------------------------------------------------------------------------
  // Summary View
  // --------------------------------------------------------------------------
  function renderSummary() {
    if (!state.session) return renderHome();
    state.view = 'summary';
    updateShellChrome();

    const sess = state.session;
    const mcqs = sess.questions.filter((q) => q.type === 'mcq');
    const tfs = sess.questions.filter((q) => q.type === 'tf');

    let mcqRight = 0;
    let mcqWrong = 0;
    let mcqUnanswered = 0;
    mcqs.forEach((q) => {
      const r = sess.responses[q.id];
      if (!r || !r.confirmed) mcqUnanswered++;
      else if (r.isCorrect) mcqRight++;
      else mcqWrong++;
    });

    let tfPerfect = 0;
    let tfWrong = 0;
    let tfUnanswered = 0;
    let tfStmtRight = 0;
    let tfStmtTotal = 0;
    tfs.forEach((q) => {
      tfStmtTotal += TF_KEYS.length;
      const r = sess.responses[q.id];
      if (!r || !r.confirmed) {
        tfUnanswered++;
      } else {
        tfStmtRight += r.correctCount || 0;
        if (r.isCorrect) tfPerfect++;
        else tfWrong++;
      }
    });

    const mcqPct = mcqs.length ? Math.round((mcqRight / mcqs.length) * 100) : 0;
    const tfPct = tfStmtTotal ? Math.round((tfStmtRight / tfStmtTotal) * 100) : 0;

    const wrongInSession = sess.questions.filter((q) => {
      const r = sess.responses[q.id];
      return r && r.confirmed && !r.isCorrect;
    });

    const savedWrongCount = state.progress.wrongIds.length;

    const cardsHtml = [];
    if (mcqs.length) {
      cardsHtml.push(`
        <div class="summary-card">
          <h3 class="summary-card-title">Phần I — Trắc nghiệm (${mcqs.length} câu)</h3>
          <div class="summary-stats">
            <div class="stat-tile">
              <div class="stat-value is-correct">${mcqRight}</div>
              <div class="stat-label">Đúng</div>
            </div>
            <div class="stat-tile">
              <div class="stat-value is-wrong">${mcqWrong}</div>
              <div class="stat-label">Sai</div>
            </div>
            <div class="stat-tile">
              <div class="stat-value">${mcqUnanswered}</div>
              <div class="stat-label">Chưa làm</div>
            </div>
          </div>
          <div class="progress-bar" aria-label="Tỉ lệ đúng Phần I">
            <div class="progress-bar-fill" style="width: ${mcqPct}%"></div>
          </div>
          <p class="summary-note">Tỉ lệ làm đúng Phần I: <strong>${mcqPct}%</strong></p>
        </div>
      `);
    }

    if (tfs.length) {
      cardsHtml.push(`
        <div class="summary-card">
          <h3 class="summary-card-title">Phần II — Đúng/Sai (${tfs.length} câu)</h3>
          <div class="summary-stats">
            <div class="stat-tile">
              <div class="stat-value is-correct">${tfStmtRight}/${tfStmtTotal}</div>
              <div class="stat-label">Số ý đúng</div>
            </div>
            <div class="stat-tile">
              <div class="stat-value is-correct">${tfPerfect}</div>
              <div class="stat-label">Đúng 4/4 ý</div>
            </div>
            <div class="stat-tile">
              <div class="stat-value is-wrong">${tfWrong}</div>
              <div class="stat-label">Có ý sai</div>
            </div>
          </div>
          <div class="progress-bar" aria-label="Tỉ lệ ý đúng Phần II">
            <div class="progress-bar-fill" style="width: ${tfPct}%"></div>
          </div>
          <p class="summary-note">Chưa làm: <strong>${tfUnanswered}</strong> câu • Sai ≥1/4 ý được lưu trọn câu (4 ý + tư liệu) vào mục Ôn tập câu sai.</p>
        </div>
      `);
    }

    const wrongListHtml = wrongInSession.length
      ? `
        <div class="summary-card" style="margin-top: 20px;">
          <h3 class="summary-card-title">Câu làm sai trong phiên này (${wrongInSession.length})</h3>
          <div class="summary-wrong-list">
            ${wrongInSession.map((q) => {
              const r = sess.responses[q.id];
              const badge = q.type === 'tf'
                ? `<span class="badge badge-wrong">${r.correctCount}/4 ý</span>`
                : `<span class="badge badge-wrong">Sai</span>`;
              const sessIdx = sess.questions.findIndex((item) => item.id === q.id);
              return `
                <button type="button" class="summary-wrong-item" data-action="summary-jump" data-index="${sessIdx}">
                  <span class="badge">Câu ${q.number}</span>
                  <span class="summary-wrong-text">${escapeHtml(q.stem)}${q.type === 'tf' && q.passage ? ' — ' + escapeHtml(q.passage.slice(0, 70)) + '…' : ''}</span>
                  ${badge}
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `
      : '';

    const html = `
      <section class="view view-narrow" aria-label="Tổng kết phiên ôn tập">
        <div class="summary-header">
          <h2>Tổng kết phiên ôn tập</h2>
          <p>${escapeHtml(sess.label)} • Bạn có thể quay lại xem từng câu hoặc ôn ngay các câu sai.</p>
        </div>

        <div class="summary-grid">
          ${cardsHtml.join('')}
        </div>

        <div class="summary-actions">
          ${savedWrongCount > 0 ? `
            <button type="button" class="btn btn-primary btn-lg" data-action="start-wrong">
              ${svgIcon('alertCircle', 18)}
              <span>Ôn lại câu sai (${savedWrongCount})</span>
            </button>
          ` : ''}
          <button type="button" class="btn btn-secondary" data-action="resume-quiz">
            ${svgIcon('arrowLeft', 18)}
            <span>Quay lại bài làm</span>
          </button>
          <button type="button" class="btn btn-secondary" data-action="retry-session">
            ${svgIcon('rotateCcw', 18)}
            <span>Làm lại phiên này</span>
          </button>
          <button type="button" class="btn btn-ghost" data-action="go-home">
            ${svgIcon('home', 18)}
            <span>Về trang chủ</span>
          </button>
        </div>

        ${wrongListHtml}
      </section>
    `;

    dom.main.innerHTML = html;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  // --------------------------------------------------------------------------
  // Flashcard View (Học nhanh)
  // --------------------------------------------------------------------------
  function getFlashcardDeck(filter) {
    const allQ = state.subjectData.questions;
    let deck = [];
    if (filter === 'all') deck = allQ.slice();
    else if (filter === 'wrong') deck = state.progress.wrongIds.map((id) => state.questionMap[id]).filter(Boolean);
    else if (filter === 'bookmarks') deck = state.progress.bookmarks.map((id) => state.questionMap[id]).filter(Boolean);
    else deck = allQ.filter((q) => q.topic === filter);

    return state.flashcard.shuffled ? shuffleArray(deck) : deck;
  }

  function openFlashcards(filter = 'all') {
    state.flashcard.filter = filter;
    state.flashcard.index = 0;
    state.flashcard.flipped = false;
    state.flashcard.deck = getFlashcardDeck(filter);
    state.view = 'flashcard';
    updateShellChrome();
    renderFlashcards();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function renderFlashcards() {
    const fc = state.flashcard;
    const wrongCount = state.progress.wrongIds.length;
    const bmCount = state.progress.bookmarks.length;

    const filterPills = [
      { id: 'all', label: `Tất cả (${state.subjectData.questions.length})` },
      ...(state.subjectData.topics || []).map((t) => ({
        id: t.id,
        label: t.label,
      })),
      { id: 'wrong', label: `Câu sai (${wrongCount})` },
      { id: 'bookmarks', label: `Đánh dấu (${bmCount})` },
    ];

    const pillsHtml = filterPills.map((p) => `
      <button type="button" class="filter-pill${fc.filter === p.id ? ' is-active' : ''}" data-action="fc-filter" data-filter="${escapeHtml(p.id)}">
        ${escapeHtml(p.label)}
      </button>
    `).join('');

    let stageHtml = '';
    if (!fc.deck.length) {
      stageHtml = `
        <div class="empty-state">
          <div class="empty-state-icon">${svgIcon('layers', 24)}</div>
          <h3>Không có thẻ nào trong mục này</h3>
          <p>Hãy chọn bộ lọc khác hoặc quay lại làm bài để bổ sung câu sai / đánh dấu.</p>
          <button type="button" class="btn btn-primary" data-action="fc-filter" data-filter="all">Xem tất cả thẻ</button>
        </div>
      `;
    } else {
      const q = fc.deck[fc.index];
      const exp = state.explanations[q.id] || {};
      const bookmarked = isBookmarked(q.id);

      let promptHtml = escapeHtml(q.stem);
      if (q.type === 'tf' && q.passage) {
        const snippet = q.passage.length > 260 ? q.passage.slice(0, 260).trim() + '…' : q.passage;
        promptHtml += `<span style="display:block; margin-top:12px; font-size: var(--text-sm); font-weight:400; color:var(--ink-secondary); font-style:italic; line-height:1.65;">${escapeHtml(snippet)}</span>`;
      }

      let backContent = '';
      if (q.type === 'mcq') {
        const ansText = q.options[q.correctAnswer] || '';
        const optsExp = exp.options || {};
        backContent = `
          <div class="flashcard-answer">Đáp án ${escapeHtml(q.correctAnswer)}: ${escapeHtml(ansText)}</div>
          <div class="flashcard-explanation">
            ${MCQ_KEYS.map((k) => {
              const isC = k === q.correctAnswer;
              return `<div style="margin-bottom:8px;">
                <strong style="color:${isC ? 'var(--correct)' : 'var(--ink-primary)'};">${k}${isC ? ' (Đúng)' : ''}:</strong>
                ${escapeHtml(optsExp[k] || q.options[k] || '')}
              </div>`;
            }).join('')}
            ${exp.takeaway ? `<div class="takeaway-box" style="margin-top:10px;">${svgIcon('lightbulb', 16)}<div><strong>Mẹo nhớ:</strong> ${escapeHtml(exp.takeaway)}</div></div>` : ''}
          </div>
        `;
      } else {
        const stmtsExp = exp.statements || {};
        backContent = `
          <div class="flashcard-answer">Đáp án Phần II (Đúng/Sai)</div>
          <div class="flashcard-explanation">
            ${TF_KEYS.map((k) => {
              const st = q.statements[k];
              return `<div style="margin-bottom:10px;">
                <strong style="color:${st.answer ? 'var(--correct)' : 'var(--wrong)'};">${k}) ${st.answer ? 'ĐÚNG' : 'SAI'}:</strong>
                <span style="color:var(--ink-primary);">${escapeHtml(st.text)}</span>
                ${stmtsExp[k] ? `<div style="font-size:var(--text-xs); color:var(--ink-secondary); margin-top:2px;">→ ${escapeHtml(stmtsExp[k])}</div>` : ''}
              </div>`;
            }).join('')}
            ${exp.takeaway ? `<div class="takeaway-box" style="margin-top:10px;">${svgIcon('lightbulb', 16)}<div><strong>Mẹo nhớ:</strong> ${escapeHtml(exp.takeaway)}</div></div>` : ''}
          </div>
        `;
      }

      stageHtml = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:12px; flex-wrap:wrap;">
          <span class="quiz-count-text">Thẻ <strong>${fc.index + 1} / ${fc.deck.length}</strong> • Gốc: Câu ${q.number}</span>
          <div style="display:flex; gap:8px;">
            <button type="button" class="bookmark-btn${bookmarked ? ' is-bookmarked' : ''}" data-action="toggle-bookmark" data-qid="${escapeHtml(q.id)}">
              ${svgIcon(bookmarked ? 'starFilled' : 'star', 16)}
              <span>${bookmarked ? 'Đã lưu' : 'Đánh dấu'}</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm${fc.shuffled ? ' btn-soft' : ''}" data-action="fc-shuffle">
              ${svgIcon('shuffle', 15)}
              <span>${fc.shuffled ? 'Đang xáo trộn' : 'Xáo trộn'}</span>
            </button>
          </div>
        </div>

        <div class="flashcard-stage">
          <div class="flashcard${fc.flipped ? ' is-flipped' : ''}" data-action="fc-flip" role="button" tabindex="0" aria-label="Nhấn để lật thẻ flashcard">
            <div class="flashcard-face flashcard-front">
              <div class="flashcard-label">Câu ${q.number} • ${escapeHtml(getTopicLabel(q.topic))}</div>
              <div class="flashcard-prompt">${promptHtml}</div>
              <div class="flashcard-hint">Bấm vào thẻ (hoặc phím Enter / Space) để xem đáp án &amp; giải thích</div>
            </div>
            <div class="flashcard-face flashcard-back">
              <div class="flashcard-label">Đáp án &amp; Giải thích • Câu ${q.number}</div>
              ${backContent}
              <div class="flashcard-hint">Bấm lần nữa để lật lại câu hỏi</div>
            </div>
          </div>
        </div>

        <div class="flashcard-nav">
          <button type="button" class="btn btn-secondary" data-action="fc-prev"${fc.index === 0 ? ' disabled' : ''}>
            ${svgIcon('arrowLeft', 18)}
            <span>Thẻ trước</span>
          </button>
          <button type="button" class="btn btn-primary" data-action="fc-flip">
            <span>${fc.flipped ? 'Ẩn đáp án' : 'Hiện đáp án'}</span>
          </button>
          <button type="button" class="btn btn-secondary" data-action="fc-next"${fc.index === fc.deck.length - 1 ? ' disabled' : ''}>
            <span>Thẻ sau</span>
            ${svgIcon('arrowRight', 18)}
          </button>
        </div>
      `;
    }

    const html = `
      <section class="view view-narrow" aria-label="Học nhanh Flashcard">
        <div class="summary-header" style="margin-bottom: 18px;">
          <h2>Học nhanh (Flashcard)</h2>
          <p>Lật thẻ để ghi nhớ nhanh đáp án đúng và giải thích ngắn gọn cho từng câu.</p>
        </div>

        <div class="flashcard-controls-bar">
          <div class="filter-pills" role="tablist" aria-label="Lọc thẻ flashcard">
            ${pillsHtml}
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="go-home">
            ${svgIcon('home', 16)}
            <span>Trang chủ</span>
          </button>
        </div>

        ${stageHtml}
      </section>
    `;

    dom.main.innerHTML = html;
  }

  // --------------------------------------------------------------------------
  // Search Modal (Vietnamese accent-insensitive)
  // --------------------------------------------------------------------------
  function searchQuestions(rawQuery) {
    const query = String(rawQuery || '').trim();
    const allQ = state.subjectData ? state.subjectData.questions : [];
    if (!query) return [];

    const normQ = normalizeVi(query);
    const numMatch = normQ.match(/^(?:cau\s*)?(\d+)$/);
    const exactNum = numMatch ? Number(numMatch[1]) : null;

    const results = [];
    for (const q of allQ) {
      let score = 0;
      let snippetSource = '';

      if (exactNum !== null && q.number === exactNum) {
        score += 100;
        snippetSource = q.stem;
      }

      if (normalizeVi(q.stem).includes(normQ)) {
        score += 40;
        snippetSource = snippetSource || q.stem;
      }

      if (q.passage && normalizeVi(q.passage).includes(normQ)) {
        score += 30;
        snippetSource = snippetSource || getPassageSnippet(q.passage, query, 150);
      }

      if (q.source && normalizeVi(q.source).includes(normQ)) {
        score += 15;
        snippetSource = snippetSource || q.source;
      }

      if (q.type === 'mcq' && q.options) {
        for (const k of MCQ_KEYS) {
          if (normalizeVi(q.options[k]).includes(normQ)) {
            score += 20;
            snippetSource = snippetSource || `${k}. ${q.options[k]}`;
          }
        }
      } else if (q.type === 'tf' && q.statements) {
        for (const k of TF_KEYS) {
          if (q.statements[k] && normalizeVi(q.statements[k].text).includes(normQ)) {
            score += 20;
            snippetSource = snippetSource || `${k}) ${q.statements[k].text}`;
          }
        }
      }

      const exp = state.explanations[q.id];
      if (exp) {
        if (exp.takeaway && normalizeVi(exp.takeaway).includes(normQ)) {
          score += 10;
          snippetSource = snippetSource || exp.takeaway;
        }
      }

      if (score > 0) {
        results.push({ q, score, snippet: snippetSource || (q.passage ? getPassageSnippet(q.passage, query, 140) : '') });
      }
    }

    results.sort((a, b) => b.score - a.score || a.q.number - b.q.number);
    return results;
  }

  function renderSearchResultsList(query) {
    const results = searchQuestions(query);
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      return `
        <div class="search-results-count">Nhập từ khóa (không cần gõ dấu) hoặc số câu (ví dụ: <strong>Điện Biên Phủ</strong>, <strong>Tân Trào</strong>, <strong>câu 30</strong>).</div>
      `;
    }
    if (!results.length) {
      return `
        <div class="search-results-count">Không tìm thấy câu hỏi nào khớp với “<strong>${escapeHtml(trimmed)}</strong>”.</div>
      `;
    }
    return `
      <div class="search-results-count">Tìm thấy <strong>${results.length}</strong> câu hỏi khớp với “<strong>${escapeHtml(trimmed)}</strong>”.</div>
      <div class="search-results-list">
        ${results.map(({ q, snippet }) => `
          <button type="button" class="search-result-item" data-action="search-jump" data-qid="${escapeHtml(q.id)}">
            <div class="search-result-meta">
              <span class="badge">Câu ${q.number}</span>
              <span class="topic-pill">${escapeHtml(getTopicLabel(q.topic))}</span>
              ${q.type === 'tf' ? '<span class="badge badge-brass">Đúng/Sai</span>' : ''}
            </div>
            <div class="search-result-stem">${highlightMatch(q.stem, trimmed)}</div>
            ${snippet && snippet !== q.stem ? `<div class="search-result-snippet">${highlightMatch(snippet, trimmed)}</div>` : ''}
          </button>
        `).join('')}
      </div>
    `;
  }

  function openSearchModal(initialQuery = '') {
    state.searchQuery = initialQuery;
    const html = `
      <div class="modal-header">
        <h3 class="modal-title">Tìm kiếm câu hỏi &amp; tư liệu</h3>
        <button type="button" class="icon-btn" data-action="close-modal" aria-label="Đóng">
          ${svgIcon('x', 18)}
        </button>
      </div>
      <div class="modal-body">
        <div class="search-box-large">
          <span class="search-box-icon" aria-hidden="true">${svgIcon('search', 18)}</span>
          <input type="search" id="modal-search-input" placeholder="Tìm theo từ khóa, sự kiện, năm, tư liệu..." value="${escapeHtml(initialQuery)}" autocomplete="off">
          <button type="button" class="search-clear-btn${initialQuery ? '' : ' hidden'}" id="modal-search-clear" data-action="clear-search" aria-label="Xóa từ khóa">
            ${svgIcon('x', 16)}
          </button>
        </div>
        <div id="search-results-container">
          ${renderSearchResultsList(initialQuery)}
        </div>
      </div>
    `;
    openModal('search', html, true);
    const input = document.getElementById('modal-search-input');
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  // --------------------------------------------------------------------------
  // Bookmark Toggle
  // --------------------------------------------------------------------------
  function toggleBookmark(qid) {
    if (!qid || !state.questionMap[qid]) return;
    const idx = state.progress.bookmarks.indexOf(qid);
    if (idx >= 0) {
      state.progress.bookmarks.splice(idx, 1);
      showToast('Đã gỡ đánh dấu khỏi câu hỏi.');
    } else {
      state.progress.bookmarks.push(qid);
      showToast('Đã đánh dấu ⭐ câu hỏi này.', 'success');
    }
    saveProgress();
    if (state.view === 'quiz') renderQuiz();
    else if (state.view === 'flashcard') renderFlashcards();
    else if (state.view === 'home') renderHome();
  }

  // --------------------------------------------------------------------------
  // Event Handling (Delegated)
  // --------------------------------------------------------------------------
  function handleClick(e) {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.getAttribute('data-action');
    switch (action) {
      case 'go-home':
        renderHome();
        break;
      case 'start-all':
        startQuizByMode('all');
        break;
      case 'start-mcq-only':
        startQuizByMode('mcq-only');
        break;
      case 'start-tf-only':
        startQuizByMode('tf-only');
        break;
      case 'start-topic':
        startQuizByMode('topic', actionEl.getAttribute('data-topic'));
        break;
      case 'start-wrong':
        startQuizByMode('wrong');
        break;
      case 'start-bookmarks':
        startQuizByMode('bookmarks');
        break;
      case 'open-flashcards':
        openFlashcards('all');
        break;
      case 'open-search-modal':
        openSearchModal(dom.headerSearchInput ? dom.headerSearchInput.value : '');
        break;
      case 'open-reset-modal':
        openResetConfirmModal();
        break;
      case 'close-modal':
        closeModal();
        break;
      case 'confirm-reset':
        performResetProgress();
        break;
      case 'clear-search': {
        const input = document.getElementById('modal-search-input');
        if (input) {
          input.value = '';
          input.focus();
        }
        state.searchQuery = '';
        if (dom.headerSearchInput) dom.headerSearchInput.value = '';
        const clearBtn = document.getElementById('modal-search-clear');
        if (clearBtn) clearBtn.classList.add('hidden');
        const box = document.getElementById('search-results-container');
        if (box) box.innerHTML = renderSearchResultsList('');
        break;
      }
      case 'search-jump': {
        const qid = actionEl.getAttribute('data-qid');
        closeModal();
        startQuizByMode('single', qid);
        break;
      }
      case 'select-mcq': {
        if (!state.session) break;
        const q = state.session.questions[state.session.currentIndex];
        const resp = getOrCreateResponse(q.id);
        if (resp.confirmed) break;
        resp.selectedOrigKey = actionEl.getAttribute('data-orig-key');
        renderQuiz();
        break;
      }
      case 'select-tf': {
        if (!state.session) break;
        const q = state.session.questions[state.session.currentIndex];
        const resp = getOrCreateResponse(q.id);
        if (resp.confirmed) break;
        const stmt = actionEl.getAttribute('data-stmt');
        const val = actionEl.getAttribute('data-value') === 'true';
        resp.tfChoices[stmt] = val;
        renderQuiz();
        break;
      }
      case 'confirm-answer':
        confirmCurrentQuestion();
        break;
      case 'toggle-all-exp': {
        if (!state.session) break;
        const q = state.session.questions[state.session.currentIndex];
        const resp = getOrCreateResponse(q.id);
        resp.showAllExp = !resp.showAllExp;
        const panel = actionEl.nextElementSibling;
        if (panel && panel.classList.contains('accordion-panel')) {
          actionEl.setAttribute('aria-expanded', resp.showAllExp ? 'true' : 'false');
          const labelSpan = actionEl.querySelector('span');
          if (labelSpan) {
            labelSpan.textContent = resp.showAllExp
              ? 'Thu gọn giải thích tất cả đáp án'
              : 'Xem giải thích tất cả các đáp án';
          }
          panel.classList.toggle('is-open', resp.showAllExp);
        } else {
          renderQuiz();
        }
        break;
      }
      case 'toggle-tf-takeaway': {
        if (!state.session) break;
        const q = state.session.questions[state.session.currentIndex];
        const resp = getOrCreateResponse(q.id);
        resp.showTakeaway = !resp.showTakeaway;
        const panel = actionEl.nextElementSibling;
        if (panel && panel.classList.contains('accordion-panel')) {
          actionEl.setAttribute('aria-expanded', resp.showTakeaway ? 'true' : 'false');
          const labelSpan = actionEl.querySelector('span');
          if (labelSpan) {
            labelSpan.textContent = resp.showTakeaway
              ? 'Ẩn mẹo đọc hiểu tư liệu'
              : 'Xem mẹo nhớ & manh mối tư liệu';
          }
          panel.classList.toggle('is-open', resp.showTakeaway);
        } else {
          renderQuiz();
        }
        break;
      }
      case 'prev-question':
        if (state.session && state.session.currentIndex > 0) {
          state.session.currentIndex--;
          renderQuiz();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        break;
      case 'next-question':
        if (state.session && state.session.currentIndex < state.session.questions.length - 1) {
          state.session.currentIndex++;
          renderQuiz();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        break;
      case 'jump-question': {
        const i = Number(actionEl.getAttribute('data-index'));
        if (state.session && i >= 0 && i < state.session.questions.length) {
          state.session.currentIndex = i;
          setNavOpen(false);
          renderQuiz();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        break;
      }
      case 'open-nav':
        setNavOpen(true);
        break;
      case 'close-nav':
        setNavOpen(false);
        break;
      case 'open-summary':
        setNavOpen(false);
        renderSummary();
        break;
      case 'resume-quiz':
        state.view = 'quiz';
        updateShellChrome();
        renderQuiz();
        break;
      case 'retry-session':
        if (state.session) {
          buildSession({
            mode: state.session.mode,
            label: state.session.label,
            questions: state.session.questions,
            isWrongReview: state.session.isWrongReview,
            respectShuffle: state.session.respectShuffle,
          });
        }
        break;
      case 'summary-jump': {
        const i = Number(actionEl.getAttribute('data-index'));
        if (state.session && i >= 0 && i < state.session.questions.length) {
          state.session.currentIndex = i;
          state.view = 'quiz';
          updateShellChrome();
          renderQuiz();
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
        break;
      }
      case 'toggle-bookmark':
        toggleBookmark(actionEl.getAttribute('data-qid'));
        break;
      case 'fc-filter': {
        const f = actionEl.getAttribute('data-filter');
        state.flashcard.filter = f;
        state.flashcard.index = 0;
        state.flashcard.flipped = false;
        state.flashcard.deck = getFlashcardDeck(f);
        renderFlashcards();
        break;
      }
      case 'fc-shuffle':
        state.flashcard.shuffled = !state.flashcard.shuffled;
        state.flashcard.index = 0;
        state.flashcard.flipped = false;
        state.flashcard.deck = getFlashcardDeck(state.flashcard.filter);
        renderFlashcards();
        break;
      case 'fc-flip':
        if (state.flashcard.deck.length) {
          state.flashcard.flipped = !state.flashcard.flipped;
          const card = document.querySelector('.flashcard');
          if (card) {
            card.classList.toggle('is-flipped', state.flashcard.flipped);
            // Keep button label synced
            const flipBtn = document.querySelector('.flashcard-nav [data-action="fc-flip"] span');
            if (flipBtn) flipBtn.textContent = state.flashcard.flipped ? 'Ẩn đáp án' : 'Hiện đáp án';
          } else {
            renderFlashcards();
          }
        }
        break;
      case 'fc-prev':
        if (state.flashcard.index > 0) {
          state.flashcard.index--;
          state.flashcard.flipped = false;
          renderFlashcards();
        }
        break;
      case 'fc-next':
        if (state.flashcard.index < state.flashcard.deck.length - 1) {
          state.flashcard.index++;
          state.flashcard.flipped = false;
          renderFlashcards();
        }
        break;
    }
  }

  function handleChange(e) {
    const t = e.target;
    if (t.id === 'pref-shuffle-questions') {
      state.progress.prefs.shuffleQuestions = t.checked;
      saveProgress();
      showToast(t.checked ? 'Đã bật xáo trộn thứ tự câu hỏi.' : 'Đã tắt xáo trộn thứ tự câu hỏi.');
    } else if (t.id === 'pref-shuffle-options') {
      state.progress.prefs.shuffleOptions = t.checked;
      saveProgress();
      showToast(t.checked ? 'Đã bật xáo trộn vị trí đáp án A/B/C/D.' : 'Đã tắt xáo trộn vị trí đáp án.');
    } else if (t.id === 'subject-select') {
      const nextId = t.value;
      if (nextId && nextId !== state.currentSubjectId) {
        activateSubject(nextId).catch((err) => {
          showToast(err.message || 'Không thể chuyển môn học.', 'error');
        });
      }
    }
  }

  function handleInput(e) {
    if (e.target.id === 'modal-search-input') {
      const val = e.target.value;
      state.searchQuery = val;
      if (dom.headerSearchInput) dom.headerSearchInput.value = val;
      const clearBtn = document.getElementById('modal-search-clear');
      if (clearBtn) clearBtn.classList.toggle('hidden', !val);
      const box = document.getElementById('search-results-container');
      if (box) box.innerHTML = renderSearchResultsList(val);
    }
  }

  function isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function handleKeydown(e) {
    if (e.key === 'Escape') {
      if (state.modalType) {
        closeModal();
        e.preventDefault();
        return;
      }
      if (state.navOpen) {
        setNavOpen(false);
        e.preventDefault();
        return;
      }
      return;
    }

    // Do not intercept shortcuts while typing in an input or inside a modal
    if (isEditableElement(e.target) || state.modalType) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === '/') {
      e.preventDefault();
      openSearchModal(dom.headerSearchInput ? dom.headerSearchInput.value : '');
      return;
    }

    if (state.view === 'quiz' && state.session) {
      const q = state.session.questions[state.session.currentIndex];
      const resp = getOrCreateResponse(q.id);
      const keyUpper = e.key.toUpperCase();

      // A/B/C/D or 1/2/3/4 -> select MCQ option by DISPLAY key
      if (q.type === 'mcq' && !resp.confirmed) {
        let dispIdx = -1;
        if (['A', 'B', 'C', 'D'].includes(keyUpper)) dispIdx = MCQ_KEYS.indexOf(keyUpper);
        else if (['1', '2', '3', '4'].includes(e.key)) dispIdx = Number(e.key) - 1;
        if (dispIdx >= 0) {
          const map = state.session.optionMaps[q.id];
          const entry = map && map[dispIdx];
          if (entry) {
            e.preventDefault();
            resp.selectedOrigKey = entry.origKey;
            renderQuiz();
            return;
          }
        }
      }

      if (e.key === 'Enter') {
        if (e.target.tagName === 'BUTTON' || e.target.tagName === 'A') return;
        e.preventDefault();
        if (!resp.confirmed) {
          confirmCurrentQuestion();
        } else if (state.session.currentIndex < state.session.questions.length - 1) {
          state.session.currentIndex++;
          renderQuiz();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          renderSummary();
        }
        return;
      }

      if (e.key === 'ArrowLeft' && state.session.currentIndex > 0) {
        e.preventDefault();
        state.session.currentIndex--;
        renderQuiz();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (e.key === 'ArrowRight' && state.session.currentIndex < state.session.questions.length - 1) {
        e.preventDefault();
        state.session.currentIndex++;
        renderQuiz();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (keyUpper === 'S' || keyUpper === 'B') {
        e.preventDefault();
        toggleBookmark(q.id);
        return;
      }
    } else if (state.view === 'flashcard' && state.flashcard.deck.length) {
      const keyUpper = e.key.toUpperCase();
      if (e.key === ' ' || (e.key === 'Enter' && e.target.tagName !== 'BUTTON')) {
        e.preventDefault();
        state.flashcard.flipped = !state.flashcard.flipped;
        renderFlashcards();
      } else if (e.key === 'ArrowLeft' && state.flashcard.index > 0) {
        e.preventDefault();
        state.flashcard.index--;
        state.flashcard.flipped = false;
        renderFlashcards();
      } else if (e.key === 'ArrowRight' && state.flashcard.index < state.flashcard.deck.length - 1) {
        e.preventDefault();
        state.flashcard.index++;
        state.flashcard.flipped = false;
        renderFlashcards();
      } else if (keyUpper === 'S' || keyUpper === 'B') {
        e.preventDefault();
        toggleBookmark(state.flashcard.deck[state.flashcard.index].id);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Bootstrap
  // --------------------------------------------------------------------------
  function cacheDom() {
    dom.main = document.getElementById('app-main');
    dom.brandHome = document.getElementById('btn-brand-home');
    dom.brandSubtitle = document.getElementById('brand-subtitle');
    dom.subjectSelectWrap = document.getElementById('subject-select-wrap');
    dom.subjectSelect = document.getElementById('subject-select');
    dom.headerSearchInput = document.getElementById('header-search-input');
    dom.btnSearchMobile = document.getElementById('btn-search-mobile');
    dom.btnOpenNavHeader = document.getElementById('btn-open-nav-header');
    dom.btnThemeToggle = document.getElementById('btn-theme-toggle');
    dom.iconMoon = document.getElementById('icon-moon');
    dom.iconSun = document.getElementById('icon-sun');
    dom.drawerBackdrop = document.getElementById('drawer-backdrop');
    dom.modalOverlay = document.getElementById('modal-overlay');
    dom.modalDialog = document.getElementById('modal-dialog');
    dom.toastContainer = document.getElementById('toast-container');
  }

  function bindGlobalListeners() {
    document.addEventListener('click', handleClick);
    document.addEventListener('change', handleChange);
    document.addEventListener('input', handleInput);
    document.addEventListener('keydown', handleKeydown);

    if (dom.brandHome) {
      dom.brandHome.addEventListener('click', () => renderHome());
    }
    if (dom.btnThemeToggle) {
      dom.btnThemeToggle.addEventListener('click', toggleTheme);
    }
    if (dom.btnSearchMobile) {
      dom.btnSearchMobile.addEventListener('click', () => openSearchModal(''));
    }
    if (dom.btnOpenNavHeader) {
      dom.btnOpenNavHeader.addEventListener('click', () => setNavOpen(true));
    }
    if (dom.drawerBackdrop) {
      dom.drawerBackdrop.addEventListener('click', () => setNavOpen(false));
    }
    if (dom.modalOverlay) {
      dom.modalOverlay.addEventListener('click', (e) => {
        if (e.target === dom.modalOverlay) closeModal();
      });
    }
    if (dom.headerSearchInput) {
      dom.headerSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          openSearchModal(dom.headerSearchInput.value);
        }
      });
      dom.headerSearchInput.addEventListener('focus', () => {
        // Optional smooth transition into modal if user already typed something
      });
      dom.headerSearchInput.addEventListener('input', () => {
        if (dom.headerSearchInput.value.trim().length >= 2 && !state.modalType) {
          openSearchModal(dom.headerSearchInput.value);
        }
      });
    }
  }

  async function init() {
    cacheDom();
    loadTheme();
    bindGlobalListeners();

    try {
      state.manifest = await loadManifest();
      populateSubjectSelector();

      let savedSubject = null;
      try {
        savedSubject = localStorage.getItem(STORAGE_SUBJECT_KEY);
      } catch (e) {}

      const available = state.manifest.subjects.map((s) => s.id);
      const initialId = (savedSubject && available.includes(savedSubject))
        ? savedSubject
        : (state.manifest.defaultSubjectId && available.includes(state.manifest.defaultSubjectId))
          ? state.manifest.defaultSubjectId
          : available[0];

      await activateSubject(initialId);
    } catch (err) {
      console.error(err);
      dom.main.innerHTML = `
        <div class="empty-state" style="margin-top: 40px;">
          <div class="empty-state-icon">${svgIcon('alertCircle', 24)}</div>
          <h3>Không thể tải dữ liệu ôn tập</h3>
          <p>${escapeHtml(err.message || 'Vui lòng kiểm tra lại file data/manifest.json và data/bundle.js.')}</p>
        </div>
      `;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

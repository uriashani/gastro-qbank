/* ==========================================================================
   Gastroenterology & Hepatology Phase A Question Bank — Stage (e)
   Plain JavaScript (ES2020+), zero dependencies, zero build step
   Includes: Core QBank, Bilingual Search, Category Progress, Recent Tests
   with Review, Resume Unfinished Test Banner, and Daily Mistakes Summary.
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "gastro_qbank_state_v1";
  const LOAD_CONCURRENCY = 8;
  const HEBREW_LETTERS = ["א", "ב", "ג", "ד", "ה"];

  const CATEGORIES = [
    { id: "esophagus", label: "ושט", aliases: ["esophagus"] },
    { id: "motility", label: "תנועתיות", aliases: ["motility"] },
    { id: "stomach_duodenum", label: "קיבה ותריסריון", aliases: ["stomach & duodenum", "stomach_duodenum", "stomach"] },
    { id: "gi_bleeding", label: "דימום ממערכת העיכול", aliases: ["gi bleeding", "gi_bleeding", "bleeding"] },
    { id: "small_bowel_nutrition", label: "מעי דק ותזונה", aliases: ["small bowel & nutrition", "small_bowel_nutrition", "small bowel"] },
    { id: "infections", label: "זיהומים", aliases: ["infections"] },
    { id: "colon_polyps", label: "מעי גס ופוליפים", aliases: ["colon & polyps", "colon_polyps", "colon"] },
    { id: "hereditary_syndromes", label: "תסמונות תורשתיות", aliases: ["hereditary syndromes", "hereditary_syndromes", "hereditary"] },
    { id: "ibd", label: "מחלות מעי דלקתיות (IBD)", aliases: ["ibd"] },
    { id: "pancreas", label: "לבלב", aliases: ["pancreas"] },
    { id: "biliary", label: "דרכי מרה", aliases: ["biliary"] },
    { id: "liver", label: "כבד", aliases: ["liver"] },
    { id: "endoscopy", label: "שאלות אנדוסקופיה", aliases: ["endoscopy", "אנדוסקופיה", "שאלות אנדוסקופיה"] },
    { id: "other", label: "אחר", aliases: ["other"] }
  ];

  const CATEGORY_MAP = new Map();
  CATEGORIES.forEach((c) => {
    CATEGORY_MAP.set(c.id, c);
    c.aliases.forEach((a) => CATEGORY_MAP.set(a.toLowerCase(), c));
  });

  const DIFF_LABELS = { easy: "קל", medium: "בינוני", hard: "קשה" };
  const MODE_LABELS = {
    practice: "תרגול",
    timed: "סימולציה מתוזמנת",
    untimed: "סימולציה ללא שעון",
    review: "סקירת מבחן"
  };

  /* -------------------- Persistent State -------------------- */
  function defaultUserState() {
    return {
      version: 2,
      theme: "light",
      attempts: {},       // qId -> { lastAnswer, lastCorrect, attemptsCount, correctCount, firstAttemptDate, lastAttemptAt }
      flagged: [],        // array of qId
      dailyNew: {},       // YYYY-MM-DD -> [qId, ...]
      dailyMistakes: {},  // YYYY-MM-DD -> [qId, ...]
      tests: [],          // completed tests history (with item snapshots for review)
      activeSession: null // serialized unfinished session for resume banner
    };
  }

  let userState = loadUserState();

  function loadUserState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultUserState();
      const parsed = JSON.parse(raw);
      return Object.assign(defaultUserState(), parsed);
    } catch {
      return defaultUserState();
    }
  }

  function saveUserState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(userState));
      scheduleCloudSync();
    } catch {
      showToast("לא ניתן לשמור בדפדפן (אחסון מלא או מצב פרטי). מומלץ לבצע גיבוי לקובץ.");
    }
  }

  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  /* -------------------- Runtime State -------------------- */
  const setCache = new Map();
  let loadedSets = [];
  let allQuestions = [];
  let questionById = new Map();
  let validationErrors = [];
  let showEmptyCategories = false;
  let currentSearchMatches = [];

  const builderState = {
    mode: "practice",
    filter: "unanswered_mistakes",
    categories: new Set(CATEGORIES.map((c) => c.id)),
    difficulty: "all",
    setId: "all",
    count: "5",
    customCount: 15,
    shuffleQuestions: true,
    shuffleOptions: true
  };

  let session = null; // Active test/review session
  let timerInterval = null;
  let timerSaveTicks = 0;

  /* -------------------- Bidi Isolation (Critical) -------------------- */
  // Isolates English/Latin medical terms, gene names (MLH1, BRAF V600E, SMAD4),
  // drug/chemical tokens (5-ASA, Fe²⁺, α1-antitrypsin), translocations (t(11;18)(q21;q21)),
  // numbers, ranges (12–24), inequalities+units (≥25 kPa), and ratios (22/16 mmHg)
  // as intact LTR <bdi> runs so digits/letters never invert inside RTL Hebrew text.
  const BIDI_TOKEN_RE =
    /(?:[≤≥<>±~]\s*)?(?:(?:\d+(?:[.,]\d+)?-[A-Za-zΑ-Ωα-ω][A-Za-z0-9Α-Ωα-ω²³⁺⁻₀-₉._/-]*|\d+(?:[.,]\d+)?[A-Za-zΑ-Ωα-ω][A-Za-z0-9Α-Ωα-ω²³⁺⁻₀-₉._/-]*|[A-Za-zΑ-Ωα-ω][A-Za-z0-9Α-Ωα-ω²³⁺⁻₀-₉._'/-]*(?:\([A-Za-z0-9;:,._+\s/-]+\))*)(?:(?:\s+|(?:\s*[\/+]\s*))(?:[A-Za-zΑ-Ωα-ω][A-Za-z0-9Α-Ωα-ω²³⁺⁻₀-₉._'/-]*(?:\([A-Za-z0-9;:,._+\s/-]+\))*|[≤≥<>±~]?\d+(?:[.,]\d+)?(?:[A-Za-zΑ-Ωα-ω]+|-[A-Za-zΑ-Ωα-ω][A-Za-z0-9-]*|[%×]|(?:[\/–—-]\d+(?:[.,]\d+)?)*)?(?:\s*[%×])?))*|(?:[≤≥<>±~]\s*)?\d+(?:[.,]\d+)?(?:\s*[\/–—-]\s*\d+(?:[.,]\d+)?)*(?:\s*[%×]|\s*(?:mmHg|mm\s*Hg|mL\/kg\/h|mL\/kg|mg\/dL|mg\/L|mg\/kg|g\/dL|g\/day|g\/wk|g\/d|ng\/mL|ng\/dL|pg\/mL|[µμ]g\/L|[µμ]g\/mL|[µμ]g\/dL|[µμ]g\/g|[µμ]g\/day|[µμ]mol\/L|mg\/kg\/day|mg\/kg\/d|g\/L|IU\/mL|IU\/L|U\/L|mEq\/L|mmol\/L|mOsm\/kg|kcal\/kg\/day|kcal\/day|mL\/min|\/[µμ]L|\/uL|\/mm³|\/mm3|[µμ]m|kPa|cm|mm|mL|mg|g|kg|L|hr|min|sec|h|d|yr|years|months|weeks|days)\b)?)/g;

  function applyBidiIsolation(rootEl) {
    if (!rootEl) return;
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "BDI") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) {
      textNodes.push(current);
    }

    textNodes.forEach((textNode) => {
      const text = textNode.nodeValue;
      BIDI_TOKEN_RE.lastIndex = 0;
      if (!BIDI_TOKEN_RE.test(text)) return;

      BIDI_TOKEN_RE.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let lastIdx = 0;
      let match;

      while ((match = BIDI_TOKEN_RE.exec(text)) !== null) {
        const rawToken = match[0];
        const token = rawToken.replace(/[.,;:\/-]+$/, "");
        if (!token.trim()) {
          if (match.index === BIDI_TOKEN_RE.lastIndex) BIDI_TOKEN_RE.lastIndex++;
          continue;
        }
        if (match.index > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
        }
        const bdi = document.createElement("bdi");
        bdi.setAttribute("dir", "ltr");
        bdi.className = "ltr-iso";
        bdi.textContent = token;
        frag.appendChild(bdi);
        lastIdx = match.index + token.length;
        BIDI_TOKEN_RE.lastIndex = lastIdx;
      }

      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  const _entityDecoder = document.createElement("textarea");
  function decodeHtmlEntities(str) {
    if (!str || str.indexOf("&") === -1) return str || "";
    _entityDecoder.innerHTML = str;
    return _entityDecoder.value;
  }

  function setMedicalText(el, text) {
    el.textContent = decodeHtmlEntities(text || "");
    applyBidiIsolation(el);
  }

  function setMedicalHTML(el, html) {
    el.innerHTML = html || "";
    applyBidiIsolation(el);
    el.querySelectorAll("img").forEach((img) => {
      img.addEventListener("click", () => openLightbox(img.src, img.alt || ""));
    });
  }

  function stripHtml(html) {
    if (!html) return "";
    return String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  /* -------------------- Data Validation & Batched Loader -------------------- */
  function normalizeCategory(raw) {
    if (!raw || typeof raw !== "string") return null;
    const hit = CATEGORY_MAP.get(raw.trim().toLowerCase());
    return hit ? hit.id : null;
  }

  function validateQuestion(q, fileLabel, idx) {
    const prefix = `${fileLabel} (שאלה #${idx + 1}${q && q.id ? ` / ${q.id}` : ""})`;
    if (!q || typeof q !== "object") return `${prefix}: מבנה שאלה אינו תקין.`;
    if (!q.id || typeof q.id !== "string") return `${prefix}: חסר שדה id תקין.`;
    if (typeof q.stem !== "string" || !q.stem.trim()) return `${prefix}: חסר נוסח שאלה (stem).`;
    if (!Array.isArray(q.options) || q.options.length !== 5) {
      return `${prefix}: שדה options חייב להכיל בדיוק 5 אפשרויות.`;
    }
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 4) {
      return `${prefix}: שדה answer חייב להיות מספר שלם בין 0 ל-4.`;
    }
    if (!["easy", "medium", "hard"].includes(q.difficulty)) {
      return `${prefix}: שדה difficulty חייב להיות easy, medium או hard.`;
    }
    if (!normalizeCategory(q.category)) {
      return `${prefix}: קטגוריה לא מוכרת ("${q.category}").`;
    }
    if (typeof q.explanation !== "string" || !q.explanation.trim()) {
      return `${prefix}: חסר הסבר (explanation).`;
    }
    if (!Array.isArray(q.why) || q.why.length !== 5) {
      return `${prefix}: שדה why חייב להכיל בדיוק 5 פריטים.`;
    }
    if (typeof q.takeaway !== "string" || !q.takeaway.trim()) {
      return `${prefix}: חסר שדה takeaway.`;
    }
    if (typeof q.gist !== "string" || !q.gist.trim()) {
      return `${prefix}: חסר שדה gist.`;
    }
    if (typeof q.source !== "string" || !q.source.trim()) {
      return `${prefix}: חסר שדה source.`;
    }
    return null;
  }

  function buildSearchIndexText(q) {
    const parts = [
      q.topic || "",
      stripHtml(q.stem),
      ...(Array.isArray(q.options) ? q.options : []),
      stripHtml(q.explanation),
      q.takeaway || "",
      q.gist || ""
    ];
    return parts.join(" ").toLowerCase();
  }

  async function loadQuestionBank() {
    const loadingBanner = document.getElementById("loading-banner");
    const loadingText = document.getElementById("loading-text");
    const loadingBar = document.getElementById("loading-bar");

    loadingBanner.hidden = false;
    loadingText.textContent = "טוען אינדקס שאלות...";
    loadingBar.style.width = "5%";

    validationErrors = [];
    loadedSets = [];
    allQuestions = [];
    questionById = new Map();

    let indexData;
    let indexLastModified = null;
    try {
      const res = await fetch("./questions/index.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      indexLastModified = res.headers.get("last-modified");
      indexData = await res.json();
    } catch (err) {
      validationErrors.push(`לא ניתן לטעון את questions/index.json (${err.message}).`);
      loadingBanner.hidden = true;
      renderValidationBanner();
      renderHome();
      return;
    }

    if (!indexData || !Array.isArray(indexData.sets)) {
      validationErrors.push("הקובץ questions/index.json אינו מכיל מערך sets תקין.");
      loadingBanner.hidden = true;
      renderValidationBanner();
      renderHome();
      return;
    }

    const sets = indexData.sets;
    initQuestionsLastUpdated(indexData, indexLastModified);
    const totalFiles = sets.length;
    let completed = 0;

    const updateProgress = () => {
      const pct = totalFiles === 0 ? 100 : Math.round((completed / totalFiles) * 100);
      loadingText.textContent = `טוען מאגר שאלות: ${completed} מתוך ${totalFiles} קבצים...`;
      loadingBar.style.width = `${pct}%`;
    };
    updateProgress();

    let cursor = 0;
    const seenIds = new Set();

    async function worker() {
      while (cursor < sets.length) {
        const setMeta = sets[cursor++];
        const filePath = setMeta.file ? `./questions/${setMeta.file}` : `./questions/${setMeta.id}.json`;
        const fileLabel = setMeta.file || `${setMeta.id}.json`;

        try {
          let data;
          if (setCache.has(filePath)) {
            data = setCache.get(filePath);
          } else {
            const resp = await fetch(filePath, { cache: "no-cache" });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            data = await resp.json();
            setCache.set(filePath, data);
          }

          if (!data || !Array.isArray(data.questions)) {
            validationErrors.push(`${fileLabel}: חסר מערך questions תקין.`);
          } else {
            const validInSet = [];
            data.questions.forEach((rawQ, idx) => {
              const err = validateQuestion(rawQ, fileLabel, idx);
              if (err) {
                validationErrors.push(err);
                return;
              }
              if (seenIds.has(rawQ.id)) {
                validationErrors.push(`${fileLabel}: מזהה שאלה כפול (${rawQ.id}) — דולג.`);
                return;
              }
              seenIds.add(rawQ.id);
              const qObj = {
                ...rawQ,
                category: normalizeCategory(rawQ.category),
                _setId: setMeta.id,
                _setTitle: data.title || setMeta.title || setMeta.id,
                _setKind: data.kind || setMeta.kind || "practice",
                _stemPlain: stripHtml(rawQ.stem),
                _searchText: buildSearchIndexText(rawQ)
              };
              validInSet.push(qObj);
              questionById.set(qObj.id, qObj);
            });

            loadedSets.push({
              id: setMeta.id,
              title: data.title || setMeta.title || setMeta.id,
              date: data.date || setMeta.date || "",
              kind: data.kind || setMeta.kind || "practice",
              count: validInSet.length
            });
            allQuestions.push(...validInSet);
          }
        } catch (err) {
          validationErrors.push(`${fileLabel}: שגיאת טעינה או JSON לא תקין (${err.message}).`);
        }

        completed++;
        updateProgress();
      }
    }

    const workers = [];
    const poolSize = Math.min(LOAD_CONCURRENCY, Math.max(1, sets.length));
    for (let i = 0; i < poolSize; i++) workers.push(worker());
    await Promise.all(workers);

    loadingBanner.hidden = true;
    renderValidationBanner();
    populateSetDropdown();
    renderHome();
    precacheQuestionImages();
  }

  function renderValidationBanner() {
    const banner = document.getElementById("error-banner");
    const summary = document.getElementById("error-summary");
    const list = document.getElementById("errors-list");

    if (validationErrors.length === 0) {
      banner.hidden = true;
      return;
    }

    summary.textContent = `נמצאו ${validationErrors.length} שגיאות תקינות בקובצי השאלות (שאר המאגר פועל כרגיל).`;
    list.innerHTML = "";
    validationErrors.forEach((msg) => {
      const li = document.createElement("li");
      li.textContent = msg;
      list.appendChild(li);
    });
    banner.hidden = false;
  }

  /* -------------------- Filtering & Matching -------------------- */
  function isFlagged(qId) {
    return userState.flagged.includes(qId);
  }

  function toggleFlag(qId) {
    const idx = userState.flagged.indexOf(qId);
    if (idx === -1) userState.flagged.push(qId);
    else userState.flagged.splice(idx, 1);
    saveUserState();
  }

  function getMatchingQuestions() {
    return allQuestions.filter((q) => {
      if (builderState.setId !== "all" && q._setId !== builderState.setId) return false;
      if (!builderState.categories.has(q.category)) return false;
      if (builderState.difficulty !== "all" && q.difficulty !== builderState.difficulty) return false;

      const att = userState.attempts[q.id];
      switch (builderState.filter) {
        case "unanswered_mistakes":
          return !att || !att.lastCorrect;
        case "unanswered":
          return !att;
        case "mistakes":
          return Boolean(att && !att.lastCorrect);
        case "flagged":
          return isFlagged(q.id);
        case "all":
        default:
          return true;
      }
    });
  }

  /* -------------------- Bilingual Search (Stage b) -------------------- */
  function runSearch(rawQuery) {
    const q = String(rawQuery || "").trim();
    const clearBtn = document.getElementById("btn-clear-search");
    const countPill = document.getElementById("search-count-pill");
    const wrap = document.getElementById("search-results-wrap");
    const list = document.getElementById("search-results-list");
    const btnPractice = document.getElementById("btn-practice-search");
    const btnSim = document.getElementById("btn-sim-search");

    clearBtn.hidden = !q;

    if (!q) {
      currentSearchMatches = [];
      countPill.hidden = true;
      wrap.hidden = true;
      list.innerHTML = "";
      return;
    }

    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    currentSearchMatches = allQuestions.filter((item) =>
      terms.every((t) => item._searchText.includes(t))
    );

    countPill.textContent = `${currentSearchMatches.length} תוצאות`;
    countPill.hidden = false;
    wrap.hidden = false;

    btnPractice.disabled = currentSearchMatches.length === 0;
    btnSim.disabled = currentSearchMatches.length === 0;
    btnPractice.textContent = `תרגל את התוצאות (${currentSearchMatches.length})`;

    list.innerHTML = "";
    if (currentSearchMatches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = `לא נמצאו שאלות עבור "${q}". נסה מונח אחר בעברית או באנגלית.`;
      list.appendChild(empty);
      return;
    }

    const displayCap = 50;
    currentSearchMatches.slice(0, displayCap).forEach((item) => {
      const btn = document.createElement("div");
      btn.setAttribute("role", "button");
      btn.tabIndex = 0;
      btn.className = "search-hit";

      const meta = document.createElement("div");
      meta.className = "search-hit-meta";

      const catObj = CATEGORY_MAP.get(item.category);
      const catPill = document.createElement("span");
      catPill.className = "pill pill-teal";
      catPill.textContent = catObj ? catObj.label : item.category;
      meta.appendChild(catPill);

      const diffPill = document.createElement("span");
      diffPill.className = "pill pill-muted";
      diffPill.textContent = DIFF_LABELS[item.difficulty] || item.difficulty;
      meta.appendChild(diffPill);

      const att = userState.attempts[item.id];
      const stPill = document.createElement("span");
      stPill.className = "pill " + (!att ? "status-pill-new" : att.lastCorrect ? "status-pill-ok" : "status-pill-bad");
      stPill.textContent = !att ? "לא נענתה" : att.lastCorrect ? "נענתה נכון" : "טעות";
      meta.appendChild(stPill);

      const highlightTerms = terms.filter((t) => t.length >= 2);
      const setHighlightedText = (el, rawText) => {
        const safeText = rawText || "";
        if (!highlightTerms.length) {
          setMedicalText(el, safeText);
          return;
        }
        const escaped = highlightTerms
          .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .sort((a, b) => b.length - a.length);
        const rx = new RegExp(`(${escaped.join("|")})`, "gi");
        const htmlSafe = safeText
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(rx, '<mark class="search-mark">$1</mark>');
        el.innerHTML = htmlSafe;
        applyBidiIsolation(el);
      };

      const title = document.createElement("div");
      title.className = "search-hit-title medical-text";
      setHighlightedText(title, item.topic || item._stemPlain.slice(0, 90));

      const snippet = document.createElement("div");
      snippet.className = "search-hit-snippet medical-text";
      const preview = item._stemPlain.length > 165 ? item._stemPlain.slice(0, 165) + "…" : item._stemPlain;
      setHighlightedText(snippet, preview);

      btn.appendChild(meta);
      btn.appendChild(title);
      btn.appendChild(snippet);
      const openHit = () => {
        startSession([item], "practice", false, builderState.shuffleOptions, { ignoreLimit: true });
      };
      btn.addEventListener("click", openHit);
      btn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openHit();
        }
      });
      list.appendChild(btn);
    });

    if (currentSearchMatches.length > displayCap) {
      const note = document.createElement("p");
      note.className = "muted-text";
      note.style.margin = "0.4rem 0 0";
      note.textContent = `מוצגות ${displayCap} התוצאות הראשונות מתוך ${currentSearchMatches.length}. לחיצה על "תרגל את התוצאות" תכלול את כולן.`;
      list.appendChild(note);
    }
  }

  /* -------------------- Home Screen Rendering -------------------- */
  function populateSetDropdown() {
    const sel = document.getElementById("select-set");
    sel.innerHTML = '<option value="all">כל הסטים הטעונים</option>';
    loadedSets.forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s.id;
      const kindTag = s.kind === "exam" ? " [מבחן]" : "";
      opt.textContent = `${s.title}${kindTag} (${s.count})`;
      sel.appendChild(opt);
    });
  }

  function updateDailyBadge() {
    const todayMistakes = getValidTodayMistakeQuestions();
    const badge = document.getElementById("daily-badge");
    if (todayMistakes.length > 0) {
      badge.textContent = String(todayMistakes.length);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  function renderResumeBanner() {
    const banner = document.getElementById("resume-banner");
    const saved = userState.activeSession;
    if (!saved || !Array.isArray(saved.items) || saved.items.length === 0) {
      banner.hidden = true;
      return;
    }

    const validItems = saved.items.filter((it) => questionById.has(it.qId));
    if (validItems.length === 0) {
      banner.hidden = true;
      return;
    }

    const answered = validItems.filter((it) => it.selectedDisplayIdx !== null).length;
    if (saved.mode === "practice" && answered >= validItems.length) {
      clearActiveSession();
      banner.hidden = true;
      return;
    }
    const pos = Math.min((saved.index || 0) + 1, validItems.length);
    document.getElementById("resume-mode-pill").textContent = MODE_LABELS[saved.mode] || "תרגול";

    let metaText = `שאלה ${pos} מתוך ${validItems.length} · נענו ${answered} מתוך ${validItems.length}`;
    if (saved.mode === "timed" && typeof saved.remainingSec === "number") {
      const m = Math.floor(saved.remainingSec / 60);
      const s = saved.remainingSec % 60;
      metaText += ` · זמן שנותר: ${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    document.getElementById("resume-meta").textContent = metaText;
    banner.hidden = false;
  }

  function renderCategoryProgressTable() {
    const tbody = document.getElementById("cat-progress-tbody");
    const toggleBtn = document.getElementById("btn-toggle-empty-cats");
    tbody.innerHTML = "";

    const stats = {};
    CATEGORIES.forEach((c) => {
      stats[c.id] = { total: 0, answered: 0, correct: 0, mistakes: 0, questions: [], mistakeQs: [] };
    });

    allQuestions.forEach((q) => {
      const st = stats[q.category];
      if (!st) return;
      st.total++;
      st.questions.push(q);
      const att = userState.attempts[q.id];
      if (att) {
        st.answered++;
        if (att.lastCorrect) st.correct++;
        else {
          st.mistakes++;
          st.mistakeQs.push(q);
        }
      }
    });

    const hasAnyPopulated = CATEGORIES.some((c) => stats[c.id].total > 0);
    const catsToShow = CATEGORIES.filter((c) => showEmptyCategories || !hasAnyPopulated || stats[c.id].total > 0);
    toggleBtn.textContent = showEmptyCategories ? "הצג רק קטגוריות עם שאלות" : "הצג את כל 13 הקטגוריות";
    toggleBtn.hidden = !hasAnyPopulated || CATEGORIES.every((c) => stats[c.id].total > 0);

    catsToShow.forEach((c) => {
      const st = stats[c.id];
      const pct = st.answered > 0 ? Math.round((st.correct / st.answered) * 100) : null;

      const tr = document.createElement("tr");

      const tdName = document.createElement("td");
      tdName.innerHTML = `<strong>${c.label}</strong>`;

      const tdCount = document.createElement("td");
      tdCount.textContent = `${st.answered} / ${st.total}`;

      const tdPct = document.createElement("td");
      if (pct === null) {
        tdPct.innerHTML = '<span class="muted-text">—</span>';
      } else {
        tdPct.innerHTML = `
          <div class="cat-pct-cell">
            <strong>${pct}%</strong>
            <div class="cat-mini-bar"><div class="cat-mini-fill" style="width:${pct}%"></div></div>
          </div>
        `;
      }

      const tdMist = document.createElement("td");
      tdMist.innerHTML = st.mistakes > 0 ? `<span class="mistakes-num-bad">${st.mistakes}</span>` : "0";

      const tdAct = document.createElement("td");
      const actWrap = document.createElement("div");
      actWrap.className = "cat-actions-cell";

      if (st.total > 0) {
        const btnPrac = document.createElement("button");
        btnPrac.type = "button";
        btnPrac.className = "btn btn-sm btn-outline";
        btnPrac.textContent = "תרגל";
        btnPrac.addEventListener("click", () => {
          const priority = st.questions.filter((q) => {
            const att = userState.attempts[q.id];
            return !att || !att.lastCorrect;
          });
          const pool = priority.length > 0 ? priority : st.questions;
          startSession(pool, "practice", true, builderState.shuffleOptions, { ignoreLimit: true });
        });
        actWrap.appendChild(btnPrac);
      }

      if (st.mistakes > 0) {
        const btnMist = document.createElement("button");
        btnMist.type = "button";
        btnMist.className = "btn btn-sm btn-ghost";
        btnMist.textContent = `טעויות (${st.mistakes})`;
        btnMist.addEventListener("click", () => {
          startSession(st.mistakeQs, "practice", true, builderState.shuffleOptions, { ignoreLimit: true });
        });
        actWrap.appendChild(btnMist);
      }

      tdAct.appendChild(actWrap);

      tr.appendChild(tdName);
      tr.appendChild(tdCount);
      tr.appendChild(tdPct);
      tr.appendChild(tdMist);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  }

  function formatHebrewDateTime(isoStr) {
    try {
      const d = new Date(isoStr);
      return d.toLocaleString("he-IL", {
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return isoStr || "";
    }
  }

  function renderRecentTests() {
    const list = document.getElementById("recent-tests-list");
    const countPill = document.getElementById("recent-tests-count");
    const tests = Array.isArray(userState.tests) ? userState.tests : [];

    countPill.textContent = String(tests.length);
    list.innerHTML = "";

    if (tests.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "עדיין לא הושלמו מבחנים או תרגולים. המבחנים שתסיים יופיעו כאן עם אפשרות לסקירה מלאה.";
      list.appendChild(empty);
      return;
    }

    tests.slice(0, 15).forEach((t) => {
      const pct = t.total > 0 ? Math.round((t.correct / t.total) * 100) : 0;
      const tier = pct >= 80 ? "good" : pct >= 60 ? "mid" : "low";
      const durMin = Math.floor((t.durationSec || 0) / 60);
      const durRem = (t.durationSec || 0) % 60;

      const row = document.createElement("div");
      row.className = "recent-test-row";

      const main = document.createElement("div");
      main.className = "recent-test-main";

      const scorePill = document.createElement("div");
      scorePill.className = `recent-score-pill ${tier}`;
      scorePill.textContent = `${pct}%`;

      const meta = document.createElement("div");
      meta.className = "recent-test-meta";
      const title = document.createElement("strong");
      title.textContent = `${MODE_LABELS[t.mode] || "תרגול"} · ${t.correct}/${t.total} נכונות`;
      const sub = document.createElement("small");
      sub.textContent = `${formatHebrewDateTime(t.date)} · משך: ${durMin} דק׳ ו-${durRem} שנ׳`;
      meta.appendChild(title);
      meta.appendChild(sub);

      main.appendChild(scorePill);
      main.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "recent-test-actions";

      const canReview = Array.isArray(t.items) && t.items.some((it) => questionById.has(it.qId));
      if (canReview) {
        const btnRev = document.createElement("button");
        btnRev.type = "button";
        btnRev.className = "btn btn-sm btn-outline";
        btnRev.textContent = "סקירת מבחן";
        btnRev.addEventListener("click", () => openHistoricalTestReview(t));
        actions.appendChild(btnRev);

        const wrongQs = t.items
          .map((it) => {
            const q = questionById.get(it.qId);
            if (!q) return null;
            const order = Array.isArray(it.optionOrder) ? it.optionOrder : [0, 1, 2, 3, 4];
            const correctDisp = order.indexOf(q.answer);
            return it.selectedDisplayIdx !== correctDisp ? q : null;
          })
          .filter(Boolean);

        if (wrongQs.length > 0) {
          const btnRetry = document.createElement("button");
          btnRetry.type = "button";
          btnRetry.className = "btn btn-sm btn-ghost";
          btnRetry.textContent = `תרגל טעויות (${wrongQs.length})`;
          btnRetry.addEventListener("click", () => {
            startSession(wrongQs, "practice", true, builderState.shuffleOptions, { ignoreLimit: true });
          });
          actions.appendChild(btnRetry);
        }
      }

      row.appendChild(main);
      row.appendChild(actions);
      list.appendChild(row);
    });
  }

  const LAST_UPDATED_CACHE_KEY = "gastro_qbank_questions_last_updated_v1";
  let questionsLastUpdatedDate = null;
  let questionsLastUpdatedHasTime = false;

  function formatQuestionsLastUpdated(dateObj, hasTime) {
    if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return "לא זמין";
    try {
      const opts = hasTime
        ? { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }
        : { day: "2-digit", month: "2-digit", year: "numeric" };
      return new Intl.DateTimeFormat("he-IL", opts).format(dateObj);
    } catch (_) {
      return dateObj.toLocaleDateString("he-IL");
    }
  }

  function renderQuestionsLastUpdated() {
    const el = document.getElementById("questions-last-updated");
    if (!el) return;
    if (!questionsLastUpdatedDate) {
      el.textContent = "—";
      return;
    }
    el.textContent = formatQuestionsLastUpdated(questionsLastUpdatedDate, questionsLastUpdatedHasTime);
  }

  function setQuestionsLastUpdated(rawValue, hasTime) {
    if (!rawValue) return false;
    const parsed = new Date(rawValue);
    if (Number.isNaN(parsed.getTime())) return false;
    if (!questionsLastUpdatedDate || parsed.getTime() >= questionsLastUpdatedDate.getTime() || (hasTime && !questionsLastUpdatedHasTime)) {
      questionsLastUpdatedDate = parsed;
      questionsLastUpdatedHasTime = Boolean(hasTime);
      renderQuestionsLastUpdated();
      return true;
    }
    return false;
  }

  function initQuestionsLastUpdated(indexData, lastModifiedHeader) {
    // 1. Latest set date fallback from index.json
    if (indexData && Array.isArray(indexData.sets)) {
      let maxDateStr = "";
      indexData.sets.forEach((s) => {
        if (s && typeof s.date === "string" && s.date > maxDateStr) maxDateStr = s.date;
      });
      if (maxDateStr) setQuestionsLastUpdated(`${maxDateStr}T00:00:00`, false);
    }
    // 2. Explicit updatedAt field in index.json (if present)
    if (indexData && indexData.updatedAt) {
      setQuestionsLastUpdated(indexData.updatedAt, true);
    }
    // 3. HTTP Last-Modified header of questions/index.json
    if (lastModifiedHeader) {
      setQuestionsLastUpdated(lastModifiedHeader, true);
    }
    // 4. Cached exact commit timestamp (for offline support)
    try {
      const cached = localStorage.getItem(LAST_UPDATED_CACHE_KEY);
      if (cached) setQuestionsLastUpdated(cached, true);
    } catch (_) {}
    renderQuestionsLastUpdated();

    // 5. Live GitHub API latest commit touching questions/ (exact date + hour:minute)
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    fetch("https://api.github.com/repos/uriashani/gastro-qbank/commits?path=questions&per_page=1", {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-cache"
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((commits) => {
        const iso = commits && commits[0] && commits[0].commit &&
          ((commits[0].commit.committer && commits[0].commit.committer.date) ||
           (commits[0].commit.author && commits[0].commit.author.date));
        if (iso) {
          questionsLastUpdatedDate = new Date(iso);
          questionsLastUpdatedHasTime = true;
          renderQuestionsLastUpdated();
          try { localStorage.setItem(LAST_UPDATED_CACHE_KEY, iso); } catch (_) {}
        }
      })
      .catch(() => {});
  }

  function renderHome() {
    // KPI Tiles
    const total = allQuestions.length;
    const validIds = new Set(allQuestions.map((q) => q.id));
    let answered = 0;
    let correctLast = 0;

    Object.entries(userState.attempts).forEach(([id, att]) => {
      if (!validIds.has(id)) return;
      answered++;
      if (att.lastCorrect) correctLast++;
    });

    const todayList = (userState.dailyNew[todayKey()] || []).filter((id) => validIds.has(id));
    const solvedPct = total > 0 ? Math.round((answered / total) * 100) : 0;

    document.getElementById("tile-total").textContent = String(total);
    const tileAnsweredEl = document.getElementById("tile-answered");
    if (tileAnsweredEl) {
      tileAnsweredEl.innerHTML = `<span class="ratio-num">${answered}</span><span class="ratio-sep">/</span><span class="ratio-total">${total}</span>`;
    }
    const tileAnsweredBar = document.getElementById("tile-answered-bar");
    if (tileAnsweredBar) tileAnsweredBar.style.width = `${solvedPct}%`;
    const tileAnsweredPct = document.getElementById("tile-answered-pct");
    if (tileAnsweredPct) tileAnsweredPct.textContent = `${solvedPct}% מהמאגר`;

    const homeSolvedRatio = document.getElementById("home-solved-ratio");
    if (homeSolvedRatio) homeSolvedRatio.textContent = `${answered}/${total}`;
    const homeSolvedPct = document.getElementById("home-solved-pct");
    if (homeSolvedPct) homeSolvedPct.textContent = `${solvedPct}%`;

    document.getElementById("tile-accuracy").textContent =
      answered > 0 ? `${Math.round((correctLast / answered) * 100)}%` : "—";
    document.getElementById("tile-today").textContent = String(todayList.length);
    renderQuestionsLastUpdated();

    updateDailyBadge();
    renderResumeBanner();

    // Category Chips with counts
    const catCounts = {};
    CATEGORIES.forEach((c) => (catCounts[c.id] = 0));
    allQuestions.forEach((q) => {
      if (catCounts[q.category] !== undefined) catCounts[q.category]++;
    });

    const catWrap = document.getElementById("category-chips");
    catWrap.innerHTML = "";
    CATEGORIES.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (builderState.categories.has(c.id) ? " active" : "");
      btn.dataset.cat = c.id;
      btn.innerHTML = `${c.label} <span class="chip-count">(${catCounts[c.id]})</span>`;
      btn.addEventListener("click", () => {
        if (builderState.categories.has(c.id)) builderState.categories.delete(c.id);
        else builderState.categories.add(c.id);
        btn.classList.toggle("active");
        updateBuilderMatchCount();
      });
      catWrap.appendChild(btn);
    });

    updateBuilderMatchCount();
    renderCategoryProgressTable();
    renderRecentTests();

    const searchInput = document.getElementById("input-search");
    if (searchInput && searchInput.value.trim()) {
      runSearch(searchInput.value);
    }
  }

  function updateBuilderMatchCount() {
    const matches = getMatchingQuestions();
    const pill = document.getElementById("builder-match-pill");
    pill.textContent = `${matches.length} שאלות מתאימות`;

    const startBtn = document.getElementById("btn-start-test");
    startBtn.disabled = matches.length === 0;
    const modeLabel =
      builderState.mode === "practice"
        ? "התחל תרגול"
        : builderState.mode === "timed"
        ? "התחל סימולציה מתוזמנת"
        : "התחל סימולציה ללא שעון";
    startBtn.textContent = modeLabel;
  }

  /* -------------------- Session Persistence (Resume Banner) -------------------- */
  function persistActiveSession() {
    if (!session || session.isReview) return;
    userState.activeSession = {
      mode: session.mode,
      index: session.index,
      startedAt: session.startedAt,
      remainingSec: session.remainingSec,
      items: session.items.map((it) => ({
        qId: it.q.id,
        optionOrder: it.optionOrder,
        selectedDisplayIdx: it.selectedDisplayIdx,
        locked: it.locked,
        struck: Array.from(it.struck)
      }))
    };
    saveUserState();
  }

  function clearActiveSession() {
    userState.activeSession = null;
    saveUserState();
  }

  function resumeSavedSession() {
    const saved = userState.activeSession;
    if (!saved || !Array.isArray(saved.items)) return;

    const restoredItems = [];
    saved.items.forEach((it) => {
      const q = questionById.get(it.qId);
      if (!q) return;
      restoredItems.push({
        q,
        optionOrder: Array.isArray(it.optionOrder) && it.optionOrder.length === 5 ? it.optionOrder : [0, 1, 2, 3, 4],
        selectedDisplayIdx: typeof it.selectedDisplayIdx === "number" ? it.selectedDisplayIdx : null,
        locked: Boolean(it.locked),
        struck: new Set(Array.isArray(it.struck) ? it.struck : [])
      });
    });

    if (restoredItems.length === 0) {
      clearActiveSession();
      renderResumeBanner();
      showToast("השאלות במבחן הפתוח אינן זמינות עוד במאגר.");
      return;
    }

    session = {
      mode: saved.mode || "practice",
      isReview: false,
      returnTo: "results",
      items: restoredItems,
      index: Math.min(saved.index || 0, restoredItems.length - 1),
      startedAt: saved.startedAt || Date.now(),
      finishedAt: null,
      remainingSec: saved.mode === "timed" ? Math.max(1, saved.remainingSec ?? restoredItems.length * 120) : null
    };

    clearTimer();
    if (session.mode === "timed") startTimer();
    showView("question");
    renderQuestion();
  }

  /* -------------------- Session Creation & Execution -------------------- */
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function startSession(questionsPool, mode, shuffleQ, shuffleOpt, opts = {}) {
    if (!questionsPool.length) return;

    let selected = shuffleQ ? shuffleArray(questionsPool) : questionsPool.slice();

    if (mode !== "retry" && !opts.ignoreLimit) {
      let limit = selected.length;
      if (builderState.count === "custom") {
        limit = Math.max(1, parseInt(builderState.customCount, 10) || 1);
      } else if (builderState.count !== "all") {
        limit = parseInt(builderState.count, 10) || selected.length;
      }
      selected = selected.slice(0, Math.min(limit, selected.length));
    }

    const actualMode = mode === "retry" ? "practice" : mode;

    const items = selected.map((q) => {
      const order = shuffleOpt ? shuffleArray([0, 1, 2, 3, 4]) : [0, 1, 2, 3, 4];
      return {
        q,
        optionOrder: order,
        selectedDisplayIdx: null,
        locked: false,
        struck: new Set()
      };
    });

    session = {
      mode: actualMode,
      isReview: false,
      returnTo: "results",
      items,
      index: 0,
      startedAt: Date.now(),
      finishedAt: null,
      remainingSec: actualMode === "timed" ? items.length * 120 : null
    };

    persistActiveSession();
    clearTimer();
    if (actualMode === "timed") {
      startTimer();
    }

    showView("question");
    renderQuestion();
  }

  function openHistoricalTestReview(testRecord) {
    if (!testRecord || !Array.isArray(testRecord.items)) return;
    const reviewItems = testRecord.items
      .map((it) => {
        const q = questionById.get(it.qId);
        if (!q) return null;
        return {
          q,
          optionOrder: Array.isArray(it.optionOrder) && it.optionOrder.length === 5 ? it.optionOrder : [0, 1, 2, 3, 4],
          selectedDisplayIdx: typeof it.selectedDisplayIdx === "number" ? it.selectedDisplayIdx : null,
          locked: true,
          struck: new Set()
        };
      })
      .filter(Boolean);

    if (!reviewItems.length) {
      showToast("לא ניתן לטעון את שאלות המבחן הזה.");
      return;
    }

    clearTimer();
    session = {
      mode: testRecord.mode || "practice",
      isReview: true,
      returnTo: "home",
      items: reviewItems,
      index: 0,
      startedAt: Date.now(),
      finishedAt: Date.now(),
      remainingSec: null
    };

    showView("question");
    renderQuestion();
  }

  function startTimer() {
    updateTimerDisplay();
    timerSaveTicks = 0;
    timerInterval = setInterval(() => {
      if (!session || session.isReview || session.mode !== "timed") {
        clearTimer();
        return;
      }
      session.remainingSec = Math.max(0, session.remainingSec - 1);
      updateTimerDisplay();
      timerSaveTicks++;
      if (timerSaveTicks >= 5) {
        timerSaveTicks = 0;
        persistActiveSession();
      }
      if (session.remainingSec <= 0) {
        clearTimer();
        showToast("הזמן הסתיים — המבחן הוגש אוטומטית.");
        finishSimulation();
      }
    }, 1000);
  }

  function clearTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function updateTimerDisplay() {
    const el = document.getElementById("q-timer");
    if (!session || session.mode !== "timed" || session.isReview) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const sec = session.remainingSec;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    el.textContent = `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;

    const total = session.items.length * 120;
    el.classList.remove("timer-warn", "timer-danger");
    if (sec <= 60) el.classList.add("timer-danger");
    else if (sec <= total * 0.2) el.classList.add("timer-warn");
  }

  /* -------------------- Recording Attempts -------------------- */
  function recordAttempt(q, originalChoiceIdx) {
    const isCorrect = originalChoiceIdx === q.answer;
    const today = todayKey();
    const existing = userState.attempts[q.id];

    if (!existing) {
      if (!userState.dailyNew[today]) userState.dailyNew[today] = [];
      if (!userState.dailyNew[today].includes(q.id)) {
        userState.dailyNew[today].push(q.id);
      }
    }

    userState.attempts[q.id] = {
      lastAnswer: originalChoiceIdx,
      lastCorrect: isCorrect,
      attemptsCount: (existing ? existing.attemptsCount : 0) + 1,
      correctCount: (existing ? existing.correctCount : 0) + (isCorrect ? 1 : 0),
      firstAttemptDate: existing ? existing.firstAttemptDate : today,
      lastAttemptAt: new Date().toISOString()
    };

    if (!isCorrect) {
      if (!userState.dailyMistakes[today]) userState.dailyMistakes[today] = [];
      if (!userState.dailyMistakes[today].includes(q.id)) {
        userState.dailyMistakes[today].push(q.id);
      }
    }

    saveUserState();
    updateDailyBadge();
  }

  /* -------------------- Question Screen Rendering -------------------- */
  function renderQuestion() {
    if (!session) return;
    const item = session.items[session.index];
    const q = item.q;
    const total = session.items.length;
    const showFeedback = session.isReview || (session.mode === "practice" && item.locked);

    document.getElementById("q-counter").textContent = `שאלה ${session.index + 1} מתוך ${total}`;
    document.getElementById("q-mode-badge").textContent = session.isReview
      ? MODE_LABELS.review
      : MODE_LABELS[session.mode];

    const isSample = q.sample === true || (q.topic && q.topic.includes("דוגמה")) || q._setId === "sample-sleisenger";
    document.getElementById("q-sample-badge").hidden = !isSample;

    // Hide category until answered (or in review)
    const catBadge = document.getElementById("q-category-badge");
    const diffBadge = document.getElementById("q-diff-badge");
    if (showFeedback) {
      const catObj = CATEGORY_MAP.get(q.category);
      catBadge.textContent = catObj ? catObj.label : q.category;
      catBadge.hidden = false;
      diffBadge.textContent = DIFF_LABELS[q.difficulty] || q.difficulty;
      diffBadge.hidden = false;
    } else {
      catBadge.hidden = true;
      diffBadge.hidden = true;
    }

    // Progress bar
    const answeredCount = session.items.filter((it) => it.selectedDisplayIdx !== null).length;
    const pct = session.mode === "practice" && !session.isReview
      ? Math.round(((session.index + 1) / total) * 100)
      : Math.round((answeredCount / total) * 100);
    document.getElementById("q-progress-fill").style.width = `${pct}%`;

    updateTimerDisplay();

    // Simulation Grid button
    const isSimOrReview = session.mode !== "practice" || session.isReview;
    document.getElementById("btn-toggle-grid").hidden = !isSimOrReview;
    if (!isSimOrReview) {
      document.getElementById("q-grid-panel").hidden = true;
    } else {
      renderQuestionGrid();
    }

    // Flag button
    const flagged = isFlagged(q.id);
    const flagBtn = document.getElementById("btn-flag");
    flagBtn.setAttribute("aria-pressed", String(flagged));
    document.getElementById("flag-label").textContent = flagged ? "מסומנת בדגל" : "סמן בדגל";

    // Stem
    setMedicalHTML(document.getElementById("q-stem"), q.stem);

    // Options
    const optWrap = document.getElementById("q-options");
    optWrap.innerHTML = "";
    const correctDisplayIdx = item.optionOrder.indexOf(q.answer);

    item.optionOrder.forEach((origIdx, dispIdx) => {
      const row = document.createElement("div");
      row.className = "option-row" + (item.struck.has(dispIdx) ? " struck" : "");
      row.setAttribute("role", "listitem");

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";
      btn.disabled = showFeedback;

      if (showFeedback) {
        if (dispIdx === correctDisplayIdx) btn.classList.add("correct");
        else if (dispIdx === item.selectedDisplayIdx) btn.classList.add("wrong");
      } else if (dispIdx === item.selectedDisplayIdx) {
        btn.classList.add("selected");
      }

      const letter = document.createElement("span");
      letter.className = "option-letter";
      letter.textContent = HEBREW_LETTERS[dispIdx];

      const textSpan = document.createElement("span");
      textSpan.className = "option-text medical-text";
      setMedicalText(textSpan, q.options[origIdx]);

      btn.appendChild(letter);
      btn.appendChild(textSpan);
      btn.addEventListener("click", () => handleSelectOption(dispIdx));

      const strikeBtn = document.createElement("button");
      strikeBtn.type = "button";
      strikeBtn.className = "strike-btn";
      strikeBtn.title = item.struck.has(dispIdx) ? "בטל מחיקה" : "מחק אפשרות";
      strikeBtn.setAttribute("aria-label", `מחיקת אפשרות ${HEBREW_LETTERS[dispIdx]}`);
      strikeBtn.textContent = "✕";
      strikeBtn.disabled = showFeedback;
      strikeBtn.addEventListener("click", () => {
        if (item.struck.has(dispIdx)) item.struck.delete(dispIdx);
        else item.struck.add(dispIdx);
        row.classList.toggle("struck");
        persistActiveSession();
      });

      row.appendChild(btn);
      row.appendChild(strikeBtn);
      optWrap.appendChild(row);
    });

    // Explanation panel
    const workspace = document.getElementById("q-workspace");
    const expPanel = document.getElementById("q-explanation-panel");
    if (showFeedback) {
      workspace.classList.add("has-explanation");
      expPanel.hidden = false;
      renderExplanation(item, correctDisplayIdx);
    } else {
      workspace.classList.remove("has-explanation");
      expPanel.hidden = true;
    }

    // Bottom navigation buttons
    const btnPrev = document.getElementById("btn-prev");
    const btnNext = document.getElementById("btn-next");
    const btnSubmit = document.getElementById("btn-submit-sim");
    const btnFinishReview = document.getElementById("btn-finish-review");

    btnPrev.disabled = session.index === 0;
    btnFinishReview.hidden = !session.isReview;
    if (session.isReview) {
      btnFinishReview.textContent =
        session.returnTo === "daily"
          ? "חזרה לסיכום היומי"
          : session.returnTo === "home"
          ? "חזרה למסך הבית"
          : "חזרה לתוצאות";
    }

    if (session.isReview) {
      btnSubmit.hidden = true;
      btnNext.hidden = false;
      btnNext.disabled = session.index === total - 1;
      btnNext.textContent = "הבאה ←";
    } else if (session.mode === "practice") {
      btnSubmit.hidden = true;
      btnNext.hidden = false;
      btnNext.disabled = false;
      btnNext.textContent = session.index === total - 1 ? "סיום וצפייה בתוצאות" : "הבאה ←";
    } else {
      btnSubmit.hidden = false;
      btnNext.hidden = false;
      btnNext.disabled = session.index === total - 1;
      btnNext.textContent = "הבאה ←";
    }

    requestAnimationFrame(() => syncAndRedrawAllInk());
  }

  function handleSelectOption(dispIdx) {
    if (!session || session.isReview) return;
    const item = session.items[session.index];

    if (session.mode === "practice") {
      if (item.locked) return; // Going back never records a new attempt
      item.selectedDisplayIdx = dispIdx;
      item.locked = true;
      const origChoice = item.optionOrder[dispIdx];
      recordAttempt(item.q, origChoice);
      persistActiveSession();
      renderQuestion();
    } else {
      item.selectedDisplayIdx = dispIdx;
      persistActiveSession();
      renderQuestion();
    }
  }

  function renderExplanation(item, correctDisplayIdx) {
    const q = item.q;
    const verdict = document.getElementById("exp-verdict");
    const correctLetter = HEBREW_LETTERS[correctDisplayIdx];

    verdict.className = "exp-verdict";
    if (item.selectedDisplayIdx === null) {
      verdict.classList.add("verdict-unanswered");
      verdict.textContent = `לא נענתה · התשובה הנכונה היא ${correctLetter}`;
    } else if (item.selectedDisplayIdx === correctDisplayIdx) {
      verdict.classList.add("verdict-correct");
      verdict.textContent = `תשובה נכונה! (${correctLetter})`;
    } else {
      verdict.classList.add("verdict-wrong");
      verdict.textContent = `טעות · בחרת ${HEBREW_LETTERS[item.selectedDisplayIdx]}, התשובה הנכונה היא ${correctLetter}`;
    }

    setMedicalText(document.getElementById("exp-takeaway-text"), q.takeaway);
    setMedicalHTML(document.getElementById("exp-full-text"), q.explanation);

    // Optional explanation figures (efig)
    const figsWrap = document.getElementById("exp-figs");
    figsWrap.innerHTML = "";
    if (Array.isArray(q.efig) && q.efig.length > 0) {
      figsWrap.hidden = false;
      q.efig.forEach((fig) => {
        if (!fig || !fig.src) return;
        const wrap = document.createElement("div");
        wrap.className = "exp-fig-item";
        const img = document.createElement("img");
        img.src = fig.src;
        img.alt = fig.cap || "תמונת הסבר";
        img.addEventListener("click", () => openLightbox(fig.src, fig.cap || ""));
        wrap.appendChild(img);
        if (fig.cap) {
          const cap = document.createElement("div");
          cap.className = "exp-fig-cap medical-text";
          setMedicalText(cap, fig.cap);
          wrap.appendChild(cap);
        }
        figsWrap.appendChild(wrap);
      });
    } else {
      figsWrap.hidden = true;
    }

    // Optional visual blocks (vis)
    const visWrap = document.getElementById("exp-vis");
    visWrap.innerHTML = "";
    if (Array.isArray(q.vis) && q.vis.length > 0) {
      visWrap.hidden = false;
      q.vis.forEach((v) => {
        const el = renderVisBlock(v);
        if (el) visWrap.appendChild(el);
      });
    } else {
      visWrap.hidden = true;
    }

    // Why other options are wrong
    const whyList = document.getElementById("exp-why-list");
    whyList.innerHTML = "";
    let hasWhy = false;
    item.optionOrder.forEach((origIdx, dispIdx) => {
      if (origIdx === q.answer) return;
      const reason = q.why[origIdx];
      if (!reason || !reason.trim()) return;
      hasWhy = true;
      const li = document.createElement("li");
      const badge = document.createElement("span");
      badge.className = "why-letter";
      badge.textContent = `${HEBREW_LETTERS[dispIdx]}.`;
      const span = document.createElement("span");
      span.className = "medical-text";
      setMedicalText(span, reason);
      li.appendChild(badge);
      li.appendChild(span);
      whyList.appendChild(li);
    });
    document.getElementById("exp-why-block").hidden = !hasWhy;

    setMedicalText(document.getElementById("exp-source-text"), q.source);
  }

  function renderVisBlock(v) {
    if (!v || typeof v !== "object") return null;
    const card = document.createElement("div");
    card.className = "vis-card";

    if (v.title) {
      const title = document.createElement("div");
      title.className = "vis-title medical-text";
      setMedicalText(title, v.title);
      card.appendChild(title);
    }

    if (v.type === "table" && Array.isArray(v.headers) && Array.isArray(v.rows)) {
      const table = document.createElement("table");
      table.className = "vis-table";
      const thead = document.createElement("thead");
      const trH = document.createElement("tr");
      v.headers.forEach((h) => {
        const th = document.createElement("th");
        setMedicalText(th, String(h));
        trH.appendChild(th);
      });
      thead.appendChild(trH);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");
      v.rows.forEach((r) => {
        const tr = document.createElement("tr");
        r.forEach((cell) => {
          const td = document.createElement("td");
          setMedicalText(td, String(cell));
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      card.appendChild(table);
      return card;
    }

    if (v.type === "threshold" && Array.isArray(v.steps)) {
      const wrap = document.createElement("div");
      wrap.className = "vis-scale";
      v.steps.forEach((st) => {
        const box = document.createElement("div");
        box.className = "vis-scale-step" + (st.level ? ` level-${st.level}` : "");
        const val = document.createElement("span");
        val.className = "vis-scale-val medical-text";
        setMedicalText(val, st.value || "");
        const desc = document.createElement("span");
        desc.className = "vis-scale-desc medical-text";
        setMedicalText(desc, st.label || "");
        box.appendChild(val);
        box.appendChild(desc);
        wrap.appendChild(box);
      });
      card.appendChild(wrap);
      return card;
    }

    if ((v.type === "flowchart" || v.type === "timeline") && Array.isArray(v.steps)) {
      const wrap = document.createElement("div");
      wrap.className = "vis-flow";
      v.steps.forEach((st, idx) => {
        const box = document.createElement("div");
        box.className = "vis-flow-step medical-text";
        setMedicalText(box, typeof st === "string" ? st : `${st.label || ""}${st.detail ? ": " + st.detail : ""}`);
        wrap.appendChild(box);
        if (idx < v.steps.length - 1) {
          const arrow = document.createElement("div");
          arrow.className = "vis-flow-arrow";
          arrow.textContent = "↓";
          wrap.appendChild(arrow);
        }
      });
      card.appendChild(wrap);
      return card;
    }

    return null;
  }

  function renderQuestionGrid() {
    const grid = document.getElementById("q-grid-buttons");
    grid.innerHTML = "";
    session.items.forEach((it, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "grid-num-btn";
      b.textContent = String(idx + 1);
      if (idx === session.index) b.classList.add("current");
      if (isFlagged(it.q.id)) b.classList.add("flagged");

      if (session.isReview) {
        const correctDisp = it.optionOrder.indexOf(it.q.answer);
        if (it.selectedDisplayIdx === correctDisp) b.classList.add("rev-correct");
        else b.classList.add("rev-wrong");
      } else if (it.selectedDisplayIdx !== null) {
        b.classList.add("answered");
      }

      b.addEventListener("click", () => {
        session.index = idx;
        persistActiveSession();
        renderQuestion();
      });
      grid.appendChild(b);
    });
  }

  /* -------------------- Finishing & Results -------------------- */
  function finishSimulation() {
    if (!session) return;
    clearTimer();
    session.finishedAt = Date.now();

    if (session.mode !== "practice") {
      session.items.forEach((it) => {
        if (it.selectedDisplayIdx !== null) {
          recordAttempt(it.q, it.optionOrder[it.selectedDisplayIdx]);
        }
      });
    }

    const total = session.items.length;
    let correct = 0;
    session.items.forEach((it) => {
      const correctDisp = it.optionOrder.indexOf(it.q.answer);
      if (it.selectedDisplayIdx === correctDisp) correct++;
    });

    userState.tests.unshift({
      id: `test_${Date.now()}`,
      date: new Date().toISOString(),
      mode: session.mode,
      total,
      correct,
      durationSec: Math.round((session.finishedAt - session.startedAt) / 1000),
      items: session.items.map((it) => ({
        qId: it.q.id,
        optionOrder: it.optionOrder,
        selectedDisplayIdx: it.selectedDisplayIdx
      }))
    });
    if (userState.tests.length > 30) userState.tests.length = 30;
    clearActiveSession();

    renderResults();
    showView("results");
  }

  function renderResults() {
    if (!session) return;
    const total = session.items.length;
    let correct = 0;
    const byCat = {};
    const byDiff = {};
    const mistakes = [];

    session.items.forEach((it) => {
      const correctDisp = it.optionOrder.indexOf(it.q.answer);
      const isRight = it.selectedDisplayIdx === correctDisp;
      if (isRight) correct++;
      else mistakes.push(it.q);

      if (!byCat[it.q.category]) byCat[it.q.category] = { total: 0, correct: 0 };
      byCat[it.q.category].total++;
      if (isRight) byCat[it.q.category].correct++;

      if (!byDiff[it.q.difficulty]) byDiff[it.q.difficulty] = { total: 0, correct: 0 };
      byDiff[it.q.difficulty].total++;
      if (isRight) byDiff[it.q.difficulty].correct++;
    });

    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const durSec = Math.max(1, Math.round(((session.finishedAt || Date.now()) - session.startedAt) / 1000));
    const durMin = Math.floor(durSec / 60);
    const durRem = durSec % 60;

    document.getElementById("res-percent").textContent = `${pct}%`;
    document.getElementById("res-fraction").textContent = `${correct} / ${total}`;
    document.getElementById("res-title").textContent = `סיכום ${MODE_LABELS[session.mode]}`;
    document.getElementById("res-subtitle").textContent =
      `משך זמן: ${durMin} דק׳ ו-${durRem} שנ׳ · ${mistakes.length} שאלות שגויות או לא נענו`;

    const retryBtn = document.getElementById("btn-retry-mistakes");
    retryBtn.disabled = mistakes.length === 0;
    retryBtn.onclick = () => {
      if (mistakes.length) startSession(mistakes, "retry", true, builderState.shuffleOptions, { ignoreLimit: true });
    };

    const catWrap = document.getElementById("res-by-category");
    catWrap.innerHTML = "";
    Object.entries(byCat).forEach(([catId, stats]) => {
      const catObj = CATEGORY_MAP.get(catId);
      catWrap.appendChild(createBreakdownRow(catObj ? catObj.label : catId, stats.correct, stats.total));
    });

    const diffWrap = document.getElementById("res-by-difficulty");
    diffWrap.innerHTML = "";
    ["easy", "medium", "hard"].forEach((d) => {
      if (!byDiff[d]) return;
      diffWrap.appendChild(createBreakdownRow(DIFF_LABELS[d], byDiff[d].correct, byDiff[d].total));
    });

    const gistWrap = document.getElementById("res-gist-list");
    gistWrap.innerHTML = "";
    session.items.forEach((it, idx) => {
      const correctDisp = it.optionOrder.indexOf(it.q.answer);
      const isRight = it.selectedDisplayIdx === correctDisp;
      const skipped = it.selectedDisplayIdx === null;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "gist-item";
      const badge = document.createElement("span");
      badge.className = "gist-badge " + (skipped ? "skip" : isRight ? "ok" : "bad");
      badge.textContent = skipped ? "–" : isRight ? "✓" : "✕";

      const textWrap = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = `שאלה ${idx + 1}: `;
      const span = document.createElement("span");
      span.className = "medical-text";
      setMedicalText(span, it.q.gist);
      textWrap.appendChild(strong);
      textWrap.appendChild(span);

      btn.appendChild(badge);
      btn.appendChild(textWrap);
      btn.addEventListener("click", () => {
        session.isReview = true;
        session.returnTo = "results";
        session.index = idx;
        showView("question");
        renderQuestion();
      });
      gistWrap.appendChild(btn);
    });
  }

  function createBreakdownRow(label, correct, total) {
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <div class="breakdown-label-row">
        <span>${label}</span>
        <strong>${correct}/${total} (${pct}%)</strong>
      </div>
      <div class="breakdown-bar">
        <div class="breakdown-bar-fill" style="width: ${pct}%"></div>
      </div>
    `;
    return row;
  }

  /* -------------------- Daily Summary View (Stage b) -------------------- */
  function getValidTodayMistakeQuestions() {
    const ids = userState.dailyMistakes[todayKey()] || [];
    return ids.map((id) => questionById.get(id)).filter(Boolean);
  }

  function renderDailySummary() {
    const today = todayKey();
    const mistakes = getValidTodayMistakeQuestions();
    const newTodayCount = (userState.dailyNew[today] || []).filter((id) => questionById.has(id)).length;

    const dateLabel = new Date().toLocaleDateString("he-IL", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    });
    document.getElementById("daily-subtitle").textContent =
      `${dateLabel} · ${newTodayCount} שאלות חדשות היום · ${mistakes.length} טעויות לסקירה`;

    const btnPractice = document.getElementById("btn-practice-daily-mistakes");
    btnPractice.disabled = mistakes.length === 0;
    btnPractice.textContent = `תרגל את טעויות היום (${mistakes.length})`;
    btnPractice.onclick = () => {
      if (mistakes.length) startSession(mistakes, "practice", true, builderState.shuffleOptions, { ignoreLimit: true });
    };

    const list = document.getElementById("daily-mistakes-list");
    list.innerHTML = "";

    if (mistakes.length === 0) {
      const card = document.createElement("div");
      card.className = "card empty-state";
      card.textContent = "אין טעויות רשומות להיום! כל הכבוד — או שטרם ענית על שאלות היום.";
      list.appendChild(card);
      return;
    }

    mistakes.forEach((q) => {
      const card = document.createElement("div");
      card.className = "card daily-mistake-card";

      const head = document.createElement("div");
      head.className = "daily-mistake-head";

      const badges = document.createElement("div");
      badges.className = "daily-mistake-badges";

      const catObj = CATEGORY_MAP.get(q.category);
      const catPill = document.createElement("span");
      catPill.className = "pill pill-teal";
      catPill.textContent = catObj ? catObj.label : q.category;
      badges.appendChild(catPill);

      const diffPill = document.createElement("span");
      diffPill.className = "pill pill-muted";
      diffPill.textContent = DIFF_LABELS[q.difficulty] || q.difficulty;
      badges.appendChild(diffPill);

      if (q.topic) {
        const topicEl = document.createElement("strong");
        topicEl.className = "medical-text";
        setMedicalText(topicEl, q.topic);
        badges.appendChild(topicEl);
      }

      const btnFull = document.createElement("button");
      btnFull.type = "button";
      btnFull.className = "btn btn-sm btn-outline";
      btnFull.textContent = "הצג הסבר מלא";
      btnFull.addEventListener("click", () => {
        const att = userState.attempts[q.id];
        clearTimer();
        session = {
          mode: "practice",
          isReview: true,
          returnTo: "daily",
          items: [
            {
              q,
              optionOrder: [0, 1, 2, 3, 4],
              selectedDisplayIdx: att && typeof att.lastAnswer === "number" ? att.lastAnswer : null,
              locked: true,
              struck: new Set()
            }
          ],
          index: 0,
          startedAt: Date.now(),
          finishedAt: Date.now(),
          remainingSec: null
        };
        showView("question");
        renderQuestion();
      });

      head.appendChild(badges);
      head.appendChild(btnFull);

      const stemP = document.createElement("p");
      stemP.className = "daily-mistake-stem medical-text";
      const preview = q._stemPlain.length > 220 ? q._stemPlain.slice(0, 220) + "…" : q._stemPlain;
      setMedicalText(stemP, preview);

      const ansBox = document.createElement("div");
      ansBox.className = "daily-answer-box";
      const ansTitle = document.createElement("strong");
      ansTitle.textContent = "התשובה הנכונה:";
      const ansText = document.createElement("span");
      ansText.className = "medical-text";
      setMedicalText(ansText, q.options[q.answer]);
      ansBox.appendChild(ansTitle);
      ansBox.appendChild(ansText);

      const tkBox = document.createElement("div");
      tkBox.className = "daily-takeaway-box";
      const tkTitle = document.createElement("strong");
      tkTitle.textContent = "שורה תחתונה:";
      const tkText = document.createElement("span");
      tkText.className = "medical-text";
      setMedicalText(tkText, q.takeaway);
      tkBox.appendChild(tkTitle);
      tkBox.appendChild(tkText);

      card.appendChild(head);
      card.appendChild(stemP);
      card.appendChild(ansBox);
      card.appendChild(tkBox);
      list.appendChild(card);
    });
  }

  /* -------------------- View Switching, Modals, Theme, Backup -------------------- */
  function showView(name) {
    document.getElementById("view-home").hidden = name !== "home";
    document.getElementById("view-question").hidden = name !== "question";
    document.getElementById("view-results").hidden = name !== "results";
    document.getElementById("view-daily").hidden = name !== "daily";
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.getElementById("theme-label").textContent = theme === "dark" ? "בהיר" : "כהה";
    userState.theme = theme;
    saveUserState();
    syncAndRedrawAllInk();
  }

  function openLightbox(src, cap) {
    document.getElementById("lightbox-img").src = src;
    setMedicalText(document.getElementById("lightbox-cap"), cap || "");
    document.getElementById("lightbox").hidden = false;
  }

  function exportProgress() {
    const blob = new Blob([JSON.stringify(userState, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gastro-progress-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("קובץ הגיבוי הורד בהצלחה.");
  }

  function importProgress(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== "object" || !parsed.attempts) {
          throw new Error("מבנה קובץ לא תקין");
        }
        userState = Object.assign(defaultUserState(), parsed);
        saveUserState();
        applyTheme(userState.theme || "light");
        renderHome();
        showToast("ההתקדמות שוחזרה בהצלחה.");
      } catch (err) {
        showToast(`שגיאה בשחזור הקובץ: ${err.message}`);
      }
    };
    reader.readAsText(file);
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  /* -------------------- Event Listeners -------------------- */
  function bindEvents() {
    function exitToHome() {
      if (session && !session.isReview && !document.getElementById("view-question").hidden) {
        const allAnswered = session.items.length > 0 && session.items.every((it) => it.selectedDisplayIdx !== null);
        if (session.finishedAt || (session.mode === "practice" && allAnswered)) {
          clearActiveSession();
        } else {
          persistActiveSession();
          showToast("המבחן נשמר — ניתן להמשיך ממסך הבית.");
        }
      }
      clearTimer();
      renderHome();
      showView("home");
    }

    document.getElementById("btn-logo-home").addEventListener("click", exitToHome);

    document.getElementById("btn-daily-summary").addEventListener("click", () => {
      if (session && !session.isReview && !document.getElementById("view-question").hidden) {
        persistActiveSession();
      }
      clearTimer();
      renderDailySummary();
      showView("daily");
    });

    document.getElementById("btn-theme").addEventListener("click", () => {
      applyTheme(userState.theme === "dark" ? "light" : "dark");
    });

    document.getElementById("btn-export").addEventListener("click", exportProgress);
    document.getElementById("btn-import").addEventListener("click", () => {
      document.getElementById("input-import-file").click();
    });
    document.getElementById("input-import-file").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importProgress(file);
      e.target.value = "";
    });

    // Resume Banner
    document.getElementById("btn-resume-session").addEventListener("click", resumeSavedSession);
    document.getElementById("btn-discard-session").addEventListener("click", () => {
      if (!confirm("למחוק את המבחן הפתוח?")) return;
      clearActiveSession();
      renderResumeBanner();
      showToast("המבחן הפתוח נמחק.");
    });

    // Search
    const searchInput = document.getElementById("input-search");
    searchInput.addEventListener("input", (e) => runSearch(e.target.value));
    document.getElementById("btn-clear-search").addEventListener("click", () => {
      searchInput.value = "";
      runSearch("");
      searchInput.focus();
    });
    document.getElementById("btn-practice-search").addEventListener("click", () => {
      if (currentSearchMatches.length) {
        startSession(currentSearchMatches, "practice", builderState.shuffleQuestions, builderState.shuffleOptions, { ignoreLimit: true });
      }
    });
    document.getElementById("btn-sim-search").addEventListener("click", () => {
      if (currentSearchMatches.length) {
        startSession(currentSearchMatches, "untimed", builderState.shuffleQuestions, builderState.shuffleOptions, { ignoreLimit: true });
      }
    });

    // Category progress toggle
    document.getElementById("btn-toggle-empty-cats").addEventListener("click", () => {
      showEmptyCategories = !showEmptyCategories;
      renderCategoryProgressTable();
    });

    // Validation banner
    document.getElementById("btn-show-errors").addEventListener("click", () => {
      document.getElementById("errors-modal").hidden = false;
    });
    document.getElementById("btn-dismiss-errors").addEventListener("click", () => {
      document.getElementById("error-banner").hidden = true;
    });

    // Modals close
    document.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", () => {
        document.getElementById(el.dataset.closeModal).hidden = true;
      });
    });
    document.getElementById("btn-close-lightbox").addEventListener("click", () => {
      document.getElementById("lightbox").hidden = true;
    });

    // Builder: Mode
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        builderState.mode = btn.dataset.mode;
        updateBuilderMatchCount();
      });
    });

    // Builder: Filter
    document.querySelectorAll("#filter-chips .chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#filter-chips .chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        builderState.filter = btn.dataset.filter;
        updateBuilderMatchCount();
      });
    });

    // Builder: Categories all/none
    document.getElementById("btn-cat-all").addEventListener("click", () => {
      builderState.categories = new Set(CATEGORIES.map((c) => c.id));
      renderHome();
    });
    document.getElementById("btn-cat-none").addEventListener("click", () => {
      builderState.categories.clear();
      renderHome();
    });

    // Builder: Difficulty
    document.querySelectorAll("#difficulty-chips .chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#difficulty-chips .chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        builderState.difficulty = btn.dataset.diff;
        updateBuilderMatchCount();
      });
    });

    // Builder: Set
    document.getElementById("select-set").addEventListener("change", (e) => {
      builderState.setId = e.target.value;
      updateBuilderMatchCount();
    });

    // Builder: Count
    document.querySelectorAll("#count-chips .chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#count-chips .chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        builderState.count = btn.dataset.count;
        document.getElementById("custom-count-wrap").hidden = builderState.count !== "custom";
      });
    });
    document.getElementById("input-custom-count").addEventListener("input", (e) => {
      builderState.customCount = parseInt(e.target.value, 10) || 1;
    });

    // Builder: Shuffles
    document.getElementById("chk-shuffle-q").addEventListener("change", (e) => {
      builderState.shuffleQuestions = e.target.checked;
    });
    document.getElementById("chk-shuffle-opt").addEventListener("change", (e) => {
      builderState.shuffleOptions = e.target.checked;
    });

    // Start Test
    document.getElementById("btn-start-test").addEventListener("click", () => {
      const matches = getMatchingQuestions();
      startSession(matches, builderState.mode, builderState.shuffleQuestions, builderState.shuffleOptions);
    });

    // Question Screen Controls
    document.getElementById("btn-flag").addEventListener("click", () => {
      if (!session) return;
      toggleFlag(session.items[session.index].q.id);
      renderQuestion();
    });

    document.getElementById("btn-toggle-grid").addEventListener("click", () => {
      const panel = document.getElementById("q-grid-panel");
      panel.hidden = !panel.hidden;
    });

    document.getElementById("btn-exit-test").addEventListener("click", exitToHome);

    document.getElementById("btn-prev").addEventListener("click", () => {
      if (!session || session.index <= 0) return;
      session.index--;
      persistActiveSession();
      renderQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("btn-next").addEventListener("click", () => {
      if (!session) return;
      if (session.index < session.items.length - 1) {
        session.index++;
        persistActiveSession();
        renderQuestion();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (session.mode === "practice" && !session.isReview) {
        finishSimulation();
      }
    });

    document.getElementById("btn-submit-sim").addEventListener("click", () => {
      if (!session) return;
      const unanswered = session.items.filter((it) => it.selectedDisplayIdx === null).length;
      const msg =
        unanswered > 0
          ? `נותרו ${unanswered} שאלות ללא תשובה. להגיש את המבחן כעת?`
          : "להגיש את המבחן ולצפות בתוצאות?";
      if (confirm(msg)) finishSimulation();
    });

    document.getElementById("btn-finish-review").addEventListener("click", () => {
      if (!session) {
        showView("home");
        return;
      }
      if (session.returnTo === "daily") {
        renderDailySummary();
        showView("daily");
      } else if (session.returnTo === "home") {
        renderHome();
        showView("home");
      } else {
        showView("results");
      }
    });

    // Results Screen Controls
    document.getElementById("btn-review-all").addEventListener("click", () => {
      if (!session) return;
      session.isReview = true;
      session.returnTo = "results";
      session.index = 0;
      showView("question");
      renderQuestion();
    });

    document.getElementById("btn-res-daily").addEventListener("click", () => {
      renderDailySummary();
      showView("daily");
    });

    document.getElementById("btn-res-home").addEventListener("click", () => {
      renderHome();
      showView("home");
    });

    // Daily Summary Controls
    document.getElementById("btn-daily-home").addEventListener("click", () => {
      renderHome();
      showView("home");
    });

    // Keyboard shortcuts: 1-5 to answer, Enter for next
    document.addEventListener("keydown", (e) => {
      if (document.getElementById("view-question").hidden || !session) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key >= "1" && e.key <= "5") {
        const idx = parseInt(e.key, 10) - 1;
        handleSelectOption(idx);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const nextBtn = document.getElementById("btn-next");
        if (!nextBtn.hidden && !nextBtn.disabled) nextBtn.click();
      } else if (e.key === "Escape") {
        document.getElementById("lightbox").hidden = true;
        document.getElementById("errors-modal").hidden = true;
        document.getElementById("sync-modal").hidden = true;
      }
    });
  }

  /* -------------------- Offline PWA & Update Flow (Stage c) -------------------- */
  let waitingWorker = null;

  function updateOnlineStatus() {
    const banner = document.getElementById("offline-banner");
    if (!banner) return;
    banner.hidden = navigator.onLine !== false;
  }

  function showUpdateBanner(worker) {
    waitingWorker = worker;
    const banner = document.getElementById("update-banner");
    if (banner) banner.hidden = false;
  }

  function collectQuestionImageUrls() {
    const urls = new Set();
    const imgSrcRe = /<img[^>]+src=["']([^"']+)["']/gi;
    allQuestions.forEach((q) => {
      if (Array.isArray(q.efig)) {
        q.efig.forEach((f) => {
          if (f && f.src) urls.add(f.src);
        });
      }
      [q.stem, q.explanation].forEach((htmlStr) => {
        if (!htmlStr) return;
        imgSrcRe.lastIndex = 0;
        let m;
        while ((m = imgSrcRe.exec(htmlStr)) !== null) {
          if (m[1]) urls.add(m[1]);
        }
      });
    });
    return Array.from(urls);
  }

  function precacheQuestionImages() {
    if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) return;
    const urls = collectQuestionImageUrls();
    if (urls.length > 0) {
      navigator.serviceWorker.controller.postMessage({ type: "CACHE_URLS", urls });
    }
  }

  function initPWA() {
    updateOnlineStatus();
    window.addEventListener("online", () => {
      updateOnlineStatus();
      showToast("חזרת למצב מקוון.");
    });
    window.addEventListener("offline", updateOnlineStatus);

    const applyBtn = document.getElementById("btn-apply-update");
    const dismissBtn = document.getElementById("btn-dismiss-update");
    if (applyBtn) {
      applyBtn.addEventListener("click", () => {
        if (waitingWorker) {
          waitingWorker.postMessage({ type: "SKIP_WAITING" });
        } else {
          window.location.reload();
        }
      });
    }
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        const b = document.getElementById("update-banner");
        if (b) b.hidden = true;
      });
    }

    if (!("serviceWorker" in navigator)) return;

    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) {
        showUpdateBanner(null);
      }
      hadController = true;
    });

    navigator.serviceWorker
      .register("./sw.js", { updateViaCache: "none" })
      .then((reg) => {
        try { reg.update(); } catch (_) {}
        if (reg.waiting && navigator.serviceWorker.controller) {
          showUpdateBanner(reg.waiting);
        }
        reg.addEventListener("updatefound", () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
              showUpdateBanner(newWorker);
            }
          });
        });
      })
      .catch(() => {
        // Service worker registration skipped (e.g. file:// protocol)
      });
  }

  /* -------------------- Apple Pencil Annotations (Stage d — session-only) -------------------- */
  let pencilTool = "highlighter"; // highlighter | pen | eraser | off
  let inkHistoryStack = [];       // [{ key, stroke }] for undo on current question
  const inkSurfaces = [];

  function getSessionAnnotations() {
    if (!session) return null;
    if (!session.annotations) session.annotations = new Map();
    return session.annotations;
  }

  function currentInkKey(surfaceId) {
    if (!session || !session.items[session.index]) return null;
    return `${session.items[session.index].q.id}:${surfaceId}`;
  }

  function getStrokeStyle(tool) {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    if (tool === "highlighter") {
      return {
        color: isDark ? "rgba(250, 204, 21, 0.30)" : "rgba(250, 204, 21, 0.42)",
        width: 18,
        composite: "source-over"
      };
    }
    if (tool === "eraser") {
      return {
        color: "rgba(0,0,0,1)",
        width: 22,
        composite: "destination-out"
      };
    }
    // pen
    return {
      color: isDark ? "#60a5fa" : "#1d4ed8",
      width: 2.5,
      composite: "source-over"
    };
  }

  function resizeCanvasToHost(surface) {
    const rect = surface.host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (surface.width !== w || surface.height !== h || surface.dpr !== dpr) {
      surface.width = w;
      surface.height = h;
      surface.dpr = dpr;
      surface.canvas.width = Math.round(w * dpr);
      surface.canvas.height = Math.round(h * dpr);
      surface.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function drawStrokeOnCtx(ctx, stroke, w, h) {
    if (!stroke.points || stroke.points.length === 0) return;
    const style = getStrokeStyle(stroke.tool);
    ctx.save();
    ctx.globalCompositeOperation = style.composite;
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const pts = stroke.points;
    if (pts.length === 1) {
      const p = pts[0];
      const radius = (style.width * (p.p || 1)) / 2;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, Math.max(1, radius), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = ((prev.x + curr.x) / 2) * w;
      const midY = ((prev.y + curr.y) / 2) * h;
      ctx.lineWidth = stroke.tool === "pen" ? style.width * (0.7 + 0.6 * (curr.p || 0.5)) : style.width;
      ctx.quadraticCurveTo(prev.x * w, prev.y * h, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * w, last.y * h);
    ctx.stroke();
    ctx.restore();
  }

  function redrawSurface(surface) {
    resizeCanvasToHost(surface);
    const { ctx, width, height } = surface;
    ctx.clearRect(0, 0, width, height);

    const ann = getSessionAnnotations();
    const key = currentInkKey(surface.id);
    if (!ann || !key) return;
    const strokes = ann.get(key) || [];
    strokes.forEach((st) => drawStrokeOnCtx(ctx, st, width, height));
  }

  function syncAndRedrawAllInk() {
    inkSurfaces.forEach((surface) => {
      if (!surface.host.hidden) redrawSurface(surface);
    });
  }

  function getInteractiveBlockTarget(target) {
    if (!target || typeof target.closest !== "function") return null;
    // Strike-out (✕) buttons, links, inputs, images, and non-option buttons always receive native taps
    return target.closest("button:not(.option-btn), a, input, select, textarea, img");
  }

  function shouldAcceptInkPointer(e) {
    if (pencilTool === "off" || !session) return false;
    // Fingers ("touch") NEVER draw — they always scroll and tap answers normally
    if (e.pointerType === "touch") return false;
    // Apple Pencil ("pen"): allow native taps on strike-out & UI controls; allow tap-vs-drag on .option-btn
    if (e.pointerType === "pen") {
      return !getInteractiveBlockTarget(e.target);
    }
    // Desktop mouse: allow drawing on text/blank areas without blocking buttons/inputs/images
    if (e.pointerType === "mouse" && e.button === 0) {
      const interactive = e.target && e.target.closest("button, a, input, select, textarea, img");
      return !interactive;
    }
    return false;
  }

  const PEN_TAP_DRAG_THRESHOLD_PX = 10;

  function setupInkSurface(id, hostId, canvasId) {
    const host = document.getElementById(hostId);
    const canvas = document.getElementById(canvasId);
    if (!host || !canvas) return;
    const ctx = canvas.getContext("2d");

    const surface = {
      id,
      host,
      canvas,
      ctx,
      width: 0,
      height: 0,
      dpr: 1,
      activePointerId: null,
      activeStroke: null,
      pendingTap: null,
      suppressClickUntil: 0,
      suppressClickBtn: null,
      isDispatchingPenClick: false
    };
    inkSurfaces.push(surface);

    // Guard against duplicate native clicks after programmatic pen-tap selection or after dragging over an option
    host.addEventListener(
      "click",
      (e) => {
        if (surface.isDispatchingPenClick) return;
        if (surface.suppressClickBtn && performance.now() < surface.suppressClickUntil) {
          const optBtn = e.target && e.target.closest ? e.target.closest(".option-btn") : null;
          if (optBtn && optBtn === surface.suppressClickBtn) {
            e.preventDefault();
            e.stopImmediatePropagation();
            surface.suppressClickBtn = null;
          }
        }
      },
      true
    );

    // Prevent iPadOS Safari from scrolling ONLY when touch is Apple Pencil (stylus) on drawable areas, never on strike/UI buttons or fingers
    host.addEventListener(
      "touchstart",
      (e) => {
        if (pencilTool === "off") return;
        if (getInteractiveBlockTarget(e.target)) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].touchType === "stylus") {
            e.preventDefault();
            break;
          }
        }
      },
      { passive: false }
    );
    host.addEventListener(
      "touchmove",
      (e) => {
        if (pencilTool === "off") return;
        if (getInteractiveBlockTarget(e.target)) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].touchType === "stylus") {
            e.preventDefault();
            break;
          }
        }
      },
      { passive: false }
    );

    function commitStroke(key, ann, tool, initialPoint, pointerId) {
      const stroke = { tool, points: [initialPoint] };
      if (!ann.has(key)) ann.set(key, []);
      ann.get(key).push(stroke);
      inkHistoryStack.push({ key, stroke });

      surface.activePointerId = pointerId;
      surface.activeStroke = stroke;
      host.classList.add("pen-drawing");
      try {
        host.setPointerCapture(pointerId);
      } catch {
        // Ignore if capture not supported
      }
      return stroke;
    }

    host.addEventListener("pointerdown", (e) => {
      if (!shouldAcceptInkPointer(e)) return;
      const key = currentInkKey(surface.id);
      const ann = getSessionAnnotations();
      if (!key || !ann) return;

      e.preventDefault();
      resizeCanvasToHost(surface);
      const rect = host.getBoundingClientRect();
      const x = (e.clientX - rect.left) / Math.max(1, rect.width);
      const y = (e.clientY - rect.top) / Math.max(1, rect.height);
      const p = typeof e.pressure === "number" && e.pressure > 0 ? e.pressure : 0.5;

      // On active answer options with Apple Pencil (highlighter/pen), distinguish quick tap (select answer) from drag (highlight/write)
      const optionBtn =
        e.pointerType === "pen" && pencilTool !== "eraser" && e.target && e.target.closest
          ? e.target.closest(".option-btn")
          : null;

      if (optionBtn && !optionBtn.disabled) {
        surface.activePointerId = e.pointerId;
        surface.activeStroke = null;
        surface.pendingTap = {
          btn: optionBtn,
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPoint: { x, y, p },
          key,
          tool: pencilTool
        };
        try {
          host.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture not supported
        }
        return;
      }

      commitStroke(key, ann, pencilTool, { x, y, p }, e.pointerId);
      redrawSurface(surface);
    });

    host.addEventListener("pointermove", (e) => {
      if (surface.activePointerId !== e.pointerId) return;

      if (surface.pendingTap && surface.pendingTap.pointerId === e.pointerId) {
        const dist = Math.hypot(
          e.clientX - surface.pendingTap.startClientX,
          e.clientY - surface.pendingTap.startClientY
        );
        if (dist < PEN_TAP_DRAG_THRESHOLD_PX) return;

        // Movement exceeded threshold — convert pending tap into a real ink stroke without selecting the option
        const tap = surface.pendingTap;
        const ann = getSessionAnnotations();
        surface.pendingTap = null;
        surface.suppressClickBtn = tap.btn;
        surface.suppressClickUntil = performance.now() + 500;
        if (!ann) {
          surface.activePointerId = null;
          return;
        }
        commitStroke(tap.key, ann, tap.tool, tap.startPoint, e.pointerId);
      }

      if (!surface.activeStroke) return;
      e.preventDefault();
      const rect = host.getBoundingClientRect();
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
      events.forEach((ev) => {
        const x = (ev.clientX - rect.left) / Math.max(1, rect.width);
        const y = (ev.clientY - rect.top) / Math.max(1, rect.height);
        const p = typeof ev.pressure === "number" && ev.pressure > 0 ? ev.pressure : 0.5;
        surface.activeStroke.points.push({ x, y, p });
      });
      redrawSurface(surface);
    });

    function endStroke(e) {
      if (surface.activePointerId !== e.pointerId) return;

      const tap = surface.pendingTap && surface.pendingTap.pointerId === e.pointerId ? surface.pendingTap : null;
      surface.pendingTap = null;
      surface.activePointerId = null;
      surface.activeStroke = null;
      host.classList.remove("pen-drawing");
      try {
        host.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      if (tap && e.type === "pointerup" && !tap.btn.disabled) {
        // Clean Apple Pencil tap on an answer option -> select it without leaving an ink dot
        surface.suppressClickBtn = tap.btn;
        surface.suppressClickUntil = performance.now() + 400;
        surface.isDispatchingPenClick = true;
        try {
          tap.btn.click();
        } finally {
          surface.isDispatchingPenClick = false;
        }
      }
    }

    host.addEventListener("pointerup", endStroke);
    host.addEventListener("pointercancel", endStroke);

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (!host.hidden) redrawSurface(surface);
      });
      ro.observe(host);
    }
  }

  function initPencilAnnotations() {
    setupInkSurface("main", "q-col-main", "ink-canvas-main");
    setupInkSurface("exp", "q-explanation-panel", "ink-canvas-exp");

    document.querySelectorAll("[data-pencil-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-pencil-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        pencilTool = btn.dataset.pencilTool;
      });
    });

    const undoBtn = document.getElementById("btn-pencil-undo");
    if (undoBtn) undoBtn.addEventListener("click", () => {
      const ann = getSessionAnnotations();
      if (!ann || !session) return;
      const qId = session.items[session.index].q.id;
      for (let i = inkHistoryStack.length - 1; i >= 0; i--) {
        if (inkHistoryStack[i].key.startsWith(`${qId}:`)) {
          const entry = inkHistoryStack.splice(i, 1)[0];
          const list = ann.get(entry.key);
          if (list) {
            const idx = list.indexOf(entry.stroke);
            if (idx !== -1) list.splice(idx, 1);
          }
          syncAndRedrawAllInk();
          return;
        }
      }
    });

    const clearBtn = document.getElementById("btn-pencil-clear");
    if (clearBtn) clearBtn.addEventListener("click", () => {
      const ann = getSessionAnnotations();
      if (!ann || !session) return;
      const qId = session.items[session.index].q.id;
      ann.delete(`${qId}:main`);
      ann.delete(`${qId}:exp`);
      inkHistoryStack = inkHistoryStack.filter((item) => !item.key.startsWith(`${qId}:`));
      syncAndRedrawAllInk();
    });

    window.addEventListener("resize", () => {
      if (!document.getElementById("view-question").hidden) {
        syncAndRedrawAllInk();
      }
    });
  }

  /* -------------------- Optional Supabase Multi-Device Sync (Stage e) -------------------- */
  const SYNC_STORAGE_KEY = "gastro_qbank_sync_v1";
  let syncConfig = loadSyncConfig();
  let syncDebounceTimer = null;
  let isSyncing = false;

  function loadSyncConfig() {
    try {
      const raw = localStorage.getItem(SYNC_STORAGE_KEY);
      if (!raw) return { url: "", anonKey: "", accessToken: "", refreshToken: "", userId: "", email: "", lastSyncAt: "" };
      return Object.assign({ url: "", anonKey: "", accessToken: "", refreshToken: "", userId: "", email: "", lastSyncAt: "" }, JSON.parse(raw));
    } catch {
      return { url: "", anonKey: "", accessToken: "", refreshToken: "", userId: "", email: "", lastSyncAt: "" };
    }
  }

  function saveSyncConfig() {
    try {
      localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(syncConfig));
    } catch {
      // Ignore storage failure
    }
  }

  function isSyncLoggedIn() {
    return Boolean(syncConfig.url && syncConfig.anonKey && syncConfig.accessToken && syncConfig.userId);
  }

  function setSyncStatus(msg, tone = "") {
    const box = document.getElementById("sync-status-box");
    if (!box) return;
    box.className = "sync-status-box" + (tone ? ` ${tone}` : "");
    box.textContent = msg;
  }

  function updateSyncUI() {
    const dot = document.getElementById("sync-dot");
    const authForm = document.getElementById("sync-auth-form");
    const connPanel = document.getElementById("sync-connected-panel");
    const connected = isSyncLoggedIn();

    if (dot) dot.classList.toggle("connected", connected);
    if (authForm) authForm.hidden = connected;
    if (connPanel) connPanel.hidden = !connected;

    if (connected) {
      const last = syncConfig.lastSyncAt ? ` · סנכרון אחרון: ${formatHebrewDateTime(syncConfig.lastSyncAt)}` : "";
      setSyncStatus(`מחובר בתור ${syncConfig.email || "משתמש"}${last}`, "ok");
    } else {
      const urlEl = document.getElementById("sync-url");
      const keyEl = document.getElementById("sync-anon-key");
      const emailEl = document.getElementById("sync-email");
      if (urlEl && syncConfig.url && !urlEl.value) urlEl.value = syncConfig.url;
      if (keyEl && syncConfig.anonKey && !keyEl.value) keyEl.value = syncConfig.anonKey;
      if (emailEl && syncConfig.email && !emailEl.value) emailEl.value = syncConfig.email;
      setSyncStatus("לא מחובר — ההתקדמות נשמרת מקומית בדפדפן זה.");
    }
  }

  function mergeUserStates(localSt, remoteSt) {
    if (!remoteSt || typeof remoteSt !== "object") return localSt;
    const merged = Object.assign(defaultUserState(), localSt);

    // 1. Attempts: keep newest lastAttemptAt per question
    const mergedAttempts = Object.assign({}, remoteSt.attempts || {});
    Object.entries(localSt.attempts || {}).forEach(([qId, locAtt]) => {
      const remAtt = mergedAttempts[qId];
      if (!remAtt) {
        mergedAttempts[qId] = locAtt;
      } else {
        const locTime = Date.parse(locAtt.lastAttemptAt || 0) || 0;
        const remTime = Date.parse(remAtt.lastAttemptAt || 0) || 0;
        mergedAttempts[qId] = locTime >= remTime ? locAtt : remAtt;
      }
    });
    merged.attempts = mergedAttempts;

    // 2. Flagged: union
    merged.flagged = Array.from(new Set([...(remoteSt.flagged || []), ...(localSt.flagged || [])]));

    // 3. Daily maps: union per date
    ["dailyNew", "dailyMistakes"].forEach((field) => {
      const out = Object.assign({}, remoteSt[field] || {});
      Object.entries(localSt[field] || {}).forEach(([day, arr]) => {
        out[day] = Array.from(new Set([...(out[day] || []), ...(Array.isArray(arr) ? arr : [])]));
      });
      merged[field] = out;
    });

    // 4. Recent tests: deduplicate by id, newest first, cap 30
    const byId = new Map();
    [...(remoteSt.tests || []), ...(localSt.tests || [])].forEach((t) => {
      if (t && t.id) byId.set(t.id, t);
    });
    merged.tests = Array.from(byId.values())
      .sort((a, b) => (Date.parse(b.date || 0) || 0) - (Date.parse(a.date || 0) || 0))
      .slice(0, 30);

    // Keep local theme & local activeSession
    merged.theme = localSt.theme || remoteSt.theme || "light";
    merged.activeSession = localSt.activeSession || null;
    return merged;
  }

  async function refreshSupabaseToken() {
    if (!syncConfig.url || !syncConfig.anonKey || !syncConfig.refreshToken) return false;
    const resp = await fetch(`${syncConfig.url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: syncConfig.anonKey
      },
      body: JSON.stringify({ refresh_token: syncConfig.refreshToken })
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    if (!data.access_token) return false;
    syncConfig.accessToken = data.access_token;
    if (data.refresh_token) syncConfig.refreshToken = data.refresh_token;
    if (data.user && data.user.id) syncConfig.userId = data.user.id;
    saveSyncConfig();
    return true;
  }

  async function syncWithSupabase(silent = false) {
    if (!isSyncLoggedIn() || isSyncing) return;
    if (navigator.onLine === false) {
      if (!silent) setSyncStatus("אין חיבור לאינטרנט — הסנכרון יתבצע אוטומטית כשתחזור לרשת.", "err");
      return;
    }

    isSyncing = true;
    if (!silent) setSyncStatus("מסנכרן...");

    const doRequest = async (method, path, body) => {
      const headers = {
        apikey: syncConfig.anonKey,
        Authorization: `Bearer ${syncConfig.accessToken}`,
        "Content-Type": "application/json"
      };
      if (method === "POST") headers.Prefer = "resolution=merge-duplicates";
      return fetch(`${syncConfig.url}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
      });
    };

    try {
      let getResp = await doRequest("GET", `/rest/v1/user_progress?user_id=eq.${encodeURIComponent(syncConfig.userId)}&select=state,updated_at`);
      if (getResp.status === 401) {
        const refreshed = await refreshSupabaseToken();
        if (!refreshed) throw new Error("פג תוקף ההתחברות — יש להתחבר מחדש.");
        getResp = await doRequest("GET", `/rest/v1/user_progress?user_id=eq.${encodeURIComponent(syncConfig.userId)}&select=state,updated_at`);
      }
      if (!getResp.ok) throw new Error(`שגיאת קריאה מהשרת (${getResp.status})`);

      const rows = await getResp.json();
      const remoteState = Array.isArray(rows) && rows[0] ? rows[0].state : null;
      const merged = mergeUserStates(userState, remoteState);

      // Save merged state locally without re-triggering sync loop
      userState = merged;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(userState));

      const putResp = await doRequest("POST", "/rest/v1/user_progress", {
        user_id: syncConfig.userId,
        state: merged,
        updated_at: new Date().toISOString()
      });
      if (!putResp.ok) throw new Error(`שגיאת שמירה לשרת (${putResp.status})`);

      syncConfig.lastSyncAt = new Date().toISOString();
      saveSyncConfig();
      updateSyncUI();
      if (!document.getElementById("view-home").hidden) renderHome();
      if (!silent) showToast("הסנכרון הושלם בהצלחה.");
    } catch (err) {
      if (!silent) setSyncStatus(`שגיאת סנכרון: ${err.message}`, "err");
    } finally {
      isSyncing = false;
    }
  }

  function scheduleCloudSync() {
    if (!isSyncLoggedIn()) return;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncWithSupabase(true);
    }, 2000);
  }

  async function handleSupabaseAuth(mode) {
    const url = (document.getElementById("sync-url").value || "").trim().replace(/\/+$/, "");
    const anonKey = (document.getElementById("sync-anon-key").value || "").trim();
    const email = (document.getElementById("sync-email").value || "").trim();
    const password = document.getElementById("sync-password").value || "";

    if (!url.startsWith("https://") || !anonKey || !email || password.length < 6) {
      setSyncStatus("יש להזין כתובת Supabase תקינה (https://...), מפתח ציבורי, אימייל וסיסמה בת 6 תווים לפחות.", "err");
      return;
    }

    setSyncStatus(mode === "signup" ? "יוצר חשבון..." : "מתחבר...");
    const endpoint = mode === "signup" ? "/auth/v1/signup" : "/auth/v1/token?grant_type=password";

    try {
      const resp = await fetch(`${url}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: anonKey },
        body: JSON.stringify({ email, password })
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error_description || data.msg || data.message || `HTTP ${resp.status}`);
      }

      if (mode === "signup" && !data.access_token) {
        syncConfig.url = url;
        syncConfig.anonKey = anonKey;
        syncConfig.email = email;
        saveSyncConfig();
        setSyncStatus("נשלח אימייל אימות — אשר אותו בתיבת הדואר ולאחר מכן לחץ על התחברות.", "ok");
        return;
      }

      syncConfig = {
        url,
        anonKey,
        accessToken: data.access_token || "",
        refreshToken: data.refresh_token || "",
        userId: (data.user && data.user.id) || "",
        email: (data.user && data.user.email) || email,
        lastSyncAt: ""
      };
      saveSyncConfig();
      document.getElementById("sync-password").value = "";
      updateSyncUI();
      await syncWithSupabase(false);
    } catch (err) {
      setSyncStatus(`שגיאה: ${err.message}`, "err");
    }
  }

  function initOptionalSync() {
    updateSyncUI();

    const btnSync = document.getElementById("btn-sync");
    if (btnSync) {
      btnSync.addEventListener("click", () => {
        updateSyncUI();
        document.getElementById("sync-modal").hidden = false;
      });
    }

    const btnSignIn = document.getElementById("btn-sync-signin");
    const btnSignUp = document.getElementById("btn-sync-signup");
    const btnSyncNow = document.getElementById("btn-sync-now");
    const btnSignOut = document.getElementById("btn-sync-signout");
    const btnClearCfg = document.getElementById("btn-sync-clear-config");

    if (btnSignIn) btnSignIn.addEventListener("click", () => handleSupabaseAuth("signin"));
    if (btnSignUp) btnSignUp.addEventListener("click", () => handleSupabaseAuth("signup"));
    if (btnSyncNow) btnSyncNow.addEventListener("click", () => syncWithSupabase(false));
    if (btnSignOut) {
      btnSignOut.addEventListener("click", () => {
        syncConfig.accessToken = "";
        syncConfig.refreshToken = "";
        syncConfig.userId = "";
        saveSyncConfig();
        updateSyncUI();
        showToast("התנתקת מהסנכרון. הנתונים המקומיים נשמרו.");
      });
    }
    if (btnClearCfg) {
      btnClearCfg.addEventListener("click", () => {
        syncConfig = { url: "", anonKey: "", accessToken: "", refreshToken: "", userId: "", email: "", lastSyncAt: "" };
        saveSyncConfig();
        ["sync-url", "sync-anon-key", "sync-email", "sync-password"].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.value = "";
        });
        updateSyncUI();
        showToast("הגדרות השרת נמחקו.");
      });
    }

    window.addEventListener("online", () => {
      if (isSyncLoggedIn()) syncWithSupabase(true);
    });

    if (isSyncLoggedIn()) {
      syncWithSupabase(true);
    }
  }

  /* -------------------- Init -------------------- */
  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(userState.theme || "light");
    bindEvents();
    initPencilAnnotations();
    initPWA();
    initOptionalSync();
    loadQuestionBank();
  });
})();

/* ==========================================================================
   Gastroenterology & Hepatology Phase A Question Bank — Stage (a)
   Plain JavaScript (ES2020+), zero dependencies, zero build step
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
      version: 1,
      theme: "light",
      attempts: {},     // qId -> { lastAnswer, lastCorrect, attemptsCount, correctCount, firstAttemptDate, lastAttemptAt }
      flagged: [],      // array of qId
      dailyNew: {},     // YYYY-MM-DD -> [qId, ...]
      dailyMistakes: {},// YYYY-MM-DD -> [qId, ...]
      tests: []         // completed tests history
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
  let validationErrors = [];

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

  /* -------------------- Bidi Isolation (Critical) -------------------- */
  // Isolates numbers, ranges (2–3), inequalities+units (≥10 mm), drug/chemical tokens (5-ASA),
  // ratios+units (22/16 mmHg), and Latin abbreviations in mixed Hebrew/English medical text.
  const BIDI_TOKEN_RE =
    /(?:\b\d+-[A-Za-z][A-Za-z0-9-]*\b|\b[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+\b|(?:[≤≥<>±~]\s*)?\d+(?:[.,]\d+)?(?:\s*[\/–—-]\s*\d+(?:[.,]\d+)?)*(?:\s*[%×]|\s*(?:mmHg|mm\s*Hg|mL\/kg\/h|mL\/kg|mg\/dL|mg\/L|mg\/kg|g\/day|g\/d|ng\/mL|IU\/L|U\/L|mEq\/L|mmol\/L|\/µL|\/uL|kPa|cm|mm|mL|mg|g|kg|L|hr|min|sec|h|d|yr|years|months|weeks|days)\b)?)/g;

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
        const token = match[0];
        if (!token.trim()) continue;
        if (match.index > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
        }
        const bdi = document.createElement("bdi");
        bdi.setAttribute("dir", "ltr");
        bdi.className = "ltr-iso";
        bdi.textContent = token;
        frag.appendChild(bdi);
        lastIdx = match.index + token.length;
      }

      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  function setMedicalText(el, text) {
    el.textContent = text || "";
    applyBidiIsolation(el);
  }

  function setMedicalHTML(el, html) {
    el.innerHTML = html || "";
    applyBidiIsolation(el);
    // Make any images clickable to enlarge
    el.querySelectorAll("img").forEach((img) => {
      img.addEventListener("click", () => openLightbox(img.src, img.alt || ""));
    });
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

    let indexData;
    try {
      const res = await fetch("./questions/index.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
    const totalFiles = sets.length;
    let completed = 0;

    const updateProgress = () => {
      const pct = totalFiles === 0 ? 100 : Math.round((completed / totalFiles) * 100);
      loadingText.textContent = `טוען מאגר שאלות: ${completed} מתוך ${totalFiles} קבצים...`;
      loadingBar.style.width = `${pct}%`;
    };
    updateProgress();

    // Parallel worker pool (up to 8 files concurrently)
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
            const resp = await fetch(filePath);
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
              validInSet.push({
                ...rawQ,
                category: normalizeCategory(rawQ.category),
                _setId: setMeta.id,
                _setTitle: data.title || setMeta.title || setMeta.id,
                _setKind: data.kind || setMeta.kind || "practice"
              });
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

    const todayList = userState.dailyNew[todayKey()] || [];
    document.getElementById("tile-total").textContent = String(total);
    document.getElementById("tile-answered").textContent = String(answered);
    document.getElementById("tile-accuracy").textContent =
      answered > 0 ? `${Math.round((correctLast / answered) * 100)}%` : "—";
    document.getElementById("tile-today").textContent = String(todayList.length);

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

  /* -------------------- Session Creation & Execution -------------------- */
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function startSession(questionsPool, mode, shuffleQ, shuffleOpt) {
    if (!questionsPool.length) return;

    let selected = shuffleQ ? shuffleArray(questionsPool) : questionsPool.slice();

    if (mode !== "retry") {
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
        optionOrder: order, // displayIndex -> originalIndex
        selectedDisplayIdx: null,
        locked: false,
        struck: new Set()   // display indices struck out
      };
    });

    session = {
      mode: actualMode,
      isReview: false,
      items,
      index: 0,
      startedAt: Date.now(),
      finishedAt: null,
      remainingSec: actualMode === "timed" ? items.length * 120 : null
    };

    clearTimer();
    if (actualMode === "timed") {
      startTimer();
    }

    showView("question");
    renderQuestion();
  }

  function startTimer() {
    updateTimerDisplay();
    timerInterval = setInterval(() => {
      if (!session || session.isReview || session.mode !== "timed") {
        clearTimer();
        return;
      }
      session.remainingSec = Math.max(0, session.remainingSec - 1);
      updateTimerDisplay();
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
  }

  /* -------------------- Question Screen Rendering -------------------- */
  function renderQuestion() {
    if (!session) return;
    const item = session.items[session.index];
    const q = item.q;
    const total = session.items.length;
    const showFeedback = session.isReview || (session.mode === "practice" && item.locked);

    // Top bar
    document.getElementById("q-counter").textContent = `שאלה ${session.index + 1} מתוך ${total}`;
    document.getElementById("q-mode-badge").textContent = session.isReview
      ? MODE_LABELS.review
      : MODE_LABELS[session.mode];

    // Sample marker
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

    // Timer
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
      // Timed or untimed simulation
      btnSubmit.hidden = false;
      btnNext.hidden = false;
      btnNext.disabled = session.index === total - 1;
      btnNext.textContent = "הבאה ←";
    }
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
      renderQuestion();
    } else {
      item.selectedDisplayIdx = dispIdx;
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

    // Optional visual blocks (vis: table, threshold, flowchart, timeline)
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

    // Why other options are wrong (mapped to current displayed letters א–ה)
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

    // Record attempts for all answered simulation questions
    if (session.mode !== "practice") {
      session.items.forEach((it) => {
        if (it.selectedDisplayIdx !== null) {
          recordAttempt(it.q, it.optionOrder[it.selectedDisplayIdx]);
        }
      });
    }

    // Save test summary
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
      durationSec: Math.round((session.finishedAt - session.startedAt) / 1000)
    });
    if (userState.tests.length > 50) userState.tests.length = 50;
    saveUserState();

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
      if (mistakes.length) startSession(mistakes, "retry", true, builderState.shuffleOptions);
    };

    // Breakdown by Category
    const catWrap = document.getElementById("res-by-category");
    catWrap.innerHTML = "";
    Object.entries(byCat).forEach(([catId, stats]) => {
      const catObj = CATEGORY_MAP.get(catId);
      catWrap.appendChild(createBreakdownRow(catObj ? catObj.label : catId, stats.correct, stats.total));
    });

    // Breakdown by Difficulty
    const diffWrap = document.getElementById("res-by-difficulty");
    diffWrap.innerHTML = "";
    ["easy", "medium", "hard"].forEach((d) => {
      if (!byDiff[d]) return;
      diffWrap.appendChild(createBreakdownRow(DIFF_LABELS[d], byDiff[d].correct, byDiff[d].total));
    });

    // Key sentence (gist) per question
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

  /* -------------------- View Switching, Modals, Theme, Backup -------------------- */
  function showView(name) {
    document.getElementById("view-home").hidden = name !== "home";
    document.getElementById("view-question").hidden = name !== "question";
    document.getElementById("view-results").hidden = name !== "results";
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.getElementById("theme-label").textContent = theme === "dark" ? "בהיר" : "כהה";
    userState.theme = theme;
    saveUserState();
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
    // Header
    document.getElementById("btn-logo-home").addEventListener("click", () => {
      if (session && !session.isReview && !document.getElementById("view-question").hidden) {
        if (!confirm("לצאת מהמבחן הנוכחי ולחזור למסך הבית?")) return;
      }
      clearTimer();
      renderHome();
      showView("home");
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

    document.getElementById("btn-exit-test").addEventListener("click", () => {
      if (session && !session.isReview) {
        if (!confirm("לצאת מהמבחן הנוכחי ולחזור למסך הבית?")) return;
      }
      clearTimer();
      renderHome();
      showView("home");
    });

    document.getElementById("btn-prev").addEventListener("click", () => {
      if (!session || session.index <= 0) return;
      session.index--;
      renderQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("btn-next").addEventListener("click", () => {
      if (!session) return;
      if (session.index < session.items.length - 1) {
        session.index++;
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
      showView("results");
    });

    // Results Screen Controls
    document.getElementById("btn-review-all").addEventListener("click", () => {
      if (!session) return;
      session.isReview = true;
      session.index = 0;
      showView("question");
      renderQuestion();
    });

    document.getElementById("btn-res-home").addEventListener("click", () => {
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
      }
    });
  }

  /* -------------------- Init -------------------- */
  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(userState.theme || "light");
    bindEvents();
    loadQuestionBank();
  });
})();

(() => {
  "use strict";

  const DATA = window.QUIZ_DATA;
  if (!DATA) {
    console.error("Không tìm thấy dữ liệu QUIZ_DATA.");
    return;
  }

  const STORAGE_KEY = "hoa11_glass_v1";
  const THEME_KEY = "hoa11_theme";
  const TABS = [
    { id: "m", name: "Trắc nghiệm" },
    { id: "t", name: "Đúng / Sai" },
    { id: "s", name: "Trả lời ngắn" },
    { id: "e", name: "Tự luận" }
  ];
  const LETTERS = ["A", "B", "C", "D"];
  const TF_LETTERS = ["a", "b", "c", "d"];
  const AUTO_ADVANCE_MS = 1050;

  // ---------- Utility Helpers ----------
  const $ = (sel) => document.querySelector(sel);

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const shuffleArray = (arr) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  const normShort = (v) =>
    String(v ?? "")
      .trim()
      .toUpperCase()
      .replace(/,/g, ".")
      .replace(/\s+/g, "");

  // ---------- Persistent State ----------
  const defaultState = () => ({
    answers: {},         // { [id]: { v, done } }
    settings: {
      autoAdvance: true,
      shuffleAnswers: true
    },
    questionOrder: {},   // { [tab]: [id1, id2, ...] }
    optionMaps: {}       // { [id]: [origIdx0, origIdx1, origIdx2, origIdx3] }
  });

  let saved = defaultState();
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (raw && typeof raw === "object") {
      saved = {
        ...defaultState(),
        ...raw,
        settings: { ...defaultState().settings, ...(raw.settings || {}) }
      };
    }
  } catch (_) {}

  const persist = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch (_) {}
  };

  // Runtime UI state
  let tab = "m";
  let topic = "";
  let retryIds = null;     // Array of IDs when in "retry wrong only" mode
  let currentIndex = 0;
  let showResults = false;
  let mapCollapsed = false;
  let mobileMapOpen = false;
  let autoTimer = null;
  let toastTimer = null;
  let resetArmed = false;
  let resetArmTimer = null;

  // ---------- Theme ----------
  const applyTheme = (theme) => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (_) {}
  };

  const initTheme = () => {
    let t = null;
    try { t = localStorage.getItem(THEME_KEY); } catch (_) {}
    if (!t) {
      t = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    }
    applyTheme(t);
  };

  // ---------- Toast ----------
  const showToast = (msg) => {
    const toast = $("#toast");
    toast.textContent = msg;
    toast.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("is-show"), 2000);
  };

  // ---------- Auto-advance Timer ----------
  const clearAutoAdvance = () => {
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
    const bar = $("#auto-progress-bar");
    const wrap = $("#auto-progress");
    bar.classList.remove("is-running");
    wrap.hidden = true;
  };

  const scheduleAutoAdvance = () => {
    clearAutoAdvance();
    if (!saved.settings.autoAdvance) return;
    const list = getVisibleList();
    if (currentIndex >= list.length - 1) return;

    const wrap = $("#auto-progress");
    const bar = $("#auto-progress-bar");
    wrap.hidden = false;
    // Force reflow so animation restarts cleanly
    void bar.offsetWidth;
    bar.classList.add("is-running");

    autoTimer = setTimeout(() => {
      autoTimer = null;
      wrap.hidden = true;
      bar.classList.remove("is-running");
      if (currentIndex < getVisibleList().length - 1) {
        currentIndex += 1;
        renderQuestion(true);
        renderMap();
      }
    }, AUTO_ADVANCE_MS);
  };

  // ---------- Option Shuffle Mapping ----------
  const getOptionOrder = (q) => {
    if (!saved.settings.shuffleAnswers) return [0, 1, 2, 3];
    const existing = saved.optionMaps[q.id];
    if (Array.isArray(existing) && existing.length === 4) return existing;
    const perm = shuffleArray([0, 1, 2, 3]);
    saved.optionMaps[q.id] = perm;
    persist();
    return perm;
  };

  const reshuffleOptionsForIds = (ids) => {
    ids.forEach((id) => {
      saved.optionMaps[id] = shuffleArray([0, 1, 2, 3]);
    });
    persist();
  };

  // ---------- Question List Helpers ----------
  const getSectionQuestions = (t = tab) => {
    const raw = DATA[t] || [];
    const order = saved.questionOrder[t];
    if (!Array.isArray(order) || order.length !== raw.length) return raw;
    const byId = new Map(raw.map((q) => [q.id, q]));
    const ordered = order.map((id) => byId.get(id)).filter(Boolean);
    return ordered.length === raw.length ? ordered : raw;
  };

  const getVisibleList = () => {
    let list = getSectionQuestions(tab);
    if (tab === "m" && topic) {
      list = list.filter((q) => q.c === topic);
    }
    if (Array.isArray(retryIds)) {
      const set = new Set(retryIds);
      list = list.filter((q) => set.has(q.id));
    }
    return list;
  };

  // Returns: true (correct), false (wrong), "part" (partial T/F), null (unanswered)
  const evaluate = (q, t = tab) => {
    const a = saved.answers[q.id];
    if (!a) return null;
    if (t === "e") return a.done ? true : null;
    if (t === "t") {
      if (!a.done) {
        return Array.isArray(a.v) && a.v.some(Boolean) ? "part" : null;
      }
      return q.k.split("").every((c, i) => a.v[i] === c);
    }
    if (!a.done) return null;
    if (t === "m") return a.v === q.k;
    if (t === "s") {
      const v = normShort(a.v);
      return q.k.some((k) => {
        const nk = normShort(k);
        return v === nk || (!isNaN(nk) && nk !== "" && !isNaN(v) && +v === +nk);
      });
    }
    return null;
  };

  const formatCorrectAnswer = (q, t = tab) => {
    if (t === "m") {
      const origIdx = LETTERS.indexOf(q.k);
      const order = getOptionOrder(q);
      const displayIdx = order.indexOf(origIdx);
      const displayLetter = displayIdx >= 0 ? LETTERS[displayIdx] : q.k;
      return `${displayLetter}. ${q.o[origIdx]}`;
    }
    if (t === "t") {
      return q.k
        .split("")
        .map((c, i) => `${TF_LETTERS[i]}) ${c === "Đ" ? "Đúng" : "Sai"}`)
        .join(" · ");
    }
    if (t === "s") {
      return q.k[0];
    }
    return "";
  };

  // ---------- Render Functions ----------
  const renderTabs = () => {
    const nav = $("#tabs");
    nav.replaceChildren(
      ...TABS.map((item) => {
        const btn = el("button", "tab-btn");
        btn.type = "button";
        btn.setAttribute("aria-current", String(item.id === tab));
        btn.append(
          el("span", null, item.name),
          el("span", "tab-count", String(DATA[item.id].length))
        );
        btn.onclick = () => {
          if (tab === item.id && !showResults) return;
          clearAutoAdvance();
          tab = item.id;
          topic = "";
          retryIds = null;
          currentIndex = 0;
          showResults = false;
          $("#topic-select").value = "";
          renderAll(true);
        };
        return btn;
      })
    );
  };

  const renderTopicOptions = () => {
    const sel = $("#topic-select");
    const topics = [...new Set(DATA.m.map((q) => q.c))];
    sel.replaceChildren(
      new Option("Tất cả chủ đề", ""),
      ...topics.map((c) => new Option(c, c))
    );
    sel.value = topic;
  };

  const renderStats = () => {
    const list = getVisibleList();
    const total = list.length;
    const answered = list.filter((q) => {
      const r = evaluate(q);
      return r === true || r === false;
    }).length;
    const okCount = list.filter((q) => evaluate(q) === true).length;
    const wrongCount = list.filter((q) => evaluate(q) === false).length;

    const pct = total ? Math.round((answered / total) * 100) : 0;
    $("#progress-fill").style.width = `${pct}%`;
    $("#progress-track").setAttribute("aria-valuenow", String(pct));

    if (tab === "e") {
      $("#stat-label").textContent = `Đã ôn ${answered}/${total} câu tự luận`;
    } else {
      $("#stat-label").textContent = `Đã làm ${answered}/${total} câu (${pct}%)`;
    }

    const pills = $("#stat-pills");
    pills.replaceChildren();
    if (tab !== "e") {
      if (okCount > 0) pills.append(el("span", "mini-pill mini-pill-ok", `Đúng ${okCount}`));
      if (wrongCount > 0) pills.append(el("span", "mini-pill mini-pill-no", `Sai ${wrongCount}`));
      if (answered > 0) {
        pills.append(
          el("span", "mini-pill mini-pill-acc", `${Math.round((okCount / answered) * 100)}%`)
        );
      }
    }

    // Topic filter visibility
    $("#topic-wrap").hidden = tab !== "m";
    $("#shuffle-questions-btn").hidden = Array.isArray(retryIds);

    // Retry wrong banner button
    const allSectionWrong = getSectionQuestions(tab).filter((q) => evaluate(q) === false);
    const retryBtn = $("#retry-wrong-banner-btn");
    if (tab !== "e" && !Array.isArray(retryIds) && allSectionWrong.length > 0) {
      retryBtn.hidden = false;
      $("#retry-wrong-label").textContent = `Làm lại câu sai (${allSectionWrong.length})`;
    } else {
      retryBtn.hidden = true;
    }

    // Mode banner
    const banner = $("#mode-banner");
    if (Array.isArray(retryIds)) {
      banner.hidden = false;
      $("#mode-banner-title").textContent = `Chế độ luyện lại câu sai (${list.length} câu)`;
      $("#mode-banner-sub").textContent = saved.settings.shuffleAnswers
        ? "Các đáp án đã được tự động xáo trộn lại."
        : "Tập trung hoàn thành các câu chưa đúng.";
    } else {
      banner.hidden = true;
    }

    // Submit button visibility
    $("#submit-btn").hidden = tab === "e";
    $("#map-sub").textContent = `${answered}/${total} đã làm`;
  };

  const renderQuestion = (animate = false) => {
    const stage = $("#quiz-stage");
    const results = $("#results-card");
    if (showResults) {
      stage.hidden = true;
      results.hidden = false;
      return;
    }
    stage.hidden = false;
    results.hidden = true;

    const list = getVisibleList();
    const card = $("#question-card");

    if (animate) {
      card.classList.remove("card-enter");
      void card.offsetWidth;
      card.classList.add("card-enter");
    }

    const qText = $("#question-text");
    const optsArea = $("#options-area");
    const feedback = $("#feedback-area");
    feedback.hidden = true;
    feedback.className = "feedback-area";
    feedback.replaceChildren();

    if (!list.length) {
      $("#q-index-badge").textContent = "0 / 0";
      $("#q-topic-badge").hidden = true;
      $("#q-orig-badge").hidden = true;
      qText.textContent = "Không còn câu hỏi nào trong danh sách này.";
      optsArea.replaceChildren(
        el("p", "short-note", "Hãy chọn chủ đề khác hoặc quay lại toàn bộ đề.")
      );
      $("#prev-btn").disabled = true;
      $("#next-btn").disabled = true;
      return;
    }

    if (currentIndex >= list.length) currentIndex = list.length - 1;
    if (currentIndex < 0) currentIndex = 0;

    const q = list[currentIndex];
    const ans = saved.answers[q.id] || {};
    const status = evaluate(q);

    $("#q-index-badge").textContent = `Câu ${currentIndex + 1} / ${list.length}`;

    const topicBadge = $("#q-topic-badge");
    if (q.c) {
      topicBadge.hidden = false;
      topicBadge.textContent = q.c;
    } else {
      topicBadge.hidden = true;
    }

    const origBadge = $("#q-orig-badge");
    if (q.n !== currentIndex + 1 || Array.isArray(saved.questionOrder[tab]) || Array.isArray(retryIds)) {
      origBadge.hidden = false;
      origBadge.textContent = `Đề gốc #${q.n}`;
    } else {
      origBadge.hidden = true;
    }

    qText.textContent = q.q;
    optsArea.replaceChildren();

    // --- Multiple Choice ---
    if (tab === "m") {
      const order = getOptionOrder(q);
      const correctOrigIdx = LETTERS.indexOf(q.k);
      const pickedOrigIdx = ans.done ? LETTERS.indexOf(ans.v) : -1;

      order.forEach((origIdx, displayIdx) => {
        const displayLetter = LETTERS[displayIdx];
        const origLetter = LETTERS[origIdx];
        const btn = el("button", "opt-btn");
        btn.type = "button";
        btn.append(
          el("span", "opt-letter", displayLetter),
          el("span", "opt-text", q.o[origIdx])
        );

        const mark = el("span", "opt-status");
        if (ans.done) {
          btn.disabled = true;
          if (origIdx === correctOrigIdx) {
            btn.classList.add("is-correct");
            mark.textContent = "✓";
          } else if (origIdx === pickedOrigIdx) {
            btn.classList.add("is-wrong");
            mark.textContent = "✗";
          } else {
            btn.classList.add("is-dimmed");
          }
          btn.append(mark);
        }

        btn.onclick = () => {
          if (ans.done) return;
          saved.answers[q.id] = { v: origLetter, done: true };
          persist();
          renderQuestion(false);
          renderStats();
          renderMap();
          scheduleAutoAdvance();
        };

        optsArea.append(btn);
      });

      if (ans.done) {
        feedback.hidden = false;
        feedback.classList.add(status ? "is-ok" : "is-no");
        feedback.append(
          el("strong", null, status ? "Chính xác!" : "Chưa đúng."),
          el(
            "span",
            null,
            status
              ? `Đáp án đúng: ${formatCorrectAnswer(q, "m")}`
              : `Đáp án đúng là: ${formatCorrectAnswer(q, "m")}`
          )
        );
      }
    }

    // --- True / False ---
    if (tab === "t") {
      const vals = Array.isArray(ans.v) ? ans.v : ["", "", "", ""];
      const wrap = el("div", "tf-list");

      q.o.forEach((statement, i) => {
        const row = el("div", "tf-row");
        const txt = el("div", "tf-text");
        txt.append(el("span", "tf-label", `${TF_LETTERS[i]})`), document.createTextNode(statement));

        const actions = el("div", "tf-actions");
        ["Đ", "S"].forEach((code) => {
          const b = el("button", "tf-btn", code === "Đ" ? "Đúng" : "Sai");
          b.type = "button";
          const isPicked = vals[i] === code;
          const isRightCode = q.k[i] === code;

          if (ans.done) {
            b.disabled = true;
            if (isRightCode) b.classList.add("is-correct");
            else if (isPicked) b.classList.add("is-wrong");
          } else if (isPicked) {
            b.classList.add("is-selected");
          }

          b.onclick = () => {
            if (ans.done) return;
            const next = [...vals];
            next[i] = code;
            const isComplete = next.every(Boolean);
            saved.answers[q.id] = { v: next, done: isComplete };
            persist();
            renderQuestion(false);
            renderStats();
            renderMap();
            if (isComplete) scheduleAutoAdvance();
          };
          actions.append(b);
        });

        if (ans.done) {
          row.classList.add(vals[i] === q.k[i] ? "is-right" : "is-wrong");
        }

        row.append(txt, actions);
        wrap.append(row);
      });

      optsArea.append(wrap);

      if (ans.done) {
        const rightCount = q.k.split("").filter((c, i) => vals[i] === c).length;
        feedback.hidden = false;
        feedback.classList.add(status ? "is-ok" : "is-no");
        feedback.append(
          el("strong", null, status ? "Đúng cả 4 ý (4/4)!" : `Đúng ${rightCount}/4 ý.`),
          el("span", null, `Đáp án chuẩn: ${formatCorrectAnswer(q, "t")}`)
        );
      }
    }

    // --- Short Answer ---
    if (tab === "s") {
      const wrap = el("div", "short-wrap");
      const input = el("input", "short-input");
      input.type = "text";
      input.placeholder = "Nhập đáp án rồi nhấn Enter hoặc Kiểm tra…";
      input.value = ans.v || "";
      input.autocomplete = "off";

      const checkBtn = el("button", "btn btn-primary", "Kiểm tra");
      checkBtn.type = "button";

      const submitShort = () => {
        const val = input.value.trim();
        if (!val) {
          showToast("Hãy nhập đáp án trước khi kiểm tra.");
          input.focus();
          return;
        }
        saved.answers[q.id] = { v: val, done: true };
        persist();
        renderQuestion(false);
        renderStats();
        renderMap();
        scheduleAutoAdvance();
      };

      checkBtn.onclick = submitShort;
      input.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          submitShort();
        }
      };

      wrap.append(input, checkBtn);
      optsArea.append(
        wrap,
        el("p", "short-note", "Mẹo: Có thể nhập dấu phẩy hoặc dấu chấm đều được hệ thống chấp nhận.")
      );

      if (ans.done) {
        feedback.hidden = false;
        feedback.classList.add(status ? "is-ok" : "is-no");
        feedback.append(
          el("strong", null, status ? "Chính xác!" : `Chưa đúng. Đáp án gợi ý: ${q.k[0]}`),
          el("span", null, q.x || "")
        );
      }
    }

    // --- Essay ---
    if (tab === "e") {
      const details = el("details", "essay-box");
      details.open = Boolean(ans.done);
      details.append(
        el("summary", null, "Xem gợi ý đáp án chi tiết"),
        el("div", "essay-answer", q.x || "")
      );

      const checkRow = el("div", "essay-check-row");
      const doneBtn = el(
        "button",
        ans.done ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm",
        ans.done ? "✓ Đã ôn xong câu này (bấm để bỏ)" : "Đánh dấu đã ôn xong"
      );
      doneBtn.type = "button";
      doneBtn.onclick = () => {
        saved.answers[q.id] = { done: !ans.done };
        persist();
        renderQuestion(false);
        renderStats();
        renderMap();
      };
      checkRow.append(doneBtn);
      optsArea.append(details, checkRow);
    }

    // Prev / Next state
    $("#prev-btn").disabled = currentIndex === 0;
    $("#next-btn").disabled = currentIndex >= list.length - 1;
  };

  const renderMap = () => {
    const grid = $("#map-grid");
    const list = getVisibleList();
    grid.replaceChildren(
      ...list.map((q, idx) => {
        const r = evaluate(q);
        const btn = el("button", "map-num", String(idx + 1));
        btn.type = "button";
        btn.title = `Câu ${idx + 1} (Đề gốc #${q.n})`;
        if (r === true) btn.classList.add("is-ok");
        else if (r === false) btn.classList.add("is-no");
        else if (r === "part") btn.classList.add("is-part");
        if (!showResults && idx === currentIndex) btn.classList.add("is-current");

        btn.onclick = () => {
          clearAutoAdvance();
          currentIndex = idx;
          showResults = false;
          if (window.innerWidth <= 920) {
            mobileMapOpen = false;
            syncMapVisibility();
          }
          renderQuestion(true);
          renderMap();
        };
        return btn;
      })
    );
  };

  const renderResults = () => {
    const list = getVisibleList();
    const total = list.length;
    const correctList = list.filter((q) => evaluate(q) === true);
    const wrongList = list.filter((q) => evaluate(q) === false);
    const unansweredCount = total - correctList.length - wrongList.length;
    const score10 = total ? (correctList.length / total) * 10 : 0;
    const acc = correctList.length + wrongList.length
      ? Math.round((correctList.length / (correctList.length + wrongList.length)) * 100)
      : 0;

    // Score ring animation
    const circumference = 2 * Math.PI * 52;
    const fill = $("#score-ring-fill");
    fill.style.strokeDashoffset = String(circumference * (1 - score10 / 10));
    fill.style.stroke =
      score10 >= 8 ? "var(--ok)" : score10 >= 5 ? "var(--sky)" : "var(--no)";

    $("#score-ten").textContent = score10.toFixed(1);

    let title = "Hoàn thành bài ôn tập!";
    if (score10 >= 9) title = "Xuất sắc! Bạn nắm bài rất chắc!";
    else if (score10 >= 7) title = "Làm rất tốt! Tiếp tục phát huy nhé!";
    else if (score10 >= 5) title = "Khá ổn! Ôn lại vài câu sai là vững ngay.";
    else title = "Cần ôn thêm chút nữa — cùng làm lại câu sai nhé!";
    $("#results-title").textContent = title;

    $("#results-subtitle").textContent = `Phần ${TABS.find((t) => t.id === tab).name}${
      topic ? ` · ${topic}` : ""
    }${Array.isArray(retryIds) ? " · Luyện lại câu sai" : ""}`;

    const summaryGrid = $("#summary-grid");
    summaryGrid.replaceChildren(
      makeStatCard("stat-ok", String(correctList.length), "Câu đúng"),
      makeStatCard("stat-no", String(wrongList.length), "Câu sai"),
      makeStatCard("", String(unansweredCount), "Chưa làm"),
      makeStatCard("stat-acc", `${acc}%`, "Độ chính xác")
    );

    // Topic breakdown for Multiple Choice
    const topicBox = $("#topic-breakdown");
    const topicBars = $("#topic-bars");
    if (tab === "m" && !topic) {
      topicBox.hidden = false;
      const groups = {};
      list.forEach((q) => {
        if (!groups[q.c]) groups[q.c] = { ok: 0, total: 0 };
        groups[q.c].total += 1;
        if (evaluate(q) === true) groups[q.c].ok += 1;
      });
      topicBars.replaceChildren(
        ...Object.entries(groups).map(([name, g]) => {
          const pct = Math.round((g.ok / g.total) * 100);
          const row = el("div", "topic-row");
          const top = el("div", "topic-row-top");
          top.append(el("span", null, name), el("span", null, `${g.ok}/${g.total} (${pct}%)`));
          const track = el("div", "topic-track");
          const bar = el("div", "topic-fill");
          bar.style.width = `${pct}%`;
          track.append(bar);
          row.append(top, track);
          return row;
        })
      );
    } else {
      topicBox.hidden = true;
    }

    // Retry wrong button state
    const retryBtn = $("#res-retry-wrong-btn");
    if (wrongList.length > 0) {
      retryBtn.hidden = false;
      $("#res-retry-wrong-label").textContent = `Làm lại ${wrongList.length} câu sai`;
    } else {
      retryBtn.hidden = true;
    }

    // Wrong review list
    const wrongReview = $("#wrong-review");
    const wrongListEl = $("#wrong-list");
    if (wrongList.length > 0) {
      wrongReview.hidden = false;
      wrongListEl.replaceChildren(
        ...wrongList.map((q) => {
          const idx = list.findIndex((item) => item.id === q.id);
          const card = el("div", "wrong-item");
          card.append(
            el("div", "wrong-item-q", `Câu ${idx + 1} (Đề gốc #${q.n}): ${q.q}`),
            el("div", "wrong-item-a", `Đáp án đúng: ${formatCorrectAnswer(q, tab)}`)
          );
          const userAns = saved.answers[q.id];
          if (tab === "m" && userAns?.v) {
            const origIdx = LETTERS.indexOf(userAns.v);
            card.append(
              el("div", "wrong-item-yours", `Bạn đã chọn: ${q.o[origIdx] || userAns.v}`)
            );
          } else if (tab === "s" && userAns?.v) {
            card.append(el("div", "wrong-item-yours", `Bạn đã nhập: ${userAns.v}`));
          }
          card.onclick = () => {
            showResults = false;
            currentIndex = idx;
            renderQuestion(true);
            renderMap();
          };
          return card;
        })
      );
    } else {
      wrongReview.hidden = true;
    }
  };

  const makeStatCard = (cls, val, label) => {
    const box = el("div", `summary-stat ${cls}`);
    box.append(el("strong", null, val), el("span", null, label));
    return box;
  };

  const syncMapVisibility = () => {
    const panel = $("#map-panel");
    const mobileBtn = $("#toggle-map-mobile");
    const isMobile = window.innerWidth <= 920;

    if (isMobile) {
      panel.classList.toggle("is-mobile-hidden", !mobileMapOpen);
      panel.classList.remove("is-collapsed");
      mobileBtn.setAttribute("aria-expanded", String(mobileMapOpen));
    } else {
      panel.classList.remove("is-mobile-hidden");
      panel.classList.toggle("is-collapsed", mapCollapsed);
      $("#map-collapse-btn").setAttribute("aria-expanded", String(!mapCollapsed));
    }
  };

  const renderAll = (animate = false) => {
    renderTabs();
    renderStats();
    if (showResults) {
      $("#quiz-stage").hidden = true;
      $("#results-card").hidden = false;
      renderResults();
    } else {
      renderQuestion(animate);
    }
    renderMap();
    syncMapVisibility();
  };

  // ---------- Core Actions ----------
  const startRetryWrong = () => {
    clearAutoAdvance();
    const list = getVisibleList();
    const wrongIds = list.filter((q) => evaluate(q) === false).map((q) => q.id);
    if (!wrongIds.length) {
      showToast("Bạn chưa có câu sai nào để làm lại!");
      return;
    }
    retryIds = wrongIds;
    wrongIds.forEach((id) => delete saved.answers[id]);
    if (saved.settings.shuffleAnswers) {
      reshuffleOptionsForIds(wrongIds);
    }
    persist();
    currentIndex = 0;
    showResults = false;
    renderAll(true);
    showToast(`Bắt đầu làm lại ${wrongIds.length} câu sai!`);
  };

  const resetCurrentSection = () => {
    clearAutoAdvance();
    const raw = DATA[tab] || [];
    const ids = raw.map((q) => q.id);
    ids.forEach((id) => delete saved.answers[id]);
    if (saved.settings.shuffleAnswers) {
      reshuffleOptionsForIds(ids);
    }
    retryIds = null;
    currentIndex = 0;
    showResults = false;
    persist();
    renderAll(true);
    showToast("Đã làm mới phần này.");
  };

  const shuffleCurrentQuestions = () => {
    clearAutoAdvance();
    const raw = DATA[tab] || [];
    saved.questionOrder[tab] = shuffleArray(raw.map((q) => q.id));
    if (saved.settings.shuffleAnswers) {
      reshuffleOptionsForIds(raw.map((q) => q.id));
    }
    persist();
    currentIndex = 0;
    showResults = false;
    renderAll(true);
    showToast("Đã xáo trộn thứ tự câu hỏi!");
  };

  // ---------- Event Wiring ----------
  $("#theme-toggle").onclick = () => {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "dark" ? "light" : "dark");
  };

  $("#topic-select").onchange = (e) => {
    clearAutoAdvance();
    topic = e.target.value;
    retryIds = null;
    currentIndex = 0;
    showResults = false;
    renderAll(true);
  };

  $("#shuffle-questions-btn").onclick = shuffleCurrentQuestions;
  $("#retry-wrong-banner-btn").onclick = startRetryWrong;
  $("#res-retry-wrong-btn").onclick = startRetryWrong;

  $("#exit-retry-btn").onclick = () => {
    clearAutoAdvance();
    retryIds = null;
    currentIndex = 0;
    showResults = false;
    renderAll(true);
  };

  $("#shuffle-answers-toggle").checked = Boolean(saved.settings.shuffleAnswers);
  $("#shuffle-answers-toggle").onchange = (e) => {
    saved.settings.shuffleAnswers = e.target.checked;
    if (e.target.checked) {
      reshuffleOptionsForIds(DATA.m.map((q) => q.id));
      showToast("Đã bật xáo trộn đáp án A, B, C, D");
    } else {
      showToast("Đã tắt xáo trộn đáp án (về thứ tự gốc)");
    }
    persist();
    renderQuestion(false);
  };

  $("#auto-advance-toggle").checked = Boolean(saved.settings.autoAdvance);
  $("#auto-advance-toggle").onchange = (e) => {
    saved.settings.autoAdvance = e.target.checked;
    persist();
    if (!e.target.checked) clearAutoAdvance();
    showToast(
      e.target.checked
        ? "Đã bật tự động chuyển câu (~1 giây)"
        : "Đã tắt tự động chuyển câu"
    );
  };

  $("#prev-btn").onclick = () => {
    clearAutoAdvance();
    if (currentIndex > 0) {
      currentIndex -= 1;
      renderQuestion(true);
      renderMap();
    }
  };

  $("#next-btn").onclick = () => {
    clearAutoAdvance();
    const list = getVisibleList();
    if (currentIndex < list.length - 1) {
      currentIndex += 1;
      renderQuestion(true);
      renderMap();
    }
  };

  $("#submit-btn").onclick = () => {
    clearAutoAdvance();
    showResults = true;
    renderAll(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  $("#res-review-btn").onclick = () => {
    showResults = false;
    renderAll(true);
  };

  $("#res-reset-btn").onclick = resetCurrentSection;

  $("#reset-section-btn").onclick = (e) => {
    const btn = e.currentTarget;
    if (!resetArmed) {
      resetArmed = true;
      btn.textContent = "Bấm lần nữa để xác nhận xóa";
      clearTimeout(resetArmTimer);
      resetArmTimer = setTimeout(() => {
        resetArmed = false;
        btn.textContent = "Xóa kết quả phần này";
      }, 3000);
      return;
    }
    resetArmed = false;
    clearTimeout(resetArmTimer);
    btn.textContent = "Xóa kết quả phần này";
    resetCurrentSection();
  };

  $("#map-collapse-btn").onclick = () => {
    if (window.innerWidth <= 920) {
      mobileMapOpen = false;
    } else {
      mapCollapsed = !mapCollapsed;
    }
    syncMapVisibility();
  };

  $("#toggle-map-mobile").onclick = () => {
    mobileMapOpen = !mobileMapOpen;
    syncMapVisibility();
    if (mobileMapOpen) {
      $("#map-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };

  window.addEventListener("resize", syncMapVisibility);

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (showResults) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const list = getVisibleList();
    if (!list.length) return;

    if (e.key === "ArrowLeft" && currentIndex > 0) {
      e.preventDefault();
      clearAutoAdvance();
      currentIndex -= 1;
      renderQuestion(true);
      renderMap();
      return;
    }
    if (e.key === "ArrowRight" && currentIndex < list.length - 1) {
      e.preventDefault();
      clearAutoAdvance();
      currentIndex += 1;
      renderQuestion(true);
      renderMap();
      return;
    }

    if (tab === "m") {
      const upper = e.key.toUpperCase();
      let displayIdx = -1;
      if (["A", "B", "C", "D"].includes(upper)) displayIdx = LETTERS.indexOf(upper);
      else if (["1", "2", "3", "4"].includes(e.key)) displayIdx = Number(e.key) - 1;
      if (displayIdx >= 0) {
        const btns = document.querySelectorAll("#options-area .opt-btn");
        if (btns[displayIdx] && !btns[displayIdx].disabled) {
          btns[displayIdx].click();
        }
      }
    }
  });

  // Initial Boot
  initTheme();
  renderTopicOptions();
  renderAll(true);
})();

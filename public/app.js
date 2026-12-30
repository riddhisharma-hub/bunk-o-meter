(() => {
  "use strict";

  const PALETTE = ["#6b9ec4", "#5ea88a", "#c99a4b", "#c97463", "#4fa3a5", "#9a8fb8"];
  const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

  function getTodayDayIndex() {
    // JS getDay(): Sun=0..Sat=6 -> convert to Mon=0..Sun=6
    return (new Date().getDay() + 6) % 7;
  }

  function getTodayDateStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatTime12(hhmm) {
    const [hStr, mStr] = String(hhmm || "09:00").split(":");
    let h = Number(hStr);
    const m = mStr || "00";
    if (!Number.isFinite(h)) return hhmm;
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${h}:${m} ${ampm}`;
  }

  function formatShortDate(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  const state = {
    csrfToken: null,
    user: null,
    crBoard: { title: "Class Rep Board — Notes & PDFs", currentCr: null, notes: [] },
    classTimetable: { weekLabel: "", slots: [], hasPhoto: false, photoVersion: "", updatedByName: "", updatedAt: "" },
    saveTimer: null,
    selectedSubjectColor: PALETTE[0],
    selectedDay: getTodayDayIndex(),
    subjectFilter: "all",
    subjectSearch: "",
    todoFilter: "all",
    crSearch: "",
    crTagFilter: "All",
    sectionObserver: null,
    uploadPreviewUrl: null,
    deferredInstallPrompt: null,
    crLastSeenIso: "",
    activeSearchChip: "Subjects",
    branches: [],
    divisions: ["Div A", "Div B", "Div C", "Div D"],
    semesters: ["Semester 1", "Semester 2", "Semester 3", "Semester 4", "Semester 5", "Semester 6", "Semester 7", "Semester 8"]
  };

  function getCohortLabel() {
    if (!state.user) return "";
    if (state.user.cohortLabel) return state.user.cohortLabel;
    const parts = [state.user.department || "General", state.user.semester || "Semester 1"];
    if (state.user.division) parts.push(state.user.division);
    return parts.join(" · ");
  }

  function populateBranchSelect(selectEl, selectedValue = "", includePlaceholder = false) {
    if (!selectEl) return;
    selectEl.replaceChildren();
    if (includePlaceholder) {
      const ph = document.createElement("option");
      ph.value = "";
      ph.textContent = "Select branch";
      selectEl.appendChild(ph);
    }
    const list = Array.isArray(state.branches) ? state.branches : [];
    let matched = false;
    for (const b of list) {
      const opt = document.createElement("option");
      opt.value = b.code;
      opt.textContent = b.name && b.name.toLowerCase() !== b.code.toLowerCase()
        ? `${b.code} — ${b.name}`
        : b.code;
      if (selectedValue && b.code.toLowerCase() === String(selectedValue).toLowerCase()) {
        opt.selected = true;
        matched = true;
      }
      selectEl.appendChild(opt);
    }
    if (selectedValue && !matched) {
      const extra = document.createElement("option");
      extra.value = selectedValue;
      extra.textContent = selectedValue;
      extra.selected = true;
      selectEl.appendChild(extra);
    }
    if (!selectedValue && !includePlaceholder && selectEl.options.length > 0) {
      selectEl.options[0].selected = true;
    }
  }

  function populateDivisionSelect(selectEl, selectedValue = "", includePlaceholder = false) {
    if (!selectEl) return;
    selectEl.replaceChildren();
    if (includePlaceholder) {
      const ph = document.createElement("option");
      ph.value = "";
      ph.textContent = "Select division";
      selectEl.appendChild(ph);
    }
    const list = Array.isArray(state.divisions) && state.divisions.length > 0
      ? state.divisions
      : ["Div A", "Div B", "Div C", "Div D"];
    let matched = false;
    for (const d of list) {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      if (selectedValue && d.toLowerCase() === String(selectedValue).toLowerCase()) {
        opt.selected = true;
        matched = true;
      }
      selectEl.appendChild(opt);
    }
    if (selectedValue && !matched) {
      const extra = document.createElement("option");
      extra.value = selectedValue;
      extra.textContent = selectedValue;
      extra.selected = true;
      selectEl.appendChild(extra);
    }
    if (!selectedValue && !includePlaceholder && selectEl.options.length > 0) {
      selectEl.options[0].selected = true;
    }
  }

  function populateSemesterSelect(selectEl, selectedValue = "Semester 1") {
    if (!selectEl) return;
    selectEl.replaceChildren();
    const list = Array.isArray(state.semesters) && state.semesters.length > 0
      ? state.semesters
      : ["Semester 1", "Semester 2", "Semester 3", "Semester 4", "Semester 5", "Semester 6", "Semester 7", "Semester 8"];
    let matched = false;
    for (const sem of list) {
      const opt = document.createElement("option");
      opt.value = sem;
      opt.textContent = sem;
      if (selectedValue && sem.toLowerCase() === String(selectedValue).toLowerCase()) {
        opt.selected = true;
        matched = true;
      }
      selectEl.appendChild(opt);
    }
    if (selectedValue && !matched) {
      const extra = document.createElement("option");
      extra.value = selectedValue;
      extra.textContent = selectedValue;
      extra.selected = true;
      selectEl.appendChild(extra);
    }
  }

  async function loadBranchesCatalog() {
    try {
      const data = await fetch("/api/branches", { credentials: "same-origin" }).then((r) => r.json());
      if (Array.isArray(data.branches)) state.branches = data.branches;
      if (Array.isArray(data.divisions) && data.divisions.length > 0) state.divisions = data.divisions;
      if (Array.isArray(data.semesters) && data.semesters.length > 0) state.semesters = data.semesters;
    } catch {}
    populateBranchSelect(document.getElementById("reg-dept"), "", true);
    populateDivisionSelect(document.getElementById("reg-div"), "", true);
    populateSemesterSelect(document.getElementById("reg-sem"), "Semester 1");
  }

  /* ==================== API Helper ==================== */
  async function apiFetch(url, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const headers = new Headers(options.headers || {});
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && state.csrfToken) {
      headers.set("X-CSRF-Token", state.csrfToken);
    }
    if (options.json !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(url, {
      method,
      headers,
      credentials: "same-origin",
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  /* ==================== DOM & Math Utilities ==================== */
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = String(v);
      else if (k.startsWith("on") && typeof v === "function") {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function makeEditIconSvg() {
    const svg = svgEl("svg", {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    });
    svg.appendChild(svgEl("path", { d: "M12 20h9" }));
    svg.appendChild(svgEl("path", { d: "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" }));
    return svg;
  }

  function makeIconSvg(name, size = 16) {
    const paths = {
      grip: ["M9 5h.01", "M9 12h.01", "M9 19h.01", "M15 5h.01", "M15 12h.01", "M15 19h.01"],
      arrowLeft: ["m15 18-6-6 6-6"],
      arrowRight: ["m9 18 6-6-6-6"]
    };
    const svg = svgEl("svg", {
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      fill: "none",
      stroke: "currentColor",
      "stroke-width": name === "grip" ? "2.4" : "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    });
    for (const d of paths[name] || []) {
      svg.appendChild(svgEl("path", { d }));
    }
    return svg;
  }

  function getInitials(name) {
    const clean = String(name || "").trim();
    if (!clean) return "ST";
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function formatWeight(w) {
    const n = Number(w ?? 1);
    if (!Number.isFinite(n)) return "1";
    return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
  }

  function safePct(attended, total) {
    if (!Number.isFinite(attended) || !Number.isFinite(total) || total <= 0) return 0;
    return Math.min(100, Math.max(0, (attended / total) * 100));
  }

  function ensureCollections() {
    if (!state.user?.semesterData) return;
    if (!Array.isArray(state.user.semesterData.subjects)) state.user.semesterData.subjects = [];
    if (!Array.isArray(state.user.semesterData.personalNotes)) state.user.semesterData.personalNotes = [];
    if (!Array.isArray(state.user.semesterData.attendanceLog)) state.user.semesterData.attendanceLog = [];
    if (!Array.isArray(state.user.semesterData.archives)) state.user.semesterData.archives = [];
  }

  function calcSubjectStats(subject) {
    const sessions = Array.isArray(subject.sessions) ? subject.sessions : [];
    let attended = 0;
    let total = 0;
    let wAttended = 0;
    let wTotal = 0;
    for (const s of sessions) {
      const a = Math.max(0, Number(s.attended) || 0);
      const t = Math.max(0, Number(s.total) || 0);
      const w = Math.max(0, Number(s.weight ?? 1));
      attended += a;
      total += t;
      wAttended += a * w;
      wTotal += t * w;
    }
    const useWeighted = wTotal > 0;
    const effAtt = useWeighted ? wAttended : attended;
    const effTot = useWeighted ? wTotal : total;
    const primaryW = sessions[0] ? Math.max(0.01, Number(sessions[0].weight ?? 1) || 1) : 1;

    const target = Math.min(100, Math.max(0, Number(subject.targetPct ?? 75)));
    const pct = effTot > 0 ? safePct(effAtt, effTot) : 0;
    const ifSkip = safePct(effAtt, effTot + (useWeighted ? primaryW : 1));
    const ifAttend = safePct(effAtt + (useWeighted ? primaryW : 1), effTot + (useWeighted ? primaryW : 1));

    let hint = "No sessions logged yet";
    let callout = "Log classes to calculate";
    let status = "neutral";
    if (effTot > 0) {
      if (pct >= target) {
        status = pct >= target + 5 ? "safe" : "warn";
        const ratio = target / 100;
        const unit = useWeighted ? primaryW : 1;
        const canSkip = ratio > 0 ? Math.floor((effAtt - ratio * effTot) / (ratio * unit)) : 0;
        callout = canSkip > 0
          ? `Safe to skip ${canSkip}`
          : "On edge — don't skip";
        hint = `Next skip: ${ifSkip.toFixed(0)}% • Attend: ${ifAttend.toFixed(0)}%`;
      } else {
        status = "danger";
        const ratio = target / 100;
        const unit = useWeighted ? primaryW : 1;
        const need = ratio < 1 ? Math.ceil((ratio * effTot - effAtt) / ((1 - ratio) * unit)) : 0;
        callout = ratio >= 1
          ? "Target 100% missed"
          : `Attend next ${Math.max(1, need)}`;
        hint = `Next skip: ${ifSkip.toFixed(0)}% • Attend: ${ifAttend.toFixed(0)}%`;
      }
    }

    return { attended, total, pct, target, hint, callout, status, ifSkip, ifAttend };
  }

  function calcOverallStats() {
    const subjects = state.user?.semesterData?.subjects || [];
    let attended = 0;
    let total = 0;
    let safeCount = 0;
    let cautionCount = 0;
    let atRisk = 0;
    for (const sub of subjects) {
      const st = calcSubjectStats(sub);
      attended += st.attended;
      total += st.total;
      if (st.status === "safe") safeCount += 1;
      else if (st.status === "warn") cautionCount += 1;
      else if (st.status === "danger") atRisk += 1;
    }
    const pct = total > 0 ? safePct(attended, total) : 0;
    return { attended, total, pct, subjectCount: subjects.length, safeCount, cautionCount, atRisk };
  }

  function daysUntil(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const [y, m, d] = dateStr.split("-").map(Number);
    const target = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
  }

  function formatDueBadge(dateStr, isDone = false) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const diff = daysUntil(dateStr);
    const [y, m, d] = dateStr.split("-").map(Number);
    const nice = new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    if (isDone) return { text: `Due ${nice}`, cls: "badge-neutral" };
    if (diff === null) return { text: `Due ${nice}`, cls: "badge-neutral" };
    if (diff < 0) return { text: `Overdue (${Math.abs(diff)}d)`, cls: "badge-due-overdue" };
    if (diff === 0) return { text: "Due today", cls: "badge-due-overdue" };
    if (diff === 1) return { text: "Due tomorrow", cls: "badge-due-soon" };
    if (diff <= 3) return { text: `Due in ${diff}d`, cls: "badge-due-soon" };
    return { text: `Due ${nice}`, cls: "badge-neutral" };
  }

  function getCrLastSeenKey() {
    return `bunkometer_cr_last_seen_${state.user?.id || "anon"}`;
  }

  function loadCrLastSeen() {
    try {
      state.crLastSeenIso = localStorage.getItem(getCrLastSeenKey()) || "";
    } catch {
      state.crLastSeenIso = "";
    }
  }

  function isCrNoteUnread(note) {
    if (!note) return false;
    const stamp = note.updatedAt || note.createdAt || "";
    if (!stamp) return false;
    if (!state.crLastSeenIso) return true;
    return stamp > state.crLastSeenIso;
  }

  function countUnreadCrNotes() {
    const notes = state.crBoard?.notes || [];
    return notes.filter((n) => isCrNoteUnread(n)).length;
  }

  function updateUnreadDots() {
    const unreadCr = countUnreadCrNotes();
    const hasUnread = unreadCr > 0;
    const jDot = document.getElementById("jump-cr-dot");
    const mDot = document.getElementById("mob-cr-dot");
    const sBadge = document.getElementById("sidebar-cr-dot");
    if (jDot) jDot.hidden = !hasUnread;
    if (mDot) mDot.hidden = !hasUnread;
    if (sBadge) {
      sBadge.hidden = !hasUnread;
      sBadge.textContent = String(unreadCr);
    }
  }

  function markCrBoardSeen() {
    const notes = state.crBoard?.notes || [];
    let latest = new Date().toISOString();
    for (const n of notes) {
      const stamp = n.updatedAt || n.createdAt || "";
      if (stamp > latest) latest = stamp;
    }
    state.crLastSeenIso = latest;
    try {
      localStorage.setItem(getCrLastSeenKey(), latest);
    } catch {}
    updateUnreadDots();
  }

  function refreshSubjectTagDatalist() {
    const dl = document.getElementById("subject-tag-options");
    if (!dl) return;
    dl.replaceChildren();
    const subjects = state.user?.semesterData?.subjects || [];
    const seen = new Set();
    for (const s of subjects) {
      const tag = String(s.code || s.name || "").trim();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      const opt = document.createElement("option");
      opt.value = tag;
      dl.appendChild(opt);
    }
  }

  function toast(message, isError = false, actionLabel = "", onAction = null) {
    const host = document.getElementById("toast-container");
    if (!host) return;
    const node = el("div", { class: `toast${isError ? " error" : ""}` }, [
      el("span", { text: message })
    ]);
    let dismissed = false;
    const remove = () => {
      if (dismissed) return;
      dismissed = true;
      node.remove();
    };
    if (actionLabel && typeof onAction === "function") {
      node.appendChild(el("button", {
        type: "button",
        class: "toast-action",
        text: actionLabel,
        onClick: () => {
          onAction();
          remove();
        }
      }));
    }
    host.appendChild(node);
    setTimeout(remove, actionLabel ? 7000 : 3200);
  }

  function openModal(id) {
    const m = document.getElementById(id);
    if (m) m.hidden = false;
  }

  function closeModal(id) {
    const m = document.getElementById(id);
    if (m) m.hidden = true;
    if (id === "pdf-preview-modal") {
      const frame = document.getElementById("pdf-preview-frame");
      if (frame) frame.src = "about:blank";
    }
    if (id === "tt-upload-modal" && state.uploadPreviewUrl) {
      URL.revokeObjectURL(state.uploadPreviewUrl);
      state.uploadPreviewUrl = null;
      const img = document.getElementById("tt-upload-preview");
      if (img) {
        img.hidden = true;
        img.removeAttribute("src");
      }
    }
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  /* ==================== Theme & State Persistence ==================== */
  function applyUiTheme() {
    const root = document.documentElement;
    root.setAttribute("data-theme", "dark");
    root.classList.add("dark");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", "#07162a");
  }

  function setSyncState(mode, label) {
    const wrap = document.getElementById("sync-indicator");
    if (!wrap) return;
    wrap.classList.toggle("saving", mode === "saving");
    wrap.classList.toggle("error", mode === "error");
    const text = wrap.querySelector(".sync-label");
    if (text) text.textContent = label || "Synced";
  }

  function scheduleSave() {
    if (!state.user) return;
    clearTimeout(state.saveTimer);
    setSyncState("saving", "Saving...");
    state.saveTimer = setTimeout(async () => {
      try {
        const res = await apiFetch("/api/me/state", {
          method: "PUT",
          json: {
            semesterData: state.user.semesterData,
            ui: state.user.ui
          }
        });
        if (res.semesterData) state.user.semesterData = res.semesterData;
        if (res.ui) state.user.ui = res.ui;
        ensureCollections();
        setSyncState("ok", "Synced");
      } catch (err) {
        setSyncState("error", "Sync error");
        toast(`Sync failed: ${err.message}`, true);
      }
    }, 280);
  }

  /* ==================== Attendance Mutations ==================== */
  function findOrCreateSubjectForSlot(slot) {
    ensureCollections();
    const targetName = String(slot.subjectName || "").trim();
    const norm = targetName.toLowerCase();
    const subjects = state.user.semesterData.subjects;
    let sub = subjects.find((s) => {
      const sn = String(s.name || "").trim().toLowerCase();
      const sc = String(s.code || "").trim().toLowerCase();
      return sn === norm || (sc && sc === norm) || (sn.length >= 4 && norm.includes(sn)) || (norm.length >= 4 && sn.includes(norm));
    });

    if (!sub) {
      sub = {
        id: uid("sub"),
        name: targetName || "Class",
        code: targetName.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "SUB",
        instructor: "",
        color: PALETTE[subjects.length % PALETTE.length],
        targetPct: state.user.defaultTargetPct ?? 75,
        sessions: [
          { id: uid("ses"), type: "Lecture", weight: 1, attended: 0, total: 0 },
          { id: uid("ses"), type: "Lab", weight: 1, attended: 0, total: 0 }
        ]
      };
      subjects.push(sub);
    }

    const desiredType = String(slot.sessionType || "Lecture").trim();
    let ses = (sub.sessions || []).find((x) => String(x.type || "").trim().toLowerCase() === desiredType.toLowerCase());
    if (!ses) {
      ses = { id: uid("ses"), type: desiredType || "Lecture", weight: 1, attended: 0, total: 0 };
      sub.sessions.push(ses);
    }
    return { sub, ses };
  }

  function mutateSession(subjectId, sessionId, deltaAttended, deltaTotal, logStatus = null, slotId = "") {
    const sub = state.user.semesterData.subjects.find((s) => s.id === subjectId);
    const ses = sub?.sessions.find((x) => x.id === sessionId);
    if (!ses) return;

    const nextTotal = Math.max(0, Math.min(5000, (Number(ses.total) || 0) + deltaTotal));
    let nextAttended = (Number(ses.attended) || 0) + deltaAttended;
    nextAttended = Math.max(0, Math.min(nextTotal, nextAttended));
    ses.attended = nextAttended;
    ses.total = nextTotal;

    if (logStatus) {
      ensureCollections();
      state.user.semesterData.attendanceLog.unshift({
        id: uid("log"),
        date: getTodayDateStr(),
        subjectId: sub.id,
        subjectName: sub.name,
        sessionId: ses.id,
        sessionType: ses.type,
        slotId,
        status: logStatus,
        createdAt: new Date().toISOString()
      });
      if (state.user.semesterData.attendanceLog.length > 400) {
        state.user.semesterData.attendanceLog.length = 400;
      }
    }

    renderDashboard();
    scheduleSave();
  }

  function undoLogEntry(logId) {
    ensureCollections();
    const idx = state.user.semesterData.attendanceLog.findIndex((e) => e.id === logId);
    if (idx === -1) return;
    const [entry] = state.user.semesterData.attendanceLog.splice(idx, 1);
    const sub = state.user.semesterData.subjects.find((s) => s.id === entry.subjectId);
    const ses = sub?.sessions.find((x) => x.id === entry.sessionId);
    if (ses) {
      if (entry.status === "present") {
        ses.total = Math.max(0, (Number(ses.total) || 0) - 1);
        ses.attended = Math.max(0, Math.min(ses.total, (Number(ses.attended) || 0) - 1));
      } else if (entry.status === "absent") {
        ses.total = Math.max(0, (Number(ses.total) || 0) - 1);
        ses.attended = Math.min(ses.total, Math.max(0, Number(ses.attended) || 0));
      }
    }
    renderDashboard();
    scheduleSave();
    toast("Undone");
  }

  function exportAttendanceCsv() {
    if (!state.user) return;
    const subjects = state.user.semesterData?.subjects || [];
    const escapeCsv = (val) => {
      const s = String(val ?? "");
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [["Subject", "Code", "Target %", "Attended", "Total", "Attendance %", "Status"]];
    for (const sub of subjects) {
      const st = calcSubjectStats(sub);
      const statusLabel = st.status === "safe"
        ? "Safe"
        : st.status === "warn"
          ? "Caution"
          : st.status === "danger"
            ? "At Risk"
            : "No Data";
      rows.push([
        sub.name || "",
        sub.code || "",
        st.target,
        st.attended,
        st.total,
        st.total > 0 ? st.pct.toFixed(1) : "N/A",
        statusLabel
      ]);
    }
    const csv = rows.map((r) => r.map(escapeCsv).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `attendance-report-${getTodayDateStr()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast("Downloaded attendance report");
  }

  /* ==================== Section Renderers ==================== */
  function renderHeader() {
    if (!state.user) return;
    const titleEl = document.getElementById("desk-title");
    const subEl = document.getElementById("desk-subtitle");
    const avEl = document.getElementById("header-avatar");
    const nameEl = document.getElementById("header-name");
    const roleEl = document.getElementById("header-role");

    const titleText = state.user.semesterData?.dashboardTitle;
    if (titleEl) {
      titleEl.textContent = (!titleText || titleText === "Bunk-o-Meter")
        ? "Course Attendance & Lecture Participation Insights"
        : titleText;
    }
    if (subEl) subEl.textContent = getCohortLabel() || state.user.semesterData?.semesterName || state.user.semester || "Semester 1";
    if (avEl) avEl.textContent = getInitials(state.user.name);
    if (nameEl) nameEl.textContent = state.user.name || "Student";
    if (roleEl) roleEl.textContent = state.user.role === "cr" ? "CR" : "Student";
  }

  function renderOverviewSection() {
    const overall = calcOverallStats();
    const board = state.crBoard || { currentCr: null, notes: [] };
    const notesList = Array.isArray(board.notes) ? board.notes : [];
    const attachmentCount = notesList.filter((n) => Boolean(n.pdfId)).length;
    const crName = board.currentCr?.name || "Not assigned yet";
    const pctDisplay = overall.total > 0 ? `${overall.pct.toFixed(1)}%` : "—";
    const roleLabel = state.user.role === "cr" ? "CR" : "Student";

    const unreadCr = countUnreadCrNotes();
    const openDeadlines = (state.user.semesterData?.personalNotes || []).filter((n) => {
      if (n.done || !n.dueDate) return false;
      const d = daysUntil(n.dueDate);
      return d !== null && d <= 2;
    }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const hasOverdue = openDeadlines.some((n) => (daysUntil(n.dueDate) ?? 1) < 0);

    return el("section", { id: "section-overview", class: "desk-section" }, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: "Semester Overview" }),
        el("button", {
          type: "button",
          class: "btn btn-secondary btn-sm",
          text: "Download Report",
          onClick: exportAttendanceCsv
        })
      ]),
      el("div", { class: "kpi-grid" }, [
        el("div", { class: "kpi-card hero" }, [
          el("div", { class: "kpi-label", text: "Overall Attendance" }),
          el("div", { class: "kpi-value", text: pctDisplay }),
          el("div", { class: "kpi-hint", text: `${overall.attended} / ${overall.total} sessions attended` })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Subjects Standing" }),
          el("div", { class: "kpi-value", text: `${overall.safeCount} / ${overall.subjectCount}` }),
          el("div", {
            class: "kpi-hint",
            text: `${overall.safeCount} Safe • ${overall.cautionCount} Caution • ${overall.atRisk} At Risk`
          })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Your Account" }),
          el("div", { class: "kpi-value", text: String(state.user.rollNo || "—") }),
          el("div", { class: "kpi-hint", text: `${getCohortLabel()} • ${roleLabel}` })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Class Rep Notes" }),
          el("div", { class: "kpi-value", text: String(notesList.length) }),
          el("div", {
            class: "kpi-hint",
            text: `CR: ${crName} • ${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}${unreadCr > 0 ? ` • ${unreadCr} new` : ""}`
          })
        ])
      ]),
      openDeadlines.length > 0
        ? el("div", { class: `deadline-banner${hasOverdue ? " urgent" : ""}` }, [
            el("span", {
              text: hasOverdue
                ? `${openDeadlines.length} urgent deadline${openDeadlines.length === 1 ? "" : "s"} — next: ${openDeadlines[0].text}`
                : `Upcoming soon (${openDeadlines.length}): ${openDeadlines[0].text}`
            }),
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: "View Deadlines",
              onClick: () => scrollToSection("section-todos")
            })
          ])
        : null
    ]);
  }

  function scrollToSection(sectionId) {
    const target = document.getElementById(sectionId);
    if (!target) return;
    if (sectionId === "section-cr" && countUnreadCrNotes() > 0) {
      markCrBoardSeen();
      renderDashboard();
    }
    const navKey = sectionId.replace("section-", "");
    document.querySelectorAll("[data-nav]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-nav") === navKey);
    });
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openTimetablePhotoModal() {
    const tt = state.classTimetable;
    if (!tt?.hasPhoto) return;
    const subParts = [];
    if (tt.weekLabel) subParts.push(tt.weekLabel);
    if (tt.updatedByName) subParts.push(`Updated by ${tt.updatedByName}`);
    const dateStr = formatShortDate(tt.updatedAt);
    if (dateStr) subParts.push(dateStr);
    document.getElementById("tt-photo-modal-sub").textContent = subParts.join(" • ");
    document.getElementById("tt-photo-full").src = `/api/timetable/photo?v=${encodeURIComponent(tt.photoVersion || Date.now())}`;
    openModal("tt-photo-modal");
  }

  function renderTimetableSection() {
    ensureCollections();
    const tt = state.classTimetable || { weekLabel: "", slots: [], hasPhoto: false, updatedByName: "", updatedAt: "" };
    const isCr = state.user.role === "cr";
    const todayIdx = getTodayDayIndex();
    const todayStr = getTodayDateStr();

    const dayTabs = el("div", { class: "day-tabs" });
    DAY_SHORT.forEach((label, idx) => {
      const isActive = idx === state.selectedDay;
      const isToday = idx === todayIdx;
      dayTabs.appendChild(el("button", {
        type: "button",
        class: `day-tab${isActive ? " active" : ""}${isToday ? " today" : ""}`,
        onClick: () => {
          state.selectedDay = idx;
          renderDashboard();
        }
      }, [
        isToday ? el("span", { class: "today-dot" }) : null,
        el("span", { text: label })
      ]));
    });

    const slots = (tt.slots || [])
      .filter((s) => s.day === state.selectedDay)
      .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));

    const list = el("div", { class: "timetable-list" });
    if ((tt.slots || []).length === 0) {
      list.appendChild(el("div", {
        class: "empty-state",
        text: isCr
          ? "Upload this week's timetable photo and it will be converted into this weekly layout for your class."
          : "Your Class Rep hasn't uploaded this week's timetable photo yet."
      }));
    } else if (slots.length === 0) {
      list.appendChild(el("div", {
        class: "empty-state",
        text: `No classes scheduled on ${DAY_FULL[state.selectedDay]}.`
      }));
    } else {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const color = PALETTE[i % PALETTE.length];
        const todayEntry = state.selectedDay === todayIdx
          ? (state.user.semesterData.attendanceLog || []).find((e) => e.slotId === slot.id && e.date === todayStr)
          : null;

        const actionBtns = [];
        if (state.selectedDay === todayIdx) {
          if (todayEntry) {
            const entryBadgeCls = todayEntry.status === "present"
              ? "badge-safe"
              : todayEntry.status === "cancelled"
                ? "badge-neutral"
                : "badge-danger";
            const entryLabel = todayEntry.status === "present"
              ? "PRESENT"
              : todayEntry.status === "cancelled"
                ? "CANCELLED"
                : "ABSENT";
            actionBtns.push(el("span", {
              class: `badge ${entryBadgeCls}`,
              text: entryLabel
            }));
            actionBtns.push(el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: "Undo",
              onClick: () => undoLogEntry(todayEntry.id)
            }));
          } else {
            actionBtns.push(el("button", {
              type: "button",
              class: "btn btn-safe btn-xs",
              text: "Present",
              onClick: () => {
                const { sub, ses } = findOrCreateSubjectForSlot(slot);
                mutateSession(sub.id, ses.id, 1, 1, "present", slot.id);
              }
            }));
            actionBtns.push(el("button", {
              type: "button",
              class: "btn btn-danger btn-xs",
              text: "Absent",
              onClick: () => {
                const { sub, ses } = findOrCreateSubjectForSlot(slot);
                mutateSession(sub.id, ses.id, 0, 1, "absent", slot.id);
              }
            }));
          }
        }

        const toneClass = ["tone-pink", "tone-blue", "tone-yellow"][i % 3];
        list.appendChild(el("div", {
          class: `slot-card ${toneClass}`
        }, [
          el("div", { class: "slot-time", text: `${formatTime12(slot.startTime)} – ${formatTime12(slot.endTime)}` }),
          el("div", { class: "slot-info" }, [
            el("div", { class: "slot-subject", text: slot.subjectName }),
            el("div", {
              class: "slot-sub",
              text: `${slot.sessionType || "Lecture"}${slot.room ? ` • ${slot.room}` : ""}`
            })
          ]),
          actionBtns.length > 0 ? el("div", { class: "slot-actions slot-card-actions" }, actionBtns) : null
        ]));
      }
    }

    const headActions = [];
    if (tt.hasPhoto) {
      headActions.push(el("button", {
        type: "button",
        class: "btn btn-secondary btn-sm",
        text: "View Photo",
        onClick: openTimetablePhotoModal
      }));
    }
    if (isCr) {
      headActions.push(el("button", {
        type: "button",
        class: "btn btn-primary btn-sm",
        text: tt.hasPhoto ? "Update Photo" : "Upload Photo",
        onClick: () => {
          document.getElementById("tt-upload-form").reset();
          document.getElementById("tt-week-label").value = tt.weekLabel || "";
          const err = document.getElementById("tt-upload-error");
          err.hidden = true;
          err.textContent = "";
          const img = document.getElementById("tt-upload-preview");
          img.hidden = true;
          img.removeAttribute("src");
          openModal("tt-upload-modal");
        }
      }));
    }

    const metaParts = [getCohortLabel()];
    if (tt.weekLabel) metaParts.push(tt.weekLabel);
    if (tt.updatedByName) metaParts.push(`Updated by ${tt.updatedByName}`);
    const dateShort = formatShortDate(tt.updatedAt);
    if (dateShort) metaParts.push(dateShort);
    const subtitle = metaParts.length > 1
      ? metaParts.join(" • ")
      : `${getCohortLabel()} • Updated weekly by your Class Rep from a timetable photo.`;

    return el("section", { id: "section-timetable", class: "card desk-section" }, [
      el("div", { class: "section-head" }, [
        el("div", {}, [
          el("h2", { class: "section-title", text: state.selectedDay === todayIdx ? "Today's Timetable" : `${DAY_FULL[state.selectedDay]} Timetable` }),
          el("p", { class: "overview-sub", text: subtitle })
        ]),
        headActions.length > 0 ? el("div", { style: "display:flex;gap:6px;flex-wrap:wrap;" }, headActions) : null
      ]),
      dayTabs,
      list
    ]);
  }

  function makeStepper(valueText, onDec, onInc, labelPrefix) {
    return el("div", { class: "stepper" }, [
      el("button", {
        type: "button",
        class: "stepper-btn",
        "aria-label": `Decrease ${labelPrefix}`,
        text: "−",
        onClick: onDec
      }),
      el("span", { class: "stepper-val", text: valueText }),
      el("button", {
        type: "button",
        class: "stepper-btn",
        "aria-label": `Increase ${labelPrefix}`,
        text: "+",
        onClick: onInc
      })
    ]);
  }

  function makeRingWidget(st, accentColor) {
    const r = 26;
    const circ = 2 * Math.PI * r;
    const offset = st.total > 0 ? circ * (1 - st.pct / 100) : circ;
    const strokeColor = st.status === "safe"
      ? "#4cc38a"
      : st.status === "warn"
        ? "#d9a441"
        : st.status === "danger"
          ? "#e85d61"
          : (accentColor || "#6b9ec4");

    const svg = svgEl("svg", { class: "ring-svg", viewBox: "0 0 64 64", "aria-hidden": "true" });
    svg.appendChild(svgEl("circle", { class: "ring-bg", cx: "32", cy: "32", r: String(r) }));
    const fg = svgEl("circle", {
      class: "ring-fg",
      cx: "32",
      cy: "32",
      r: String(r),
      "stroke-dasharray": circ.toFixed(2),
      "stroke-dashoffset": offset.toFixed(2)
    });
    fg.style.stroke = strokeColor;
    svg.appendChild(fg);

    return el("div", { class: "ring-wrap" }, [
      svg,
      el("div", {
        class: "ring-center",
        text: st.total > 0 ? `${st.pct.toFixed(1)}%` : "—"
      })
    ]);
  }

  function renderSubjectsSection() {
    const allSubjects = state.user.semesterData.subjects || [];
    const grid = el("div", { class: "subjects-grid" });

    const filters = [
      { id: "all", label: "All" },
      { id: "safe", label: "Safe" },
      { id: "warn", label: "Caution" },
      { id: "danger", label: "At Risk" }
    ];

    const segPills = el("div", { class: "segmented-pills", role: "tablist", "aria-label": "Filter subjects by status" });
    for (const f of filters) {
      segPills.appendChild(el("button", {
        type: "button",
        class: `seg-pill${state.subjectFilter === f.id ? " active" : ""}`,
        role: "tab",
        "aria-selected": state.subjectFilter === f.id ? "true" : "false",
        text: f.label,
        onClick: () => {
          state.subjectFilter = f.id;
          renderDashboard();
        }
      }));
    }

    const searchInput = el("input", {
      type: "search",
      class: "field-input filter-search",
      placeholder: "Filter subjects or prof...",
      value: state.subjectSearch
    });

    function populateSubjectCards() {
      grid.replaceChildren();
      const q = state.subjectSearch.trim().toLowerCase();
      const filtered = allSubjects.filter((sub) => {
        const st = calcSubjectStats(sub);
        if (state.subjectFilter !== "all" && st.status !== state.subjectFilter) return false;
        if (!q) return true;
        return [sub.name, sub.code, sub.instructor].some((v) => String(v || "").toLowerCase().includes(q));
      });

      if (allSubjects.length === 0) {
        grid.appendChild(el("div", { class: "empty-state", text: "No subjects yet. Tap \"+ Add Subject\" to start tracking." }));
        return;
      }
      if (filtered.length === 0) {
        grid.appendChild(el("div", { class: "empty-state", text: "No subjects match your current filter." }));
        return;
      }

      for (const sub of filtered) {
        const fullIdx = allSubjects.indexOf(sub);
        const st = calcSubjectStats(sub);
        const accent = sub.color || "#58b0ea";
        const sessions = Array.isArray(sub.sessions) ? sub.sessions : [];
        const primarySession = sessions[0] || null;

        const badgeClass = st.status === "safe"
          ? "badge-safe"
          : st.status === "warn"
            ? "badge-warn"
            : st.status === "danger"
              ? "badge-danger"
              : "badge-neutral";
        const badgeLabel = st.status === "safe"
          ? "Safe"
          : st.status === "warn"
            ? "Caution"
            : st.status === "danger"
              ? "At Risk"
              : "No Data";

        const editBtn = el("button", {
          type: "button",
          class: "edit-icon-btn",
          title: "Edit subject",
          "aria-label": `Edit ${sub.name}`,
          onClick: () => openSubjectModal(sub)
        });
        editBtn.appendChild(makeEditIconSvg());

        const sessionsPanel = el("div", { class: "sessions-panel" });
        for (const ses of sessions) {
          const canRemove = sessions.length > 1;
          sessionsPanel.appendChild(el("div", { class: "session-block" }, [
            el("div", { class: "session-top-row" }, [
              el("div", { class: "session-type-wrap" }, [
                el("span", { text: ses.type || "Lecture" }),
                el("span", { class: "session-wt-label", text: "Wt" }),
                makeStepper(
                  formatWeight(ses.weight ?? 1),
                  () => {
                    ses.weight = Math.max(0, Math.round(((Number(ses.weight ?? 1)) - 0.5) * 10) / 10);
                    renderDashboard();
                    scheduleSave();
                  },
                  () => {
                    ses.weight = Math.min(10, Math.round(((Number(ses.weight ?? 1)) + 0.5) * 10) / 10);
                    renderDashboard();
                    scheduleSave();
                  },
                  `${ses.type} weight`
                )
              ]),
              canRemove
                ? el("button", {
                    type: "button",
                    class: "icon-pill danger",
                    title: `Remove ${ses.type}`,
                    "aria-label": `Remove ${ses.type}`,
                    text: "×",
                    onClick: () => {
                      sub.sessions = sub.sessions.filter((x) => x.id !== ses.id);
                      renderDashboard();
                      scheduleSave();
                    }
                  })
                : null
            ]),
            el("div", { class: "session-steppers-row" }, [
              el("div", { class: "mini-stat-control" }, [
                el("span", { text: "Att" }),
                makeStepper(
                  String(Math.max(0, Number(ses.attended) || 0)),
                  () => {
                    ses.attended = Math.max(0, (Number(ses.attended) || 0) - 1);
                    renderDashboard();
                    scheduleSave();
                  },
                  () => {
                    const nextAtt = Math.min(5000, (Number(ses.attended) || 0) + 1);
                    ses.attended = nextAtt;
                    if (nextAtt > (Number(ses.total) || 0)) ses.total = nextAtt;
                    renderDashboard();
                    scheduleSave();
                  },
                  `${ses.type} attended`
                )
              ]),
              el("div", { class: "mini-stat-control" }, [
                el("span", { text: "Tot" }),
                makeStepper(
                  String(Math.max(0, Number(ses.total) || 0)),
                  () => {
                    const nextTot = Math.max(0, (Number(ses.total) || 0) - 1);
                    ses.total = nextTot;
                    if ((Number(ses.attended) || 0) > nextTot) ses.attended = nextTot;
                    renderDashboard();
                    scheduleSave();
                  },
                  () => {
                    ses.total = Math.min(5000, (Number(ses.total) || 0) + 1);
                    renderDashboard();
                    scheduleSave();
                  },
                  `${ses.type} total`
                )
              ])
            ])
          ]));
        }

        const cardEl = el("article", {
          id: `subject-card-${sub.id}`,
          class: "subject-card",
          style: `--card-accent:${accent};`
        }, [
          el("div", { class: "subject-top-stripe", "aria-hidden": "true" }),
          el("div", { class: "subject-header-row" }, [
            el("span", { class: "grip-dots", "aria-hidden": "true" }, [makeIconSvg("grip", 16)]),
            el("h3", { class: "subject-name", text: sub.name }),
            editBtn,
            el("span", { class: "code-pill", text: sub.code || "SUB" })
          ]),
          el("div", { class: "subject-target-row" }, [
            el("span", { text: "Target %" }),
            makeStepper(
              String(st.target),
              () => {
                sub.targetPct = Math.max(0, st.target - 5);
                renderDashboard();
                scheduleSave();
              },
              () => {
                sub.targetPct = Math.min(100, st.target + 5);
                renderDashboard();
                scheduleSave();
              },
              `${sub.name} target percentage`
            )
          ]),
          el("div", { class: "subject-controls-row" }, [
            el("span", { class: `badge ${badgeClass}`, text: badgeLabel }),
            el("button", {
              type: "button",
              class: "icon-pill",
              title: "Move left",
              "aria-label": `Move ${sub.name} left`,
              disabled: fullIdx <= 0,
              onClick: () => {
                if (fullIdx <= 0) return;
                const list = state.user.semesterData.subjects;
                [list[fullIdx - 1], list[fullIdx]] = [list[fullIdx], list[fullIdx - 1]];
                renderDashboard();
                scheduleSave();
              }
            }, [makeIconSvg("arrowLeft", 16)]),
            el("button", {
              type: "button",
              class: "icon-pill",
              title: "Move right",
              "aria-label": `Move ${sub.name} right`,
              disabled: fullIdx >= allSubjects.length - 1,
              onClick: () => {
                const list = state.user.semesterData.subjects;
                if (fullIdx >= list.length - 1) return;
                [list[fullIdx], list[fullIdx + 1]] = [list[fullIdx + 1], list[fullIdx]];
                renderDashboard();
                scheduleSave();
              }
            }, [makeIconSvg("arrowRight", 16)]),
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              title: `Reset attendance counts for ${sub.name}`,
              text: "Reset",
              onClick: () => {
                const prevCounts = (sub.sessions || []).map((s) => ({
                  id: s.id,
                  attended: Number(s.attended) || 0,
                  total: Number(s.total) || 0
                }));
                const prevLogs = (state.user.semesterData.attendanceLog || [])
                  .filter((e) => e.subjectId === sub.id);
                for (const s of sub.sessions || []) {
                  s.attended = 0;
                  s.total = 0;
                }
                state.user.semesterData.attendanceLog = (state.user.semesterData.attendanceLog || [])
                  .filter((e) => e.subjectId !== sub.id);
                renderDashboard();
                scheduleSave();
                toast(`Reset ${sub.name}`, false, "Undo", () => {
                  const targetSub = state.user.semesterData.subjects.find((s) => s.id === sub.id);
                  if (!targetSub) return;
                  for (const snap of prevCounts) {
                    const ses = (targetSub.sessions || []).find((x) => x.id === snap.id);
                    if (ses) {
                      ses.attended = snap.attended;
                      ses.total = snap.total;
                    }
                  }
                  state.user.semesterData.attendanceLog = [
                    ...prevLogs,
                    ...(state.user.semesterData.attendanceLog || [])
                  ].slice(0, 400);
                  renderDashboard();
                  scheduleSave();
                });
              }
            }),
            el("button", {
              type: "button",
              class: "icon-pill danger",
              title: "Delete subject",
              "aria-label": `Delete ${sub.name}`,
              text: "×",
              onClick: () => {
                const removedCopy = JSON.parse(JSON.stringify(sub));
                const removedIdx = allSubjects.indexOf(sub);
                const removedLogs = (state.user.semesterData.attendanceLog || [])
                  .filter((e) => e.subjectId === sub.id);
                state.user.semesterData.subjects = allSubjects.filter((s) => s.id !== sub.id);
                state.user.semesterData.attendanceLog = (state.user.semesterData.attendanceLog || [])
                  .filter((e) => e.subjectId !== sub.id);
                renderDashboard();
                scheduleSave();
                toast(`Removed ${sub.name}`, false, "Undo", () => {
                  const list = state.user.semesterData.subjects;
                  const insertAt = Math.min(Math.max(0, removedIdx), list.length);
                  list.splice(insertAt, 0, removedCopy);
                  state.user.semesterData.attendanceLog = [
                    ...removedLogs,
                    ...(state.user.semesterData.attendanceLog || [])
                  ].slice(0, 400);
                  renderDashboard();
                  scheduleSave();
                });
              }
            })
          ]),
          el("div", { class: "subject-ring-row" }, [
            makeRingWidget(st, accent),
            el("div", { class: "ring-status-box" }, [
              el("span", {
                class: `status-callout${st.status !== "neutral" ? ` ${st.status}` : ""}`,
                text: st.callout
              }),
              el("span", { class: "ring-sub", text: st.hint })
            ])
          ]),
          primarySession
            ? el("div", { class: "subject-quick-row" }, [
                el("button", {
                  type: "button",
                  class: "quick-btn present",
                  text: "+ Present",
                  onClick: () => mutateSession(sub.id, primarySession.id, 1, 1, "present")
                }),
                el("button", {
                  type: "button",
                  class: "quick-btn absent",
                  text: "+ Absent",
                  onClick: () => mutateSession(sub.id, primarySession.id, 0, 1, "absent")
                })
              ])
            : null,
          sessionsPanel,
          el("button", {
            type: "button",
            class: "add-session-btn",
            text: "+ Add Session Type",
            onClick: () => {
              document.getElementById("add-ses-sub-id").value = sub.id;
              document.getElementById("add-ses-type").value = "";
              document.getElementById("add-ses-weight").value = "1";
              openModal("add-session-modal");
            }
          })
        ]);

        grid.appendChild(cardEl);
      }
    }

    searchInput.addEventListener("input", () => {
      state.subjectSearch = searchInput.value;
      populateSubjectCards();
    });

    populateSubjectCards();

    return el("section", { id: "section-subjects", class: "desk-section" }, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: `Subjects & Attendance (${allSubjects.length})` }),
        el("button", {
          type: "button",
          class: "btn btn-primary btn-sm",
          text: "+ Add Subject",
          onClick: () => openSubjectModal(null)
        })
      ]),
      el("div", { class: "subjects-toolbar" }, [
        segPills,
        searchInput
      ]),
      grid
    ]);
  }

  function openEditTodoModal(note) {
    document.getElementById("edit-todo-id").value = note.id;
    document.getElementById("edit-todo-text").value = note.text || "";
    document.getElementById("edit-todo-kind").value = note.kind || "task";
    document.getElementById("edit-todo-priority").value = note.priority || "normal";
    document.getElementById("edit-todo-tag").value = note.subjectTag || "";
    document.getElementById("edit-todo-due").value = note.dueDate || "";
    openModal("edit-todo-modal");
  }

  function renderTodosSection() {
    const notes = state.user.semesterData.personalNotes || [];
    const input = el("input", {
      type: "text",
      class: "field-input",
      maxlength: "300",
      placeholder: "Add a task, assignment deadline, or exam..."
    });
    const kindSelect = el("select", { class: "field-select", "aria-label": "Item type" }, [
      el("option", { value: "task", text: "Task" }),
      el("option", { value: "assignment", text: "Assignment" }),
      el("option", { value: "exam", text: "Exam" }),
      el("option", { value: "note", text: "Note" })
    ]);
    const prioritySelect = el("select", { class: "field-select", "aria-label": "Priority" }, [
      el("option", { value: "normal", text: "Normal Priority" }),
      el("option", { value: "high", text: "High Priority" }),
      el("option", { value: "low", text: "Low Priority" })
    ]);
    const tagInput = el("input", {
      type: "text",
      class: "field-input",
      maxlength: "32",
      list: "subject-tag-options",
      placeholder: "Subject tag (optional)"
    });
    const dueInput = el("input", {
      type: "date",
      class: "field-input",
      "aria-label": "Due date"
    });

    const form = el("form", {
      class: "todo-form-rich",
      onSubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        state.user.semesterData.personalNotes.unshift({
          id: uid("todo"),
          text,
          done: false,
          kind: kindSelect.value || "task",
          priority: prioritySelect.value || "normal",
          subjectTag: tagInput.value.trim().slice(0, 32),
          dueDate: dueInput.value || "",
          createdAt: new Date().toISOString()
        });
        input.value = "";
        tagInput.value = "";
        dueInput.value = "";
        renderDashboard();
        scheduleSave();
      }
    }, [
      el("div", { class: "todo-input-row" }, [
        input,
        el("button", { type: "submit", class: "btn btn-primary btn-sm", text: "Add" })
      ]),
      el("div", { class: "todo-controls-row" }, [
        kindSelect,
        prioritySelect,
        tagInput,
        dueInput
      ])
    ]);

    const filters = [
      { id: "all", label: "All" },
      { id: "open", label: "Open" },
      { id: "soon", label: "Due Soon" },
      { id: "exam", label: "Exams" },
      { id: "done", label: "Done" }
    ];
    const filterBar = el("div", { class: "todo-filter-bar" });
    for (const f of filters) {
      filterBar.appendChild(el("button", {
        type: "button",
        class: `tag-chip${state.todoFilter === f.id ? " active" : ""}`,
        text: f.label,
        onClick: () => {
          state.todoFilter = f.id;
          renderDashboard();
        }
      }));
    }

    const prioRank = { high: 0, normal: 1, low: 2 };
    const filteredNotes = notes.filter((n) => {
      if (state.todoFilter === "open") return !n.done;
      if (state.todoFilter === "done") return Boolean(n.done);
      if (state.todoFilter === "exam") return n.kind === "exam";
      if (state.todoFilter === "soon") {
        if (n.done || !n.dueDate) return false;
        const d = daysUntil(n.dueDate);
        return d !== null && d <= 7;
      }
      return true;
    }).sort((a, b) => {
      if (Boolean(a.done) !== Boolean(b.done)) return a.done ? 1 : -1;
      const aDue = a.dueDate || "9999-12-31";
      const bDue = b.dueDate || "9999-12-31";
      if (aDue !== bDue) return aDue.localeCompare(bDue);
      return (prioRank[a.priority] ?? 1) - (prioRank[b.priority] ?? 1);
    });

    const list = el("ul", { class: "todo-list" });
    if (notes.length === 0) {
      list.appendChild(el("li", { class: "empty-state", text: "No notes, assignments, or exams yet." }));
    } else if (filteredNotes.length === 0) {
      list.appendChild(el("li", { class: "empty-state", text: "No items match this filter." }));
    } else {
      for (const note of filteredNotes) {
        const cb = el("input", { type: "checkbox", checked: note.done });
        cb.addEventListener("change", () => {
          note.done = cb.checked;
          renderDashboard();
          scheduleSave();
        });

        const badges = [];
        if (note.kind === "assignment") badges.push(el("span", { class: "badge badge-assign", text: "Assignment" }));
        else if (note.kind === "exam") badges.push(el("span", { class: "badge badge-exam", text: "Exam" }));
        else if (note.kind === "note") badges.push(el("span", { class: "badge badge-neutral", text: "Note" }));

        if (note.priority === "high") {
          badges.push(el("span", { class: "badge badge-priority-high", text: "High" }));
        }
        if (note.subjectTag) {
          badges.push(el("span", { class: "badge badge-neutral", text: note.subjectTag }));
        }
        const dueBadge = formatDueBadge(note.dueDate, note.done);
        if (dueBadge) {
          badges.push(el("span", { class: `badge ${dueBadge.cls}`, text: dueBadge.text }));
        }

        list.appendChild(el("li", { class: `todo-item-rich${note.done ? " done" : ""}` }, [
          el("div", { class: "todo-main-col" }, [
            el("label", { class: "todo-label" }, [
              cb,
              el("span", { class: "todo-text", text: note.text })
            ]),
            badges.length > 0 ? el("div", { class: "todo-badges" }, badges) : null
          ]),
          el("div", { class: "todo-actions" }, [
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: "Edit",
              onClick: () => openEditTodoModal(note)
            }),
            el("button", {
              type: "button",
              class: "btn btn-outline-danger btn-xs",
              text: "Delete",
              onClick: () => {
                const removedCopy = { ...note };
                const idx = notes.indexOf(note);
                state.user.semesterData.personalNotes = notes.filter((n) => n.id !== note.id);
                renderDashboard();
                scheduleSave();
                toast("Removed item", false, "Undo", () => {
                  const arr = state.user.semesterData.personalNotes;
                  arr.splice(Math.min(Math.max(0, idx), arr.length), 0, removedCopy);
                  renderDashboard();
                  scheduleSave();
                });
              }
            })
          ])
        ]));
      }
    }

    const doneCount = notes.filter((n) => n.done).length;
    return el("section", { id: "section-todos", class: "card desk-section" }, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: "Notes, Assignments & Exams" }),
        doneCount > 0
          ? el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: `Clear Done (${doneCount})`,
              onClick: () => {
                state.user.semesterData.personalNotes = notes.filter((n) => !n.done);
                renderDashboard();
                scheduleSave();
              }
            })
          : null
      ]),
      form,
      notes.length > 0 ? filterBar : null,
      list
    ]);
  }

  function openPdfPreview(note) {
    const viewUrl = `/api/cr/pdfs/${encodeURIComponent(note.pdfId)}`;
    const dlUrl = `${viewUrl}/download`;
    document.getElementById("pdf-preview-title").textContent = note.title || "PDF Preview";
    document.getElementById("pdf-preview-sub").textContent = `${note.pdfName || "document.pdf"} • ${formatBytes(note.pdfSize)}`;
    document.getElementById("pdf-open-new").setAttribute("href", viewUrl);
    document.getElementById("pdf-download-link").setAttribute("href", dlUrl);
    document.getElementById("pdf-preview-frame").src = viewUrl;
    openModal("pdf-preview-modal");
  }

  function openCrNoteModal(existing = null) {
    document.getElementById("cr-note-form").reset();
    const err = document.getElementById("cr-note-error");
    err.hidden = true;
    err.textContent = "";
    const isEdit = Boolean(existing);
    document.getElementById("cr-note-modal-title").textContent = isEdit ? "Edit Class Rep Note" : "Post Class Rep Note";
    document.getElementById("cr-edit-id").value = isEdit ? existing.id : "";
    document.getElementById("cr-title").value = isEdit ? (existing.title || "") : "";
    document.getElementById("cr-tag").value = isEdit ? (existing.subjectTag || "General") : "General";
    document.getElementById("cr-due").value = isEdit ? (existing.dueDate || "") : "";
    document.getElementById("cr-link").value = isEdit ? (existing.linkUrl || "") : "";
    document.getElementById("cr-body").value = isEdit ? (existing.body || "") : "";
    document.getElementById("cr-pin").checked = isEdit ? Boolean(existing.pinned) : false;
    document.getElementById("cr-pdf-group").hidden = isEdit;
    document.getElementById("cr-submit-btn").textContent = isEdit ? "Save Changes" : "Publish Note";
    openModal("cr-note-modal");
  }

  function renderCrBoardSection() {
    const board = state.crBoard || { title: "Class Rep Board", currentCr: null, notes: [] };
    const allNotes = Array.isArray(board.notes) ? board.notes : [];
    const isCr = state.user.role === "cr";
    const unreadCount = countUnreadCrNotes();
    const crLabel = board.currentCr
      ? `${getCohortLabel()} • Managed by ${board.currentCr.name} (${board.currentCr.rollNo})`
      : `${getCohortLabel()} • No Class Representative assigned yet.`;

    const actions = [];
    if (unreadCount > 0) {
      actions.push(el("button", {
        type: "button",
        class: "btn btn-secondary btn-sm",
        text: `Mark read (${unreadCount})`,
        onClick: () => {
          markCrBoardSeen();
          renderDashboard();
        }
      }));
    }
    if (isCr) {
      actions.push(el("button", {
        type: "button",
        class: "btn btn-secondary btn-sm",
        text: "Rename Board",
        onClick: () => {
          document.getElementById("cr-board-title-input").value = board.title || "";
          const err = document.getElementById("cr-rename-error");
          err.hidden = true;
          err.textContent = "";
          openModal("cr-rename-modal");
        }
      }));
      actions.push(el("button", {
        type: "button",
        class: "btn btn-primary btn-sm",
        text: "+ Post Note / PDF",
        onClick: () => openCrNoteModal(null)
      }));
    }

    const tags = ["All", ...Array.from(new Set(allNotes.map((n) => n.subjectTag || "General")))];
    if (!tags.includes(state.crTagFilter)) state.crTagFilter = "All";

    const searchInput = el("input", {
      type: "search",
      class: "field-input cr-search",
      placeholder: "Search notes, subjects, or PDFs...",
      value: state.crSearch
    });

    const notesWrap = el("div", { class: "cr-notes-grid" });

    function populateNotes() {
      notesWrap.replaceChildren();
      const q = state.crSearch.trim().toLowerCase();
      const filtered = allNotes.filter((n) => {
        if (state.crTagFilter !== "All" && (n.subjectTag || "General") !== state.crTagFilter) return false;
        if (!q) return true;
        return [n.title, n.body, n.subjectTag, n.pdfName].some((val) => String(val || "").toLowerCase().includes(q));
      });

      if (filtered.length === 0) {
        notesWrap.appendChild(el("div", {
          class: "empty-state",
          text: allNotes.length === 0 ? "No class notes or PDFs posted yet." : "No notes match your search or filter."
        }));
        return;
      }

      for (const n of filtered) {
        const unread = isCrNoteUnread(n);
        const dueBadge = formatDueBadge(n.dueDate, false);
        const wasEdited = Boolean(n.updatedAt && n.createdAt && n.updatedAt !== n.createdAt);

        const cardActions = [];
        if (n.pdfId) {
          cardActions.push(el("button", {
            type: "button",
            class: "btn btn-primary btn-xs",
            text: "Preview PDF",
            onClick: () => openPdfPreview(n)
          }));
          cardActions.push(el("a", {
            class: "btn btn-secondary btn-xs",
            href: `/api/cr/pdfs/${encodeURIComponent(n.pdfId)}/download`,
            text: `Download (${formatBytes(n.pdfSize)})`
          }));
        }
        if (n.linkUrl) {
          cardActions.push(el("a", {
            class: "btn btn-secondary btn-xs",
            href: n.linkUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            text: "Open Link"
          }));
        }
        if (isCr) {
          cardActions.push(el("button", {
            type: "button",
            class: "btn btn-secondary btn-xs",
            text: "Edit",
            onClick: () => openCrNoteModal(n)
          }));
          cardActions.push(el("button", {
            type: "button",
            class: "btn btn-secondary btn-xs",
            text: n.pinned ? "Unpin" : "Pin",
            onClick: async () => {
              try {
                const res = await apiFetch(`/api/cr/notes/${encodeURIComponent(n.id)}`, {
                  method: "PATCH",
                  json: { pinned: !n.pinned }
                });
                state.crBoard = res.crBoard;
                renderDashboard();
              } catch (err) {
                toast(err.message, true);
              }
            }
          }));
          cardActions.push(el("button", {
            type: "button",
            class: "btn btn-outline-danger btn-xs",
            text: "Delete",
            onClick: async () => {
              try {
                const res = await apiFetch(`/api/cr/notes/${encodeURIComponent(n.id)}`, { method: "DELETE" });
                state.crBoard = res.crBoard;
                renderDashboard();
                toast("Note deleted");
              } catch (err) {
                toast(err.message, true);
              }
            }
          }));
        }

        notesWrap.appendChild(el("article", { class: `cr-note-card${n.pinned ? " pinned" : ""}` }, [
          el("div", { style: "display:flex;align-items:center;gap:6px;flex-wrap:wrap;" }, [
            unread ? el("span", { class: "unread-dot", title: "New or updated" }) : null,
            el("span", { class: "badge badge-neutral", text: n.subjectTag || "General" }),
            n.pinned ? el("span", { class: "badge badge-safe", text: "PINNED" }) : null,
            dueBadge ? el("span", { class: `badge ${dueBadge.cls}`, text: dueBadge.text }) : null,
            wasEdited ? el("span", { class: "edited-tag", text: "Edited" }) : null
          ]),
          el("h3", { class: "cr-note-title", text: n.title }),
          n.body ? el("p", { class: "cr-note-body", text: n.body }) : null,
          el("div", { class: "cr-note-actions" }, cardActions)
        ]));
      }
    }

    searchInput.addEventListener("input", () => {
      state.crSearch = searchInput.value;
      populateNotes();
    });

    const chipRow = el("div", { class: "tag-chips" });
    if (allNotes.length > 0) {
      for (const tag of tags) {
        chipRow.appendChild(el("button", {
          type: "button",
          class: `tag-chip${state.crTagFilter === tag ? " active" : ""}`,
          text: tag,
          onClick: () => {
            state.crTagFilter = tag;
            renderDashboard();
          }
        }));
      }
    }

    populateNotes();

    return el("section", { id: "section-cr", class: "card desk-section" }, [
      el("div", { class: "section-head" }, [
        el("div", {}, [
          el("h2", { class: "section-title", text: board.title || "Class Rep Board" }),
          el("p", { class: "overview-sub", text: crLabel })
        ]),
        el("div", { style: "display:flex;gap:6px;flex-wrap:wrap;" }, actions)
      ]),
      allNotes.length > 0 ? el("div", { class: "cr-toolbar" }, [searchInput]) : null,
      allNotes.length > 0 ? chipRow : null,
      notesWrap
    ]);
  }

  function setupJumpObserver() {
    if (state.sectionObserver) {
      state.sectionObserver.disconnect();
      state.sectionObserver = null;
    }
    const sections = Array.from(document.querySelectorAll(".desk-section"));
    const navButtons = Array.from(document.querySelectorAll("[data-nav]"));
    if (sections.length === 0 || navButtons.length === 0 || typeof IntersectionObserver !== "function") return;

    const setActive = (id) => {
      const key = id.replace("section-", "");
      for (const p of navButtons) {
        p.classList.toggle("active", p.getAttribute("data-nav") === key);
      }
    };

    state.sectionObserver = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]?.target?.id) {
        setActive(visible[0].target.id);
      }
    }, { rootMargin: "-80px 0px -60% 0px", threshold: 0 });

    for (const s of sections) state.sectionObserver.observe(s);
  }

  function renderDashboard() {
    if (!state.user) return;
    ensureCollections();
    applyUiTheme();
    renderHeader();
    refreshSubjectTagDatalist();
    updateUnreadDots();

    const container = document.getElementById("sections-container");
    container.replaceChildren(
      renderOverviewSection(),
      renderTimetableSection(),
      renderSubjectsSection(),
      renderTodosSection(),
      renderCrBoardSection()
    );

    setupJumpObserver();
  }

  /* ==================== Modals ==================== */
  function renderSwatches(containerId, activeColor, onSelect) {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;
    wrap.replaceChildren();
    for (const color of PALETTE) {
      const btn = el("button", {
        type: "button",
        class: `swatch${color.toLowerCase() === String(activeColor || "").toLowerCase() ? " active" : ""}`,
        style: `background:${color};`,
        "aria-label": `Select color ${color}`,
        onClick: () => {
          onSelect(color);
          renderSwatches(containerId, color, onSelect);
        }
      });
      wrap.appendChild(btn);
    }
  }

  function openSubjectModal(subject) {
    const isEdit = Boolean(subject);
    document.getElementById("subject-modal-title").textContent = isEdit ? "Edit Subject" : "Add Subject";
    document.getElementById("sub-id").value = isEdit ? subject.id : "";
    document.getElementById("sub-name").value = isEdit ? subject.name : "";
    document.getElementById("sub-code").value = isEdit ? subject.code : "";
    document.getElementById("sub-target").value = isEdit ? subject.targetPct : state.user.defaultTargetPct;
    document.getElementById("sub-delete-btn").hidden = !isEdit;
    state.selectedSubjectColor = isEdit
      ? (subject.color || PALETTE[0])
      : PALETTE[state.user.semesterData.subjects.length % PALETTE.length];

    renderSwatches("sub-swatches", state.selectedSubjectColor, (c) => {
      state.selectedSubjectColor = c;
    });
    openModal("subject-modal");
  }

  async function openProfileModal() {
    if (!state.user) return;
    if (!Array.isArray(state.branches) || state.branches.length === 0) {
      await loadBranchesCatalog();
    }
    const msg = document.getElementById("profile-msg");
    msg.hidden = true;
    msg.textContent = "";
    document.getElementById("prof-name").value = state.user.name || "";
    document.getElementById("prof-roll").value = state.user.rollNo || "";
    document.getElementById("prof-email").value = state.user.email || "";
    populateBranchSelect(document.getElementById("prof-dept"), state.user.department || "", false);
    populateDivisionSelect(document.getElementById("prof-div"), state.user.division || "Div A", false);
    populateSemesterSelect(document.getElementById("prof-sem"), state.user.semester || "Semester 1");
    document.getElementById("prof-target").value = state.user.defaultTargetPct ?? 75;
    updateProfileSemesterNotice();
    updateReminderUi();
    openModal("profile-modal");
  }

  function updateProfileSemesterNotice() {
    const hint = document.getElementById("prof-cohort-hint");
    const warn = document.getElementById("prof-div-promote-warn");
    const semSelect = document.getElementById("prof-sem");
    if (!state.user || !hint || !warn || !semSelect) return;
    if (state.user.role === "cr") {
      const divLabel = `${state.user.department} · ${state.user.division || "Div A"}`;
      hint.textContent = `You are the Class Rep for ${divLabel}. Branch and division stay locked, and changing semester updates everyone in your division while keeping you as CR.`;
      const nextSem = semSelect.value;
      const changed = nextSem && nextSem.toLowerCase() !== String(state.user.semester || "").toLowerCase();
      if (changed) {
        warn.textContent = `Heads up: saving will move all students in ${divLabel} from ${state.user.semester} to ${nextSem}.`;
        warn.hidden = false;
      } else {
        warn.textContent = "";
        warn.hidden = true;
      }
    } else {
      hint.textContent = "Branch and division stay locked after sign-up — ask your admin only if you selected the wrong one. Changing semester switches your Timetable and Class Rep Board.";
      warn.textContent = "";
      warn.hidden = true;
    }
  }

  function updateReminderUi() {
    const btn = document.getElementById("enable-reminders-btn");
    const txt = document.getElementById("reminder-status-text");
    if (!btn || !txt) return;
    if (typeof Notification === "undefined") {
      btn.disabled = true;
      btn.textContent = "Unavailable";
      txt.textContent = "Notifications are not supported in this browser.";
      return;
    }
    if (Notification.permission === "granted") {
      btn.disabled = true;
      btn.textContent = "Enabled";
      txt.textContent = "Reminders are enabled for due-today assignments & exams.";
    } else if (Notification.permission === "denied") {
      btn.disabled = true;
      btn.textContent = "Blocked";
      txt.textContent = "Enable notifications in your browser settings to receive alerts.";
    } else {
      btn.disabled = false;
      btn.textContent = "Enable";
      txt.textContent = "Get notified when assignments or exams are due today.";
    }
  }

  function checkDueDeadlineNotification() {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const today = getTodayDateStr();
    const flagKey = `bunkometer_reminded_${today}_${state.user?.id || "anon"}`;
    try {
      if (localStorage.getItem(flagKey) === "1") return;
    } catch {}
    const dueToday = (state.user?.semesterData?.personalNotes || []).filter((n) => !n.done && n.dueDate === today);
    if (dueToday.length === 0) return;
    try {
      new Notification("Bunk-o-Meter Deadline Reminder", {
        body: dueToday.length === 1
          ? `Due today: ${dueToday[0].text}`
          : `${dueToday.length} items due today, including ${dueToday[0].text}`,
        icon: "/pwa-192x192.png"
      });
      localStorage.setItem(flagKey, "1");
    } catch {}
  }

  /* ==================== View Switching ==================== */
  function showAuth() {
    state.user = null;
    state.csrfToken = null;
    if (state.sectionObserver) {
      state.sectionObserver.disconnect();
      state.sectionObserver = null;
    }
    applyUiTheme();
    document.getElementById("app-view").hidden = true;
    document.getElementById("auth-view").hidden = false;
  }

  function showApp(payload) {
    state.csrfToken = payload.csrfToken;
    state.user = payload.user;
    if (payload.crBoard) state.crBoard = payload.crBoard;
    if (payload.classTimetable) state.classTimetable = payload.classTimetable;
    state.selectedDay = getTodayDayIndex();
    loadCrLastSeen();
    document.getElementById("auth-view").hidden = true;
    document.getElementById("app-view").hidden = false;
    renderDashboard();
    checkDueDeadlineNotification();
  }

  /* ==================== PWA Setup ==================== */
  function setupPwa() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const offlineBanner = document.getElementById("offline-banner");
    const syncOnline = () => {
      if (offlineBanner) offlineBanner.hidden = navigator.onLine;
    };
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    syncOnline();

    const installBtn = document.getElementById("install-app-btn");
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches
      || window.navigator.standalone === true;
    const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent || "");

    if (installBtn && !isStandalone) {
      if (isIOS) {
        installBtn.hidden = false;
      }
      window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        state.deferredInstallPrompt = e;
        installBtn.hidden = false;
      });
      window.addEventListener("appinstalled", () => {
        state.deferredInstallPrompt = null;
        installBtn.hidden = true;
        toast("Bunk-o-Meter installed!");
      });
      installBtn.addEventListener("click", async () => {
        if (state.deferredInstallPrompt) {
          await state.deferredInstallPrompt.prompt();
          const { outcome } = await state.deferredInstallPrompt.userChoice;
          if (outcome === "accepted") {
            installBtn.hidden = true;
            state.deferredInstallPrompt = null;
          }
        } else if (isIOS) {
          openModal("ios-install-modal");
        }
      });
    }
  }

  /* ==================== Event Bindings ==================== */
  function bindEvents() {
    // Jump bar & mobile bottom nav clicks
    document.querySelectorAll("[data-nav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const navKey = btn.getAttribute("data-nav");
        if (navKey) scrollToSection(`section-${navKey}`);
      });
    });

    // Enable browser reminders (only on explicit user click)
    const remBtn = document.getElementById("enable-reminders-btn");
    if (remBtn) {
      remBtn.addEventListener("click", async () => {
        if (typeof Notification === "undefined") return;
        try {
          const perm = await Notification.requestPermission();
          updateReminderUi();
          if (perm === "granted") {
            toast("Deadline reminders enabled");
            checkDueDeadlineNotification();
          }
        } catch {}
      });
    }

    // Close modal buttons & backdrop
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    // Login
    document.getElementById("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("auth-error");
      errEl.hidden = true;
      try {
        const res = await apiFetch("/api/auth/login", {
          method: "POST",
          json: {
            email: document.getElementById("login-id").value.trim(),
            password: document.getElementById("login-password").value,
            staySignedIn: document.getElementById("login-stay").checked
          }
        });
        showApp(res);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    // Register
    document.getElementById("register-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("auth-error");
      errEl.hidden = true;
      try {
        const selectedBranch = document.getElementById("reg-dept").value.trim();
        const selectedDiv = document.getElementById("reg-div").value.trim();
        if (!selectedBranch || !selectedDiv) {
          errEl.textContent = "Please select your branch and division.";
          errEl.hidden = false;
          return;
        }
        const res = await apiFetch("/api/auth/register", {
          method: "POST",
          json: {
            name: document.getElementById("reg-name").value.trim(),
            rollNo: document.getElementById("reg-roll").value.trim(),
            email: document.getElementById("reg-email").value.trim(),
            department: selectedBranch,
            division: selectedDiv,
            semester: document.getElementById("reg-sem").value.trim() || "Semester 1",
            defaultTargetPct: Number(document.getElementById("reg-target").value || 75),
            password: document.getElementById("reg-password").value
          }
        });
        showApp(res);
        toast(`Joined ${getCohortLabel()}`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    // Topbar profile button
    document.getElementById("profile-btn").addEventListener("click", openProfileModal);

    // Logout
    document.getElementById("logout-btn").addEventListener("click", async () => {
      try {
        await apiFetch("/api/auth/logout", { method: "POST", json: {} });
      } catch {}
      closeModal("profile-modal");
      showAuth();
    });

    // Profile semester notice for CRs
    document.getElementById("prof-sem").addEventListener("change", updateProfileSemesterNotice);

    // Profile Save
    document.getElementById("profile-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("profile-msg");
      msg.hidden = true;
      try {
        const res = await apiFetch("/api/me/profile", {
          method: "PATCH",
          json: {
            name: document.getElementById("prof-name").value.trim(),
            email: document.getElementById("prof-email").value.trim(),
            semester: document.getElementById("prof-sem").value.trim(),
            defaultTargetPct: Number(document.getElementById("prof-target").value || 75)
          }
        });
        const prevSemData = state.user.semesterData;
        state.user = res.user;
        if (prevSemData) state.user.semesterData = prevSemData;
        if (state.user.semesterData) {
          state.user.semesterData.semesterName = res.user.semester || state.user.semesterData.semesterName;
        }
        if (res.crBoard) state.crBoard = res.crBoard;
        if (res.classTimetable) state.classTimetable = res.classTimetable;
        if (res.cohortChanged) {
          state.crTagFilter = "All";
          state.crSearch = "";
          loadCrLastSeen();
        }
        closeModal("profile-modal");
        renderDashboard();
        if (res.divisionPromoted) {
          const count = Number(res.movedCount || 1);
          toast(`Moved your entire division (${count} account${count === 1 ? "" : "s"}) to ${getCohortLabel()}`);
        } else if (res.cohortChanged) {
          toast(`Switched to ${getCohortLabel()}`);
        } else {
          toast("Profile updated");
        }
      } catch (err) {
        msg.textContent = err.message;
        msg.hidden = false;
      }
    });

    // Subject Save & Delete
    document.getElementById("subject-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("sub-id").value;
      const name = document.getElementById("sub-name").value.trim();
      const code = document.getElementById("sub-code").value.trim() || "SUB";
      const targetPct = Math.min(100, Math.max(0, Number(document.getElementById("sub-target").value || 75)));
      if (!name) return;

      if (id) {
        const existing = state.user.semesterData.subjects.find((s) => s.id === id);
        if (existing) {
          existing.name = name;
          existing.code = code;
          existing.targetPct = targetPct;
          existing.color = state.selectedSubjectColor;
        }
      } else {
        state.user.semesterData.subjects.push({
          id: uid("sub"),
          name,
          code,
          instructor: "",
          color: state.selectedSubjectColor,
          targetPct,
          sessions: [
            { id: uid("ses"), type: "Lecture", weight: 1, attended: 0, total: 0 },
            { id: uid("ses"), type: "Lab", weight: 1, attended: 0, total: 0 }
          ]
        });
      }
      closeModal("subject-modal");
      renderDashboard();
      scheduleSave();
    });

    document.getElementById("sub-delete-btn").addEventListener("click", () => {
      const id = document.getElementById("sub-id").value;
      if (!id) return;
      const list = state.user.semesterData.subjects;
      const idx = list.findIndex((s) => s.id === id);
      if (idx === -1) return;
      const removedCopy = JSON.parse(JSON.stringify(list[idx]));
      const removedLogs = (state.user.semesterData.attendanceLog || []).filter((e) => e.subjectId === id);
      state.user.semesterData.subjects = list.filter((s) => s.id !== id);
      state.user.semesterData.attendanceLog = (state.user.semesterData.attendanceLog || []).filter((e) => e.subjectId !== id);
      closeModal("subject-modal");
      renderDashboard();
      scheduleSave();
      toast(`Removed ${removedCopy.name}`, false, "Undo", () => {
        const arr = state.user.semesterData.subjects;
        arr.splice(Math.min(Math.max(0, idx), arr.length), 0, removedCopy);
        state.user.semesterData.attendanceLog = [
          ...removedLogs,
          ...(state.user.semesterData.attendanceLog || [])
        ].slice(0, 400);
        renderDashboard();
        scheduleSave();
      });
    });

    // CR Timetable Photo live preview
    document.getElementById("tt-photo-input").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      const img = document.getElementById("tt-upload-preview");
      if (state.uploadPreviewUrl) {
        URL.revokeObjectURL(state.uploadPreviewUrl);
        state.uploadPreviewUrl = null;
      }
      if (!file) {
        img.hidden = true;
        img.removeAttribute("src");
        return;
      }
      state.uploadPreviewUrl = URL.createObjectURL(file);
      img.src = state.uploadPreviewUrl;
      img.hidden = false;
    });

    // CR Timetable Photo Scan & Publish
    document.getElementById("tt-upload-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("tt-upload-error");
      const btn = document.getElementById("tt-upload-submit");
      const file = document.getElementById("tt-photo-input").files?.[0];
      errEl.hidden = true;
      if (!file) {
        errEl.textContent = "Please choose a timetable photo first.";
        errEl.hidden = false;
        return;
      }
      const origText = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Scanning photo...";

      try {
        const weekLabel = document.getElementById("tt-week-label").value.trim();
        const res = await apiFetch("/api/cr/timetable/photo", {
          method: "POST",
          headers: {
            "Content-Type": file.type || "image/png",
            "X-Week-Label": encodeURIComponent(weekLabel)
          },
          body: file
        });
        state.classTimetable = res.classTimetable;
        closeModal("tt-upload-modal");
        renderDashboard();
        toast(`Published ${res.classTimetable.slots.length} classes to the weekly timetable!`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });

    // CR Board Rename
    document.getElementById("cr-rename-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("cr-rename-error");
      errEl.hidden = true;
      try {
        const title = document.getElementById("cr-board-title-input").value.trim();
        const res = await apiFetch("/api/cr/title", { method: "PATCH", json: { title } });
        state.crBoard = res.crBoard;
        closeModal("cr-rename-modal");
        renderDashboard();
        toast("Board renamed");
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    // Add custom session to subject
    document.getElementById("add-session-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const subId = document.getElementById("add-ses-sub-id").value;
      const type = document.getElementById("add-ses-type").value.trim().slice(0, 40);
      const rawW = Number(document.getElementById("add-ses-weight").value);
      const weight = Number.isFinite(rawW) ? Math.min(10, Math.max(0, Math.round(rawW * 10) / 10)) : 1;
      const sub = state.user.semesterData.subjects.find((s) => s.id === subId);
      if (!sub || !type) return;
      if (!Array.isArray(sub.sessions)) sub.sessions = [];
      sub.sessions.push({ id: uid("ses"), type, weight, attended: 0, total: 0 });
      closeModal("add-session-modal");
      renderDashboard();
      scheduleSave();
      toast(`Added ${type} to ${sub.name}`);
    });

    // Edit personal note / assignment / exam
    document.getElementById("edit-todo-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("edit-todo-id").value;
      const text = document.getElementById("edit-todo-text").value.trim();
      const note = (state.user.semesterData.personalNotes || []).find((n) => n.id === id);
      if (!note || !text) return;
      note.text = text.slice(0, 300);
      note.kind = document.getElementById("edit-todo-kind").value || "task";
      note.priority = document.getElementById("edit-todo-priority").value || "normal";
      note.subjectTag = document.getElementById("edit-todo-tag").value.trim().slice(0, 32);
      note.dueDate = document.getElementById("edit-todo-due").value || "";
      closeModal("edit-todo-modal");
      renderDashboard();
      scheduleSave();
      toast("Changes saved");
    });

    // CR Note Create or Edit
    document.getElementById("cr-note-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("cr-note-error");
      const btn = document.getElementById("cr-submit-btn");
      const editId = document.getElementById("cr-edit-id").value.trim();
      errEl.hidden = true;
      btn.disabled = true;

      try {
        const payload = {
          title: document.getElementById("cr-title").value.trim(),
          subjectTag: document.getElementById("cr-tag").value.trim() || "General",
          dueDate: document.getElementById("cr-due").value || "",
          linkUrl: document.getElementById("cr-link").value.trim(),
          body: document.getElementById("cr-body").value.trim(),
          pinned: document.getElementById("cr-pin").checked
        };

        let res;
        if (editId) {
          res = await apiFetch(`/api/cr/notes/${encodeURIComponent(editId)}`, {
            method: "PATCH",
            json: payload
          });
          toast("Class Rep note updated");
        } else {
          let pdfMeta = {};
          const file = document.getElementById("cr-pdf").files?.[0];
          if (file) {
            const uploadRes = await apiFetch("/api/cr/pdfs", {
              method: "POST",
              headers: {
                "Content-Type": "application/pdf",
                "X-File-Name": file.name
              },
              body: file
            });
            pdfMeta = {
              pdfId: uploadRes.pdfId,
              pdfName: uploadRes.pdfName,
              pdfSize: uploadRes.pdfSize
            };
          }
          res = await apiFetch("/api/cr/notes", {
            method: "POST",
            json: { ...payload, ...pdfMeta }
          });
          toast("Note published to Class Rep Board");
        }
        state.crBoard = res.crBoard;
        markCrBoardSeen();
        closeModal("cr-note-modal");
        renderDashboard();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });

    // Self-service password change
  }

  /* ==================== Bootstrap ==================== */
  async function init() {
    bindEvents();
    setupPwa();
    await loadBranchesCatalog();
    try {
      const me = await apiFetch("/api/auth/me");
      if (me.authenticated) {
        showApp(me);
        return;
      }
    } catch {}
    showAuth();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

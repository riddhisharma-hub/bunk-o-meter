(() => {
  "use strict";

  const PALETTE = ["#63b8ed", "#22d3ee", "#a3e635", "#f59e0b", "#a855f7", "#10b981"];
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
    crSearch: "",
    crTagFilter: "All",
    sectionObserver: null,
    uploadPreviewUrl: null
  };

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
      width: "13",
      height: "13",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2.2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    });
    svg.appendChild(svgEl("path", { d: "M12 20h9" }));
    svg.appendChild(svgEl("path", { d: "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" }));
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

  function toast(message, isError = false) {
    const host = document.getElementById("toast-container");
    if (!host) return;
    const node = el("div", { class: `toast${isError ? " error" : ""}`, text: message });
    host.appendChild(node);
    setTimeout(() => node.remove(), 3200);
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
    root.setAttribute("data-bg-style", "retro-dots");
    root.setAttribute("data-card-style", "glass");
  }

  function setSyncState(mode, label) {
    const wrap = document.getElementById("sync-indicator");
    if (!wrap) return;
    wrap.classList.toggle("saving", mode === "saving");
    const text = wrap.querySelector(".sync-label");
    if (text) text.textContent = label;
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

  /* ==================== Section Renderers ==================== */
  function renderHeader() {
    if (!state.user) return;
    const titleEl = document.getElementById("desk-title");
    const subEl = document.getElementById("desk-subtitle");
    const avEl = document.getElementById("header-avatar");
    const nameEl = document.getElementById("header-name");
    const roleEl = document.getElementById("header-role");

    if (titleEl) titleEl.textContent = state.user.semesterData?.dashboardTitle || "Bunk-o-Meter";
    if (subEl) subEl.textContent = state.user.semesterData?.semesterName || state.user.semester || "Semester 1";
    if (avEl) {
      avEl.textContent = getInitials(state.user.name);
      avEl.style.background = state.user.avatarColor || "#69b8eb";
    }
    if (nameEl) nameEl.textContent = state.user.name;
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

    return el("section", { id: "section-overview", class: "desk-section" }, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: "Semester Overview" })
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
          el("div", { class: "kpi-hint", text: `${state.user.department || "General"} • ${roleLabel}` })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Class Rep Notes" }),
          el("div", { class: "kpi-value", text: String(notesList.length) }),
          el("div", {
            class: "kpi-hint",
            text: `CR: ${crName} • ${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}`
          })
        ])
      ])
    ]);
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
            actionBtns.push(el("span", {
              class: `badge ${todayEntry.status === "present" ? "badge-safe" : "badge-danger"}`,
              text: todayEntry.status === "present" ? "PRESENT" : "ABSENT"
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

        list.appendChild(el("div", {
          class: "slot-card",
          style: `border-left-color:${color};`
        }, [
          el("div", { class: "slot-time", text: `${formatTime12(slot.startTime)} – ${formatTime12(slot.endTime)}` }),
          el("div", { class: "slot-info" }, [
            el("div", { class: "slot-subject", text: slot.subjectName }),
            el("div", {
              class: "slot-sub",
              text: `${slot.sessionType || "Lecture"}${slot.room ? ` • ${slot.room}` : ""}`
            })
          ]),
          actionBtns.length > 0 ? el("div", { class: "slot-actions" }, actionBtns) : null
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

    const metaParts = [];
    if (tt.weekLabel) metaParts.push(tt.weekLabel);
    if (tt.updatedByName) metaParts.push(`Updated by ${tt.updatedByName}`);
    const dateShort = formatShortDate(tt.updatedAt);
    if (dateShort) metaParts.push(dateShort);
    const subtitle = metaParts.length > 0
      ? metaParts.join(" • ")
      : "Updated weekly by your Class Rep from a timetable photo.";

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
    const r = 24;
    const circ = 2 * Math.PI * r;
    const offset = st.total > 0 ? circ * (1 - st.pct / 100) : circ;
    const strokeColor = st.status === "safe"
      ? "#34d399"
      : st.status === "warn"
        ? "#fbbf24"
        : st.status === "danger"
          ? "#f87171"
          : (accentColor || "#58b0ea");

    const svg = svgEl("svg", { class: "ring-svg", viewBox: "0 0 58 58", "aria-hidden": "true" });
    svg.appendChild(svgEl("circle", { class: "ring-bg", cx: "29", cy: "29", r: String(r) }));
    const fg = svgEl("circle", {
      class: "ring-fg",
      cx: "29",
      cy: "29",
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
        text: st.total > 0 ? `${Math.round(st.pct)}%` : "—"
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
      placeholder: "Filter subjects...",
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

        grid.appendChild(el("article", {
          class: "subject-card",
          style: `--card-accent:${accent};`
        }, [
          el("div", { class: "subject-top-stripe", "aria-hidden": "true" }),
          el("div", { class: "subject-header-row" }, [
            el("span", { class: "grip-dots", "aria-hidden": "true", text: "⋮⋮" }),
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
              text: "←",
              onClick: () => {
                if (fullIdx <= 0) return;
                const list = state.user.semesterData.subjects;
                [list[fullIdx - 1], list[fullIdx]] = [list[fullIdx], list[fullIdx - 1]];
                renderDashboard();
                scheduleSave();
              }
            }),
            el("button", {
              type: "button",
              class: "icon-pill",
              title: "Move right",
              "aria-label": `Move ${sub.name} right`,
              disabled: fullIdx >= allSubjects.length - 1,
              text: "→",
              onClick: () => {
                const list = state.user.semesterData.subjects;
                if (fullIdx >= list.length - 1) return;
                [list[fullIdx], list[fullIdx + 1]] = [list[fullIdx + 1], list[fullIdx]];
                renderDashboard();
                scheduleSave();
              }
            }),
            el("button", {
              type: "button",
              class: "icon-pill danger",
              title: "Delete subject",
              "aria-label": `Delete ${sub.name}`,
              text: "×",
              onClick: () => {
                state.user.semesterData.subjects = allSubjects.filter((s) => s.id !== sub.id);
                state.user.semesterData.attendanceLog = (state.user.semesterData.attendanceLog || [])
                  .filter((e) => e.subjectId !== sub.id);
                renderDashboard();
                scheduleSave();
                toast(`Removed ${sub.name}`);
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
          sessionsPanel
        ]));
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

  function renderTodosSection() {
    const notes = state.user.semesterData.personalNotes || [];
    const input = el("input", {
      type: "text",
      class: "field-input",
      maxlength: "300",
      placeholder: "Add a quick note or assignment to-do..."
    });

    const form = el("form", {
      class: "todo-form",
      onSubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        state.user.semesterData.personalNotes.unshift({
          id: uid("todo"),
          text,
          done: false,
          createdAt: new Date().toISOString()
        });
        input.value = "";
        renderDashboard();
        scheduleSave();
      }
    }, [
      input,
      el("button", { type: "submit", class: "btn btn-primary btn-sm", text: "Add" })
    ]);

    const list = el("ul", { class: "todo-list" });
    if (notes.length === 0) {
      list.appendChild(el("li", { class: "empty-state", text: "No notes or tasks yet." }));
    } else {
      for (const note of notes) {
        const cb = el("input", { type: "checkbox", checked: note.done });
        cb.addEventListener("change", () => {
          note.done = cb.checked;
          renderDashboard();
          scheduleSave();
        });
        list.appendChild(el("li", { class: `todo-item${note.done ? " done" : ""}` }, [
          el("label", { class: "todo-label" }, [
            cb,
            el("span", { class: "todo-text", text: note.text })
          ]),
          el("button", {
            type: "button",
            class: "btn btn-outline-danger btn-xs",
            text: "Delete",
            onClick: () => {
              state.user.semesterData.personalNotes = notes.filter((n) => n.id !== note.id);
              renderDashboard();
              scheduleSave();
            }
          })
        ]));
      }
    }

    const doneCount = notes.filter((n) => n.done).length;
    return el("section", { id: "section-todos", class: "card desk-section" }, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: "Notes & To-Do List" }),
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

  function renderCrBoardSection() {
    const board = state.crBoard || { title: "Class Rep Board", currentCr: null, notes: [] };
    const allNotes = Array.isArray(board.notes) ? board.notes : [];
    const isCr = state.user.role === "cr";
    const crLabel = board.currentCr
      ? `Managed by ${board.currentCr.name} (${board.currentCr.rollNo})`
      : "No Class Representative assigned yet.";

    const actions = [];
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
        onClick: () => {
          document.getElementById("cr-note-form").reset();
          const err = document.getElementById("cr-note-error");
          err.hidden = true;
          err.textContent = "";
          openModal("cr-note-modal");
        }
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
            el("span", { class: "badge badge-neutral", text: n.subjectTag || "General" }),
            n.pinned ? el("span", { class: "badge badge-safe", text: "PINNED" }) : null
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
    const pills = Array.from(document.querySelectorAll(".jump-pill"));
    if (sections.length === 0 || pills.length === 0 || typeof IntersectionObserver !== "function") return;

    const setActive = (id) => {
      for (const p of pills) {
        p.classList.toggle("active", p.getAttribute("data-jump") === id);
      }
    };

    state.sectionObserver = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]?.target?.id) {
        setActive(visible[0].target.id);
      }
    }, { rootMargin: "-80px 0px -65% 0px", threshold: 0 });

    for (const s of sections) state.sectionObserver.observe(s);
  }

  function renderDashboard() {
    if (!state.user) return;
    ensureCollections();
    applyUiTheme();
    renderHeader();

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

  function openProfileModal() {
    if (!state.user) return;
    const msg = document.getElementById("profile-msg");
    msg.hidden = true;
    msg.textContent = "";
    document.getElementById("prof-name").value = state.user.name || "";
    document.getElementById("prof-roll").value = state.user.rollNo || "";
    document.getElementById("prof-email").value = state.user.email || "";
    document.getElementById("prof-dept").value = state.user.department || "";
    document.getElementById("prof-sem").value = state.user.semester || "";
    document.getElementById("prof-target").value = state.user.defaultTargetPct ?? 75;
    openModal("profile-modal");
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
    document.getElementById("auth-view").hidden = true;
    document.getElementById("app-view").hidden = false;
    renderDashboard();
  }

  /* ==================== Event Bindings ==================== */
  function bindEvents() {
    // Sticky jump bar clicks
    document.querySelectorAll(".jump-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const targetId = pill.getAttribute("data-jump");
        const target = targetId ? document.getElementById(targetId) : null;
        if (!target) return;
        document.querySelectorAll(".jump-pill").forEach((p) => p.classList.toggle("active", p === pill));
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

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
        const res = await apiFetch("/api/auth/register", {
          method: "POST",
          json: {
            name: document.getElementById("reg-name").value.trim(),
            rollNo: document.getElementById("reg-roll").value.trim(),
            email: document.getElementById("reg-email").value.trim(),
            department: document.getElementById("reg-dept").value.trim() || "General",
            semester: document.getElementById("reg-sem").value.trim() || "Semester 1",
            defaultTargetPct: Number(document.getElementById("reg-target").value || 75),
            password: document.getElementById("reg-password").value
          }
        });
        showApp(res);
        toast("Welcome to Bunk-o-Meter!");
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
            department: document.getElementById("prof-dept").value.trim(),
            semester: document.getElementById("prof-sem").value.trim(),
            defaultTargetPct: Number(document.getElementById("prof-target").value || 75)
          }
        });
        state.user = res.user;
        closeModal("profile-modal");
        renderDashboard();
        toast("Profile updated");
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
      state.user.semesterData.subjects = state.user.semesterData.subjects.filter((s) => s.id !== id);
      closeModal("subject-modal");
      renderDashboard();
      scheduleSave();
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

    // CR Note Upload & Post
    document.getElementById("cr-note-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("cr-note-error");
      const btn = document.getElementById("cr-submit-btn");
      errEl.hidden = true;
      btn.disabled = true;

      try {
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

        const res = await apiFetch("/api/cr/notes", {
          method: "POST",
          json: {
            title: document.getElementById("cr-title").value.trim(),
            subjectTag: document.getElementById("cr-tag").value.trim() || "General",
            linkUrl: document.getElementById("cr-link").value.trim(),
            body: document.getElementById("cr-body").value.trim(),
            pinned: document.getElementById("cr-pin").checked,
            ...pdfMeta
          }
        });
        state.crBoard = res.crBoard;
        closeModal("cr-note-modal");
        renderDashboard();
        toast("Note published to Class Rep Board");
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* ==================== Bootstrap ==================== */
  async function init() {
    bindEvents();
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

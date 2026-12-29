(() => {
  "use strict";

  const PALETTE = ["#63b8ed", "#22d3ee", "#a3e635", "#f59e0b", "#a855f7", "#10b981"];

  const state = {
    csrfToken: null,
    user: null,
    crBoard: { title: "Class Rep Board — Notes & PDFs", currentCr: null, notes: [] },
    saveTimer: null,
    selectedSubjectColor: PALETTE[0]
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

  function safePct(attended, total) {
    if (!Number.isFinite(attended) || !Number.isFinite(total) || total <= 0) return 0;
    return Math.min(100, Math.max(0, (attended / total) * 100));
  }

  function calcSubjectStats(subject) {
    const sessions = Array.isArray(subject.sessions) ? subject.sessions : [];
    let attended = 0;
    let total = 0;
    for (const s of sessions) {
      attended += Math.max(0, Number(s.attended) || 0);
      total += Math.max(0, Number(s.total) || 0);
    }
    const target = Math.min(100, Math.max(0, Number(subject.targetPct ?? 75)));
    const pct = total > 0 ? safePct(attended, total) : 0;

    let hint = "No classes logged yet";
    let status = "neutral";
    if (total > 0) {
      if (pct >= target) {
        status = pct >= target + 5 ? "safe" : "warn";
        const ratio = target / 100;
        const canSkip = ratio > 0 ? Math.floor((attended - ratio * total) / ratio) : 0;
        hint = canSkip > 0
          ? `Safe to skip ${canSkip} class${canSkip === 1 ? "" : "es"}`
          : "On target — don't skip next class";
      } else {
        status = "danger";
        const ratio = target / 100;
        const need = ratio < 1 ? Math.ceil((ratio * total - attended) / (1 - ratio)) : 0;
        hint = ratio >= 1
          ? "Cannot reach 100% once a class is missed"
          : `Attend next ${Math.max(1, need)} class${need === 1 ? "" : "es"} to hit ${target}%`;
      }
    }

    return { attended, total, pct, target, hint, status };
  }

  function calcOverallStats() {
    const subjects = state.user?.semesterData?.subjects || [];
    let attended = 0;
    let total = 0;
    let atRisk = 0;
    for (const sub of subjects) {
      const st = calcSubjectStats(sub);
      attended += st.attended;
      total += st.total;
      if (st.status === "danger") atRisk += 1;
    }
    const pct = total > 0 ? safePct(attended, total) : 0;
    return { attended, total, pct, subjectCount: subjects.length, atRisk };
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
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  /* ==================== Theme & State Persistence ==================== */
  function applyUiTheme() {
    const ui = state.user?.ui;
    const root = document.documentElement;
    if (!ui) {
      root.setAttribute("data-theme", "light");
      root.setAttribute("data-bg-style", "retro-dots");
      root.setAttribute("data-card-style", "sticker");
      return;
    }
    root.setAttribute("data-theme", "light");
    root.setAttribute("data-bg-style", ui.bgStyle || "retro-dots");
    root.setAttribute("data-card-style", ui.cardStyle || "sticker");
    root.setAttribute("data-density", ui.density === "compact" ? "compact" : "comfortable");
    root.style.setProperty("--accent", ui.accentColor || "#63b8ed");
    root.style.setProperty("--radius", `${Math.min(24, Math.max(2, Number(ui.borderRadius ?? 16)))}px`);
  }

  function scheduleSave() {
    if (!state.user) return;
    clearTimeout(state.saveTimer);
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
      } catch (err) {
        toast(`Sync failed: ${err.message}`, true);
      }
    }, 300);
  }

  /* ==================== Renderers ==================== */
  function renderHeader() {
    if (!state.user) return;
    const titleEl = document.getElementById("desk-title");
    const subEl = document.getElementById("desk-subtitle");
    const avEl = document.getElementById("header-avatar");
    const nameEl = document.getElementById("header-name");

    if (titleEl) titleEl.textContent = state.user.semesterData?.dashboardTitle || "Bunk-o-Meter";
    const crText = state.crBoard?.currentCr?.name
      ? `Class Rep: ${state.crBoard.currentCr.name}`
      : "No Class Rep assigned";
    if (subEl) subEl.textContent = `${state.user.semesterData?.semesterName || state.user.semester} • ${crText}`;
    if (avEl) {
      avEl.textContent = (state.user.name || "S").trim().charAt(0).toUpperCase();
      avEl.style.background = state.user.avatarColor || "#63b8ed";
    }
    if (nameEl) nameEl.textContent = state.user.name;
  }

  function renderOverviewSection() {
    const overall = calcOverallStats();
    const crName = state.crBoard?.currentCr?.name || "Unassigned";
    const pctDisplay = overall.total > 0 ? `${overall.pct.toFixed(1)}%` : "0.0%";

    return el("section", { class: "card" }, [
      el("div", { class: "section-head" }, [
        el("div", {}, [
          el("h2", { class: "section-title", text: "Semester Overview" }),
          el("p", {
            class: "overview-sub",
            text: `${state.user.department} • Roll No ${state.user.rollNo} • Assigned Class Rep: ${crName}`
          })
        ]),
        el("span", {
          class: `badge ${overall.total === 0 ? "badge-neutral" : overall.atRisk > 0 ? "badge-danger" : "badge-safe"}`,
          text: overall.total === 0
            ? "Fresh Start"
            : overall.atRisk > 0
              ? `${overall.atRisk} Subject${overall.atRisk === 1 ? "" : "s"} Below Target`
              : "All On Track"
        })
      ]),
      el("div", { class: "kpi-grid" }, [
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Overall Attendance" }),
          el("div", { class: "kpi-value", text: pctDisplay }),
          el("div", { class: "kpi-hint", text: `${overall.attended} attended of ${overall.total} total` })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Subjects" }),
          el("div", { class: "kpi-value", text: String(overall.subjectCount) }),
          el("div", { class: "kpi-hint", text: `Default target ${state.user.defaultTargetPct}%` })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Class Rep" }),
          el("div", { class: "kpi-value", style: "font-size:1.15rem;margin-top:8px;", text: crName }),
          el("div", {
            class: "kpi-hint",
            text: state.user.role === "cr" ? "You hold the CR role" : "Updates the PDF board"
          })
        ]),
        el("div", { class: "kpi-card" }, [
          el("div", { class: "kpi-label", text: "Open To-Dos" }),
          el("div", {
            class: "kpi-value",
            text: String((state.user.semesterData?.personalNotes || []).filter((n) => !n.done).length)
          }),
          el("div", { class: "kpi-hint", text: "Synced with your workspace" })
        ])
      ])
    ]);
  }

  function mutateSession(subjectId, sessionId, deltaAttended, deltaTotal) {
    const sub = state.user.semesterData.subjects.find((s) => s.id === subjectId);
    const ses = sub?.sessions.find((x) => x.id === sessionId);
    if (!ses) return;

    const nextTotal = Math.max(0, Math.min(5000, (Number(ses.total) || 0) + deltaTotal));
    let nextAttended = (Number(ses.attended) || 0) + deltaAttended;
    nextAttended = Math.max(0, Math.min(nextTotal, nextAttended));
    ses.attended = nextAttended;
    ses.total = nextTotal;

    renderDashboard();
    scheduleSave();
  }

  function renderSubjectsSection() {
    const subjects = state.user.semesterData.subjects || [];
    const ui = state.user.ui || {};
    const showRisk = ui.modules?.riskBadges !== false;
    const showSafe = ui.modules?.safeToSkip !== false;
    const isList = ui.layoutView === "list";

    const grid = el("div", { class: `subjects-grid${isList ? " list-view" : ""}` });

    if (subjects.length === 0) {
      grid.appendChild(el("div", { class: "empty-state", text: "No subjects yet. Click \"Add Subject\" to start tracking." }));
    }

    for (const sub of subjects) {
      const st = calcSubjectStats(sub);
      const badgeClass = st.status === "safe"
        ? "badge-safe"
        : st.status === "warn"
          ? "badge-warn"
          : st.status === "danger"
            ? "badge-danger"
            : "badge-neutral";
      const badgeLabel = st.status === "safe"
        ? "SAFE"
        : st.status === "warn"
          ? "EDGE"
          : st.status === "danger"
            ? "AT RISK"
            : "0 / 0";

      const sessionsWrap = el("div", { class: "session-list" });
      for (const ses of sub.sessions || []) {
        const sPct = ses.total > 0 ? `${safePct(ses.attended, ses.total).toFixed(0)}%` : "0%";
        sessionsWrap.appendChild(el("div", { class: "session-row" }, [
          el("div", { class: "session-info" }, [
            el("span", { class: "session-type", text: ses.type }),
            el("span", { class: "session-counts", text: `${ses.attended} / ${ses.total} (${sPct})` })
          ]),
          el("div", { class: "session-btns" }, [
            el("button", {
              type: "button",
              class: "btn btn-safe btn-xs",
              title: "Mark Present",
              text: "+P",
              onClick: () => mutateSession(sub.id, ses.id, 1, 1)
            }),
            el("button", {
              type: "button",
              class: "btn btn-danger btn-xs",
              title: "Mark Absent",
              text: "+A",
              onClick: () => mutateSession(sub.id, ses.id, 0, 1)
            }),
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              title: "Remove last present",
              text: "-P",
              onClick: () => mutateSession(sub.id, ses.id, -1, -1)
            }),
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              title: "Remove last absent",
              text: "-A",
              onClick: () => mutateSession(sub.id, ses.id, 0, -1)
            })
          ])
        ]));
      }

      const card = el("article", { class: "subject-card" }, [
        el("div", { class: "subject-top" }, [
          el("div", { class: "subject-color-bar", style: `background:${sub.color || "#63b8ed"};` }),
          el("div", { class: "subject-meta" }, [
            el("h3", { class: "subject-name", text: sub.name }),
            el("div", { class: "subject-code", text: `${sub.code || "SUB"} • Target ${st.target}%` })
          ]),
          el("div", {}, [
            el("div", { class: "subject-pct", text: st.total > 0 ? `${st.pct.toFixed(1)}%` : "0%" }),
            showRisk ? el("span", { class: `badge ${badgeClass}`, text: badgeLabel }) : null
          ])
        ]),
        el("div", { class: "progress-track" }, [
          el("div", {
            class: "progress-fill",
            style: `width:${st.pct.toFixed(1)}%;background:${sub.color || "var(--accent)"};`
          })
        ]),
        sessionsWrap,
        el("div", { class: "subject-footer" }, [
          el("span", { text: showSafe ? st.hint : `${st.attended} / ${st.total} classes` }),
          el("div", { style: "display:flex;gap:6px;" }, [
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: "Edit",
              onClick: () => openSubjectModal(sub)
            }),
            el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: "Reset",
              onClick: () => {
                for (const s of sub.sessions || []) {
                  s.attended = 0;
                  s.total = 0;
                }
                renderDashboard();
                scheduleSave();
              }
            })
          ])
        ])
      ]);
      grid.appendChild(card);
    }

    return el("section", {}, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: "Subjects & Attendance" }),
        el("button", {
          type: "button",
          class: "btn btn-primary btn-sm",
          text: "+ Add Subject",
          onClick: () => openSubjectModal(null)
        })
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
    return el("section", { class: "card" }, [
      el("div", { class: "section-head" }, [
        el("h2", { class: "section-title", text: "Notes & To-Do List" }),
        doneCount > 0
          ? el("button", {
              type: "button",
              class: "btn btn-secondary btn-xs",
              text: `Clear Completed (${doneCount})`,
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

  function renderCrBoardSection() {
    const board = state.crBoard || { title: "Class Rep Board", currentCr: null, notes: [] };
    const isCr = state.user.role === "cr";
    const crLabel = board.currentCr
      ? `Managed by ${board.currentCr.name} (${board.currentCr.rollNo})`
      : "No Class Representative assigned yet.";

    const actions = [];
    if (isCr) {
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

    const notesWrap = el("div", { class: "cr-notes-grid" });
    if (!board.notes || board.notes.length === 0) {
      notesWrap.appendChild(el("div", { class: "empty-state", text: "No class notes or PDFs posted yet." }));
    } else {
      for (const n of board.notes) {
        const cardActions = [];
        if (n.pdfId) {
          cardActions.push(el("a", {
            class: "btn btn-primary btn-xs",
            href: `/api/cr/pdfs/${encodeURIComponent(n.pdfId)}`,
            target: "_blank",
            rel: "noopener noreferrer",
            text: "View PDF"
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

    return el("section", { class: "card" }, [
      el("div", { class: "section-head" }, [
        el("div", {}, [
          el("h2", { class: "section-title", text: board.title || "Class Rep Board" }),
          el("p", { class: "overview-sub", text: crLabel })
        ]),
        el("div", { style: "display:flex;gap:8px;" }, actions)
      ]),
      notesWrap
    ]);
  }

  function renderDashboard() {
    if (!state.user) return;
    applyUiTheme();
    renderHeader();

    const container = document.getElementById("sections-container");
    container.replaceChildren();
    const ui = state.user.ui || {};
    const order = Array.isArray(ui.sectionOrder)
      ? ui.sectionOrder
      : ["overview", "subjects", "personalNotes", "crBoard"];

    for (const sectionKey of order) {
      if (sectionKey === "overview" && ui.modules?.semesterOverview !== false) {
        container.appendChild(renderOverviewSection());
      } else if (sectionKey === "subjects") {
        container.appendChild(renderSubjectsSection());
      } else if (sectionKey === "personalNotes" && ui.modules?.personalNotes !== false) {
        container.appendChild(renderTodosSection());
      } else if (sectionKey === "crBoard" && ui.modules?.crBoard !== false) {
        container.appendChild(renderCrBoardSection());
      }
    }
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
    applyUiTheme();
    document.getElementById("app-view").hidden = true;
    document.getElementById("auth-view").hidden = false;
  }

  function showApp(payload) {
    state.csrfToken = payload.csrfToken;
    state.user = payload.user;
    if (payload.crBoard) state.crBoard = payload.crBoard;
    document.getElementById("auth-view").hidden = true;
    document.getElementById("app-view").hidden = false;
    renderDashboard();
  }

  /* ==================== Event Bindings ==================== */
  function bindEvents() {
    // Close modal buttons
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.hidden = true;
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

    // Topbar buttons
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

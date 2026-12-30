(() => {
  "use strict";

  const base = window.location.pathname.replace(/\/+$/, "");
  let csrfToken = null;
  let adminToken = null;
  let allUsers = [];
  let allCohorts = [];
  let allBranches = [];
  let allDivisions = ["Div A", "Div B", "Div C", "Div D"];
  let allSemesters = ["Semester 1", "Semester 2", "Semester 3", "Semester 4", "Semester 5", "Semester 6", "Semester 7", "Semester 8"];
  let selectedCohortKey = "";
  let pendingDeleteUser = null;
  let activeCohortUser = null;

  function resetToLogin(message = "") {
    csrfToken = null;
    adminToken = null;
    closeResetModal();
    closeDeleteModal();
    closeCohortModal();
    showErr("admin-msg", "");
    document.getElementById("admin-console").hidden = true;
    document.getElementById("admin-login-box").hidden = false;
    showErr("admin-error", message);
  }

  async function admFetch(subPath, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const headers = new Headers(options.headers || {});
    if (adminToken) {
      headers.set("Authorization", `Bearer ${adminToken}`);
    }
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && csrfToken) {
      headers.set("X-CSRF-Token", csrfToken);
    }
    if (options.json !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${base}${subPath}`, {
      method,
      headers,
      credentials: "same-origin",
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      if (res.status === 401 && subPath !== "/api/login" && subPath !== "/api/me") {
        err.authExpired = true;
        resetToLogin("Your admin session has expired. Please sign in again.");
      }
      throw err;
    }
    return data;
  }

  function showErr(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg;
    el.hidden = !msg;
  }

  function showNotice(msg, isOk = false) {
    const el = document.getElementById("admin-msg");
    el.textContent = msg;
    el.hidden = !msg;
    el.classList.toggle("notice-ok", isOk);
  }

  function formatRole(role) {
    if (role === "cr") return "Class Rep";
    if (role === "admin") return "Admin";
    return "Student";
  }

  function populateSelectOptions(selectEl, items, placeholder, selectedValue) {
    selectEl.replaceChildren();
    if (placeholder !== null) {
      const ph = document.createElement("option");
      ph.value = "";
      ph.textContent = placeholder;
      selectEl.appendChild(ph);
    }
    for (const item of items) {
      const opt = document.createElement("option");
      opt.value = item.value;
      opt.textContent = item.label;
      if (selectedValue && item.value.toLowerCase() === String(selectedValue).toLowerCase()) {
        opt.selected = true;
      }
      selectEl.appendChild(opt);
    }
  }

  function renderBranches() {
    const wrap = document.getElementById("admin-branches-list");
    wrap.replaceChildren();
    if (allBranches.length === 0) {
      const empty = document.createElement("span");
      empty.className = "overview-sub";
      empty.textContent = "No branches added yet.";
      wrap.appendChild(empty);
    } else {
      for (const b of allBranches) {
        const chip = document.createElement("span");
        chip.className = "admin-branch-chip";

        const label = document.createElement("span");
        label.textContent = b.name && b.name.toLowerCase() !== b.code.toLowerCase()
          ? `${b.code} — ${b.name}`
          : b.code;

        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "admin-chip-remove";
        rm.setAttribute("aria-label", `Remove branch ${b.code}`);
        rm.textContent = "×";
        rm.addEventListener("click", async () => {
          try {
            await admFetch(`/api/branches/${encodeURIComponent(b.code)}`, { method: "DELETE" });
            await loadUsers();
            showNotice(`Removed ${b.code} from the sign-up branch list`, true);
          } catch (err) {
            if (!err.authExpired) showNotice(err.message, false);
          }
        });

        chip.append(label, rm);
        wrap.appendChild(chip);
      }
    }

    const divWrap = document.getElementById("admin-divisions-list");
    divWrap.replaceChildren();
    if (allDivisions.length === 0) {
      const empty = document.createElement("span");
      empty.className = "overview-sub";
      empty.textContent = "No divisions added yet.";
      divWrap.appendChild(empty);
    } else {
      for (const d of allDivisions) {
        const chip = document.createElement("span");
        chip.className = "admin-branch-chip";

        const label = document.createElement("span");
        label.textContent = d;

        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "admin-chip-remove";
        rm.setAttribute("aria-label", `Remove division ${d}`);
        rm.textContent = "×";
        rm.addEventListener("click", async () => {
          try {
            await admFetch(`/api/divisions/${encodeURIComponent(d)}`, { method: "DELETE" });
            await loadUsers();
            showNotice(`Removed ${d} from the sign-up division list`, true);
          } catch (err) {
            if (!err.authExpired) showNotice(err.message, false);
          }
        });

        chip.append(label, rm);
        divWrap.appendChild(chip);
      }
    }

    const branchFilter = document.getElementById("admin-filter-branch");
    populateSelectOptions(
      branchFilter,
      allBranches.map((b) => ({ value: b.code, label: b.code })),
      "All branches",
      branchFilter.value
    );

    const semFilter = document.getElementById("admin-filter-sem");
    populateSelectOptions(
      semFilter,
      allSemesters.map((s) => ({ value: s, label: s })),
      "All semesters",
      semFilter.value
    );

    const divFilter = document.getElementById("admin-filter-div");
    populateSelectOptions(
      divFilter,
      allDivisions.map((d) => ({ value: d, label: d })),
      "All divisions",
      divFilter.value
    );
  }

  function renderCohorts() {
    const wrap = document.getElementById("admin-cohorts-list");
    const clearBtn = document.getElementById("admin-clear-cohort-btn");
    clearBtn.hidden = !selectedCohortKey;
    wrap.replaceChildren();

    if (allCohorts.length === 0) {
      const empty = document.createElement("span");
      empty.className = "overview-sub";
      empty.textContent = "No student classes yet.";
      wrap.appendChild(empty);
      return;
    }

    for (const c of allCohorts) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `admin-cohort-card${selectedCohortKey === c.cohortKey ? " active" : ""}`;

      const title = document.createElement("div");
      title.className = "admin-cohort-title";
      title.textContent = c.label;

      const meta = document.createElement("div");
      meta.className = "admin-cohort-meta";
      const crText = c.crName ? `CR: ${c.crName}` : "No CR";
      const ttText = c.hasTimetable ? "Timetable ready" : "No timetable";
      meta.textContent = `${c.studentCount} student${c.studentCount === 1 ? "" : "s"} · ${crText} · ${ttText}`;

      card.append(title, meta);
      card.addEventListener("click", () => {
        selectedCohortKey = selectedCohortKey === c.cohortKey ? "" : c.cohortKey;
        if (selectedCohortKey) {
          document.getElementById("admin-filter-branch").value = "";
          document.getElementById("admin-filter-sem").value = "";
          document.getElementById("admin-filter-div").value = "";
        }
        renderCohorts();
        renderUsersTable();
      });
      wrap.appendChild(card);
    }
  }

  function renderUsersTable() {
    const tbody = document.getElementById("admin-users-tbody");
    tbody.replaceChildren();

    const branchFilter = document.getElementById("admin-filter-branch").value.trim().toLowerCase();
    const semFilter = document.getElementById("admin-filter-sem").value.trim().toLowerCase();
    const divFilter = document.getElementById("admin-filter-div").value.trim().toLowerCase();
    const q = document.getElementById("admin-filter-search").value.trim().toLowerCase();

    const filtered = allUsers.filter((u) => {
      if (selectedCohortKey && u.role !== "admin" && u.cohort_key !== selectedCohortKey) return false;
      if (selectedCohortKey && u.role === "admin") return false;
      if (branchFilter && String(u.department || "").toLowerCase() !== branchFilter) return false;
      if (semFilter && String(u.semester || "").toLowerCase() !== semFilter) return false;
      if (divFilter && String(u.division || "").toLowerCase() !== divFilter) return false;
      if (q) {
        return [u.roll_no, u.name, u.email, u.department, u.semester, u.division].some((v) =>
          String(v || "").toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (filtered.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.className = "overview-sub";
      td.textContent = "No matching accounts.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const u of filtered) {
      const tr = document.createElement("tr");

      const tdRoll = document.createElement("td");
      tdRoll.className = "cell-mono";
      tdRoll.textContent = u.roll_no;

      const tdName = document.createElement("td");
      tdName.textContent = u.name;

      const tdDept = document.createElement("td");
      tdDept.textContent = u.role === "admin"
        ? `${u.department} · ${u.semester}`
        : `${u.department} · ${u.semester} · ${u.division || "Div A"}`;

      const tdRole = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `badge ${u.role === "cr" ? "badge-safe" : u.role === "admin" ? "badge-warn" : "badge-neutral"}`;
      badge.textContent = formatRole(u.role);
      tdRole.appendChild(badge);

      const tdEmail = document.createElement("td");
      tdEmail.className = "cell-mono";
      tdEmail.textContent = u.email || "—";

      const tdAct = document.createElement("td");
      tdAct.className = "admin-actions-cell";

      if (u.role === "student") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-secondary btn-xs";
        btn.textContent = "Assign CR";
        btn.title = `Make CR for ${u.department} · ${u.semester} · ${u.division || "Div A"}`;
        btn.addEventListener("click", async () => {
          try {
            const res = await admFetch("/api/assign-cr", { method: "POST", json: { userId: u.id } });
            await loadUsers();
            showNotice(`${res.assignedName} is now CR for ${res.cohortLabel}`, true);
          } catch (err) {
            if (!err.authExpired) showNotice(err.message, false);
          }
        });
        tdAct.appendChild(btn);
      } else if (u.role === "cr") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-outline-danger btn-xs";
        btn.textContent = "Revoke CR";
        btn.addEventListener("click", async () => {
          try {
            await admFetch("/api/revoke-cr", { method: "POST", json: { userId: u.id } });
            await loadUsers();
            showNotice(`Revoked CR role from ${u.name}`, true);
          } catch (err) {
            if (!err.authExpired) showNotice(err.message, false);
          }
        });
        tdAct.appendChild(btn);
      } else {
        tdAct.textContent = "—";
      }

      if (u.role !== "admin") {
        const moveBtn = document.createElement("button");
        moveBtn.type = "button";
        moveBtn.className = "btn btn-secondary btn-xs";
        moveBtn.textContent = "Correct class";
        moveBtn.addEventListener("click", () => openCohortModal(u));
        tdAct.appendChild(moveBtn);

        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "btn btn-secondary btn-xs";
        resetBtn.textContent = "Reset password";
        resetBtn.addEventListener("click", () => openResetModal(u));
        tdAct.appendChild(resetBtn);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-outline-danger btn-xs";
        delBtn.textContent = "Delete";
        delBtn.addEventListener("click", () => openDeleteModal(u));
        tdAct.appendChild(delBtn);
      }

      tr.append(tdRoll, tdName, tdDept, tdRole, tdEmail, tdAct);
      tbody.appendChild(tr);
    }
  }

  async function loadUsers() {
    showErr("admin-msg", "");
    document.getElementById("admin-msg").classList.remove("notice-ok");
    const res = await admFetch("/api/users");
    allUsers = Array.isArray(res.users) ? res.users : [];
    allCohorts = Array.isArray(res.cohorts) ? res.cohorts : [];
    allBranches = Array.isArray(res.branches) ? res.branches : [];
    if (Array.isArray(res.divisions) && res.divisions.length > 0) allDivisions = res.divisions;
    if (Array.isArray(res.semesters) && res.semesters.length > 0) allSemesters = res.semesters;
    if (selectedCohortKey && !allCohorts.some((c) => c.cohortKey === selectedCohortKey)) {
      selectedCohortKey = "";
    }
    renderBranches();
    renderCohorts();
    renderUsersTable();
  }

  function updateCorrectionConfirmVisibility() {
    const row = document.getElementById("adm-cohort-confirm-row");
    const checkbox = document.getElementById("adm-cohort-confirm-mistake");
    if (!activeCohortUser) {
      row.hidden = true;
      return;
    }
    const nextBranch = document.getElementById("adm-cohort-branch").value;
    const nextDiv = document.getElementById("adm-cohort-div").value;
    const lockedChanged =
      nextBranch.toLowerCase() !== String(activeCohortUser.department || "").toLowerCase() ||
      nextDiv.toLowerCase() !== String(activeCohortUser.division || "Div A").toLowerCase();
    row.hidden = !lockedChanged;
    if (!lockedChanged) checkbox.checked = false;
  }

  function openCohortModal(user) {
    activeCohortUser = user;
    showErr("adm-cohort-error", "");
    document.getElementById("adm-cohort-user-id").value = user.id;
    document.getElementById("adm-cohort-desc").textContent =
      `Only change branch or division for ${user.name} (${user.roll_no}) if they selected the wrong one at sign-up. Moving to a different class clears any CR role they held.`;
    const branchItems = allBranches.map((b) => ({
      value: b.code,
      label: b.name && b.name.toLowerCase() !== b.code.toLowerCase() ? `${b.code} — ${b.name}` : b.code
    }));
    if (user.department && !branchItems.some((b) => b.value.toLowerCase() === user.department.toLowerCase())) {
      branchItems.push({ value: user.department, label: user.department });
    }
    const currentDiv = user.division || "Div A";
    const divItems = allDivisions.map((d) => ({ value: d, label: d }));
    if (!divItems.some((d) => d.value.toLowerCase() === currentDiv.toLowerCase())) {
      divItems.push({ value: currentDiv, label: currentDiv });
    }
    populateSelectOptions(document.getElementById("adm-cohort-branch"), branchItems, null, user.department);
    populateSelectOptions(document.getElementById("adm-cohort-div"), divItems, null, currentDiv);
    populateSelectOptions(
      document.getElementById("adm-cohort-sem"),
      allSemesters.map((s) => ({ value: s, label: s })),
      null,
      user.semester
    );
    document.getElementById("adm-cohort-confirm-mistake").checked = false;
    document.getElementById("adm-cohort-reason").value = "";
    updateCorrectionConfirmVisibility();
    document.getElementById("adm-cohort-modal").hidden = false;
  }

  function closeCohortModal() {
    activeCohortUser = null;
    const el = document.getElementById("adm-cohort-modal");
    if (el) el.hidden = true;
  }

  function openResetModal(user) {
    showErr("adm-reset-error", "");
    document.getElementById("adm-reset-user-id").value = user.id;
    document.getElementById("adm-reset-desc").textContent = `Set a new temporary password for ${user.name} (${user.roll_no}). All active sessions for this account will be signed out.`;
    document.getElementById("adm-reset-password").value = "";
    document.getElementById("adm-reset-confirm").value = "";
    document.getElementById("adm-reset-modal").hidden = false;
  }

  function closeResetModal() {
    document.getElementById("adm-reset-modal").hidden = true;
  }

  function openDeleteModal(user) {
    pendingDeleteUser = user;
    showErr("adm-delete-error", "");
    document.getElementById("adm-delete-desc").textContent = `Permanently delete ${user.name} (${user.roll_no}) and all of their attendance data? This cannot be undone.`;
    document.getElementById("adm-delete-modal").hidden = false;
  }

  function closeDeleteModal() {
    pendingDeleteUser = null;
    document.getElementById("adm-delete-modal").hidden = true;
  }

  async function init() {
    document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      showErr("admin-error", "");
      try {
        const res = await admFetch("/api/login", {
          method: "POST",
          json: {
            rollNo: document.getElementById("adm-roll").value.trim(),
            password: document.getElementById("adm-pass").value
          }
        });
        csrfToken = res.csrfToken;
        adminToken = res.sessionToken || null;
        document.getElementById("admin-login-box").hidden = true;
        document.getElementById("admin-console").hidden = false;
        await loadUsers();
      } catch (err) {
        if (!err.authExpired) showErr("admin-error", err.message);
      }
    });

    const refreshBtn = document.getElementById("refresh-users-btn");
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      try {
        await loadUsers();
      } catch (err) {
        if (!err.authExpired) showNotice(err.message, false);
      } finally {
        refreshBtn.disabled = false;
      }
    });

    document.getElementById("admin-logout-btn").addEventListener("click", async () => {
      await admFetch("/api/logout", { method: "POST", json: {} }).catch(() => {});
      resetToLogin("");
    });

    document.getElementById("admin-add-branch-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const codeInput = document.getElementById("adm-branch-code");
      const nameInput = document.getElementById("adm-branch-name");
      const code = codeInput.value.trim();
      const name = nameInput.value.trim();
      if (!code) return;
      try {
        await admFetch("/api/branches", { method: "POST", json: { code, name } });
        codeInput.value = "";
        nameInput.value = "";
        await loadUsers();
        showNotice(`Added branch ${code}`, true);
      } catch (err) {
        if (!err.authExpired) showNotice(err.message, false);
      }
    });

    document.getElementById("admin-add-div-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const divInput = document.getElementById("adm-div-name");
      const name = divInput.value.trim();
      if (!name) return;
      try {
        await admFetch("/api/divisions", { method: "POST", json: { name } });
        divInput.value = "";
        await loadUsers();
        showNotice(`Added division ${name}`, true);
      } catch (err) {
        if (!err.authExpired) showNotice(err.message, false);
      }
    });

    document.getElementById("admin-clear-cohort-btn").addEventListener("click", () => {
      selectedCohortKey = "";
      renderCohorts();
      renderUsersTable();
    });

    for (const id of ["admin-filter-branch", "admin-filter-sem", "admin-filter-div"]) {
      document.getElementById(id).addEventListener("change", () => {
        selectedCohortKey = "";
        renderCohorts();
        renderUsersTable();
      });
    }
    document.getElementById("admin-filter-search").addEventListener("input", renderUsersTable);

    document.getElementById("adm-cohort-branch").addEventListener("change", updateCorrectionConfirmVisibility);
    document.getElementById("adm-cohort-div").addEventListener("change", updateCorrectionConfirmVisibility);
    document.getElementById("adm-cohort-close").addEventListener("click", closeCohortModal);
    document.getElementById("adm-cohort-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      showErr("adm-cohort-error", "");
      const userId = document.getElementById("adm-cohort-user-id").value;
      const department = document.getElementById("adm-cohort-branch").value;
      const division = document.getElementById("adm-cohort-div").value;
      const semester = document.getElementById("adm-cohort-sem").value;
      const confirmedMistake = document.getElementById("adm-cohort-confirm-mistake").checked;
      const reason = document.getElementById("adm-cohort-reason").value.trim();
      try {
        const res = await admFetch(`/api/users/${encodeURIComponent(userId)}/cohort`, {
          method: "PATCH",
          json: { department, division, semester, confirmedMistake, reason }
        });
        closeCohortModal();
        await loadUsers();
        showNotice(
          res.crRevoked
            ? `Updated ${res.name} to ${res.cohortLabel} (previous CR role removed)`
            : `Updated ${res.name} to ${res.cohortLabel}`,
          true
        );
      } catch (err) {
        if (!err.authExpired) showErr("adm-cohort-error", err.message);
      }
    });

    document.getElementById("adm-reset-close").addEventListener("click", closeResetModal);
    document.getElementById("adm-delete-close").addEventListener("click", closeDeleteModal);
    document.getElementById("adm-delete-cancel").addEventListener("click", closeDeleteModal);

    document.getElementById("adm-reset-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      showErr("adm-reset-error", "");
      const userId = document.getElementById("adm-reset-user-id").value;
      const password = document.getElementById("adm-reset-password").value;
      const confirm = document.getElementById("adm-reset-confirm").value;
      if (password !== confirm) {
        showErr("adm-reset-error", "Passwords do not match.");
        return;
      }
      try {
        const res = await admFetch(`/api/users/${encodeURIComponent(userId)}/reset-password`, {
          method: "POST",
          json: { password }
        });
        closeResetModal();
        showNotice(`Password reset for ${res.resetName} (${res.rollNo})`, true);
      } catch (err) {
        if (!err.authExpired) showErr("adm-reset-error", err.message);
      }
    });

    document.getElementById("adm-delete-confirm").addEventListener("click", async () => {
      if (!pendingDeleteUser) return;
      showErr("adm-delete-error", "");
      try {
        const res = await admFetch(`/api/users/${encodeURIComponent(pendingDeleteUser.id)}`, {
          method: "DELETE"
        });
        closeDeleteModal();
        await loadUsers();
        showNotice(`Deleted account ${res.deletedName}`, true);
      } catch (err) {
        if (!err.authExpired) showErr("adm-delete-error", err.message);
      }
    });

    try {
      const me = await admFetch("/api/me");
      if (me.authenticated) {
        csrfToken = me.csrfToken;
        document.getElementById("admin-login-box").hidden = true;
        document.getElementById("admin-console").hidden = false;
        await loadUsers();
        return;
      }
    } catch (err) {
      if (err && err.authExpired) return;
    }
    resetToLogin("");
  }

  init();
})();

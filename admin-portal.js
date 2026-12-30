(() => {
  "use strict";

  const base = window.location.pathname.replace(/\/+$/, "");
  let csrfToken = null;

  async function admFetch(subPath, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const headers = new Headers(options.headers || {});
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
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function showErr(id, msg) {
    const el = document.getElementById(id);
    el.textContent = msg;
    el.hidden = !msg;
  }

  function formatRole(role) {
    if (role === "cr") return "Class Rep";
    if (role === "admin") return "Admin";
    return "Student";
  }

  async function loadUsers() {
    showErr("admin-msg", "");
    const msgEl = document.getElementById("admin-msg");
    msgEl.classList.remove("notice-ok");
    const res = await admFetch("/api/users");
    const tbody = document.getElementById("admin-users-tbody");
    tbody.replaceChildren();

    for (const u of res.users) {
      const tr = document.createElement("tr");

      const tdRoll = document.createElement("td");
      tdRoll.className = "cell-mono";
      tdRoll.textContent = u.roll_no;

      const tdName = document.createElement("td");
      tdName.textContent = u.name;

      const tdDept = document.createElement("td");
      tdDept.textContent = `${u.department} · ${u.semester}`;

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
        btn.addEventListener("click", async () => {
          try {
            await admFetch("/api/assign-cr", { method: "POST", json: { userId: u.id } });
            await loadUsers();
          } catch (err) {
            showErr("admin-msg", err.message);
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
            await admFetch("/api/revoke-cr", { method: "POST", json: {} });
            await loadUsers();
          } catch (err) {
            showErr("admin-msg", err.message);
          }
        });
        tdAct.appendChild(btn);
      } else {
        tdAct.textContent = "—";
      }

      if (u.role !== "admin") {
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

  let pendingDeleteUser = null;

  function showNotice(msg, isOk = false) {
    const el = document.getElementById("admin-msg");
    el.textContent = msg;
    el.hidden = !msg;
    el.classList.toggle("notice-ok", isOk);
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
        document.getElementById("admin-login-box").hidden = true;
        document.getElementById("admin-console").hidden = false;
        await loadUsers();
      } catch (err) {
        showErr("admin-error", err.message);
      }
    });

    document.getElementById("refresh-users-btn").addEventListener("click", loadUsers);
    document.getElementById("admin-logout-btn").addEventListener("click", async () => {
      await admFetch("/api/logout", { method: "POST", json: {} }).catch(() => {});
      csrfToken = null;
      document.getElementById("admin-console").hidden = true;
      document.getElementById("admin-login-box").hidden = false;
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
        showErr("adm-reset-error", err.message);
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
        showErr("adm-delete-error", err.message);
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
    } catch {}
    document.getElementById("admin-login-box").hidden = false;
  }

  init();
})();

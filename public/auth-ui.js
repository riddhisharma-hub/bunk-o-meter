(() => {
  "use strict";

  function setAuthTab(tabName) {
    const loginTab = document.getElementById("tab-login");
    const regTab = document.getElementById("tab-register");
    const loginForm = document.getElementById("login-form");
    const regForm = document.getElementById("register-form");
    const errEl = document.getElementById("auth-error");

    const isRegister = tabName === "register";
    if (loginTab) {
      loginTab.classList.toggle("active", !isRegister);
      loginTab.setAttribute("aria-selected", String(!isRegister));
    }
    if (regTab) {
      regTab.classList.toggle("active", isRegister);
      regTab.setAttribute("aria-selected", String(isRegister));
    }
    if (loginForm) loginForm.hidden = isRegister;
    if (regForm) regForm.hidden = !isRegister;
    if (errEl) {
      errEl.textContent = "";
      errEl.hidden = true;
    }
  }

  function bindAuthUi() {
    document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setAuthTab(btn.getAttribute("data-auth-tab"));
      });
    });

    document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-toggle-password");
        const input = targetId ? document.getElementById(targetId) : null;
        if (!input) return;
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.textContent = show ? "Hide" : "Show";
        btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      });
    });
  }

  window.BunkAuthUI = { setAuthTab };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindAuthUi);
  } else {
    bindAuthUi();
  }
})();

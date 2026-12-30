(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  function makeEyeIcon(revealed) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const paths = revealed
      ? [
          "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",
          "M14.084 14.158a3 3 0 0 1-4.242-4.242",
          "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",
          "m2 2 20 20"
        ]
      : [
          "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"
        ];

    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    }

    if (!revealed) {
      const c = document.createElementNS(SVG_NS, "circle");
      c.setAttribute("cx", "12");
      c.setAttribute("cy", "12");
      c.setAttribute("r", "3");
      svg.appendChild(c);
    }

    return svg;
  }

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
        btn.replaceChildren(makeEyeIcon(show));
        btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
        btn.setAttribute("aria-pressed", String(show));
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

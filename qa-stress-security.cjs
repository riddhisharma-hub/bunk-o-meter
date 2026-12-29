"use strict";

const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const { performance } = require("node:perf_hooks");

if (typeof fetch !== "function") {
  console.error("Node.js 18+ is required (global fetch not found).");
  process.exit(1);
}

// ---------- CLI Configuration ----------
const args = process.argv.slice(2);
const getArg = (prefix, fallback) => {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};

const TARGET = getArg("--url=", process.env.TARGET_URL || "http://127.0.0.1:3000");
const TOTAL_USERS = Math.max(1, Number(getArg("--users=", "1000")) || 1000);
const CONCURRENCY = Math.max(1, Number(getArg("--concurrency=", "100")) || 100);
const SKIP_LOAD = args.includes("--skip-load");

const baseUrl = new URL(TARGET);
if (!["http:", "https:"].includes(baseUrl.protocol)) {
  console.error("Only http:// or https:// URLs are supported.");
  process.exit(1);
}
// Hard safety lock: only allow testing your own local dev server
if (!["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname)) {
  console.error(`Refusing to run against non-local host: ${baseUrl.hostname}`);
  process.exit(1);
}

const runId = Date.now().toString(36);
const findings = [];

function record(category, name, status, detail = "") {
  findings.push({ category, name, status, detail });
  const tag = status.padEnd(4);
  console.log(`[${tag}] ${category} :: ${name}${detail ? ` — ${detail}` : ""}`);
}

function extractCookies(res) {
  const raw = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : (res.headers.get("set-cookie") || "")
        .split(/,(?=\s*[^;=,\s]+=)/)
        .filter(Boolean);
  const header = raw.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
  return { raw, header };
}

async function api(path, opts = {}) {
  const url = new URL(path, baseUrl).toString();
  const headers = { ...(opts.headers || {}) };
  let body = opts.body;

  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }

  const start = performance.now();
  try {
    const res = await fetch(url, {
      method: opts.method || "GET",
      headers,
      body,
      redirect: opts.redirect || "manual",
      signal: AbortSignal.timeout(opts.timeoutMs || 12000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON body */ }
    const ms = performance.now() - start;
    return { status: res.status, headers: res.headers, text, json, ms, cookies: extractCookies(res), error: null };
  } catch (err) {
    return {
      status: 0,
      headers: new Headers(),
      text: "",
      json: null,
      ms: performance.now() - start,
      cookies: { raw: [], header: "" },
      error: err?.message || String(err),
    };
  }
}

// Raw HTTP request (does NOT normalize /../ path traversal like fetch does)
function rawRequest(method, rawPath, headers = {}) {
  const transport = baseUrl.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const req = transport.request(
      {
        hostname: baseUrl.hostname,
        port: baseUrl.port || (baseUrl.protocol === "https:" ? 443 : 80),
        path: rawPath,
        method,
        headers,
        timeout: 8000,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body, error: null }));
      }
    );
    req.on("timeout", () => { req.destroy(); resolve({ status: 0, headers: {}, body: "", error: "timeout" }); });
    req.on("error", (err) => resolve({ status: 0, headers: {}, body: "", error: err.message }));
    req.end();
  });
}

function findSensitiveKeys(obj, prefix = "") {
  if (!obj || typeof obj !== "object") return [];
  const hits = [];
  const pattern = /^(password|passwordhash|password_hash|passwd|pwd|salt|secret|sessiontoken|token_hash|hash)$/i;
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (pattern.test(k)) hits.push(p);
    if (v && typeof v === "object") hits.push(...findSensitiveKeys(v, p));
  }
  return hits;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

function summarizeBatch(results, wallMs) {
  const counts = {};
  const latencies = [];
  const sampleErrors = new Set();

  for (const r of results) {
    const bucket = r.error ? `ERR:${r.error.slice(0, 30)}` : String(r.status);
    counts[bucket] = (counts[bucket] || 0) + 1;
    latencies.push(r.ms);
    if (r.status >= 500 || r.error) {
      if (sampleErrors.size < 4) {
        sampleErrors.add(r.error || r.text.replace(/\s+/g, " ").slice(0, 140));
      }
    }
  }
  latencies.sort((a, b) => a - b);
  return {
    total: results.length,
    wallSeconds: Number((wallMs / 1000).toFixed(2)),
    reqPerSec: wallMs > 0 ? Number(((results.length * 1000) / wallMs).toFixed(1)) : 0,
    counts,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: percentile(latencies, 100),
    },
    sampleErrors: [...sampleErrors],
  };
}

async function runPool(items, concurrency, worker) {
  if (items.length === 0) return [];
  const results = new Array(items.length);
  let nextIdx = 0;
  const n = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (true) {
        const i = nextIdx++;
        if (i >= items.length) return;
        results[i] = await worker(items[i], i);
      }
    })
  );
  return results;
}

const STRONG_PWD = "StudyHard!2026";

async function main() {
  console.log(`\n=== ClassPulse QA, Security & Load Audit ===`);
  console.log(`Target: ${TARGET} | Load users: ${SKIP_LOAD ? "SKIPPED" : TOTAL_USERS} | Concurrency: ${CONCURRENCY}\n`);

  // 1. BASELINE & SECURITY HEADERS
  const home = await api("/");
  if (home.status !== 200) {
    record("BASELINE", "Server reachable (GET /)", "FAIL", `status=${home.status} err=${home.error}`);
    console.error("Server is not responding. Start `node server.js` and try again.");
    process.exit(1);
  }
  record("BASELINE", "GET /", "PASS", `${home.status} (${home.text.length} bytes)`);

  for (const asset of ["/style.css", "/auth-ui.js", "/app.js"]) {
    const r = await api(asset);
    record("BASELINE", `Static asset ${asset}`, r.status === 200 ? "PASS" : "FAIL", `status=${r.status}`);
  }

  const hdrs = [
    ["content-security-policy", "CSP header"],
    ["x-content-type-options", "X-Content-Type-Options"],
    ["x-frame-options", "X-Frame-Options"],
    ["referrer-policy", "Referrer-Policy"],
  ];
  for (const [key, label] of hdrs) {
    const val = home.headers.get(key);
    record("HEADERS", label, val ? "PASS" : "WARN", val || "missing");
  }
  const poweredBy = home.headers.get("x-powered-by");
  if (poweredBy) record("HEADERS", "X-Powered-By exposed", "WARN", poweredBy);
  if (home.text.includes("Bunk-o-Meter")) {
    record("UI_CHECK", "App title consistency", "INFO", "index.html still contains 'Bunk-o-Meter'");
  }

  // 2. UNAUTHENTICATED ACCESS CHECKS
  const unauthChecks = [
    ["GET", "/api/auth/me"],
    ["GET", "/api/me"],
    ["PATCH", "/api/me/profile", { name: "Ghost" }],
    ["PUT", "/api/me/state", {}],
  ];
  for (const [method, path, json] of unauthChecks) {
    const r = await api(path, { method, json });
    const blocked = r.status === 401 || r.status === 403;
    record("AUTH", `Unauthenticated ${method} ${path}`, blocked ? "PASS" : "FAIL", `status=${r.status}`);
  }

  // 3. CORE STUDENT AUTH FLOW & COOKIE SECURITY
  const rollA = `QA_A_${runId}`;
  const rollB = `QA_B_${runId}`;

  const weakReg = await api("/api/auth/register", {
    method: "POST",
    json: { name: "Short Pass", rollNo: `QA_W_${runId}`, department: "ExTC", semester: "Semester 1", password: "123", defaultTargetPct: 75 },
  });
  record("VALIDATION", "Reject weak password (<8 chars)", weakReg.status >= 400 && weakReg.status < 500 ? "PASS" : "FAIL", `status=${weakReg.status}`);

  const regA = await api("/api/auth/register", {
    method: "POST",
    json: { name: "Alice Student", rollNo: rollA, department: "ExTC", semester: "Semester 1", password: STRONG_PWD, defaultTargetPct: 75 },
  });
  if (regA.status < 200 || regA.status >= 300) {
    record("AUTH", "Register Student A", "FAIL", `status=${regA.status} body=${regA.text.slice(0, 140)}`);
  } else {
    record("AUTH", "Register Student A", "PASS", `status=${regA.status}`);
  }

  const dupReg = await api("/api/auth/register", {
    method: "POST",
    json: { name: "Alice Evil Twin", rollNo: rollA, department: "ExTC", semester: "Semester 1", password: "OtherPassword!9", defaultTargetPct: 75 },
  });
  record("AUTH", "Block duplicate rollNo registration", dupReg.status === 409 || dupReg.status === 400 ? "PASS" : "FAIL", `status=${dupReg.status}`);

  const loginA = await api("/api/auth/login", {
    method: "POST",
    json: { rollNo: rollA, password: STRONG_PWD },
  });
  const cookieA = loginA.cookies.header || regA.cookies.header;
  record("AUTH", "Login Student A", loginA.status === 200 && cookieA ? "PASS" : "FAIL", `status=${loginA.status} cookieSet=${Boolean(cookieA)}`);

  // Cookie flag inspection
  const cookieRaw = (loginA.cookies.raw[0] || regA.cookies.raw[0] || "");
  if (cookieRaw) {
    const hasHttpOnly = /;\s*httponly/i.test(cookieRaw);
    const hasSameSite = /;\s*samesite=/i.test(cookieRaw);
    const hasSecure = /;\s*secure/i.test(cookieRaw);
    record("COOKIE", "HttpOnly flag", hasHttpOnly ? "PASS" : "FAIL", cookieRaw.split(";").slice(1).join(";").trim());
    record("COOKIE", "SameSite attribute", hasSameSite ? "PASS" : "WARN", hasSameSite ? "present" : "missing");
    record("COOKIE", "Secure flag (expected on HTTPS prod)", hasSecure ? "PASS" : "INFO", hasSecure ? "present" : "missing (normal on local HTTP, enable in prod)");
  }

  // Secret field leakage check
  for (const path of ["/api/auth/me", "/api/me"]) {
    const r = await api(path, { headers: { Cookie: cookieA } });
    const leaks = r.json ? findSensitiveKeys(r.json) : [];
    const cacheCtrl = r.headers.get("cache-control") || "";
    record("DATA_LEAK", `No sensitive keys in ${path}`, r.status === 200 && leaks.length === 0 ? "PASS" : (leaks.length ? "FAIL" : "INFO"), `status=${r.status} leaks=${leaks.join(",") || "none"}`);
    if (r.status === 200 && !/no-store/i.test(cacheCtrl)) {
      record("HEADERS", `Cache-Control no-store on ${path}`, "WARN", cacheCtrl || "missing");
    }
  }

  // User enumeration check
  const wrongPwd = await api("/api/auth/login", { method: "POST", json: { rollNo: rollA, password: "WrongPassword!9" } });
  const unknownUser = await api("/api/auth/login", { method: "POST", json: { rollNo: `NOPE_${runId}`, password: "WrongPassword!9" } });
  const sameErr = wrongPwd.status === unknownUser.status && wrongPwd.text === unknownUser.text;
  record("AUTH", "Consistent error for wrong pwd vs unknown user", sameErr ? "PASS" : "WARN",
    sameErr ? `both ${wrongPwd.status}` : `wrongPwd=${wrongPwd.status}:${wrongPwd.text.slice(0, 60)} vs unknown=${unknownUser.status}:${unknownUser.text.slice(0, 60)}`);

  // Register Student B for IDOR / cross-account checks
  const regB = await api("/api/auth/register", {
    method: "POST",
    json: { name: "Bob Student", rollNo: rollB, department: "COMPS", semester: "Semester 2", password: STRONG_PWD, defaultTargetPct: 80 },
  });
  const loginB = await api("/api/auth/login", { method: "POST", json: { rollNo: rollB, password: STRONG_PWD } });
  const cookieB = loginB.cookies.header || regB.cookies.header;
  const bProfileBefore = await api("/api/auth/me", { headers: { Cookie: cookieB } });
  const bId = bProfileBefore.json?.user?.id ?? bProfileBefore.json?.id ?? null;

  // 4. IDOR / MASS ASSIGNMENT / PRIVILEGE ESCALATION
  const privAttempt = await api("/api/me/profile", {
    method: "PATCH",
    headers: { Cookie: cookieA },
    json: {
      name: "Alice Renamed",
      id: bId,
      userId: bId,
      rollNo: rollB,
      role: "admin",
      isAdmin: true,
    },
  });
  const aAfterPriv = await api("/api/auth/me", { headers: { Cookie: cookieA } });
  const bAfterPriv = await api("/api/auth/me", { headers: { Cookie: cookieB } });
  const bChanged = JSON.stringify(bAfterPriv.json?.user?.name) !== JSON.stringify(bProfileBefore.json?.user?.name);
  const aEscalated = aAfterPriv.json?.user?.role === "admin" || aAfterPriv.json?.user?.isAdmin === true;
  const aSwappedRoll = aAfterPriv.json?.user?.rollNo === rollB;
  record("IDOR", "Cross-account & privilege escalation on PATCH /api/me/profile",
    !bChanged && !aEscalated && !aSwappedRoll ? "PASS" : "FAIL",
    `status=${privAttempt.status} bChanged=${bChanged} aEscalated=${aEscalated} aSwappedRoll=${aSwappedRoll}`);

  const idorQuery = await api(`/api/me?rollNo=${encodeURIComponent(rollB)}&userId=${encodeURIComponent(String(bId || ""))}`, {
    headers: { Cookie: cookieA },
  });
  const leakedBob = idorQuery.text.includes(rollB) || idorQuery.text.includes("Bob Student");
  record("IDOR", "Query param spoofing on GET /api/me", !leakedBob ? "PASS" : "FAIL", `status=${idorQuery.status} leakedBob=${leakedBob}`);

  // 5. STATE SCHEMA CHECK (non-destructive round-trip)
  const meState = await api("/api/me", { headers: { Cookie: cookieA } });
  if (meState.status === 200 && meState.json && typeof meState.json === "object") {
    const putTry = await api("/api/me/state", {
      method: "PUT",
      headers: { Cookie: cookieA },
      json: meState.json,
    });
    record("STATE", "Round-trip PUT /api/me/state", putTry.status >= 200 && putTry.status < 300 ? "PASS" : "INFO",
      `status=${putTry.status} keys=[${Object.keys(meState.json).join(",")}] body=${putTry.text.slice(0, 100)}`);
  }

  // 6. INPUT VALIDATION, XSS & EDGE CASES
  const badTargets = await api("/api/me/profile", {
    method: "PATCH",
    headers: { Cookie: cookieA },
    json: { defaultTargetPct: 99999, name: "A".repeat(10000) },
  });
  record("VALIDATION", "Reject extreme defaultTargetPct (99999) / 10k name",
    badTargets.status >= 400 && badTargets.status < 500 ? "PASS" : "WARN",
    `status=${badTargets.status} (check if server clamps or accepts unbounded text)`);

  const xssRoll = `QA_XSS_${runId}`;
  const xssPayload = `<img src=x onerror="window.__xss=1">`;
  const xssReg = await api("/api/auth/register", {
    method: "POST",
    json: { name: xssPayload, rollNo: xssRoll, department: `<script>alert(1)</script>`, semester: "Sem 1", password: STRONG_PWD, defaultTargetPct: 75 },
  });
  record("XSS_SEED", "XSS probe saved for manual UI check", "INFO",
    `status=${xssReg.status} rollNo=${xssRoll} (log into browser with this rollNo to confirm no alert pops)`);

  // 7. SQL INJECTION PROBES
  const sqliPayloads = [
    "' OR '1'='1",
    "' OR 1=1 --",
    "admin'--",
    `"; DROP TABLE users; --`,
    "' UNION SELECT NULL,NULL,NULL--",
  ];
  let sqliIssues = 0;
  for (const payload of sqliPayloads) {
    const r = await api("/api/auth/login", { method: "POST", json: { rollNo: payload, password: payload } });
    const sqlLeak = /sqlite|sql syntax|syntax error|sqlerror/i.test(r.text);
    if (r.status === 200 || r.status >= 500 || sqlLeak) {
      sqliIssues++;
      record("SQLI", `Payload on /api/auth/login`, "FAIL", `payload=${payload} status=${r.status} body=${r.text.slice(0, 100)}`);
    }
  }
  if (sqliIssues === 0) {
    record("SQLI", "5 SQLi probes on /api/auth/login", "PASS", "no bypass, no 5xx, no SQL error leak");
  }

  // 8. PATH TRAVERSAL & SENSITIVE FILE EXPOSURE (RAW HTTP)
  const traversalPaths = [
    "/../server.js",
    "/%2e%2e/server.js",
    "/..%2fserver.js",
    "/..%5cserver.js",
    "/../classpulse.db",
    "/../data/classpulse.db",
    "/classpulse.db",
    "/data/classpulse.db",
    "/../package.json",
    "/../.env",
    "/server.js",
  ];
  let travLeaks = 0;
  for (const tp of traversalPaths) {
    const r = await rawRequest("GET", tp);
    const leaked = r.status === 200 && /createServer|SQLite format|dependencies|SESSION_SECRET|API_KEY|function\s+handle/i.test(r.body);
    if (r.status === 200 || leaked) {
      travLeaks++;
      record("PATH_TRAVERSAL", `GET ${tp}`, "FAIL", `status=${r.status} leakedSignature=${leaked} bytes=${r.body.length}`);
    }
  }
  if (travLeaks === 0) {
    record("PATH_TRAVERSAL", `${traversalPaths.length} traversal/file probes`, "PASS", "all blocked or 404");
  }

  // 9. MALFORMED JSON, OVERSIZED BODY & HTTP METHODS
  const badJson = await api("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not valid json" });
  record("ROBUSTNESS", "Malformed JSON body", badJson.status >= 400 && badJson.status < 500 ? "PASS" : "FAIL", `status=${badJson.status}`);

  const big2mb = JSON.stringify({ data: "x".repeat(2 * 1024 * 1024) });
  const bigRes = await api("/api/me/state", { method: "PUT", headers: { Cookie: cookieA, "Content-Type": "application/json" }, body: big2mb });
  record("DOS_GUARD", "2 MB JSON payload to PUT /api/me/state", bigRes.status === 413 ? "PASS" : (bigRes.status >= 500 || bigRes.error ? "FAIL" : "WARN"), `status=${bigRes.status} err=${bigRes.error || "none"}`);

  const big6mb = JSON.stringify({ rollNo: "x".repeat(6 * 1024 * 1024), password: "y" });
  const bigLogin = await api("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: big6mb });
  record("DOS_GUARD", "6 MB JSON payload to POST /api/auth/login", bigLogin.status === 413 || bigLogin.status === 400 ? "PASS" : "WARN", `status=${bigLogin.status} err=${bigLogin.error || "none"}`);

  const traceRes = await rawRequest("TRACE", "/");
  record("HTTP_METHODS", "TRACE / disabled", traceRes.status === 405 || traceRes.status === 400 || traceRes.status === 403 || traceRes.status === 404 ? "PASS" : "WARN", `status=${traceRes.status}`);

  // 10. CORS & CSRF CHECK
  const evilOrigin = await api("/api/me/profile", {
    method: "PATCH",
    headers: { Cookie: cookieA, Origin: "https://evil.example" },
    json: { name: "CSRF Test" },
  });
  const acao = evilOrigin.headers.get("access-control-allow-origin") || "";
  const acac = evilOrigin.headers.get("access-control-allow-credentials") || "";
  record("CSRF_CORS", "Cross-origin PATCH with evil Origin",
    evilOrigin.status === 403 || (acao !== "*" && acao !== "https://evil.example") ? "PASS" : "FAIL",
    `status=${evilOrigin.status} ACAO=${acao || "none"} ACAC=${acac || "none"}`);

  // 11. LOGOUT SERVER-SIDE INVALIDATION CHECK
  const logoutRes = await api("/api/auth/logout", { method: "POST", headers: { Cookie: cookieA } });
  const replayAfterLogout = await api("/api/auth/me", { headers: { Cookie: cookieA } });
  record("SESSION", "Old cookie rejected server-side after logout",
    replayAfterLogout.status === 401 || replayAfterLogout.status === 403 ? "PASS" : "FAIL",
    `logout=${logoutRes.status} replayAuthMe=${replayAfterLogout.status}`);

  // 12. RATE-LIMIT & X-FORWARDED-FOR SPOOF CHECK (25 rapid failed logins)
  const rlResults = [];
  for (let i = 0; i < 25; i++) {
    rlResults.push(await api("/api/auth/login", { method: "POST", json: { rollNo: rollA, password: `WrongPass_${i}` } }));
  }
  const rl429 = rlResults.filter((r) => r.status === 429).length;
  record("RATE_LIMIT", "25 rapid failed logins on POST /api/auth/login", rl429 > 0 ? "PASS" : "WARN",
    rl429 > 0 ? `rate-limited (${rl429}/25 returned 429)` : "no 429 seen in 25 attempts");

  if (rl429 > 0) {
    const spoofRes = await api("/api/auth/login", {
      method: "POST",
      headers: { "X-Forwarded-For": `203.0.113.${Math.floor(Math.random() * 200) + 1}` },
      json: { rollNo: rollA, password: "WrongPasswordSpoof!" },
    });
    record("PROXY_SPOOF", "X-Forwarded-For bypass check after 429", spoofRes.status === 429 ? "PASS" : "FAIL",
      `status=${spoofRes.status} (if not 429, server trusts client-supplied X-Forwarded-For)`);
  }

  // 13. LOAD / CONCURRENCY STRESS TEST
  let loadSummary = null;
  if (!SKIP_LOAD) {
    console.log(`\n--- Starting Load Test: ${TOTAL_USERS} students (concurrency=${CONCURRENCY}) ---`);
    const users = Array.from({ length: TOTAL_USERS }, (_, i) => ({
      name: `Load User ${i + 1}`,
      rollNo: `LT_${runId}_${String(i + 1).padStart(4, "0")}`,
      department: "ExTC",
      semester: "Semester 1",
      password: STRONG_PWD,
      defaultTargetPct: 75,
    }));

    const tRegStart = performance.now();
    const regResults = await runPool(users, CONCURRENCY, (u) =>
      api("/api/auth/register", { method: "POST", json: u, timeoutMs: 25000 })
    );
    const regStats = summarizeBatch(regResults, performance.now() - tRegStart);
    console.log("Register burst:", JSON.stringify(regStats));

    const registered = [];
    regResults.forEach((r, i) => {
      if (r.status >= 200 && r.status < 300) {
        registered.push({ user: users[i], cookie: r.cookies.header });
      }
    });

    const tLoginStart = performance.now();
    const loginPool = registered.slice(0, Math.min(registered.length, TOTAL_USERS));
    const loginResults = await runPool(loginPool, CONCURRENCY, (entry) =>
      api("/api/auth/login", { method: "POST", json: { rollNo: entry.user.rollNo, password: STRONG_PWD }, timeoutMs: 25000 })
    );
    const loginStats = summarizeBatch(loginResults, performance.now() - tLoginStart);
    console.log("Login burst:", JSON.stringify(loginStats));

    const sessions = loginResults
      .map((r, i) => r.cookies.header || loginPool[i]?.cookie)
      .filter(Boolean);

    const tReadStart = performance.now();
    const readResults = await runPool(sessions, CONCURRENCY, (cookie) =>
      api("/api/me", { headers: { Cookie: cookie }, timeoutMs: 25000 })
    );
    const readStats = summarizeBatch(readResults, performance.now() - tReadStart);
    console.log("Authenticated GET /api/me burst:", JSON.stringify(readStats));

    loadSummary = { regStats, loginStats, readStats };

    const reg5xx = Object.entries(regStats.counts)
      .filter(([k]) => k.startsWith("5") || k.startsWith("ERR:"))
      .reduce((s, [, v]) => s + v, 0);
    record("LOAD_TEST", `${TOTAL_USERS} concurrent registrations`, reg5xx === 0 ? "PASS" : "FAIL",
      `ok=${registered.length} 5xx/err=${reg5xx} p95=${regStats.latencyMs.p95}ms req/s=${regStats.reqPerSec}`);
    const login5xx = Object.entries(loginStats.counts)
      .filter(([k]) => k.startsWith("5") || k.startsWith("ERR:"))
      .reduce((s, [, v]) => s + v, 0);
    record("LOAD_TEST", `${loginPool.length} concurrent logins`, login5xx === 0 ? "PASS" : "FAIL",
      `5xx/err=${login5xx} p95=${loginStats.latencyMs.p95}ms req/s=${loginStats.reqPerSec}`);
  }

  // 14. POST-TEST HEALTH CHECK
  const afterHome = await api("/");
  record("HEALTH", "Server still alive after all tests", afterHome.status === 200 ? "PASS" : "FAIL", `status=${afterHome.status}`);

  // Summary + JSON report
  const tally = findings.reduce((acc, f) => {
    acc[f.status] = (acc[f.status] || 0) + 1;
    return acc;
  }, {});
  const reportFile = `qa-report-${runId}.json`;
  fs.writeFileSync(reportFile, JSON.stringify({ target: TARGET, totalUsers: SKIP_LOAD ? 0 : TOTAL_USERS, concurrency: CONCURRENCY, tally, findings, loadSummary }, null, 2));

  console.log(`\n=== Summary ===`, tally);
  console.log(`Full report written to: ${reportFile}\n`);
}

main().catch((err) => {
  console.error("Test suite crashed:", err);
  process.exit(1);
});
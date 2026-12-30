"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { GoogleGenAI } = require("@google/genai");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const TRUST_PROXY = process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true";
const TRUSTED_PROXY_HOPS = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS || 1));
const FORCE_SECURE_COOKIES = process.env.FORCE_SECURE_COOKIES === "1" || process.env.FORCE_SECURE_COOKIES === "true";

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, "data");
const PDF_DIR = path.join(DATA_DIR, "pdfs");
const TIMETABLE_DIR = path.join(DATA_DIR, "timetable");
const PUBLIC_DIR = path.join(__dirname, "public");
const DB_PATH = path.join(DATA_DIR, "Bunk-o-Meter.db");

fs.mkdirSync(PDF_DIR, { recursive: true });
fs.mkdirSync(TIMETABLE_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

let geminiClient = null;
function getGeminiClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw Object.assign(
      new Error("Timetable scanning service is not configured yet. Please check GEMINI_API_KEY in Settings > Secrets."),
      { status: 503 }
    );
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return geminiClient;
}

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

/* ==================== Database Schema & Hard Constraints ==================== */
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    roll_no TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    semester TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'cr', 'student')),
    avatar_color TEXT NOT NULL,
    default_target_pct INTEGER NOT NULL DEFAULT 75,
    password_hash TEXT NOT NULL,
    signup_ip TEXT,
    semester_data_json TEXT NOT NULL,
    ui_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- Enforce strictly ONE Class Representative across the entire system
  CREATE UNIQUE INDEX IF NOT EXISTS idx_single_cr
    ON users(role) WHERE role = 'cr';

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS server_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cr_board_meta (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    title TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cr_notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subject_tag TEXT NOT NULL,
    body TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    pdf_id TEXT,
    pdf_name TEXT,
    pdf_size INTEGER NOT NULL DEFAULT 0,
    link_url TEXT,
    due_date TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS class_timetable (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    week_label TEXT NOT NULL DEFAULT '',
    slots_json TEXT NOT NULL DEFAULT '[]',
    image_file TEXT,
    image_mime TEXT,
    updated_by_id TEXT,
    updated_by_name TEXT,
    updated_at TEXT
  );
`);

// Email migration for databases created before email accounts were added.
const userColumns = db.prepare(`PRAGMA table_info(users)`).all();
if (!userColumns.some((column) => column.name === "email")) {
  db.exec(`ALTER TABLE users ADD COLUMN email TEXT`);
}
for (const row of db.prepare(`SELECT id, roll_no, email FROM users`).all()) {
  if (!row.email) {
    const safeRoll = String(row.roll_no || "student")
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "-");
    db.prepare(`UPDATE users SET email = ? WHERE id = ?`)
      .run(`${safeRoll}@student.local`, row.id);
  }
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email COLLATE NOCASE)`);
db.exec(`DROP INDEX IF EXISTS idx_one_account_per_ip`);

// Migrations for CR note due dates & edit timestamps
const crNoteColumns = db.prepare(`PRAGMA table_info(cr_notes)`).all();
if (!crNoteColumns.some((column) => column.name === "due_date")) {
  db.exec(`ALTER TABLE cr_notes ADD COLUMN due_date TEXT NOT NULL DEFAULT ''`);
}
if (!crNoteColumns.some((column) => column.name === "updated_at")) {
  db.exec(`ALTER TABLE cr_notes ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''`);
}


/* ==================== Password & Token Helpers ==================== */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash || "").split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function sha256(val) {
  return crypto.createHash("sha256").update(val).digest("hex");
}

function uid(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function clamp(num, min, max) {
  if (Number.isNaN(num)) return min;
  return Math.min(max, Math.max(min, num));
}

/* ==================== Default User Templates ==================== */
const SUBJECT_COLORS = ["#63b8ed", "#22d3ee", "#a3e635", "#f59e0b", "#a855f7", "#10b981"];
const VALID_SECTIONS = ["overview", "subjects", "crBoard", "personalNotes"];
const VALID_BG_STYLES = ["pop-grid", "retro-dots", "acid-waves", "checker-zine"];
const VALID_CARD_STYLES = ["sticker", "elevated", "glass"];

function defaultUiLayout() {
  return {
    editMode: false,
    theme: "light",
    bgStyle: "retro-dots",
    accentColor: "#63b8ed",
    borderRadius: 16,
    cardStyle: "sticker",
    layoutView: "grid",
    density: "comfortable",
    sectionOrder: ["overview", "subjects", "personalNotes", "crBoard"],
    modules: {
      semesterOverview: true,
      crBoard: true,
      personalNotes: true,
      riskBadges: true,
      safeToSkip: true
    }
  };
}

function defaultSemesterData(semesterName = "Semester 5 • Sec A", targetPct = 75) {
  return {
    dashboardTitle: "My Semester Desk",
    semesterName,
    personalNotes: [],
    timetable: [],
    attendanceLog: [],
    subjects: [
      {
        id: uid("sub"),
        name: "Algorithms & Data Structures",
        code: "CS301",
        instructor: "",
        color: SUBJECT_COLORS[0],
        targetPct,
        sessions: [
          { id: uid("ses"), type: "Lecture", weight: 1, attended: 0, total: 0 },
          { id: uid("ses"), type: "Tutorial", weight: 0.5, attended: 0, total: 0 }
        ]
      },
      {
        id: uid("sub"),
        name: "Operating Systems",
        code: "CS304",
        instructor: "",
        color: SUBJECT_COLORS[1],
        targetPct,
        sessions: [
          { id: uid("ses"), type: "Lecture", weight: 1, attended: 0, total: 0 },
          { id: uid("ses"), type: "Lab", weight: 1.5, attended: 0, total: 0 }
        ]
      },
      {
        id: uid("sub"),
        name: "Database Systems",
        code: "CS310",
        instructor: "",
        color: SUBJECT_COLORS[2],
        targetPct: Math.min(100, targetPct + 5),
        sessions: [
          { id: uid("ses"), type: "Lecture", weight: 1, attended: 0, total: 0 },
          { id: uid("ses"), type: "Lab", weight: 1, attended: 0, total: 0 }
        ]
      }
    ]
  };
}

function normalizeUi(rawUi) {
  const def = defaultUiLayout();
  const ui = rawUi && typeof rawUi === "object" ? rawUi : {};
  const sectionOrder = Array.isArray(ui.sectionOrder)
    ? ui.sectionOrder.filter((s) => VALID_SECTIONS.includes(s))
    : [];
  for (const s of VALID_SECTIONS) {
    if (!sectionOrder.includes(s)) sectionOrder.push(s);
  }
  const accentColor = typeof ui.accentColor === "string" && /^#[0-9a-fA-F]{6}$/.test(ui.accentColor)
    ? ui.accentColor
    : def.accentColor;

  return {
    editMode: Boolean(ui.editMode),
    theme: ui.theme === "dark" ? "dark" : "light",
    bgStyle: VALID_BG_STYLES.includes(ui.bgStyle) ? ui.bgStyle : def.bgStyle,
    accentColor,
    borderRadius: clamp(Math.round(Number(ui.borderRadius ?? def.borderRadius)), 2, 24),
    cardStyle: VALID_CARD_STYLES.includes(ui.cardStyle) ? ui.cardStyle : def.cardStyle,
    layoutView: ui.layoutView === "list" ? "list" : "grid",
    density: ui.density === "compact" ? "compact" : "comfortable",
    sectionOrder,
    modules: {
      semesterOverview: ui.modules?.semesterOverview !== false,
      crBoard: ui.modules?.crBoard !== false,
      personalNotes: ui.modules?.personalNotes !== false,
      riskBadges: ui.modules?.riskBadges !== false,
      safeToSkip: ui.modules?.safeToSkip !== false
    }
  };
}

function normalizeSemester(rawSem) {
  const def = defaultSemesterData();
  const sem = rawSem && typeof rawSem === "object" ? rawSem : {};
  const subjects = Array.isArray(sem.subjects)
    ? sem.subjects.slice(0, 60).map((sub, idx) => {
        const sessions = Array.isArray(sub.sessions)
          ? sub.sessions.slice(0, 20).map((ses) => {
              const total = clamp(Math.round(Number(ses.total ?? 0)), 0, 5000);
              const attended = clamp(Math.round(Number(ses.attended ?? 0)), 0, total);
              return {
                id: typeof ses.id === "string" && ses.id ? ses.id.slice(0, 80) : uid("ses"),
                type: typeof ses.type === "string" && ses.type.trim() ? ses.type.trim().slice(0, 40) : "Session",
                weight: clamp(Number(ses.weight ?? 1), 0, 10),
                attended,
                total
              };
            })
          : [];
        return {
          id: typeof sub.id === "string" && sub.id ? sub.id.slice(0, 80) : uid("sub"),
          name: typeof sub.name === "string" && sub.name.trim() ? sub.name.trim().slice(0, 80) : "Untitled Subject",
          code: typeof sub.code === "string" ? sub.code.trim().slice(0, 24) : `SUB${idx + 1}`,
          instructor: typeof sub.instructor === "string" ? sub.instructor.trim().slice(0, 60) : "",
          color: typeof sub.color === "string" && /^#[0-9a-fA-F]{6}$/.test(sub.color)
            ? sub.color
            : SUBJECT_COLORS[idx % SUBJECT_COLORS.length],
          targetPct: clamp(Number(sub.targetPct ?? 75), 0, 100),
          sessions
        };
      })
    : def.subjects;

  return {
    dashboardTitle: typeof sem.dashboardTitle === "string" && sem.dashboardTitle.trim()
      ? sem.dashboardTitle.trim().slice(0, 80)
      : def.dashboardTitle,
    semesterName: typeof sem.semesterName === "string" && sem.semesterName.trim()
      ? sem.semesterName.trim().slice(0, 80)
      : def.semesterName,
    subjects,
    personalNotes: Array.isArray(sem.personalNotes)
      ? sem.personalNotes.slice(0, 200).map((note) => {
          const dateRe = /^\d{4}-\d{2}-\d{2}$/;
          const validPriorities = ["low", "normal", "high"];
          const validKinds = ["task", "assignment", "exam", "note"];
          const priority = validPriorities.includes(note?.priority) ? note.priority : "normal";
          const kind = validKinds.includes(note?.kind) ? note.kind : "task";
          const dueDate = typeof note?.dueDate === "string" && dateRe.test(note.dueDate) ? note.dueDate : "";
          const subjectTag = typeof note?.subjectTag === "string" ? note.subjectTag.trim().slice(0, 32) : "";
          return {
            id: typeof note?.id === "string" && note.id ? note.id.slice(0, 80) : uid("todo"),
            text: typeof note?.text === "string" ? note.text.trim().slice(0, 300) : "",
            done: Boolean(note?.done),
            dueDate,
            subjectTag,
            priority,
            kind,
            createdAt: typeof note?.createdAt === "string" ? note.createdAt : new Date().toISOString()
          };
        }).filter((note) => note.text)
      : [],
    timetable: Array.isArray(sem.timetable)
      ? sem.timetable.slice(0, 70).map((slot) => {
          const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
          const startTime = typeof slot?.startTime === "string" && timeRe.test(slot.startTime) ? slot.startTime : "09:00";
          const endTime = typeof slot?.endTime === "string" && timeRe.test(slot.endTime) ? slot.endTime : "10:00";
          return {
            id: typeof slot?.id === "string" && slot.id ? slot.id.slice(0, 80) : uid("slot"),
            day: clamp(Math.round(Number(slot?.day ?? 0)), 0, 6),
            startTime,
            endTime,
            subjectId: typeof slot?.subjectId === "string" ? slot.subjectId.slice(0, 80) : "",
            sessionId: typeof slot?.sessionId === "string" ? slot.sessionId.slice(0, 80) : "",
            sessionType: typeof slot?.sessionType === "string" && slot.sessionType.trim() ? slot.sessionType.trim().slice(0, 40) : "Lecture",
            room: typeof slot?.room === "string" ? slot.room.trim().slice(0, 40) : ""
          };
        }).filter((slot) => slot.subjectId)
      : [],
    attendanceLog: Array.isArray(sem.attendanceLog)
      ? sem.attendanceLog.slice(0, 400).map((entry) => {
          const dateRe = /^\d{4}-\d{2}-\d{2}$/;
          const validStatuses = ["present", "absent", "cancelled"];
          const status = validStatuses.includes(entry?.status) ? entry.status : "present";
          return {
            id: typeof entry?.id === "string" && entry.id ? entry.id.slice(0, 80) : uid("log"),
            date: typeof entry?.date === "string" && dateRe.test(entry.date) ? entry.date : new Date().toISOString().slice(0, 10),
            subjectId: typeof entry?.subjectId === "string" ? entry.subjectId.slice(0, 80) : "",
            subjectName: typeof entry?.subjectName === "string" ? entry.subjectName.trim().slice(0, 80) : "Subject",
            sessionId: typeof entry?.sessionId === "string" ? entry.sessionId.slice(0, 80) : "",
            sessionType: typeof entry?.sessionType === "string" ? entry.sessionType.trim().slice(0, 40) : "Lecture",
            slotId: typeof entry?.slotId === "string" ? entry.slotId.slice(0, 80) : "",
            status,
            createdAt: typeof entry?.createdAt === "string" ? entry.createdAt : new Date().toISOString()
          };
        }).filter((entry) => entry.subjectId)
      : [],
    archives: Array.isArray(sem.archives)
      ? sem.archives.slice(0, 20).map((arch) => {
          const total = clamp(Math.round(Number(arch?.total ?? 0)), 0, 50000);
          const attended = clamp(Math.round(Number(arch?.attended ?? 0)), 0, total);
          const pct = Number.isFinite(Number(arch?.pct)) ? clamp(Number(arch.pct), 0, 100) : (total > 0 ? Math.round((attended / total) * 1000) / 10 : 0);
          const archSubjects = Array.isArray(arch?.subjects)
            ? arch.subjects.slice(0, 60).map((s) => {
                const sTot = clamp(Math.round(Number(s?.total ?? 0)), 0, 5000);
                const sAtt = clamp(Math.round(Number(s?.attended ?? 0)), 0, sTot);
                const sPct = Number.isFinite(Number(s?.pct)) ? clamp(Number(s.pct), 0, 100) : (sTot > 0 ? Math.round((sAtt / sTot) * 1000) / 10 : 0);
                return {
                  name: typeof s?.name === "string" && s.name.trim() ? s.name.trim().slice(0, 80) : "Subject",
                  code: typeof s?.code === "string" ? s.code.trim().slice(0, 24) : "SUB",
                  targetPct: clamp(Number(s?.targetPct ?? 75), 0, 100),
                  attended: sAtt,
                  total: sTot,
                  pct: sPct
                };
              })
            : [];
          return {
            id: typeof arch?.id === "string" && arch.id ? arch.id.slice(0, 80) : uid("arch"),
            semesterName: typeof arch?.semesterName === "string" && arch.semesterName.trim() ? arch.semesterName.trim().slice(0, 80) : "Archived Semester",
            archivedAt: typeof arch?.archivedAt === "string" ? arch.archivedAt : new Date().toISOString(),
            attended,
            total,
            pct,
            subjects: archSubjects
          };
        })
      : []
  };
}

// One-time setup migration: start existing dashboards at zero.
const setupMigration = db.prepare(`SELECT value FROM server_config WHERE key = ?`).get("zero_attendance_initial_v1");
if (!setupMigration) {
  for (const row of db.prepare(`SELECT id, semester_data_json FROM users`).all()) {
    let sem;
    try {
      sem = JSON.parse(row.semester_data_json);
    } catch {
      sem = {};
    }
    sem = sem && typeof sem === "object" ? sem : {};
    if (Array.isArray(sem.subjects)) {
      for (const subject of sem.subjects) {
        subject.instructor = "";
        if (Array.isArray(subject.sessions)) {
          for (const session of subject.sessions) {
            session.attended = 0;
            session.total = 0;
          }
        }
      }
    }
    if (!Array.isArray(sem.personalNotes)) sem.personalNotes = [];
    db.prepare(`UPDATE users SET semester_data_json = ? WHERE id = ?`).run(JSON.stringify(sem), row.id);
  }
  db.prepare(`INSERT OR REPLACE INTO server_config (key, value) VALUES (?, ?)`)
    .run("zero_attendance_initial_v1", "1");
}

// One-time migration: switch existing dashboards to light theme and dot-grid background.
const lightThemeMigration = db.prepare(`SELECT value FROM server_config WHERE key = ?`).get("light_theme_default_v1");
if (!lightThemeMigration) {
  for (const row of db.prepare(`SELECT id, ui_json FROM users`).all()) {
    let ui;
    try {
      ui = JSON.parse(row.ui_json);
    } catch {
      ui = {};
    }
    ui = ui && typeof ui === "object" ? ui : {};
    ui.theme = "light";
    ui.bgStyle = "retro-dots";
    db.prepare(`UPDATE users SET ui_json = ? WHERE id = ?`).run(JSON.stringify(normalizeUi(ui)), row.id);
  }
  db.prepare(`INSERT OR REPLACE INTO server_config (key, value) VALUES (?, ?)`)
    .run("light_theme_default_v1", "1");
}

function normalizeAdminPath(raw) {
  let p = String(raw || "").trim();
  if (!p) return "";
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.replace(/\/+$/, "");
  if (p === "/admin" || p === "/" || p.startsWith("/api")) return "";
  return p;
}

let ADMIN_PATH = "";

/* ==================== Bootstrap Admin, Secret Path & Initial CR Board ==================== */
function bootstrapServerData() {
  db.prepare(`INSERT OR IGNORE INTO cr_board_meta (id, title) VALUES (1, 'Class Rep Board — Notes & PDFs')`).run();

  const envPath = normalizeAdminPath(process.env.ADMIN_PATH);
  const storedPathRow = db.prepare(`SELECT value FROM server_config WHERE key = 'admin_path'`).get();
  if (envPath) {
    ADMIN_PATH = envPath;
    db.prepare(`INSERT OR REPLACE INTO server_config (key, value) VALUES ('admin_path', ?)`).run(ADMIN_PATH);
  } else if (storedPathRow?.value) {
    ADMIN_PATH = storedPathRow.value;
  } else {
    ADMIN_PATH = `/gate-${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(`INSERT INTO server_config (key, value) VALUES ('admin_path', ?)`).run(ADMIN_PATH);
  }

  const existingAdmin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get();
  if (!existingAdmin) {
    const adminRoll = (process.env.ADMIN_ROLL_NO || "ADMIN").trim();
    const adminEmail = (process.env.ADMIN_EMAIL || `${adminRoll.toLowerCase()}@admin.local`).trim().toLowerCase();
    const envPass = process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim();
    const adminPass = envPass || crypto.randomBytes(12).toString("base64url");
    const adminId = uid("admin");
    db.prepare(`
      INSERT INTO users (id, roll_no, email, name, department, semester, role, avatar_color, default_target_pct, password_hash, signup_ip, semester_data_json, ui_json, created_at)
      VALUES (?, ?, ?, 'Workspace Admin', 'Administration', 'Admin Console', 'admin', '#6366f1', 75, ?, NULL, ?, ?, ?)
    `).run(
      adminId,
      adminRoll,
      adminEmail,
      hashPassword(adminPass),
      JSON.stringify(defaultSemesterData("Admin Console", 75)),
      JSON.stringify(defaultUiLayout()),
      new Date().toISOString()
    );

    if (!envPass) {
      console.log("============================================================");
      console.log("[Bunk-o-Meter] Initial Admin account created:");
      console.log(`  Portal Path  : ${ADMIN_PATH}`);
      console.log(`  Admin ID     : ${adminRoll}`);
      console.log(`  Password     : ${adminPass}`);
      console.log("  Set ADMIN_PATH & ADMIN_PASSWORD env vars before hosting.");
      console.log("============================================================");
    }
  }
}

bootstrapServerData();

/* ==================== IP Normalization & Rate Limiting ==================== */
function normalizeIp(rawIp) {
  if (!rawIp) return null;
  let ip = String(rawIp).trim();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip === "::1") ip = "127.0.0.1";
  // Strip zone id if present
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);
  return ip || null;
}

function getClientIp(req) {
  if (TRUST_PROXY) {
    const cfIp = req.headers["cf-connecting-ip"];
    if (typeof cfIp === "string" && cfIp.trim()) {
      return normalizeIp(cfIp);
    }
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      // Read from the right based on trusted proxy hops to prevent client header spoofing
      const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
      if (parts.length > 0) {
        const idx = Math.max(0, parts.length - TRUSTED_PROXY_HOPS);
        return normalizeIp(parts[idx]);
      }
    }
  }
  return normalizeIp(req.socket.remoteAddress);
}

const rateBuckets = new Map();
function checkRateLimit(key, limit = 20, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

/* ==================== HTTP Utilities ==================== */
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function setSecurityHeaders(res, req) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'self' blob:; object-src 'self' blob:;"
  );
  if (FORCE_SECURE_COOKIES || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

function sendJson(res, req, status, payload) {
  setSecurityHeaders(res, req);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const pair of header.split(";")) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function setSessionCookie(res, req, token, maxAgeSec, cookieName = "cp_session", cookiePath = "/") {
  const isHttps = FORCE_SECURE_COOKIES || req.headers["x-forwarded-proto"] === "https";
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    `Path=${cookiePath}`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(res, req, cookieName = "cp_session", cookiePath = "/") {
  const isHttps = FORCE_SECURE_COOKIES || req.headers["x-forwarded-proto"] === "https";
  const parts = [
    `${cookieName}=`,
    `Path=${cookiePath}`,
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0"
  ];
  if (isHttps) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const buf = await readBody(req, maxBytes);
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 });
  }
}

function createUserSession(userId, staySignedIn = false) {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const now = Date.now();
  const ttlMs = staySignedIn
    ? 1000 * 60 * 60 * 24 * 30
    : 1000 * 60 * 60 * 24;
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(sha256(rawToken), userId, csrfToken, now, now + ttlMs);
  return { rawToken, csrfToken, maxAgeSec: Math.floor(ttlMs / 1000) };
}

function getAuthContext(req, cookieName = "cp_session") {
  const cookies = parseCookies(req);
  const rawToken = cookies[cookieName];
  if (!rawToken) return null;
  const session = db.prepare(`
    SELECT s.token_hash, s.csrf_token, s.expires_at,
           u.id, u.roll_no, u.email, u.name, u.department, u.semester, u.role,
           u.avatar_color, u.default_target_pct, u.semester_data_json, u.ui_json
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(sha256(rawToken));

  if (!session) return null;
  if (Date.now() > session.expires_at) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(session.token_hash);
    return null;
  }
  return session;
}

function requireCsrf(req, auth) {
  const headerToken = req.headers["x-csrf-token"];
  if (!headerToken || typeof headerToken !== "string") return false;
  const a = Buffer.from(headerToken);
  const b = Buffer.from(auth.csrf_token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function serializeUser(row) {
  return {
    id: row.id,
    rollNo: row.roll_no,
    email: row.email || "",
    name: row.name,
    department: row.department,
    semester: row.semester,
    role: row.role,
    avatarColor: row.avatar_color,
    defaultTargetPct: row.default_target_pct,
    semesterData: JSON.parse(row.semester_data_json),
    ui: JSON.parse(row.ui_json)
  };
}

function getCrBoardPayload() {
  const meta = db.prepare(`SELECT title FROM cr_board_meta WHERE id = 1`).get();
  const rows = db.prepare(`
    SELECT id, title, subject_tag, body, pinned, author_id, author_name, pdf_id, pdf_name, pdf_size, link_url, due_date, created_at, updated_at
    FROM cr_notes
    ORDER BY pinned DESC, created_at DESC
  `).all();
  const currentCr = db.prepare(`SELECT id, name, roll_no FROM users WHERE role = 'cr' LIMIT 1`).get();

  return {
    title: meta?.title || "Class Rep Board — Notes & PDFs",
    currentCr: currentCr ? { id: currentCr.id, name: currentCr.name, rollNo: currentCr.roll_no } : null,
    notes: rows.map((r) => ({
      id: r.id,
      title: r.title,
      subjectTag: r.subject_tag,
      body: r.body,
      pinned: Boolean(r.pinned),
      authorId: r.author_id,
      authorName: r.author_name,
      pdfId: r.pdf_id,
      pdfName: r.pdf_name || "",
      pdfSize: r.pdf_size || 0,
      linkUrl: r.link_url || "",
      dueDate: r.due_date || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at || r.created_at
    }))
  };
}

function getClassTimetablePayload() {
  const row = db.prepare(`SELECT * FROM class_timetable WHERE id = 1`).get();
  if (!row) {
    return {
      weekLabel: "",
      slots: [],
      hasPhoto: false,
      photoVersion: "",
      updatedByName: "",
      updatedAt: ""
    };
  }
  let slots = [];
  try {
    const parsed = JSON.parse(row.slots_json || "[]");
    if (Array.isArray(parsed)) slots = parsed;
  } catch {
    slots = [];
  }
  const hasPhoto = Boolean(row.image_file && fs.existsSync(path.join(TIMETABLE_DIR, path.basename(row.image_file))));
  return {
    weekLabel: row.week_label || "",
    slots,
    hasPhoto,
    photoVersion: row.updated_at || "",
    updatedByName: row.updated_by_name || "",
    updatedAt: row.updated_at || ""
  };
}

function detectImageMime(buf) {
  if (!buf || buf.length < 12) return "";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // WEBP: RIFF....WEBP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return "";
}

function normalizeExtractedSlots(rawSlots) {
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!Array.isArray(rawSlots)) return [];
  return rawSlots.slice(0, 100).map((slot) => {
    const subjectName = String(slot?.subjectName || "").trim().slice(0, 80);
    if (!subjectName) return null;
    const rawDay = Number(slot?.day);
    const day = Number.isFinite(rawDay) ? clamp(Math.round(rawDay), 0, 6) : 0;
    const startTime = typeof slot?.startTime === "string" && timeRe.test(slot.startTime.trim())
      ? slot.startTime.trim()
      : "09:00";
    const endTime = typeof slot?.endTime === "string" && timeRe.test(slot.endTime.trim())
      ? slot.endTime.trim()
      : "10:00";
    const sessionType = String(slot?.sessionType || "Lecture").trim().slice(0, 40) || "Lecture";
    const room = String(slot?.room || "").trim().slice(0, 40);
    return {
      id: uid("cls"),
      day,
      startTime,
      endTime,
      subjectName,
      sessionType,
      room
    };
  }).filter(Boolean).sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
}

async function parseTimetablePhotoWithGemini(imageBuffer, mimeType) {
  const ai = getGeminiClient();
  const base64Data = imageBuffer.toString("base64");

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    store: false,
    system_instruction:
      "You extract weekly college class timetables from photos or screenshots into structured JSON. " +
      "Map days as integers: Monday=0, Tuesday=1, Wednesday=2, Thursday=3, Friday=4, Saturday=5, Sunday=6. " +
      "Use 24-hour HH:MM format for startTime and endTime. " +
      "Exclude lunch breaks, recess, free periods, and blank cells. " +
      "Set sessionType to 'Lab', 'Tutorial', 'Practical', or 'Lecture' (default 'Lecture'). " +
      "Extract room/lab code if shown, otherwise empty string. " +
      "Extract weekLabel if a date range or week title is visible, otherwise empty string.",
    input: [
      {
        type: "image",
        mime_type: mimeType,
        data: base64Data
      },
      {
        type: "text",
        text: "Read every scheduled class in this weekly timetable image and return the structured JSON schedule."
      }
    ],
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          weekLabel: { type: "string", description: "Visible week or date range title, or empty string." },
          slots: {
            type: "array",
            items: {
              type: "object",
              properties: {
                day: { type: "integer", description: "0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun" },
                startTime: { type: "string", description: "24h HH:MM start time" },
                endTime: { type: "string", description: "24h HH:MM end time" },
                subjectName: { type: "string", description: "Course or subject name" },
                sessionType: { type: "string", description: "Lecture, Lab, Tutorial, or Practical" },
                room: { type: "string", description: "Room or lab number, or empty string" }
              },
              required: ["day", "startTime", "endTime", "subjectName", "sessionType", "room"]
            }
          }
        },
        required: ["weekLabel", "slots"]
      }
    }
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw Object.assign(new Error("Could not extract schedule data from that image. Please upload a clearer photo."), { status: 422 });
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Could not read structured timetable output. Please try again with a clearer photo."), { status: 422 });
  }
  const slots = normalizeExtractedSlots(parsed?.slots);
  if (slots.length === 0) {
    throw Object.assign(new Error("No classes were found in that timetable image. Try cropping closer to the grid."), { status: 422 });
  }
  return {
    weekLabel: String(parsed?.weekLabel || "").trim().slice(0, 80),
    slots
  };
}

function sanitizeHttpUrl(url) {
  if (!url) return "";
  try {
    const parsed = new URL(String(url).trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

/* ==================== API Route Handler ==================== */
async function handleApi(req, res, urlPath) {
  const method = req.method || "GET";
  const clientIp = getClientIp(req);

  // Health endpoint
  if (method === "GET" && urlPath === "/api/health") {
    return sendJson(res, req, 200, { ok: true });
  }

  // Auth: current session (students/CR only; admin never uses student screen)
  if (method === "GET" && urlPath === "/api/auth/me") {
    const auth = getAuthContext(req, "cp_session");
    if (!auth || auth.role === "admin") {
      return sendJson(res, req, 200, { authenticated: false });
    }
    return sendJson(res, req, 200, {
      authenticated: true,
      csrfToken: auth.csrf_token,
      user: serializeUser(auth),
      crBoard: getCrBoardPayload(),
      classTimetable: getClassTimetablePayload()
    });
  }

  // Auth: Register (ALWAYS student role; multiple accounts may share an IP)
  if (method === "POST" && urlPath === "/api/auth/register") {
    if (!checkRateLimit(`reg:${clientIp}`, 12, 15 * 60 * 1000)) {
      return sendJson(res, req, 429, { error: "Too many registration attempts. Please wait and try again." });
    }

    const body = await readJsonBody(req);
    const name = String(body.name || "").trim().slice(0, 60);
    const rollNo = String(body.rollNo || "").trim().slice(0, 32);
    const email = String(body.email || "").trim().toLowerCase().slice(0, 254);
    const department = String(body.department || "General").trim().slice(0, 60) || "General";
    const semester = String(body.semester || "Semester 1").trim().slice(0, 60) || "Semester 1";
    const password = String(body.password || "");
    const avatarColor = /^#[0-9a-fA-F]{6}$/.test(String(body.avatarColor || "")) ? body.avatarColor : "#63b8ed";
    const defaultTargetPct = clamp(Math.round(Number(body.defaultTargetPct ?? 75)), 0, 100);

    if (!name || !rollNo || !email) {
      return sendJson(res, req, 400, { error: "Full name, Roll No / Student ID, and email are required." });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, req, 400, { error: "Enter a valid email address." });
    }
    if (password.length < 8 || password.length > 128) {
      return sendJson(res, req, 400, { error: "Password must be between 8 and 128 characters." });
    }

    const emailExists = db.prepare(`SELECT id FROM users WHERE email = ? COLLATE NOCASE LIMIT 1`).get(email);
    if (emailExists) {
      return sendJson(res, req, 409, { error: "That email address is already registered." });
    }

    const rollExists = db.prepare(`SELECT id FROM users WHERE roll_no = ? LIMIT 1`).get(rollNo);
    if (rollExists) {
      return sendJson(res, req, 409, { error: "That Roll No / Student ID is already registered." });
    }

    const userId = uid("stu");
    const semesterData = defaultSemesterData(semester, defaultTargetPct);
    const ui = defaultUiLayout();

    try {
      db.prepare(`
        INSERT INTO users (id, roll_no, email, name, department, semester, role, avatar_color, default_target_pct, password_hash, signup_ip, semester_data_json, ui_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        rollNo,
        email,
        name,
        department,
        semester,
        avatarColor,
        defaultTargetPct,
        hashPassword(password),
        clientIp,
        JSON.stringify(semesterData),
        JSON.stringify(ui),
        new Date().toISOString()
      );
    } catch (err) {
      if (String(err.message).includes("UNIQUE")) {
        return sendJson(res, req, 409, {
          error: "Registration blocked: duplicate email or Roll No."
        });
      }
      throw err;
    }

    const session = createUserSession(userId);
    setSessionCookie(res, req, session.rawToken, session.maxAgeSec);

    const created = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId);
    return sendJson(res, req, 201, {
      authenticated: true,
      csrfToken: session.csrfToken,
      user: serializeUser(created),
      crBoard: getCrBoardPayload(),
      classTimetable: getClassTimetablePayload()
    });
  }

  // Auth: Student/CR Login (blocks admin login from student screen)
  if (method === "POST" && urlPath === "/api/auth/login") {
    if (!checkRateLimit(`login:${clientIp || "unknown"}`, 20, 15 * 60 * 1000)) {
      return sendJson(res, req, 429, { error: "Too many login attempts. Try again later." });
    }
    const body = await readJsonBody(req);
    const loginId = String(body.email || body.rollNo || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!loginId || !password) {
      return sendJson(res, req, 400, { error: "Email and password are required." });
    }

    let user = db.prepare(`SELECT * FROM users WHERE email = ? COLLATE NOCASE LIMIT 1`).get(loginId);
    // Compatibility for accounts migrated before email login was introduced.
    if (!user) user = db.prepare(`SELECT * FROM users WHERE roll_no = ? COLLATE NOCASE LIMIT 1`).get(loginId);
    if (!user || user.role === "admin" || !verifyPassword(password, user.password_hash)) {
      return sendJson(res, req, 401, { error: "Invalid email or password." });
    }

    const staySignedIn = body.staySignedIn === true;
    const session = createUserSession(user.id, staySignedIn);
    setSessionCookie(res, req, session.rawToken, session.maxAgeSec);

    return sendJson(res, req, 200, {
      authenticated: true,
      csrfToken: session.csrfToken,
      user: serializeUser(user),
      crBoard: getCrBoardPayload(),
      classTimetable: getClassTimetablePayload()
    });
  }

  // Auth: Logout
  if (method === "POST" && urlPath === "/api/auth/logout") {
    const cookies = parseCookies(req);
    if (cookies.cp_session) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(sha256(cookies.cp_session));
    }
    clearSessionCookie(res, req);
    return sendJson(res, req, 200, { ok: true });
  }

  // All routes below require authentication
  const auth = getAuthContext(req);
  if (!auth) {
    return sendJson(res, req, 401, { error: "Authentication required." });
  }

  // CSRF check for all mutating endpoints
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !requireCsrf(req, auth)) {
    return sendJson(res, req, 403, { error: "Invalid or missing CSRF token." });
  }

  // Profile details update (never allows changing role!)
  if (method === "PATCH" && urlPath === "/api/me/profile") {
    const body = await readJsonBody(req);
    const name = String(body.name || auth.name).trim().slice(0, 60) || auth.name;
    const department = String(body.department ?? auth.department).trim().slice(0, 60) || "General";
    const semester = String(body.semester ?? auth.semester).trim().slice(0, 60) || "Semester 1";
    const defaultTargetPct = clamp(Math.round(Number(body.defaultTargetPct ?? auth.default_target_pct)), 0, 100);
    const avatarColor = /^#[0-9a-fA-F]{6}$/.test(String(body.avatarColor || "")) ? body.avatarColor : auth.avatar_color;
    const email = String(body.email ?? auth.email ?? "").trim().toLowerCase().slice(0, 254);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, req, 400, { error: "Enter a valid email address." });
    }
    if (email) {
      const emailExists = db.prepare(`SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id != ? LIMIT 1`).get(email, auth.id);
      if (emailExists) {
        return sendJson(res, req, 409, { error: "That email address is already registered." });
      }
    }

    db.prepare(`
      UPDATE users
      SET name = ?, department = ?, semester = ?, default_target_pct = ?, avatar_color = ?, email = ?
      WHERE id = ?
    `).run(name, department, semester, defaultTargetPct, avatarColor, email || null, auth.id);

    const updated = db.prepare(`SELECT * FROM users WHERE id = ?`).get(auth.id);
    return sendJson(res, req, 200, { user: serializeUser(updated) });
  }

  // Self-service password change (verifies current password, revokes other sessions)
  if (method === "POST" && urlPath === "/api/me/password") {
    if (!checkRateLimit(`pw-change:${auth.id}`, 8, 15 * 60 * 1000)) {
      return sendJson(res, req, 429, { error: "Too many password change attempts. Please wait a few minutes." });
    }
    const body = await readJsonBody(req);
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || "");
    const confirmPassword = body.confirmPassword !== undefined ? String(body.confirmPassword) : newPassword;

    if (!currentPassword) {
      return sendJson(res, req, 400, { error: "Enter your current password." });
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      return sendJson(res, req, 400, { error: "New password must be between 8 and 128 characters." });
    }
    if (newPassword !== confirmPassword) {
      return sendJson(res, req, 400, { error: "New passwords do not match." });
    }
    if (newPassword === currentPassword) {
      return sendJson(res, req, 400, { error: "Choose a password different from your current one." });
    }

    const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(auth.id);
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      return sendJson(res, req, 401, { error: "Current password is incorrect." });
    }

    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(newPassword), auth.id);
    db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).run(auth.id, auth.token_hash);
    return sendJson(res, req, 200, { ok: true });
  }

  // Save user's semester data and UI preferences
  if (method === "PUT" && urlPath === "/api/me/state") {
    const body = await readJsonBody(req);
    const nextSem = body.semesterData ? normalizeSemester(body.semesterData) : JSON.parse(auth.semester_data_json);
    const nextUi = body.ui ? normalizeUi(body.ui) : JSON.parse(auth.ui_json);

    db.prepare(`
      UPDATE users SET semester_data_json = ?, ui_json = ?, semester = ? WHERE id = ?
    `).run(JSON.stringify(nextSem), JSON.stringify(nextUi), nextSem.semesterName, auth.id);

    return sendJson(res, req, 200, { ok: true, semesterData: nextSem, ui: nextUi });
  }

  // CR Board: Update title (CR or Admin only)
  if (method === "PATCH" && urlPath === "/api/cr/title") {
    if (auth.role !== "cr" && auth.role !== "admin") {
      return sendJson(res, req, 403, { error: "Only the Class Representative or Admin can rename the board." });
    }
    const body = await readJsonBody(req);
    const title = String(body.title || "").trim().slice(0, 80);
    if (!title) return sendJson(res, req, 400, { error: "Board title cannot be empty." });
    db.prepare(`UPDATE cr_board_meta SET title = ? WHERE id = 1`).run(title);
    return sendJson(res, req, 200, { crBoard: getCrBoardPayload() });
  }

  // CR Board: Upload PDF (ONLY the single Class Representative)
  if (method === "POST" && urlPath === "/api/cr/pdfs") {
    if (auth.role !== "cr") {
      return sendJson(res, req, 403, { error: "Only the Admin-assigned Class Representative can upload PDFs." });
    }
    const rawName = String(req.headers["x-file-name"] || "class-notes.pdf");
    const safeName = path.basename(rawName).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "class-notes.pdf";
    const buf = await readBody(req, 15 * 1024 * 1024); // 15MB max
    if (buf.length < 5 || buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return sendJson(res, req, 400, { error: "Uploaded file must be a valid PDF (%PDF- header check failed)." });
    }
    const pdfId = crypto.randomUUID();
    fs.writeFileSync(path.join(PDF_DIR, `${pdfId}.pdf`), buf);
    return sendJson(res, req, 201, { pdfId, pdfName: safeName, pdfSize: buf.length });
  }

  // CR Board: Serve PDF securely (Any authenticated user)
  if (method === "GET" && urlPath.startsWith("/api/cr/pdfs/")) {
    const rest = urlPath.slice("/api/cr/pdfs/".length);
    const isDownloadPath = rest.endsWith("/download");
    const pdfId = isDownloadPath ? rest.slice(0, -"/download".length) : rest;
    if (!/^[0-9a-fA-F-]{36}$/.test(pdfId)) {
      return sendJson(res, req, 400, { error: "Invalid PDF ID." });
    }
    const note = db.prepare(`SELECT pdf_name FROM cr_notes WHERE pdf_id = ? LIMIT 1`).get(pdfId);
    const filePath = path.join(PDF_DIR, `${pdfId}.pdf`);
    if (!fs.existsSync(filePath)) {
      return sendJson(res, req, 404, { error: "PDF file not found." });
    }
    const fname = (note?.pdf_name || "class-notes.pdf").replace(/"/g, "");
    setSecurityHeaders(res, req);
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${isDownloadPath ? "attachment" : "inline"}; filename="${fname}"`
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // CR Board: Create Note (ONLY the single Class Representative)
  if (method === "POST" && urlPath === "/api/cr/notes") {
    if (auth.role !== "cr") {
      return sendJson(res, req, 403, { error: "Only the Admin-assigned Class Representative can post notes." });
    }
    const body = await readJsonBody(req);
    const title = String(body.title || "").trim().slice(0, 120);
    if (!title) return sendJson(res, req, 400, { error: "Note title is required." });

    const subjectTag = String(body.subjectTag || "General").trim().slice(0, 32) || "General";
    const noteBody = String(body.body || "").trim().slice(0, 4000);
    const pinned = body.pinned ? 1 : 0;
    const linkUrl = sanitizeHttpUrl(body.linkUrl);
    const rawDue = String(body.dueDate || "").trim();
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : "";
    const pdfId = typeof body.pdfId === "string" && /^[0-9a-fA-F-]{36}$/.test(body.pdfId) ? body.pdfId : null;
    const pdfName = pdfId ? String(body.pdfName || "notes.pdf").slice(0, 120) : "";
    const pdfSize = pdfId ? Math.max(0, Number(body.pdfSize || 0)) : 0;
    const nowIso = new Date().toISOString();

    const noteId = uid("note");
    db.prepare(`
      INSERT INTO cr_notes (id, title, subject_tag, body, pinned, author_id, author_name, pdf_id, pdf_name, pdf_size, link_url, due_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(noteId, title, subjectTag, noteBody, pinned, auth.id, auth.name, pdfId, pdfName, pdfSize, linkUrl, dueDate, nowIso, nowIso);

    return sendJson(res, req, 201, { crBoard: getCrBoardPayload() });
  }

  // CR Board: Update / Pin / Edit Note (CR only)
  if (method === "PATCH" && urlPath.startsWith("/api/cr/notes/")) {
    if (auth.role !== "cr") {
      return sendJson(res, req, 403, { error: "Only the Class Representative can edit notes." });
    }
    const noteId = urlPath.slice("/api/cr/notes/".length);
    const existing = db.prepare(`SELECT * FROM cr_notes WHERE id = ?`).get(noteId);
    if (!existing) return sendJson(res, req, 404, { error: "Note not found." });

    const body = await readJsonBody(req);
    const title = body.title !== undefined ? String(body.title).trim().slice(0, 120) || existing.title : existing.title;
    const subjectTag = body.subjectTag !== undefined
      ? String(body.subjectTag).trim().slice(0, 32) || "General"
      : existing.subject_tag;
    const noteBody = body.body !== undefined
      ? String(body.body).trim().slice(0, 4000)
      : existing.body;
    const linkUrl = body.linkUrl !== undefined
      ? sanitizeHttpUrl(body.linkUrl)
      : (existing.link_url || "");
    const dueDate = body.dueDate !== undefined
      ? (/^\d{4}-\d{2}-\d{2}$/.test(String(body.dueDate || "").trim()) ? String(body.dueDate).trim() : "")
      : (existing.due_date || "");
    const pinned = body.pinned !== undefined ? (body.pinned ? 1 : 0) : existing.pinned;
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE cr_notes
      SET title = ?, subject_tag = ?, body = ?, link_url = ?, due_date = ?, pinned = ?, updated_at = ?
      WHERE id = ?
    `).run(title, subjectTag, noteBody, linkUrl, dueDate, pinned, nowIso, noteId);
    return sendJson(res, req, 200, { crBoard: getCrBoardPayload() });
  }

  // CR Board: Delete Note (CR or Admin)
  if (method === "DELETE" && urlPath.startsWith("/api/cr/notes/")) {
    if (auth.role !== "cr" && auth.role !== "admin") {
      return sendJson(res, req, 403, { error: "Forbidden." });
    }
    const noteId = urlPath.slice("/api/cr/notes/".length);
    const existing = db.prepare(`SELECT pdf_id FROM cr_notes WHERE id = ?`).get(noteId);
    if (!existing) return sendJson(res, req, 404, { error: "Note not found." });

    db.prepare(`DELETE FROM cr_notes WHERE id = ?`).run(noteId);
    if (existing.pdf_id) {
      const p = path.join(PDF_DIR, `${existing.pdf_id}.pdf`);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    return sendJson(res, req, 200, { crBoard: getCrBoardPayload() });
  }

  // Class Timetable: Serve current CR-uploaded photo (Any authenticated user)
  if (method === "GET" && urlPath === "/api/timetable/photo") {
    const row = db.prepare(`SELECT image_file, image_mime FROM class_timetable WHERE id = 1`).get();
    if (!row?.image_file) {
      return sendJson(res, req, 404, { error: "No timetable photo uploaded yet." });
    }
    const safeFile = path.basename(row.image_file);
    const filePath = path.join(TIMETABLE_DIR, safeFile);
    if (!fs.existsSync(filePath)) {
      return sendJson(res, req, 404, { error: "Timetable photo not found." });
    }
    setSecurityHeaders(res, req);
    res.writeHead(200, {
      "Content-Type": row.image_mime || "image/png",
      "Cache-Control": "no-store"
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // Class Timetable: CR uploads weekly photo -> Gemini extracts layout for the whole class
  if (method === "POST" && urlPath === "/api/cr/timetable/photo") {
    if (auth.role !== "cr") {
      return sendJson(res, req, 403, { error: "Only the Admin-assigned Class Representative can update the weekly timetable photo." });
    }
    if (!checkRateLimit(`tt-scan:${auth.id}`, 10, 15 * 60 * 1000)) {
      return sendJson(res, req, 429, { error: "Too many timetable scans. Please wait a few minutes and try again." });
    }
    const buf = await readBody(req, 10 * 1024 * 1024); // 10MB max
    const mimeType = detectImageMime(buf);
    if (!mimeType) {
      return sendJson(res, req, 400, { error: "Please upload a valid PNG, JPEG, or WebP timetable photo." });
    }

    let extracted;
    try {
      extracted = await parseTimetablePhotoWithGemini(buf, mimeType);
    } catch (err) {
      const status = err.status || (String(err.message || "").includes("429") ? 429 : 502);
      const message = err.status
        ? err.message
        : `Failed to scan timetable photo: ${err.message || "Upstream AI error."}`;
      return sendJson(res, req, status, { error: message });
    }

    let customLabel = "";
    try {
      customLabel = decodeURIComponent(String(req.headers["x-week-label"] || "")).trim().slice(0, 80);
    } catch {
      customLabel = String(req.headers["x-week-label"] || "").trim().slice(0, 80);
    }
    const weekLabel = customLabel || extracted.weekLabel || "";
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
    const fileName = `timetable-${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(TIMETABLE_DIR, fileName), buf);

    const prev = db.prepare(`SELECT image_file FROM class_timetable WHERE id = 1`).get();
    if (prev?.image_file) {
      const prevPath = path.join(TIMETABLE_DIR, path.basename(prev.image_file));
      if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
    }

    db.prepare(`
      INSERT INTO class_timetable (id, week_label, slots_json, image_file, image_mime, updated_by_id, updated_by_name, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        week_label = excluded.week_label,
        slots_json = excluded.slots_json,
        image_file = excluded.image_file,
        image_mime = excluded.image_mime,
        updated_by_id = excluded.updated_by_id,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at
    `).run(
      weekLabel,
      JSON.stringify(extracted.slots),
      fileName,
      mimeType,
      auth.id,
      auth.name,
      new Date().toISOString()
    );

    return sendJson(res, req, 200, { classTimetable: getClassTimetablePayload() });
  }

  // Class Timetable: CR can edit, add, or delete scanned slots directly
  if (method === "PUT" && urlPath === "/api/cr/timetable/slots") {
    if (auth.role !== "cr") {
      return sendJson(res, req, 403, { error: "Only the Class Representative can edit timetable slots." });
    }
    const body = await readJsonBody(req);
    if (!Array.isArray(body.slots)) {
      return sendJson(res, req, 400, { error: "Slots must be an array." });
    }
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    const cleanSlots = body.slots.slice(0, 120).map((slot) => {
      const subjectName = typeof slot?.subjectName === "string" ? slot.subjectName.trim().slice(0, 80) : "";
      if (!subjectName) return null;
      const startTime = typeof slot?.startTime === "string" && timeRe.test(slot.startTime) ? slot.startTime : "09:00";
      const endTime = typeof slot?.endTime === "string" && timeRe.test(slot.endTime) ? slot.endTime : "10:00";
      return {
        id: typeof slot?.id === "string" && slot.id.trim() ? slot.id.trim().slice(0, 80) : uid("slot"),
        day: clamp(Math.round(Number(slot?.day ?? 0)), 0, 6),
        startTime,
        endTime,
        subjectName,
        sessionType: typeof slot?.sessionType === "string" && slot.sessionType.trim() ? slot.sessionType.trim().slice(0, 40) : "Lecture",
        room: typeof slot?.room === "string" ? slot.room.trim().slice(0, 40) : ""
      };
    }).filter(Boolean);

    const existing = db.prepare(`SELECT week_label, image_file, image_mime FROM class_timetable WHERE id = 1`).get();
    const weekLabel = body.weekLabel !== undefined
      ? String(body.weekLabel || "").trim().slice(0, 80)
      : (existing?.week_label || "");

    db.prepare(`
      INSERT INTO class_timetable (id, week_label, slots_json, image_file, image_mime, updated_by_id, updated_by_name, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        week_label = excluded.week_label,
        slots_json = excluded.slots_json,
        updated_by_id = excluded.updated_by_id,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at
    `).run(
      weekLabel,
      JSON.stringify(cleanSlots),
      existing?.image_file || null,
      existing?.image_mime || null,
      auth.id,
      auth.name,
      new Date().toISOString()
    );

    return sendJson(res, req, 200, { classTimetable: getClassTimetablePayload() });
  }

  return sendJson(res, req, 404, { error: "API route not found." });
}

/* ==================== Secret Admin Portal Handler ==================== */
async function handleSecretAdminRoute(req, res, urlPath) {
  const method = req.method || "GET";
  const subPath = urlPath.slice(ADMIN_PATH.length) || "/";
  const clientIp = getClientIp(req);

  if (method === "GET" && (subPath === "/" || subPath === "")) {
    const html = fs.readFileSync(path.join(__dirname, "admin-portal.html"), "utf8")
      .replace(/__ADMIN_BASE__/g, ADMIN_PATH);
    setSecurityHeaders(res, req);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
    return;
  }

  if (method === "GET" && subPath === "/portal.js") {
    const js = fs.readFileSync(path.join(__dirname, "admin-portal.js"), "utf8");
    setSecurityHeaders(res, req);
    res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
    res.end(js);
    return;
  }

  if (method === "GET" && subPath === "/api/me") {
    const auth = getAuthContext(req, "cp_admin_session");
    if (!auth || auth.role !== "admin") {
      return sendJson(res, req, 200, { authenticated: false });
    }
    return sendJson(res, req, 200, { authenticated: true, csrfToken: auth.csrf_token });
  }

  if (method === "POST" && subPath === "/api/login") {
    if (!checkRateLimit(`admin-login:${clientIp || "unknown"}`, 15, 15 * 60 * 1000)) {
      return sendJson(res, req, 429, { error: "Too many login attempts." });
    }
    const body = await readJsonBody(req);
    const rollNo = String(body.rollNo || "").trim();
    const password = String(body.password || "");
    const user = db.prepare(`SELECT * FROM users WHERE roll_no = ? AND role = 'admin' LIMIT 1`).get(rollNo);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return sendJson(res, req, 401, { error: "Invalid credentials." });
    }
    const session = createUserSession(user.id);
    setSessionCookie(res, req, session.rawToken, session.maxAgeSec, "cp_admin_session", ADMIN_PATH);
    return sendJson(res, req, 200, { authenticated: true, csrfToken: session.csrfToken });
  }

  if (method === "POST" && subPath === "/api/logout") {
    const cookies = parseCookies(req);
    if (cookies.cp_admin_session) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(sha256(cookies.cp_admin_session));
    }
    clearSessionCookie(res, req, "cp_admin_session", ADMIN_PATH);
    return sendJson(res, req, 200, { ok: true });
  }

  const auth = getAuthContext(req, "cp_admin_session");
  if (!auth || auth.role !== "admin") {
    return sendJson(res, req, 401, { error: "Admin authentication required." });
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !requireCsrf(req, auth)) {
    return sendJson(res, req, 403, { error: "Invalid or missing CSRF token." });
  }

  if (method === "GET" && subPath === "/api/users") {
    const users = db.prepare(`
      SELECT id, roll_no, email, name, department, semester, role, signup_ip, created_at
      FROM users
      ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'cr' THEN 1 ELSE 2 END, created_at ASC
    `).all();
    return sendJson(res, req, 200, { users });
  }

  if (method === "POST" && subPath === "/api/assign-cr") {
    const body = await readJsonBody(req);
    const targetUserId = String(body.userId || "").trim();
    const target = db.prepare(`SELECT id, role, name FROM users WHERE id = ?`).get(targetUserId);
    if (!target) return sendJson(res, req, 404, { error: "Target user not found." });
    if (target.role === "admin") return sendJson(res, req, 400, { error: "Admin account cannot be assigned CR." });

    db.exec("BEGIN IMMEDIATE;");
    try {
      db.prepare(`UPDATE users SET role = 'student' WHERE role = 'cr'`).run();
      db.prepare(`UPDATE users SET role = 'cr' WHERE id = ?`).run(targetUserId);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }

    return sendJson(res, req, 200, { ok: true, assignedName: target.name });
  }

  if (method === "POST" && subPath === "/api/revoke-cr") {
    db.prepare(`UPDATE users SET role = 'student' WHERE role = 'cr'`).run();
    return sendJson(res, req, 200, { ok: true });
  }

  // Admin: Reset a student/CR password (revokes their existing sessions immediately)
  if (method === "POST" && /^\/api\/users\/[^/]+\/reset-password$/.test(subPath)) {
    const targetUserId = decodeURIComponent(subPath.split("/")[3] || "");
    const target = db.prepare(`SELECT id, role, name, roll_no FROM users WHERE id = ?`).get(targetUserId);
    if (!target) return sendJson(res, req, 404, { error: "Account not found." });
    if (target.role === "admin") {
      return sendJson(res, req, 400, { error: "Admin password cannot be reset from this action." });
    }
    const body = await readJsonBody(req);
    const newPassword = String(body.password || "");
    if (newPassword.length < 8 || newPassword.length > 128) {
      return sendJson(res, req, 400, { error: "Temporary password must be between 8 and 128 characters." });
    }
    db.exec("BEGIN IMMEDIATE;");
    try {
      db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(newPassword), targetUserId);
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetUserId);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
    return sendJson(res, req, 200, { ok: true, resetName: target.name, rollNo: target.roll_no });
  }

  // Admin: Delete a student/CR account (cascades sessions)
  if (method === "DELETE" && /^\/api\/users\/[^/]+$/.test(subPath)) {
    const targetUserId = decodeURIComponent(subPath.split("/")[3] || "");
    const target = db.prepare(`SELECT id, role, name FROM users WHERE id = ?`).get(targetUserId);
    if (!target) return sendJson(res, req, 404, { error: "Account not found." });
    if (target.role === "admin") {
      return sendJson(res, req, 400, { error: "Admin account cannot be deleted." });
    }
    db.prepare(`DELETE FROM users WHERE id = ?`).run(targetUserId);
    return sendJson(res, req, 200, { ok: true, deletedName: target.name });
  }

  return sendJson(res, req, 404, { error: "Not found." });
}

/* ==================== Static File Server ==================== */
function serveStatic(req, res, urlPath) {
  let cleanPath = urlPath === "/" ? "/index.html" : urlPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, "index.html")) {
    setSecurityHeaders(res, req);
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    setSecurityHeaders(res, req);
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  setSecurityHeaders(res, req);
  res.writeHead(200, { "Content-Type": mime });
  fs.createReadStream(resolved).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const urlPath = parsedUrl.pathname;

    if (urlPath === ADMIN_PATH || urlPath.startsWith(`${ADMIN_PATH}/`)) {
      await handleSecretAdminRoute(req, res, urlPath);
    } else if (urlPath.startsWith("/api/")) {
      await handleApi(req, res, urlPath);
    } else if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(req, res, urlPath);
    } else {
      sendJson(res, req, 405, { error: "Method not allowed." });
    }
  } catch (err) {
    const status = err.status || 500;
    sendJson(res, req, status, { error: status >= 500 ? "Internal server error." : err.message });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`[Bunk-o-Meter] Server running on http://${HOST}:${PORT}`);
    console.log(`[Bunk-o-Meter] Secret Admin Portal active at ${ADMIN_PATH}`);
  });
}

module.exports = { server, db, getClientIp, normalizeIp, getAdminPath: () => ADMIN_PATH };

# Bunk-o-Meter — Smart Attendance Manager

A lightweight, student-focused attendance tracking web application built with a **Node.js** backend and a **modular vanilla frontend** (`index.html`, `style.css`, `auth-ui.js`, `app.js`). Track lecture and lab attendance, manage a personal to-do/notes list, monitor your assigned Class Rep, and sync your workspace across devices with SQLite persistence.

---

## Features

- **Authentication & Sessions**
  - Sign In & Create Account with Roll No / Student ID and password validation (`min 8 chars`)
  - **Stay signed in** option (30-day persistent session vs. 24-hour browser-session cookie)
  - Secure `HttpOnly` / `SameSite=Lax` cookies with server-side logout invalidation
  - Profile modal with account details and one-click **Log Out**
- **Attendance Dashboard**
  - Clean dot-grid light-mode UI starting fresh at `0` for both lecture and lab counts
  - Safe percentage calculations (no `NaN` or `Infinity` on `0/0`)
  - Assigned **Class Rep** name display
  - No clutter — professor name fields removed
- **Notes / To-Do List**
  - Add, toggle complete, delete, and clear completed tasks directly on the dashboard
  - Synced automatically to the user's state via `PUT /api/me/state`
- **Backup & Portability**
  - JSON state export/import support
- **Security & Hardening**
  - Strict Content Security Policy (`script-src 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and `Referrer-Policy`
  - Parameterized SQLite queries, path traversal protection, malformed JSON handling, and rate limiting
  - Standalone `auth-ui.js` helper to guarantee password toggles and auth form switching work cleanly under strict CSP

---

## Project Structure

```text
Attendance Tracker/
├── server.js                  # Node.js HTTP server, API routes, auth, SQLite storage
├── classpulse.db              # SQLite database (auto-created / git-ignored)
├── public/
│   ├── index.html             # Single-page shell (auth gate + dashboard workspace)
│   ├── style.css              # Light-mode dot-grid styling and components
│   ├── auth-ui.js             # Standalone password visibility & form-switch helper
│   └── app.js                 # Main client logic, API sync, dashboard rendering
├── qa-stress-security.cjs     # Local QA, security, and load-test suite
└── README.md
```

---

## Getting Started

### Prerequisites
- **Node.js 18+** (required for built-in `fetch` in tests)

### Run Locally
1. Clone or open the project folder in your terminal:
   ```bash
   cd "Attendance Tracker"
   ```
2. Start the server:
   ```bash
   node server.js
   ```
   *(Or use auto-reload during development: `node --watch server.js`)*
3. Open your browser to:
   ```text
   http://localhost:3000
   ```

### Stop the Server
- In the running terminal, press **`Ctrl + C`** (on Windows, confirm `Y` if prompted).
- If a port stays stuck on Windows:
  ```powershell
  netstat -ano | findstr :3000
  taskkill /PID <PID> /F
  ```

---

## API Overview

| Method | Endpoint | Auth Required | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/auth/me` | No | Returns current session user (or unauthenticated state) |
| `POST` | `/api/auth/register` | No | Creates a new student account |
| `POST` | `/api/auth/login` | No | Authenticates user and sets session cookie (`rememberMe` supported) |
| `POST` | `/api/auth/logout` | Yes | Invalidates session server-side and clears cookie |
| `GET` | `/api/me` | Yes | Fetches authenticated student's full dashboard state |
| `PATCH` | `/api/me/profile` | Yes | Updates allowed profile fields |
| `PUT` | `/api/me/state` | Yes | Persists attendance counters and notes/to-do state |

---

## Testing & Syntax Checks

Verify frontend JavaScript syntax:
```powershell
node --check public/app.js
node --check public/auth-ui.js
```

Run the local QA & security suite (always back up `classpulse.db` before load tests):
```powershell
# Fast security & functional pass (no load test)
node .\qa-stress-security.cjs --skip-load

# Full load + security run
node .\qa-stress-security.cjs --users=1000 --concurrency=100
```

---

## Notes Before Deployment

- Ensure `SESSION_SECRET` is set via environment variables in production.
- Enable `Secure` cookies over HTTPS.
- Use a sliding-window per-IP rate limit rather than a hard 1-account-per-IP cap so students sharing college Wi-Fi can register.
- Keep `*.db`, `*.db-wal`, `*.db-shm`, `.env`, and `qa-report-*.json` in `.gitignore` and `.dockerignore`.

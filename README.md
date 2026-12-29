Bunk-o-Meter — Smart Attendance ManagerA lightweight, student-focused attendance tracking web application built with a Node.js backend and a modular vanilla frontend (index.html, style.css, auth-ui.js, app.js). Track lecture and lab attendance, manage a personal to-do/notes list, monitor your assigned Class Rep, and sync your workspace across devices with SQLite persistence.FeaturesAuthentication & SessionsSign In & Create Account with Roll No / Student ID and password validation (min 8 chars)Stay signed in option (30-day persistent session vs. 24-hour browser-session cookie)Secure HttpOnly / SameSite=Lax cookies with server-side logout invalidationProfile modal with account details and one-click Log OutAttendance DashboardClean dot-grid light-mode UI starting fresh at 0 for both lecture and lab countsSafe percentage calculations (no NaN or Infinity on 0/0)Assigned Class Rep name displayNo clutter — professor name fields removedNotes / To-Do ListAdd, toggle complete, delete, and clear completed tasks directly on the dashboardSynced automatically to the user's state via PUT /api/me/stateBackup & PortabilityJSON state export/import supportSecurity & HardeningStrict Content Security Policy (script-src 'self'), X-Content-Type-Options: nosniff, X-Frame-Options: SAMEORIGIN, and Referrer-PolicyParameterized SQLite queries, path traversal protection, malformed JSON handling, and rate limitingStandalone auth-ui.js helper to guarantee password toggles and auth form switching work cleanly under strict CSPProject StructureAttendance Tracker/
├── server.js                  # Node.js HTTP server, API routes, auth, SQLite storage
├── classpulse.db              # SQLite database (auto-created / git-ignored)
├── public/
│   ├── index.html             # Single-page shell (auth gate + dashboard workspace)
│   ├── style.css              # Light-mode dot-grid styling and components
│   ├── auth-ui.js             # Standalone password visibility & form-switch helper
│   └── app.js                 # Main client logic, API sync, dashboard rendering
├── qa-stress-security.cjs     # Local QA, security, and load-test suite
└── README.md
Getting StartedPrerequisitesNode.js 18+ (required for built-in fetch in tests)Run LocallyClone or open the project folder in your terminal:cd "Attendance Tracker"
Start the server:node server.js
(Or use auto-reload during development: node --watch server.js)Open your browser to:http://localhost:3000
Stop the ServerIn the running terminal, press Ctrl + C (on Windows, confirm Y if prompted).If a port stays stuck on Windows:netstat -ano | findstr :3000
taskkill /PID <PID> /F
API OverviewMethodEndpointAuth RequiredDescriptionGET/api/auth/meNoReturns current session user (or unauthenticated state)POST/api/auth/registerNoCreates a new student accountPOST/api/auth/loginNoAuthenticates user and sets session cookie (rememberMe supported)POST/api/auth/logoutYesInvalidates session server-side and clears cookieGET/api/meYesFetches authenticated student's full dashboard statePATCH/api/me/profileYesUpdates allowed profile fieldsPUT/api/me/stateYesPersists attendance counters and notes/to-do stateTesting & Syntax ChecksVerify frontend JavaScript syntax:node --check public/app.js
node --check public/auth-ui.js
Run the local QA & security suite (always back up classpulse.db before load tests):# Fast security & functional pass (no load test)
node .\qa-stress-security.cjs --skip-load

# Full load + security run
node .\qa-stress-security.cjs --users=1000 --concurrency=100
Notes Before DeploymentEnsure SESSION_SECRET is set via environment variables in production.Enable Secure cookies over HTTPS.Use a sliding-window per-IP rate limit rather than a hard 1-account-per-IP cap so students sharing college Wi-Fi can register.Keep *.db, *.db-wal, *.db-shm, .env, and qa-report-*.json in .gitignore and .dockerignore.

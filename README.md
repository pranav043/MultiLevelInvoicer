# Multi-Tenant Access Control Reference Implementation

An executable reference implementation demonstrating authentication, scoped RBAC authorization, tenant isolation, service-to-service trust, dynamic privilege management, and auditability across eight logical business domains.

**Assignment focus:** Authorization correctness, tenant isolation, service-to-service trust, dynamic privilege changes, auditing, and documented evolution toward a hypothetical production design.

---

## Table of contents

1. [Prerequisites](#1-prerequisites)
2. [Installation](#2-installation)
3. [Configuration](#3-configuration)
4. [Database lifecycle](#4-database-lifecycle)
5. [Running the application](#5-running-the-application)
6. [Running tests](#6-running-tests)
7. [Demo users and tenants](#7-demo-users-and-tenants)
8. [Demo script](#8-demo-script)
9. [API quick reference](#9-api-quick-reference)
10. [Project structure](#10-project-structure)
11. [Common failures](#11-common-failures)
12. [Documentation navigation](#12-documentation-navigation)
13. [Assignment vs production statement](#13-assignment-vs-production-statement)

---

## 1. Prerequisites

| Requirement | Minimum | Verified with |
| --- | --- | --- |
| Node.js | 22.0.0 | 22.15.0 |
| npm | 10.0.0 | 11.3.0 |

No Docker, Redis, or external database server is required. The application uses SQLite through the `sql.js` pure-JavaScript driver.

---

## 2. Installation

```bash
# Clone the repository and install all workspaces
npm install

# Or install each workspace separately
npm install --prefix code/backend
npm install --prefix code/frontend
```

---

## 3. Configuration

Copy the backend environment template and edit as needed:

```bash
cp code/backend/.env.example code/backend/.env
```

Key variables (defaults work for local development):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5001` | Express server port |
| `DATABASE_URL` | `data/app.db` | SQLite file path relative to `code/backend` |
| `SESSION_SECRET` | `dev-secret-change-in-production` | Cookie session signing key |
| `PLATFORM_BOOTSTRAP_KEY` | `platform-dev-key` | Platform operator API key |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origin |
| `LOG_LEVEL` | `debug` | Logging verbosity |

> **Security note:** The defaults above are local-only demo values. They are not suitable for any deployed environment.

The frontend uses Vite's proxy; no separate frontend environment file is needed for development.

---

## 4. Database lifecycle

All commands run from the `code/backend` directory.

```bash
# Apply all pending migrations (safe to run multiple times)
npm run migrate -w code/backend

# Seed two demo tenants, users, roles, and assignments
npm run seed -w code/backend

# Reset the database (destructive — deletes and recreates data/app.db)
npm run reset:db -w code/backend

# Create an isolated test database (used by test helpers automatically)
npm run create:test-db -w code/backend
```

**Fresh-install sequence:**

```bash
npm install
npm run migrate -w code/backend
npm run seed -w code/backend
```

The seed is idempotent. Running it twice does not create duplicate records.

---

## 5. Running the application

**Development (hot reload):**

```bash
# Terminal 1 — backend with file watcher
npm run dev -w code/backend

# Terminal 2 — frontend with Vite HMR
npm run dev -w code/frontend
```

Backend: http://localhost:5001  
Frontend: http://localhost:5173

**Production build and start:**

```bash
npm run build -w code/frontend     # Builds static assets to code/frontend/dist/
npm run start -w code/backend      # Starts the Express server (serves built frontend if configured)
```

---

## 6. Running tests

```bash
# All backend tests
npm test -w code/backend

# Single test file
npx vitest run tests/phase8-security-regression.test.js --reporter=basic -w code/backend

# All frontend tests
npm test -w code/frontend

# Frontend build smoke test
npm run build -w code/frontend
```

The test harness creates isolated per-test SQLite databases so tests do not interfere with each other or with `data/app.db`.

Current results: **96 backend tests** and **frontend component/integration tests** all pass.

---

## 7. Demo users and tenants

All demo passwords are `Password123!` (local-only — never use in a real system).

### Tenants

| Tenant | Slug | Status |
| --- | --- | --- |
| Alpha Corp | `alpha-corp` | active |
| Beta Inc | `beta-inc` | active |

### Users

| Email | Memberships | Notes |
| --- | --- | --- |
| `alpha.admin@example.com` | Alpha Corp — Tenant Administrator | Full tenant admin rights in Alpha |
| `beta.admin@example.com` | Beta Inc — Tenant Administrator | Full tenant admin rights in Beta |
| `global.user@example.com` | Alpha Corp (Engineering) and Beta Inc (Operations) | No elevated roles; demonstrates multi-tenant membership |
| `suspended.user@example.com` | Alpha Corp — Finance (suspended) | Membership suspended; login is blocked |
| `platform.operator@example.com` | No tenant memberships | Platform API key holder for tenant administration |

### Organization hierarchies

**Alpha Corp:**
```
Alpha Root
├── Alpha Finance
└── Alpha Engineering
```

**Beta Inc:**
```
Beta Root
└── Beta Operations
```

### Seeded roles (both tenants)

All seeded roles are system roles (protected from rename/delete):

- Tenant Administrator, Auditor, Employee, Manager
- Expense Administrator, Payroll Administrator, Invoice Administrator
- Reporting Analyst, Reporting Viewer, Workflow Administrator
- Notification Operator, Viewer

---

## 8. Demo script

This script walks through the assignment's key security properties. Use any HTTP client or the frontend UI at http://localhost:5173.

### 8.1 Login and tenant selection

```bash
# Login
curl -c cookies.txt -s -X POST http://localhost:5001/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"alpha.admin@example.com","password":"Password123!"}'
# Returns csrfToken, memberships list

# Select active tenant (use CSRF token from login response)
curl -c cookies.txt -b cookies.txt -s -X POST http://localhost:5001/api/auth/active-tenant \
  -H 'Content-Type: application/json' \
  -H 'x-csrf-token: <csrfToken>' \
  -d '{"tenantId":"11111111-1111-4111-8111-111111111111"}'
```

### 8.2 Tenant isolation demo

Log in as `alpha.admin@example.com` and select Alpha Corp. Attempt to read Beta's membership list:

```bash
curl -b cookies.txt -s \
  http://localhost:5001/api/tenants/22222222-2222-4222-8222-222222222222/memberships
# Returns 403 — Alpha session cannot touch Beta resources
```

### 8.3 Dynamic role change and immediate revocation

1. Log in as `alpha.admin@example.com` and select Alpha Corp.
2. Create a new role with `expense:read`.
3. Assign it to `global.user@example.com`'s Alpha membership.
4. Verify `global.user` can now read expenses.
5. Revoke the assignment via `POST /api/tenants/:id/assignments/:assignmentId/revoke`.
6. Verify the same session for `global.user` is now denied — **no re-login required**.

### 8.4 Scoped expense approval

1. Create an expense as `global.user@example.com` in Alpha Corp (Engineering org unit).
2. Submit the expense.
3. Assign `Manager` role to `alpha.admin@example.com` scoped to `Alpha Engineering` org unit with `includeDescendants: true`.
4. Approve the expense as `alpha.admin@example.com`.
5. Confirm a workflow task was created and resolved, and a notification was sent.

### 8.5 Payroll sensitivity

1. Log in as `alpha.admin@example.com` (Tenant Administrator — no payroll permissions by default).
2. `GET /api/tenants/:id/payroll-runs` → **403** (no payroll:read assignment).
3. Assign `Payroll Administrator` role to the admin membership.
4. The same session can now access payroll — **without re-login** (authz_version propagation).
5. Log in as `global.user@example.com` and `GET /api/tenants/:id/my-payroll` — returns only own entries.

### 8.6 Report scope enforcement

1. Assign `Reporting Analyst` to `alpha.admin@example.com`.
2. `POST /api/tenants/:id/report-runs` with `{"reportKey":"expense-summary"}`.
3. The report runs domain-authorized queries; it cannot return data outside the caller's effective scope.

### 8.7 Workflow and notification

1. Submit an invoice as any user.
2. A workflow task is created in `GET /api/tenants/:id/workflow-tasks`.
3. Approve the task — the workflow service re-checks `invoice:approve` for both the task actor and the delegated domain action.
4. A notification appears in `GET /api/tenants/:id/notifications`.
5. The notification contains only a safe resource reference; opening the linked invoice still enforces normal authorization.

### 8.8 Audit trail

```bash
curl -b cookies.txt -s \
  http://localhost:5001/api/tenants/11111111-1111-4111-8111-111111111111/audit-events
# Returns login, role assignment, expense transitions, workflow actions etc.
# No passwords, hashes, or payroll amounts in the response.
```

### 8.9 Cross-tenant ID substitution (security)

Create an expense in Beta Corp. Copy its ID. Attempt to read it as Alpha's admin:

```bash
curl -b alpha_cookies.txt -s \
  http://localhost:5001/api/tenants/11111111-1111-4111-8111-111111111111/expenses/<beta-expense-id>
# Returns 404 — foreign tenant resources are indistinguishable from nonexistent
```

---

## 9. API quick reference

### Authentication

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/login` | Returns `csrfToken` and `memberships` |
| POST | `/api/auth/logout` | Revokes session |
| GET | `/api/auth/me` | Current user/session info |
| POST | `/api/auth/active-tenant` | Select active tenant; requires CSRF |

### Platform (requires `x-platform-operator-key` header)

| Method | Path |
| --- | --- |
| GET/POST | `/api/platform/tenants` |
| GET | `/api/platform/tenants/:tenantId` |
| PATCH | `/api/platform/tenants/:tenantId/status` |

### Tenant-scoped (all require active session with matching tenant)

| Method | Path |
| --- | --- |
| GET/POST | `/api/tenants/:id/memberships` |
| PATCH | `/api/tenants/:id/memberships/:mid/status` |
| PATCH | `/api/tenants/:id/memberships/:mid/org-unit` |
| GET/POST | `/api/tenants/:id/org-units` |
| PATCH | `/api/tenants/:id/org-units/:oid` |
| PATCH | `/api/tenants/:id/org-units/:oid/archive` |
| GET | `/api/tenants/:id/org-units/:oid/descendants` |
| GET | `/api/permissions` |
| GET/POST | `/api/tenants/:id/roles` |
| PATCH | `/api/tenants/:id/roles/:rid` |
| PUT | `/api/tenants/:id/roles/:rid/permissions` |
| GET/POST | `/api/tenants/:id/assignments` |
| POST | `/api/tenants/:id/assignments/:aid/revoke` |
| POST | `/api/authorization/check` |
| GET/POST | `/api/tenants/:id/expenses` |
| GET | `/api/tenants/:id/expenses/:eid` |
| POST | `/api/tenants/:id/expenses/:eid/submit\|approve\|reject` |
| GET/POST | `/api/tenants/:id/invoices` |
| GET | `/api/tenants/:id/invoices/:iid` |
| POST | `/api/tenants/:id/invoices/:iid/submit\|approve\|reject` |
| GET/POST | `/api/tenants/:id/payroll-runs` |
| GET | `/api/tenants/:id/payroll-runs/:rid` |
| POST | `/api/tenants/:id/payroll-runs/:rid/entries` |
| POST | `/api/tenants/:id/payroll-runs/:rid/finalize` |
| GET | `/api/tenants/:id/my-payroll` |
| GET | `/api/tenants/:id/report-definitions` |
| POST | `/api/tenants/:id/report-runs` |
| GET | `/api/tenants/:id/report-runs/:rid` |
| GET | `/api/tenants/:id/workflow-tasks` |
| POST | `/api/tenants/:id/workflow-tasks/:tid/approve\|reject` |
| GET | `/api/tenants/:id/notifications` |
| PATCH | `/api/tenants/:id/notifications/:nid/read` |
| GET | `/api/tenants/:id/audit-events` |

All mutations require `x-csrf-token` header. Responses include `correlationId`.

---

## 10. Project structure

```
repository-root/
  ├── code/
  │   ├── backend/
  │   │   ├── src/
  │   │   │   ├── shared/           # Correlation IDs, errors, config, logging, validation
  │   │   │   └── modules/          # One folder per logical service boundary
  │   │   │       ├── authentication/
  │   │   │       ├── user-management/
  │   │   │       ├── access-control/
  │   │   │       ├── audit/
  │   │   │       ├── service-trust/
  │   │   │       ├── outbox/
  │   │   │       ├── expense/
  │   │   │       ├── invoice/
  │   │   │       ├── payroll/
  │   │   │       ├── reporting/
  │   │   │       ├── workflow/
  │   │   │       └── notification/
  │   │   ├── migrations/           # Versioned SQL migration files (001–010)
  │   │   ├── scripts/              # migrate, seed, reset-db
  │   │   └── tests/                # Per-phase test suites
  │   └── frontend/
  │       └── src/
  │           ├── api/              # API client with CSRF and correlation ID
  │           ├── auth/             # Session context and tenant selection
  │           └── features/         # One folder per domain: users, expenses, payroll, etc.
  ├── docs/
  │   ├── tasks/                    # Phase task files and master tracker README
  │   ├── SCOPE.md
  │   ├── REQUIREMENTS.md
  │   ├── DATA_MODELS.md
  │   ├── DESIGN_AND_PLAN.md
  │   ├── ASSUMPTIONS_AND_DECISIONS.md
  │   └── PRODUCTION_DESIGN.md
  ├── raw-requirements.txt
  ├── AGENTS.md
  └── README.md
```

---

## 11. Common failures

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `Cannot find module` on startup | Dependencies not installed | Run `npm install` from repo root |
| `DATABASE_URL not set` | Missing `.env` file | Copy `code/backend/.env.example` to `code/backend/.env` |
| `SQLITE_ERROR: no such table` | Migrations not run | Run `npm run migrate -w code/backend` |
| Login returns 401 with known credentials | Seed not run or DB reset | Run `npm run seed -w code/backend` |
| CSRF 403 on mutations | Missing or stale `x-csrf-token` | Re-login; use the `csrfToken` from the active-tenant response |
| Port 5001 already in use | Another process on same port | Change `PORT` in `.env` or stop the other process |
| `node --version` shows < 22 | Wrong Node.js version | Install Node.js 22 LTS via nvm or the official installer |
| Tests fail with `ENOENT data/test-*` | Test DB creation failed | Run `npm run create:test-db -w code/backend` manually to see the error |

Docker is not required and is not documented. Do not attempt to run this project inside a container without providing your own Dockerfile — no official container image exists.

---

## 12. Documentation navigation

| Document | When to read |
| --- | --- |
| `raw-requirements.txt` | Original assignment brief |
| `docs/SCOPE.md` | What is and is not implemented |
| `docs/REQUIREMENTS.md` | Must/Design requirement IDs used in tests |
| `docs/DATA_MODELS.md` | Database tables, columns, constraints |
| `docs/DESIGN_AND_PLAN.md` | Architecture, request flows, API outline, implementation notes |
| `docs/ASSUMPTIONS_AND_DECISIONS.md` | Technology choices, tradeoffs, deviations |
| `docs/PRODUCTION_DESIGN.md` | Hypothetical enterprise architecture (not deployed) |
| `docs/tasks/README.md` | Master implementation task tracker |
| `docs/tasks/PHASE_*.md` | Per-phase task specifications |

---

## 13. Assignment vs production statement

This repository is a **local development reference implementation**, not a production system. The following choices were made deliberately to keep setup simple:

| Assignment choice | Production equivalent |
| --- | --- |
| One Express process, one SQLite file | Independently deployable services; PostgreSQL with RLS |
| In-process service call context | Workload identity, mTLS, audience-restricted short-lived tokens |
| Memory-backed rate limiter | Redis or managed distributed rate-limit store |
| Session revocation via DB lookup | Redis revocation index for low-latency invalidation |
| Synchronous in-process outbox dispatch | Transactional outbox + durable broker + idempotent consumers |
| Local email/password login | Enterprise IdP federation (OIDC/SAML), MFA, SCIM |
| Inline JSON report results | Object-storage artifacts with authorized download and expiry |
| Application append-only audit table | Tamper-evident/WORM audit pipeline + SIEM |
| Simulated notification delivery | Provider integrations with retry/backoff/preferences |
| Direct `node` execution | Containers, CI/CD, orchestration, secrets injection, HA, DR |

All compromises are documented in `docs/ASSUMPTIONS_AND_DECISIONS.md` and `docs/PRODUCTION_DESIGN.md`. The enterprise design documents describe what a real deployment would require; they do not claim those systems have been built, load-tested, or certified.

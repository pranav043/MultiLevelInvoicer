# Manual Testing Guide

Step-by-step instructions for starting the app, running every screen, and verifying the security properties that matter for this assignment.

---

## Part 1 — Starting the application

### Step 1: Install dependencies (first time only)

Open a terminal in the repository root:

```
npm install
```

### Step 2: Set up the backend environment

```
copy code\backend\.env.example code\backend\.env
```

The defaults in `.env` work as-is for local testing. Do not change anything.

### Step 3: Reset and seed the database

```
npm run reset:db -w code/backend
npm run seed -w code/backend
```

You should see:
```
Database reset complete. Applied 10 migration(s). Latest version: 10
Seed complete.
Demo credentials (all users except suspended have Password123!):
- platform.operator@example.com
- alpha.admin@example.com
- beta.admin@example.com
- global.user@example.com
- suspended.user@example.com (membership suspended in Alpha)
```

### Step 4: Start the backend

Open a **new terminal** (leave it running):

```
npm run dev -w code/backend
```

You should see something like:
```
Server running on http://localhost:5001
```

### Step 5: Start the frontend

Open another **new terminal** (leave it running):

```
npm run dev -w code/frontend
```

You should see:
```
  VITE ready in ...
  ➜  Local: http://localhost:5173/
```

### Step 6: Open the app

Go to **http://localhost:5173** in your browser.

You should see the **"Atlas Access Console"** login screen.

---

## Part 2 — Login and tenant selection

### Test 2.1 — Normal login

1. Enter `alpha.admin@example.com` / `Password123!`
2. Click **Sign In**
3. **Expected:** You land on the Home screen showing "Tenant Security Posture"
4. The top bar should show the active tenant name (Alpha Corp) and your display name (Alpha Admin)

### Test 2.2 — Wrong password (non-enumeration)

1. Log out first (top-right Logout button)
2. Enter `alpha.admin@example.com` / `wrongpassword`
3. Click **Sign In**
4. **Expected:** Error banner — 401. The message must NOT say "user not found" or reveal whether the email exists

### Test 2.3 — Unknown email (same error shape)

1. Enter `nobody@example.com` / `anything`
2. **Expected:** Same 401 error shape as wrong password — confirms non-enumeration

### Test 2.4 — Suspended user

1. Enter `suspended.user@example.com` / `Password123!`
2. **Expected:** 401 or 403 — login blocked because the membership in Alpha is suspended

### Test 2.5 — Multi-tenant user

1. Log in as `global.user@example.com` / `Password123!`
2. **Expected:** Home screen loads. The tenant selector in the top bar should let you switch between Alpha Corp and Beta Inc
3. Change the tenant selector to Beta Inc
4. **Expected:** Page refreshes for Beta context; sensitive state (payroll, reports) clears

### Test 2.6 — Unauthenticated API access

While **not logged in**, go directly to:
```
http://localhost:5001/api/tenants/11111111-1111-4111-8111-111111111111/memberships
```
**Expected:** `401` JSON response — not a 200 or HTML page

---

## Part 3 — Home screen

After logging in as `alpha.admin@example.com`:

1. You are on the **Home** view
2. **Verify:** "Tenant Security Posture" section is visible
3. **Verify:** Your email and display name appear in the top bar
4. **Verify:** Active tenant shows "Alpha Corp"
5. **Verify:** Navigation tabs are: Home | Admin | Expenses & Invoices | Workflow & Notifications | Payroll & Reporting (⚠ Sensitive) | Audit

---

## Part 4 — Admin screen

Click **Admin** in the navigation.

### Test 4.1 — Create a new member

1. Fill in:
   - Display Name: `Test Employee`
   - Email: `test.employee@example.com`
   - Password: `Password123!`
   - Org Unit: `Alpha Engineering` (pick from dropdown)
   - Status: `active`
2. Click **Create Member**
3. **Expected:** Member appears in the Members table below the form

### Test 4.2 — Suspend a member

1. In the Members table, find the newly created `Test Employee`
2. Click **Suspend** next to their row
3. **Expected:** Status changes to `suspended` in the table

### Test 4.3 — Create an org unit

1. Fill in Unit Name: `Alpha QA`
2. Leave parent empty (or pick Alpha Root)
3. Click **Create Org Unit**
4. **Expected:** `Alpha QA` appears in the org units table

### Test 4.4 — Archive an org unit

1. Find `Alpha QA` in the Org Units table
2. Click **Archive**
3. **Expected:** Status changes to `archived`

### Test 4.5 — Create a role

1. Fill in:
   - Role Name: `Expense Viewer`
   - Description: `Read-only expense access`
   - Permission Keys: `expense:read`
2. Click **Create Role**
3. **Expected:** Role appears in the Roles table

### Test 4.6 — Try creating a role with an invalid permission

1. Role Name: `Bad Role`
2. Permission Keys: `nonexistent:hack`
3. Click **Create Role**
4. **Expected:** Error banner — 400 or 422 — "unknown permission" or validation failed

### Test 4.7 — Try renaming a system role

1. In the Roles table, find `Tenant Administrator` (is_system = true)
2. There should be no edit/rename button for system roles — or if you try via API directly:
   ```
   PATCH http://localhost:5001/api/tenants/11111111.../roles/<role-id>
   Body: {"name": "hacked"}
   ```
3. **Expected:** 403 or 409 — reserved role protected

### Test 4.8 — Create an assignment

1. Select membership: `alpha.admin@...` or the new Test Employee
2. Select role: `Expense Viewer`
3. Scope type: `tenant`
4. Click **Create Assignment**
5. **Expected:** Assignment appears in the Assignments table

### Test 4.9 — Revoke an assignment

1. In the Assignments table, click **Revoke** next to the assignment you just created
2. **Expected:** Assignment disappears from the active list (revoked_at is set, history preserved)

### Test 4.10 — Verify revocation takes effect immediately (no re-login)

1. While still logged in as `alpha.admin`, check you can access `/api/tenants/.../expenses`
2. Revoke the `Tenant Administrator` assignment from your own membership (careful — you need a backup admin)
3. Reload expenses — if you have no other assignments granting `expense:read` you should get 403
4. Re-assign the role to restore access — works without logging out

---

## Part 5 — Expenses & Invoices

Click **Expenses & Invoices**.

### Test 5.1 — Create an expense

1. Amount: `25.00`
2. Currency: `USD`
3. Description: `Taxi to client meeting`
4. Click **Create Expense**
5. **Expected:** Expense appears with status `draft`

### Test 5.2 — Submit an expense

1. Find the draft expense in the list
2. Click **Submit**
3. **Expected:** Status changes to `submitted`

### Test 5.3 — Approve an expense (with correct permission)

Logged in as `alpha.admin@example.com` (Tenant Administrator, which includes `expense:approve`):

1. Find a submitted expense
2. Click **Approve**
3. **Expected:** Status changes to `approved`

### Test 5.4 — Reject an expense

1. Create another expense, submit it
2. Click **Reject**
3. **Expected:** Status changes to `rejected`

### Test 5.5 — Approve with insufficient permission

1. Log in as `global.user@example.com` (no elevated roles)
2. Select Alpha Corp
3. Navigate to Expenses & Invoices
4. Try to click **Approve** on a submitted expense
5. **Expected:** 403 error banner — "Your current role does not permit this action"
   - The Approve button may also be hidden/disabled if the permission hint `expense:approve` is false

### Test 5.6 — Cannot approve a draft expense

1. As admin, find a draft expense (not yet submitted)
2. Try clicking **Approve**
3. **Expected:** Error — state transition not valid (must be submitted first)

### Test 5.7 — Create and submit an invoice

1. Fill in Amount: `500.00`, Currency: `USD`, Vendor Name: `Acme Corp`
2. Click **Create Invoice** — appears with status `draft`
3. Click **Submit** — status becomes `submitted`
4. Click **Approve** — status becomes `approved`

---

## Part 6 — Workflow & Notifications

Click **Workflow & Notifications**.

### Test 6.1 — Workflow inbox appears after submitting an expense or invoice

1. Go back to Expenses & Invoices, create and submit an expense
2. Navigate to Workflow & Notifications
3. **Expected:** A pending workflow task appears in the Workflow Inbox

### Test 6.2 — Approve a workflow task

1. Find a pending task in the Workflow Inbox
2. Click **Approve**
3. **Expected:** Task status changes to `approved`; the linked expense/invoice is also approved

### Test 6.3 — Reject a workflow task

1. Create and submit another expense to generate a new task
2. Click **Reject** on the task
3. **Expected:** Task and linked resource move to `rejected`

### Test 6.4 — Notifications appear

1. After workflow actions, check the Notifications panel
2. **Expected:** Notifications for the workflow events appear (e.g., "expense approved")

### Test 6.5 — Mark a notification read

1. Click **Mark Read** on an unread notification
2. **Expected:** The read timestamp appears; notification is no longer "unread"

### Test 6.6 — Open linked resource from notification (safe traversal)

1. Find a notification that has a linked resource
2. Click **Open expense** (or invoice)
3. If you have access: **Expected:** "Linked resource is accessible in current scope"
4. If the resource belongs to another user and you lack scope: **Expected:** "Linked resource is no longer available in your scope" (safe 403/404, no data leaked)

### Test 6.7 — Workflow requires both task authority and domain permission

1. Log in as `global.user@example.com` (no workflow:act permission)
2. Go to Workflow & Notifications
3. The **Approve** / **Reject** buttons should be disabled or absent
4. Even if you call the API directly:
   ```
   POST /api/tenants/.../workflow-tasks/<id>/approve
   ```
   **Expected:** 403 — missing `workflow:act`

---

## Part 7 — Payroll & Reporting

Click **Payroll & Reporting**. Note the ⚠ Sensitive badge.

### Test 7.1 — Employee self-view only

1. Log in as `global.user@example.com`, select Alpha Corp
2. Go to Payroll & Reporting → **My Payroll**
3. **Expected:** Only entries where this user is the employee are shown
4. The **Payroll Administration** section may show empty or be inaccessible without `payroll:create`

### Test 7.2 — Tenant admin blocked from payroll without explicit grant

1. Log in as `alpha.admin@example.com`
2. Go to Payroll & Reporting
3. Try to Create Payroll Run (fill in Period Start, Period End, Currency USD)
4. **Expected:** 403 error — Tenant Administrator does NOT include `payroll:create` by default
5. This proves payroll is a separate, privileged capability

### Test 7.3 — Grant Payroll Administrator role and retest

1. While logged in as admin, go to Admin
2. Create an assignment: give your own membership the `Payroll Administrator` role, scope `tenant`
3. Navigate back to Payroll & Reporting (no logout needed)
4. Create a Payroll Run:
   - Period Start: `2026-06-01`
   - Period End: `2026-06-30`
   - Currency: `USD`
5. **Expected:** Run created successfully and appears in the list

### Test 7.4 — Add a payroll entry

1. Select the newly created run from the **Selected Run** dropdown
2. Fill in:
   - Membership ID: (copy a membership ID from the Admin → Members list)
   - Gross: `3000.00`
   - Deductions: `600.00`
   - Net: `2400.00`
3. Click **Add Entry**
4. **Expected:** Entry appears in the entries list

### Test 7.5 — Finalize a payroll run

1. Click **Finalize** on the draft run
2. **Expected:** Status changes to `finalized`; Add Entry is no longer possible

### Test 7.6 — Run a report

1. In the **Reports** section, select `Expense Summary` (or available report)
2. Optionally fill in date range
3. Click **Run Report**
4. **Expected:** Report run created and result appears
5. Click **Open** on a past run to inspect results

### Test 7.7 — Sensitive report blocked without reporting:run_sensitive

1. Log in as a user with only `reporting:run` (Reporting Viewer role)
2. Try to run a report marked as `sensitive`
3. **Expected:** 403 — requires `reporting:run_sensitive`

---

## Part 8 — Audit Events

Click **Audit**.

### Test 8.1 — View audit events

1. Click **Search** (no filters)
2. **Expected:** A list of audit events appears — login, expense creates, workflow actions, role changes etc.
3. Each event shows: actor, action, outcome, reason_code, correlation_id, timestamp

### Test 8.2 — Filter by action

1. Type `expense.create` in the Action filter
2. Click **Search**
3. **Expected:** Only expense creation events are shown

### Test 8.3 — Filter by outcome

1. Set Outcome to `deny`
2. Click **Search**
3. **Expected:** Only denied events appear (useful to see security denials)

### Test 8.4 — Verify no sensitive data in audit

1. Review any audit event's metadata
2. **Expected:** No passwords, credential_hash, gross_minor, net_minor values anywhere in the response
3. You can also verify directly:
   ```
   GET http://localhost:5001/api/tenants/11111111.../audit-events
   ```
   Search the raw JSON — it must not contain `password`, `credential_hash`, `gross_minor`, or `net_minor`

### Test 8.5 — Audit is append-only

There is no Delete button or edit form in the audit UI by design. The API has no DELETE or PATCH route for audit events — any attempt returns 404.

---

## Part 9 — Tenant isolation (cross-tenant attacks)

These verify that Alpha Corp data is completely invisible to Beta Corp users.

### Test 9.1 — Login as Beta, try to access Alpha data via URL

1. Log in as `beta.admin@example.com` / `Password123!`
2. Select Beta Inc
3. In the browser address bar, directly call the API or use a tool like Postman/curl:
   ```
   GET http://localhost:5001/api/tenants/11111111-1111-4111-8111-111111111111/memberships
   ```
   (The UUID above is Alpha Corp's ID)
4. **Expected:** 403 or 404 — Beta's session cannot see Alpha's memberships

### Test 9.2 — Cross-tenant expense read

1. As `beta.admin`, try to read Alpha's expenses:
   ```
   GET http://localhost:5001/api/tenants/11111111.../expenses
   ```
2. **Expected:** 403 or 404 — not Alpha's data returned

### Test 9.3 — Cross-tenant resource ID substitution

1. As `alpha.admin`, create an expense. Note its ID (e.g. `exp-abc123`)
2. Log out, log in as `beta.admin`, select Beta Inc
3. Try:
   ```
   GET http://localhost:5001/api/tenants/22222222-2222-4222-8222-222222222222/expenses/exp-abc123
   ```
4. **Expected:** 404 — foreign resource is indistinguishable from nonexistent (does not say "access denied to this expense", just "not found")

Repeat this test for invoices, payroll-runs, report-runs, audit-events, workflow-tasks, and notifications.

### Test 9.4 — Beta cannot mutate Alpha org

1. As `beta.admin`, try to POST a new org unit into Alpha:
   ```
   POST http://localhost:5001/api/tenants/11111111.../org-units
   Body: {"name":"injected"}
   ```
   Include Beta's CSRF token
2. **Expected:** 403 or 404 — rejected

---

## Part 10 — Session and CSRF security

### Test 10.1 — Session revocation on logout

1. Log in, get to Home screen
2. Open browser dev tools → Application → Cookies — note the session cookie
3. Log out via Logout button
4. Call a protected API with the old cookie (paste it manually in Postman or curl)
5. **Expected:** 401 — revoked session is rejected immediately

### Test 10.2 — CSRF protection on mutations

1. Log in, select tenant
2. Try a mutation without the CSRF token:
   ```
   POST http://localhost:5001/api/tenants/11111111.../org-units
   Header: Cookie: <your session cookie>
   NO x-csrf-token header
   Body: {"name":"test"}
   ```
3. **Expected:** 403 — CSRF token missing

### Test 10.3 — Malformed JSON returns 400

```
POST http://localhost:5001/api/auth/login
Content-Type: application/json
Body: {"email":"broken
```
**Expected:** 400 — "Invalid JSON in request body"

### Test 10.4 — Unknown route returns 404, not 500

```
GET http://localhost:5001/api/nonexistent-route-xyz
```
**Expected:** 404 JSON — not an HTML error page or 500

### Test 10.5 — Security headers on all responses

Open browser dev tools → Network → click any API response → Response Headers.
Check for:
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`

Or check via curl:
```
curl -I http://localhost:5001/api/health
```

### Test 10.6 — Wrong CORS origin does not get credentials header

```
curl -I http://localhost:5001/api/auth/login \
  -H "Origin: https://evil.example.com"
```
**Expected:** `Access-Control-Allow-Origin` is NOT `https://evil.example.com`

---

## Part 11 — Forged service headers

The app's internal services communicate through trusted in-process context, not HTTP headers. Manually adding these headers in a public request must be rejected.

### Test 11.1 — Forged x-service-name header

```
GET http://localhost:5001/api/tenants/11111111.../expenses
Header: x-service-name: expense
Header: x-delegated-membership-id: forged-id
```
(No session cookie — no authentication)

**Expected:** 401 or 403 — not 200

### Test 11.2 — Forged service headers on payroll

```
POST http://localhost:5001/api/tenants/11111111.../payroll-runs
Header: x-service-name: payroll
Header: x-service-principal: forged
Content-Type: application/json
Body: {"periodStart":"2026-01-01","periodEnd":"2026-01-31","currency":"USD"}
```
**Expected:** 401 or 403 — forged headers do not grant service authority

---

## Part 12 — Dynamic privilege changes (no re-login required)

### Test 12.1 — Grant and revoke in real time

1. Log in as `global.user@example.com`, select Alpha Corp
2. Confirm they cannot see memberships (403 on Admin page if no `membership:read`)
3. In a separate browser tab (or Postman), log in as `alpha.admin@example.com` and assign `Viewer` role to `global.user`'s Alpha membership with scope `tenant`
4. Back in global.user's tab, navigate to Admin
5. **Expected:** Memberships now visible — no logout/login needed for global.user

6. Now revoke that assignment (from alpha.admin's tab)
7. Back in global.user's tab, try to reload Admin
8. **Expected:** 403 again — same session, privilege lost immediately

---

## Part 13 — Running automated tests

Run these any time you want to confirm nothing is broken:

```
# All backend tests (96 tests)
npm test -w code/backend

# Frontend tests (5 integration tests)
npm test -w code/frontend

# Frontend production build
npm run build -w code/frontend

# Specific phase test
npx vitest run tests/phase8-security-regression.test.js --reporter=basic -w code/backend
```

All tests must pass with **0 failures**.

---

## Part 14 — Reset and repeat

To start completely fresh at any time:

```
npm run reset:db -w code/backend
npm run seed -w code/backend
```

This wipes and recreates the database. The backend server picks up the new file automatically (with `--watch`). You do not need to restart the server.

---

## Quick reference: demo credentials

| Email | Password | Access |
| --- | --- | --- |
| `alpha.admin@example.com` | `Password123!` | Alpha Corp — Tenant Administrator |
| `beta.admin@example.com` | `Password123!` | Beta Inc — Tenant Administrator |
| `global.user@example.com` | `Password123!` | Alpha Corp (Engineering) + Beta Inc (Operations) — no elevated roles |
| `suspended.user@example.com` | `Password123!` | Alpha Corp — membership suspended (blocked) |
| `platform.operator@example.com` | `Password123!` | No tenant — platform API key only |

Platform API key (for `/api/platform/tenants`): `platform-dev-key` (header: `x-platform-operator-key`)

Tenant IDs:
- Alpha Corp: `11111111-1111-4111-8111-111111111111`
- Beta Inc: `22222222-2222-4222-8222-222222222222`

> All credentials above are local demo values only. Never use them in any real environment.

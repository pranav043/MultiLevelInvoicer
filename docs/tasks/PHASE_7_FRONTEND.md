# Phase 7 — React Frontend

## Outcome

Users can demonstrate all required modules through a coherent React interface. The frontend reflects effective access for usability while treating API denial as authoritative.

## P7-T01 — React shell, API client, session, and tenant selection

**Depends on:** P2-T06

**Goal:** Build the authenticated application frame.

**Work:**

- Implement routing/layout, login/logout, current-session loading, active-tenant selection, and protected-route behavior.
- Implement one API client with credentials, CSRF, correlation ID/error extraction, cancellation, and safe JSON handling.
- Provide loading, unauthenticated, forbidden, not-found, and unexpected-error states.
- Display current tenant/user context clearly to reduce accidental tenant confusion.
- Avoid persisting secrets/session credentials in browser storage.

**Acceptance:** User can log in, switch among allowed tenants, refresh safely, and recover from expired/revoked session.

**Tests:** Client/API unit tests plus browser/component flows for login, tenant selection, errors, and logout.

## P7-T02 — User, org-unit, role, and assignment administration UI

**Depends on:** P7-T01, P3-T02

**Goal:** Make dynamic access administration demonstrable.

**Work:**

- Implement member list/create/status and org-tree create/move/archive screens.
- Implement role list/editor with permission descriptions/risk levels.
- Implement scoped assignment create/revoke with scope-shape validation and explicit descendant toggle defaulting false.
- Explain reserved-role/last-admin errors safely.
- Refresh effective state after mutations/version changes.
- Hide/disable unavailable actions for UX while handling server denial correctly.

**Acceptance:** Authorized administrators can complete Phase 1/2 workflows without direct API tools; unauthorized users cannot gain functionality through UI manipulation.

**Tests:** Component flows, validation, scope selection, server denial, stale update, tenant switch state reset.

## P7-T03 — Expense and Invoice UI

**Depends on:** P7-T01, P5-T01

**Goal:** Demonstrate owner and manager access patterns.

**Work:**

- Implement authorized lists, detail/create forms, submit, approve, and reject actions.
- Display integer-money values correctly without floating-point mutation.
- Reflect domain state and handle stale/racing transition errors.
- Avoid rendering foreign/unauthorized resource assumptions.

**Acceptance:** Employee and manager demo paths work for both domains; server remains sole authority.

**Tests:** List/detail/form/state flows, permissions as UX, forced server denial, tenant switch, money formatting/input conversion.

## P7-T04 — Workflow and Notification UI

**Depends on:** P7-T03, P5-T05

**Goal:** Demonstrate cross-module approval and safe notifications.

**Work:**

- Implement task inbox with approve/reject and current-state error handling.
- Implement notification list/read state and safe navigation to linked resources.
- Make notification delivery/status simulation clear.
- Handle a notification whose resource is no longer authorized without leaking details.

**Acceptance:** Submit-to-task-to-notification demo works; revoked access results in a safe denial.

**Tests:** Task action, retry/stale state, notification recipient behavior, safe linked denial.

## P7-T05 — Payroll and Reporting UI

**Depends on:** P7-T01, P6-T04

**Goal:** Expose sensitive Payroll and bounded Reporting flows carefully.

**Work:**

- Implement employee self-payroll view.
- Implement privileged payroll-run creation/edit/finalize screens.
- Implement report catalog, parameter form, run state, and bounded result display.
- Visually distinguish sensitive data/operations and avoid retaining values in client logs/errors.
- Reset sensitive state on tenant/user navigation and logout.

**Acceptance:** Self-service and privileged views differ correctly; reports display only API-authorized fields; sensitive state is not casually cached/logged.

**Tests:** Role-specific rendering, forced API denial, sensitive state cleanup, report failure/result shaping.

## P7-T06 — Audit UI and consistent security/error states

**Depends on:** P7-T02, P7-T04, P7-T05

**Goal:** Complete operational visibility and unify application behavior.

**Work:**

- Implement paginated/filterable audit viewer for authorized auditors.
- Display actor/service/delegation, action, target, outcome, reason, time, and correlation ID safely.
- Standardize banners/toasts/forms for validation, conflict, forbidden, expired session, and correlation-aware support errors.
- Review every screen for tenant-context clarity and safe empty states.

**Acceptance:** Auditor can investigate a representative denial/change flow; no screen exposes redacted metadata or raw technical errors.

**Tests:** Audit permission/filters/pagination, redacted metadata display, global error state consistency.

## P7-T07 — Frontend integration and accessibility smoke tests

**Depends on:** P7-T06

**Goal:** Verify the complete UI is usable and does not undermine security.

**Work:**

- Add representative end-to-end/component integration journeys for administrator, employee, manager, payroll administrator, and auditor.
- Test keyboard access, labels, focus after dialogs/errors, semantic controls, and basic contrast/tooling checks.
- Verify client state clears/switches correctly across tenant change and logout.
- Attempt route navigation and UI manipulation without permission; confirm server denial.
- Verify production client build.

**Acceptance:** Core journeys complete without direct API use; basic accessibility checks and production build pass; UI manipulation cannot widen access.

## Phase completion gate

- Every named module is demonstrable through UI.
- Tenant and sensitive context are clear.
- Client authorization remains UX-only.

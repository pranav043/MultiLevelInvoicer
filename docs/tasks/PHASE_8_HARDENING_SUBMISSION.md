# Phase 8 — Hardening and Submission

## Outcome

The repository is a reproducible, security-reviewed submission with verified requirements, diagrams, demo data, setup instructions, and an honest comparison between assignment and production architecture.

## P8-T01 — Full threat-driven security regression

**Depends on:** P6-T04, P7-T07

**Goal:** Attack the completed system across every boundary.

**Work:**

- Build a requirement-to-test traceability matrix.
- Repeat cross-tenant ID substitution for every API resource and mutation.
- Test session fixation/reuse/revocation, CSRF, CORS, body bounds, malformed JSON/input, enumeration, and rate limits.
- Test horizontal/vertical privilege escalation, role/assignment lockout, org-tree manipulation, forged service/delegation context, report/notification secondary leaks, and audit redaction.
- Inspect dependency/configuration exposure and ensure no secret/demo database/build artifact is committed.
- Record unresolved findings with severity; fix all release-blocking findings.

**Acceptance:** Every Must security requirement has passing evidence; no known cross-tenant, authentication bypass, privilege escalation, or sensitive-data leak remains.

**Verification:** Full automated check plus documented manual/adversarial cases.

## P8-T02 — Performance, index, and query review

**Depends on:** P8-T01

**Goal:** Ensure local design choices do not hide obviously unbounded behavior.

**Work:**

- Seed larger representative tenant/org/role/domain datasets.
- Inspect query plans for authentication, assignments, descendant scope, domain lists, audit search, workflow inbox, and reporting.
- Detect N+1 query/decision patterns and unbounded collection reads.
- Confirm pagination limits and tenant-leading indexes.
- Measure the reference p95 targets in `docs/REQUIREMENTS.md` on documented hardware/environment without claiming production scale.
- Document SQLite concurrency/scale limits and production alternatives.

**Acceptance:** Critical queries use intended indexes; no unbounded/N+1 authorization list path remains; measurements and limitations are recorded honestly.

## P8-T03 — Production-design alignment and diagram review

**Depends on:** P8-T02

**Goal:** Make documentation match the final code and original raw requirement.

**Work:**

- Compare final module contracts, models, flows, permissions, events, and Redis seams with all design documents.
- Update assignment architecture and ER/sequence diagrams to reflect reality.
- Review `docs/PRODUCTION_DESIGN.md` for database-per-service ownership, tenant placement, trust, PDP, eventing, reliability, security, compliance, and operations coverage.
- Clearly label implemented, simulated, future, and hypothetical elements.
- Record material deviations/tradeoffs in assumptions/decisions.

**Acceptance:** A reviewer can distinguish actual code from production proposal; no diagram contradicts the final implementation.

## P8-T04 — Fresh-install, seed, demo, and submission documentation

**Depends on:** P8-T03

**Goal:** Make evaluation predictable from a fresh checkout.

**Work:**

- Write exact prerequisites, install, migrate, seed, develop, build, start, test, and reset commands.
- Document demo users/roles/tenants and clearly mark credentials as local-only.
- Write a concise demo script covering tenant isolation, dynamic role change, scoped Expense approval, Workflow/Notification, Payroll sensitivity, Reporting, and Audit correlation.
- Add API examples and documentation navigation.
- Document common setup failures and direct-run constraints.
- Mention Docker as future/out-of-scope; do not make it required.

**Acceptance:** A clean environment can reproduce the app and demo using only documented direct commands.

## P8-T05 — Final acceptance and release-candidate verification

**Depends on:** P8-T04

**Goal:** Close the project against the agreed scope rather than intuition.

**Work:**

- Run every root check, migration/seed from empty, production client build, and complete demo.
- Walk every Definition of Done item in `docs/SCOPE.md` and every Must requirement.
- Confirm all master tasks are complete or explicitly moved to documented future scope with approval.
- Verify repository cleanliness: no secrets, local DBs, generated noise, debug bypasses, or unowned TODOs on correctness paths.
- Produce a short final verification report with commands, results, known limitations, and assignment-versus-production statement.

**Acceptance:** All agreed acceptance criteria pass; the release report provides evidence and no required work remains hidden.

## Phase completion gate

- Fresh install and demo succeed.
- Tests trace to requirements.
- Documentation and code agree.
- Production claims remain hypothetical and clearly labeled.

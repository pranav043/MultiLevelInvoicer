# Phase 6 — Payroll and Reporting

## Outcome

Payroll demonstrates sensitive self-service versus privileged access. Reporting demonstrates that aggregation and projections cannot bypass domain authorization or leak sensitive fields.

## P6-T01 — Payroll schema, repository, and lifecycle

**Depends on:** P5-T05

**Goal:** Implement bounded payroll data with strong invariants.

**Work:**

- Migrate `payroll_runs` and `payroll_entries`.
- Implement tenant-qualified repositories and run lifecycle (`draft -> finalized`).
- Validate periods, one entry per member/run, nonnegative integer money, consistent currency, and basic `gross - deductions = net` demo invariant.
- Make finalized runs/entries immutable.
- Ensure logs/audit/events exclude salary values unless an explicit safe aggregate is required.

**Acceptance:** Draft runs can be built and finalized once; invalid periods/money/duplicates and post-finalization edits fail.

**Tests:** Repository/lifecycle, validation, immutability, tenant relationships, concurrency, redaction.

## P6-T02 — Payroll APIs and sensitive authorization

**Depends on:** P6-T01

**Goal:** Separate employee self-view, privileged payroll viewing, editing, and finalization.

**Work:**

- Define/register granular Payroll permissions and role mappings.
- Implement run list/create/read, entry add/update during draft, finalization, and `/my-payroll` APIs.
- Model self-view explicitly against entry membership; ordinary own-resource grants do not expose coworker entries or whole run totals.
- Require privileged permissions for tenant-wide read/edit/finalize.
- Audit sensitive reads at the agreed granularity without recording salary values.

**Acceptance:** Employee sees only own entries; managers do not inherit payroll access merely from org scope; payroll administrators have only seeded capabilities; finalization is separately protected.

**Tests:** sensitive permission matrix, self-view, manager denial, tenant admin behavior as explicitly seeded, foreign IDs, list/result shaping, audit redaction.

## P6-T03 — Reporting definitions, runs, and authorized query contracts

**Depends on:** P6-T02

**Goal:** Implement predefined reports without direct cross-module database access.

**Work:**

- Migrate/seed `report_definitions` and implement `report_runs`.
- Define/register Reporting permissions and sensitivity classifications.
- Implement the report set in `docs/OPEN_QUESTIONS.md`.
- Query Expense, Invoice, Payroll, and IAM through public authorized reporting contracts, not repositories.
- Pass caller/delegated scope and service authority; domain modules return minimized authorized aggregates.
- Persist bounded result JSON and scope/freshness metadata; handle failure safely.

**Acceptance:** Report permission alone cannot access source data outside caller's effective domain scope; Payroll report fields require Payroll-sensitive authority.

**Tests:** normal/sensitive report matrix, own/org/tenant scope, cross-tenant inputs, service/user dual authority, failure/partial handling, result minimization.

## P6-T04 — Payroll leakage and report-scope security suite

**Depends on:** P6-T03

**Goal:** Prove sensitive data is not leaked through secondary channels.

**Work:**

- Exercise Payroll direct APIs, reports, audit search, notifications, logs, errors, and events for salary leakage.
- Substitute foreign membership/run/entry/report IDs.
- Revoke permissions between report request and execution/retrieval and apply documented semantics.
- Compare report aggregates with caller-visible source scope.
- Attack report parameters and unsupported definitions.

**Acceptance:** Sensitive values appear only in explicitly authorized Payroll responses/report fields; no secondary channel bypass exists.

## Phase completion gate

- All named backend services have working behavior.
- Payroll receives stronger access/redaction treatment.
- Reporting uses service contracts and preserves source authorization.

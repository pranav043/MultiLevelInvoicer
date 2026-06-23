# Phase 4 — Expense Vertical Slice

## Outcome

Expense Management proves the complete identity-to-audit path: authenticated tenant context, trusted resource facts, scoped RBAC, state transitions, transactional audit/outbox, filtered lists, and cross-tenant protection.

## P4-T01 — Expense schema, repository, and state machine

**Depends on:** P3-T06

**Goal:** Implement the Expense-owned data and business invariants.

**Work:**

- Migrate `expenses` with tenant-leading indexes and same-tenant ownership checks.
- Implement repository methods that always require tenant ID and support authorized collection constraints.
- Implement create/update-if-allowed, submit, approve, and reject state transitions.
- Validate positive integer minor-unit amounts, currency, bounded description, owner, and org unit.
- Use optimistic/state-aware updates so terminal actions cannot repeat or race silently.

**Acceptance:** Valid state transitions work; invalid/racing transitions fail predictably; no repository operation crosses tenant.

**Tests:** Schema/repository, money validation, state matrix, concurrent/stale transition, owner/org relationship, tenant isolation.

## P4-T02 — Expense authorization adapter and APIs

**Depends on:** P4-T01

**Goal:** Protect all Expense behavior through central authorization.

**Work:**

- Define Expense permissions and add them to catalog/seed roles.
- Implement trusted resource-fact adapter: owner membership, org unit, tenant, and status.
- Implement list/create/read/submit/approve/reject REST APIs.
- Apply own, exact org, descendant org, and tenant scope correctly.
- Push collection visibility into repository SQL.
- Keep state validation in Expense after/beside authorization; permission does not legalize an invalid transition.

**Acceptance:** Employee own access and manager subtree approval work; coworker/foreign branch/foreign tenant access fails; lists contain only authorized records.

**Tests:** Endpoint permission/scope/state matrix, pagination, malformed values, foreign ID behavior, no N+1 decision/query pattern.

## P4-T03 — Expense audit/outbox integration

**Depends on:** P4-T02

**Goal:** Make Expense changes observable and ready for Workflow/Notification.

**Work:**

- Emit versioned minimal events for created, submitted, approved, and rejected transitions.
- Commit mutation and outbox atomically.
- Write required audit events with actor/service/delegation/correlation context.
- Ensure events/audit do not contain unnecessary description or sensitive payload data.
- Define event contracts needed by Phase 5.

**Acceptance:** Every successful transition has correct audit/outbox records; failed transaction has neither; replay contract is documented/tested.

**Tests:** Event/audit shape, atomicity, correlation/causation, redaction, repeated dispatch.

## P4-T04 — Expense vertical-slice security suite

**Depends on:** P4-T03

**Goal:** Prove the architectural slice before duplicating patterns.

**Work:**

- Build end-to-end API scenarios for employee, manager, tenant admin, auditor, and unauthorized member across two tenants.
- Verify immediate role/assignment/membership changes affect Expense.
- Substitute every relevant tenant, expense, owner, and org ID.
- Verify list filtering and direct-object lookup agree.
- Verify forged service/delegation context fails.
- Verify audit/event behavior for success and denial.

**Acceptance:** Complete security matrix passes and becomes the reference pattern for other domains.

**Verification:** Full root check plus Expense E2E suite from an isolated migrated/seeded database.

## Phase completion gate

- Expense demonstrates all core access patterns and infrastructure.
- The team reviews the slice before cloning its patterns into Invoice/Payroll.

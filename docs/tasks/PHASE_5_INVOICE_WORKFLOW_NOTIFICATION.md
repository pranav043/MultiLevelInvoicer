# Phase 5 — Invoice, Workflow, and Notification

## Outcome

Invoice provides a second protected business domain. Workflow coordinates Expense/Invoice approvals without bypassing domain authorization, and Notification consumes minimal events without becoming a data-leak route.

## P5-T01 — Invoice schema, repository, state machine, and APIs

**Depends on:** P4-T04

**Goal:** Implement a complete but bounded Invoice slice using proven patterns.

**Work:**

- Migrate and implement `invoices` per `docs/DATA_MODELS.md`.
- Define/register Invoice permissions and seeded role mappings.
- Implement tenant-qualified repository and trusted authorization facts.
- Implement list/create/read/submit/approve/reject APIs with own/org/descendant/tenant scopes.
- Add transactional audit/outbox events and domain-state rules.
- Avoid copy/paste authorization logic; reuse contracts while preserving Invoice ownership.

**Acceptance:** Invoice behavior matches its documented scope; direct, list, audit, and event behavior is tenant-safe.

**Tests:** Invoice state/authorization matrix, money validation, list scope, cross-tenant IDs, atomic event/audit behavior.

## P5-T02 — Workflow schema and task APIs

**Depends on:** P5-T01

**Goal:** Implement approval workflow records without yet invoking domain actions.

**Work:**

- Migrate `workflow_instances` and `workflow_tasks`.
- Define/register Workflow permissions and service principal operations.
- Create workflow/task records from supported submitted-domain events idempotently.
- Implement authorized task inbox/list/read behavior and task state invariants.
- Treat task org/resource fields as routing hints; never as sole proof of domain authority.

**Acceptance:** One active task/workflow is created per supported submitted resource; duplicates are harmless; users see only tasks matching authorized scope.

**Tests:** Event creation/idempotency, task lifecycle, tenant/scope list isolation, unsupported resource type/version.

## P5-T03 — Delegated Expense/Invoice workflow actions

**Depends on:** P5-T02

**Goal:** Make Workflow call owning services with dual authority and current-state checks.

**Work:**

- Implement task approve/reject endpoints.
- Construct trusted Workflow service context carrying delegated user and correlation/causation.
- Call public Expense/Invoice application contracts, never their repositories.
- Require Workflow service permission and delegated user's current domain approve/reject permission.
- Let the owning domain re-load facts and validate current state.
- Complete task/workflow idempotently after successful domain action; handle partial/eventual failure explicitly.

**Acceptance:** A pending task cannot bypass a revoked domain permission or changed resource state; direct and workflow actions have equivalent domain security.

**Tests:** dual authority combinations, revoked-after-task, resource-state change, wrong domain/type/tenant, retry/idempotency, audit actor/service fields.

## P5-T04 — Notification schema, consumers, and APIs

**Depends on:** P5-T03

**Goal:** Provide safe in-app notifications from domain/workflow events.

**Work:**

- Migrate `notifications`; define Notification permissions and service principal operations.
- Consume allowlisted versioned events idempotently.
- Create minimal recipient-specific messages with safe resource references.
- Simulate pending/delivered/failed state and implement recipient list/read APIs.
- Require normal owning-domain authorization when following a linked resource.
- Never put payroll values, secrets, or unnecessary domain descriptions in notifications.

**Acceptance:** Only intended recipients see notifications; event replay does not duplicate; notification possession grants no resource access.

**Tests:** recipient/tenant isolation, duplicate/malformed event, safe content, read state, linked-resource denial after privilege revocation.

## P5-T05 — Cross-module workflow/notification security suite

**Depends on:** P5-T04

**Goal:** Prove module boundaries and distributed-style trust semantics.

**Work:**

- Run Expense and Invoice submit-to-workflow-to-notification scenarios.
- Attack with foreign task/resource/notification IDs and forged service context.
- Revoke user/service authority between steps.
- Replay and reorder relevant events.
- Simulate Notification consumer failure and confirm business action remains committed/retryable.
- Verify cross-module audit correlation/causation.

**Acceptance:** No cross-module path widens privilege or leaks tenant data; retries converge without duplicate business transitions.

## Phase completion gate

- Two business domains use consistent authorization without repository coupling.
- Workflow re-authorizes domain actions.
- Notification remains minimal and non-authoritative.

# Phase 3 — Audit, Service Trust, and Event Seams

## Outcome

Security-relevant behavior is traceable through redacted append-only audit events. Logical services carry trusted workload and delegated-user context, and local events use a transactional outbox contract that can evolve toward the production design. Redis extension points are honest and optional.

## P3-T01 — Append-only audit model and writer

**Depends on:** P2-T06

**Goal:** Record structured security events without making audit writes an afterthought.

**Work:**

- Migrate `audit_events` according to `docs/DATA_MODELS.md`.
- Implement a single append-only audit writer contract; expose no update/delete method.
- Capture tenant, actor, delegated actor, calling service, action, target, outcome, reason, authz version where relevant, correlation ID, safe source context, and UTC time.
- Integrate login/logout/failure, key authorization denials/sensitive allows, tenant/member/org, role, and assignment changes.
- Define behavior when audit writing fails, with stricter treatment for privilege mutations.

**Acceptance:** Required Phase 1/2 actions create correctly scoped events; secrets and sensitive request payloads are absent; privileged mutations cannot silently succeed without required audit.

**Tests:** Event shapes, actor variants, correlation, transaction behavior, write failure behavior, and absence of forbidden fields.

## P3-T02 — Audit search API and redaction policy

**Depends on:** P3-T01

**Goal:** Let authorized auditors inspect tenant events safely.

**Work:**

- Implement `audit:read` protected search with bounded filters and pagination.
- Enforce tenant scope; platform events require platform authority.
- Implement centralized metadata allowlist/redaction and size limits.
- Return stable fields without raw secrets, payroll values, cookies, tokens, or password data.
- Do not implement export.

**Acceptance:** Auditors see only allowed tenant events; ordinary members and foreign auditors cannot infer them; metadata remains safe.

**Tests:** Permission/tenant isolation, pagination/filter bounds, platform event separation, redaction fixtures, injection-like metadata content.

## P3-T03 — Trusted service-principal/delegation context

**Depends on:** P3-T01

**Goal:** Simulate cross-service trust without accepting forgeable public headers.

**Work:**

- Migrate/seed `service_principals` and `service_permissions` for logical modules.
- Define an internal call-context factory available only through server composition.
- Carry calling service, delegated auth context, correlation/causation IDs, and intended internal operation.
- Extend decision checks to require service authority plus delegated-user authority where applicable.
- Reject public attempts to inject service/delegation headers.
- Audit service and delegated actor separately.

**Acceptance:** Only registered active services can create accepted internal contexts; service permission never widens user authority and user authority never grants internal service access.

**Tests:** service allow/user allow, service deny/user allow, service allow/user deny, suspended service, forged public headers/context, actor audit fields.

## P3-T04 — Transactional outbox and in-process event dispatcher

**Depends on:** P3-T03

**Goal:** Give modules a production-shaped reliable event seam.

**Work:**

- Migrate `outbox_events` and define versioned event envelopes.
- Provide a transaction-aware API that writes a domain mutation and outbox event atomically.
- Implement an in-process dispatcher/worker for local assignment use.
- Register consumers through public module contracts.
- Add idempotent-consumer support/checkpoints appropriate for local execution.
- Propagate tenant, producer service, event ID/version, correlation, and causation.

**Acceptance:** Rollback loses both mutation and event; commit preserves both; repeated dispatch does not duplicate consumer effects; failure is retryable/visible.

**Tests:** atomic commit/rollback, duplicate delivery, consumer failure/retry, unknown version/type, tenant/correlation propagation.

## P3-T05 — Redis extension adapters with local implementations

**Depends on:** P3-T04

**Goal:** Demonstrate credible Redis integration points without adding a Redis runtime.

**Work:**

- Define narrow `RateLimiter`, `SessionRevocationStore`, and `AuthorizationCache` interfaces only where current code uses them.
- Keep actual MVP behavior in local/database-backed implementations.
- Add documented Redis placeholder modules or pseudocode comments describing key/version/TTL and outage behavior.
- Ensure no placeholder returns an allow, skips revocation, or claims distributed guarantees.
- Link to `docs/PRODUCTION_DESIGN.md` rather than duplicating production detail.

**Acceptance:** Application runs and security tests pass without Redis; adapters are dependency-injected; placeholder behavior cannot be accidentally selected as functional production behavior.

**Tests:** local implementations, cache miss/failure fallback, revocation correctness, limiter behavior, unsafe placeholder configuration rejection.

## P3-T06 — Audit and service-trust adversarial suite

**Depends on:** P3-T05

**Goal:** Gate domain development on trustworthy infrastructure.

**Work:**

- Attempt service impersonation through headers/bodies and direct malformed contexts.
- Exercise dual service/user authorization combinations.
- Verify audit coverage/redaction for representative auth, admin, and denial cases.
- Exercise outbox duplicates, retries, and tenant event isolation.
- Verify Redis-adapter failure does not create access.

**Acceptance:** All adversarial cases deny safely, remain observable, and reveal no secrets or cross-tenant data.

**Verification:** Full root check and dedicated trust/audit suites.

## Phase completion gate

- Audit context is consistent before business modules are added.
- Trusted internal calls cannot be forged from public traffic.
- Local events are transactional/idempotent and production-shaped.
- Redis remains optional and honest.

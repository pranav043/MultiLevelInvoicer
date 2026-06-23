# Design and Implementation Plan

## 1. Design intent

The assignment must demonstrate an enterprise-aware access-control system without disguising a locally executable modular monolith as a production microservice estate.

The design therefore has two explicit views:

- **Assignment architecture:** one React application, one Express process, and one SQLite database; logical services communicate through in-process contracts.
- **Enterprise target:** independently deployable services where justified, production relational storage with tiered tenant isolation, authenticated workloads, asynchronous events, distributed observability, and resilient authorization infrastructure.

The module contracts, ownership rules, permissions, audit context, and event shapes are the bridge between these views.

## 2. Assignment architecture

```mermaid
flowchart LR
    UI["React web application"] --> API["Express API / PEP middleware"]

    subgraph APP["One Node.js process"]
        API --> AUTH["Authentication"]
        API --> IAM["User Management"]
        API --> ACL["Access Control / PDP"]
        API --> EXP["Expense"]
        API --> PAY["Payroll"]
        API --> REP["Reporting"]
        API --> WFL["Workflow"]
        API --> NOT["Notification"]
        API --> INV["Invoice"]
        API --> AUD["Audit"]
        EXP --> WFL
        INV --> WFL
        WFL --> NOT
        REP --> EXP
        REP --> PAY
        REP --> INV
    end

    AUTH --> DB[("SQLite")]
    IAM --> DB
    ACL --> DB
    EXP --> DB
    PAY --> DB
    REP --> DB
    WFL --> DB
    NOT --> DB
    INV --> DB
    AUD --> DB
```

Arrows between modules represent calls to application-service contracts. They do not authorize direct repository access.

## 3. Proposed code boundaries

```text
repository-root/
  .gitignore
  README.md
  package.json                  # optional root workspace/orchestration scripts
  raw-requirements.txt
  AGENTS.md
  docs/
  code/
    frontend/
      package.json
      src/
        api/
        auth/
        components/
        features/
          users/
          access-control/
          expenses/
          payroll/
          reports/
          workflows/
          notifications/
          invoices/
          audit/
    backend/
      package.json
      src/
        app.js
        shared/
          auth-context/
          errors/
          validation/
          database/
          observability/
          events/
          cache/
        modules/
          authentication/
          user-management/
          access-control/
          expense/
          payroll/
          reporting/
          workflow/
          notification/
          invoice/
          audit/
```

Repository-root configuration applies to the complete GitHub submission. Executable source, package-specific configuration, tests, migrations, and local runtime files belong beneath `code/frontend` or `code/backend` as appropriate. Each backend module should contain its route/controller, application service, repository, validation schemas, permission definitions, and tests. Public module entry points export only supported contracts.

## 4. Enforcement architecture

The browser never calls a trusted PDP to bypass a domain endpoint. Every domain route is a Policy Enforcement Point (PEP): it authenticates, constructs trusted context, loads resource facts through the owning module, calls the authorization contract, and then enforces domain state.

Authorization inputs:

- user and session ID
- active tenant and membership ID
- calling service principal
- atomic permission
- trusted resource type, ID, owner membership, and org unit where applicable
- request correlation ID
- optional safe context required by a supported rule

Authorization outputs:

- `allowed` boolean
- stable reason code
- matched assignment/scope reference for internal audit only
- tenant authorization-data version
- correlation ID

Failure or missing inputs result in deny. Client responses receive safe reason codes; detailed match information is restricted to audit/debug administration.

## 5. Core request flows

### 5.1 Login and tenant selection

```mermaid
sequenceDiagram
    actor User
    participant UI as React UI
    participant Auth as Authentication
    participant DB as SQLite
    participant Audit as Audit

    User->>UI: Submit email and password
    UI->>Auth: POST /auth/login
    Auth->>DB: Load user and verify status/hash
    Auth->>DB: Create revocable session
    Auth->>Audit: Record successful login
    Auth-->>UI: Secure session + memberships
    User->>UI: Select active tenant
    UI->>Auth: POST /auth/active-tenant
    Auth->>DB: Verify active tenant and membership
    Auth-->>UI: Active tenant context
```

### 5.2 Protected domain mutation

```mermaid
sequenceDiagram
    actor User
    participant API as Domain PEP
    participant Auth as Authentication
    participant Domain as Owning Module
    participant PDP as Access Control
    participant Audit as Audit

    User->>API: Mutating request
    API->>Auth: Validate session and active tenant
    API->>Domain: Load tenant-qualified resource facts
    API->>PDP: Check permission and scope
    PDP-->>API: Allow/deny + reason code
    alt allowed and state valid
        API->>Domain: Commit mutation + audit/outbox
        Domain-->>User: Success
    else denied or invalid state
        API->>Audit: Record required denial/failure
        API-->>User: Safe error + correlation ID
    end
```

### 5.3 Delegated cross-module action

```mermaid
sequenceDiagram
    actor User
    participant Workflow
    participant PDP as Access Control
    participant Expense
    participant Events
    participant Notification

    User->>Workflow: Approve pending task
    Workflow->>PDP: Check workflow:act for user
    Workflow->>Expense: approveExpense(trusted service + delegated user context)
    Expense->>PDP: Check expense:approve for delegated user and service authority
    Expense-->>Workflow: Domain transition result
    Workflow->>Events: Record task/domain events
    Events->>Notification: Create minimal in-app notification
```

The internal service context is created by application code, not from public request headers. In production, this becomes workload identity plus a delegated token/context.

### 5.4 Role/assignment change

1. Access administrator submits a tenant-scoped mutation.
2. The server authorizes `role:manage` or `assignment:manage` and validates all references belong to the active tenant.
3. Reserved-role and last-tenant-admin safeguards are applied.
4. Role/assignment change, tenant `authz_version` increment, and audit/outbox record commit in one transaction.
5. Later decisions use the new version without requiring a new user login.

## 6. Tenant isolation

### 6.1 Assignment implementation

Shared SQLite tables use mandatory `tenant_id`. Isolation is enforced in layers:

- authenticated active-tenant context
- tenant-required repository methods
- tenant-qualified reads, updates, and deletes
- same-tenant relationship checks inside transactions
- composite indexes/unique constraints
- no direct repository access across modules
- foreign-resource responses that do not reveal existence
- adversarial tests using IDs from a second tenant
- structured logging/auditing of mismatch attempts

SQLite has no PostgreSQL-style schema or Row-Level Security. The assignment does not claim database-enforced tenant isolation.

### 6.2 Enterprise recommendation

Use a tenant control plane that maps a tenant to a storage placement:

- Shared PostgreSQL cluster/tables with Row-Level Security for standard tenants.
- Dedicated database for regulated, residency-constrained, high-volume, or contractually isolated tenants.
- Optional schema-per-tenant tier only where automation and tenant counts support it.

Table-per-tenant names such as `expenses_1302` are not recommended. They multiply migrations and tables while providing less operational isolation than a dedicated database.

Database credentials, encryption keys, backups, restore objectives, retention, residency, and tenant movement procedures must be handled by the enterprise control plane.

## 7. Enterprise microservice target

```mermaid
flowchart TB
    UI["Web clients"] --> GW["API gateway / edge authentication"]
    GW --> IAM["Identity and Tenant service"]
    GW --> ACL["Access administration service"]
    GW --> DOM["Domain services"]

    DOM --> PDP["Horizontally scaled PDP"]
    IAM --> PDP
    ACL --> AUTHDB[("Authorization store")]
    PDP --> AUTHDB
    PDP -. versioned cache .-> REDIS[("Redis")]

    DOM --> BUS["Event broker"]
    IAM --> BUS
    ACL --> BUS
    BUS --> AUDIT["Audit/SIEM pipeline"]
    BUS --> NOTIFY["Notification service"]

    WI["Workload identity + mTLS"] --- IAM
    WI --- ACL
    WI --- DOM
    WI --- PDP
```

Changes required for a real enterprise deployment:

- Independent processes and data ownership per bounded context where organizational ownership, scaling, or risk justifies separation.
- Short-lived audience-restricted workload credentials and TLS/mTLS; no shared static internal secret.
- PostgreSQL or equivalent production relational stores with connection pooling, HA, backup/restore, and tested disaster recovery.
- Transactional outbox, broker, versioned events, idempotent consumers, dead-letter handling, and replay strategy.
- Horizontally scalable PDP or local decision library using versioned policy data.
- Redis only for bounded distributed rate limits, revocation/index data, or versioned caches; durable databases remain authoritative.
- Centralized traces, metrics, structured logs, SIEM integration, alerting, policy-data freshness monitoring, and privileged-access reviews.
- OIDC/SAML federation, MFA, SCIM, secrets manager/KMS, secure SDLC, vulnerability management, and compliance processes.

## 8. Availability and consistency tradeoffs

- Authentication/session validation and sensitive authorization fail closed when authoritative status cannot be established.
- A remote production PDP creates latency and availability coupling. Mitigation options are a local policy library with distributed signed/versioned data or a highly available PDP with a short, version-keyed cache.
- Revocation must not depend only on access-token expiry. Membership/tenant/session status and authorization versions are checked from authoritative or bounded-freshness data.
- Domain state and audit/outbox records commit locally in one transaction. Cross-service effects are eventually consistent and idempotent.
- Reports operate on authorized snapshots/current scope and identify data freshness; they must not copy unrestricted data into a weaker access boundary.
- Notification delivery failure does not roll back the protected business operation.

## 9. Redis plan

No Redis server is used in the assignment. The code may expose adapters for:

- `RateLimiter`
- `SessionRevocationStore`
- `AuthorizationCache`

Local/database-backed implementations provide actual MVP behavior. A documented placeholder may show a Redis implementation boundary, but must not be on the correctness path.

Production cache keys must include tenant, membership, permission, relevant scope/resource identity, and `authz_version`, with a short TTL. Suspension/revocation needs explicit invalidation or authoritative fallback. Cache failure can reduce availability or performance but must not produce an allow that would otherwise be denied.

## 10. API outline

This outline reflects the final implemented routes as of P8-T03 alignment review. It supersedes the initial proposal and adds routes discovered during implementation.

### Platform (operator-key guarded)

```text
GET    /api/platform/tenants
POST   /api/platform/tenants
GET    /api/platform/tenants/:tenantId
PATCH  /api/platform/tenants/:tenantId/status
```

### Authentication and IAM

```text
POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/me
POST   /api/auth/active-tenant

GET    /api/tenants/:tenantId/memberships
POST   /api/tenants/:tenantId/memberships
PATCH  /api/tenants/:tenantId/memberships/:membershipId/status
PATCH  /api/tenants/:tenantId/memberships/:membershipId/org-unit

GET    /api/tenants/:tenantId/org-units
POST   /api/tenants/:tenantId/org-units
PATCH  /api/tenants/:tenantId/org-units/:orgUnitId
PATCH  /api/tenants/:tenantId/org-units/:orgUnitId/archive
GET    /api/tenants/:tenantId/org-units/:orgUnitId/descendants
```

### Access Control

```text
GET    /api/permissions
GET    /api/tenants/:tenantId/roles
POST   /api/tenants/:tenantId/roles
PATCH  /api/tenants/:tenantId/roles/:roleId
PUT    /api/tenants/:tenantId/roles/:roleId/permissions
GET    /api/tenants/:tenantId/assignments
POST   /api/tenants/:tenantId/assignments
POST   /api/tenants/:tenantId/assignments/:assignmentId/revoke
POST   /api/authorization/check
```

The assignment revoke endpoint is used instead of DELETE so a revocation timestamp can be recorded (history-preserving). The public `/authorization/check` route validates the authenticated caller's own context and returns safe output. Internal enforcement calls the module contract directly.

### Business modules

```text
GET/POST  /api/tenants/:tenantId/expenses
GET       /api/tenants/:tenantId/expenses/:expenseId
POST      /api/tenants/:tenantId/expenses/:expenseId/submit
POST      /api/tenants/:tenantId/expenses/:expenseId/approve
POST      /api/tenants/:tenantId/expenses/:expenseId/reject

GET/POST  /api/tenants/:tenantId/payroll-runs
GET       /api/tenants/:tenantId/payroll-runs/:runId
POST      /api/tenants/:tenantId/payroll-runs/:runId/entries
POST      /api/tenants/:tenantId/payroll-runs/:runId/finalize
GET       /api/tenants/:tenantId/my-payroll

GET       /api/tenants/:tenantId/report-definitions
POST      /api/tenants/:tenantId/report-runs
GET       /api/tenants/:tenantId/report-runs/:runId

GET       /api/tenants/:tenantId/workflow-tasks
POST      /api/tenants/:tenantId/workflow-tasks/:taskId/approve
POST      /api/tenants/:tenantId/workflow-tasks/:taskId/reject

GET       /api/tenants/:tenantId/notifications
PATCH     /api/tenants/:tenantId/notifications/:notificationId/read

GET/POST  /api/tenants/:tenantId/invoices
GET       /api/tenants/:tenantId/invoices/:invoiceId
POST      /api/tenants/:tenantId/invoices/:invoiceId/submit
POST      /api/tenants/:tenantId/invoices/:invoiceId/approve
POST      /api/tenants/:tenantId/invoices/:invoiceId/reject

GET       /api/tenants/:tenantId/audit-events
```

Tenant path parameters are compared with trusted active-tenant context and never establish authority. Mutations are schema-validated, return correlation IDs, and use stable error codes.

## 11. Testing focus

The highest-value tests are authorization matrix tests rather than snapshot-heavy UI tests.

### Required security suites

- valid/invalid/expired/revoked sessions
- inactive user, tenant, and membership
- active-tenant selection across multiple memberships
- tenant, own, exact-org-unit, and descendant scopes
- descendant false versus true
- missing permission and archived/revoked/expired assignment
- role mutation and immediate authorization-version effect
- cross-tenant IDs on every read and mutation route
- forged tenant/user/service headers
- service permitted but user denied, and user permitted but service denied
- last-tenant-admin/reserved-role safeguards
- collection filtering and pagination boundaries
- audit redaction and tenant scoping

### Required domain suites

- Expense and Invoice state transitions and scoped approval
- Payroll self-view versus privileged view/finalization
- Report output constrained by effective caller scope
- Workflow task action rechecking current domain permission/state
- Notification recipient isolation and safe linked-resource behavior

## 12. Implementation sequence

### Phase 1 — Foundation

- Initialize JavaScript React/Express workspace and direct run scripts.
- Select SQLite/migration, validation, authentication, and test libraries.
- Establish module conventions, database lifecycle, errors, correlation IDs, validation, and test harness.
- Create deterministic migrations and two-tenant seed strategy.

### Phase 2 — Identity and tenant boundary

- Implement users, sessions, tenants, memberships, and org units.
- Implement login/logout/active-tenant flow.
- Build tenant-qualified repository helpers and cross-tenant security tests.

### Phase 3 — Access-control core

- Seed permission/role catalog.
- Implement role management, role permissions, assignments, scopes, descendant evaluation, and authorization versions.
- Implement PEP middleware/contracts, decision reason codes, and comprehensive matrix tests.

### Phase 4 — Audit and service-call context

- Implement correlation propagation, append-only audit events, redaction, and audit search.
- Implement trusted in-process service principal/delegation context and outbox/event abstraction.
- Add forged-context and dual-authority tests.

### Phase 5 — Business vertical slices

- Implement Expense and Invoice first because they exercise ownership, hierarchy, approval, workflow, and notifications.
- Implement Workflow and Notification integration.
- Implement Payroll sensitive-access flows.
- Implement predefined Reporting through domain-owned authorized queries.

### Phase 6 — React UI

- Build authentication/tenant shell and reusable API/error/permission components.
- Add administration and domain screens module by module.
- Treat client permission checks as UX only; confirm all APIs remain independently protected.

### Phase 7 — Verification and submission

- Run automated tests and manual two-tenant attack/demo scenarios.
- Validate migrations/seeding from an empty workspace.
- Complete architecture, sequence, schema, security, scale, operations, and tradeoff documentation.
- Add direct-run setup/demo instructions and optional future Docker notes.

## 13. Review checkpoints

Before implementation grows beyond each checkpoint, verify:

1. **Foundation:** local runtime/dependencies work on the evaluator environment.
2. **Authorization core:** security matrix and cross-tenant tests pass before adding business breadth.
3. **First vertical slice:** Expense demonstrates the complete identity-to-audit flow.
4. **Cross-module flow:** Workflow cannot bypass Expense/Invoice authorization.
5. **Sensitive domain:** Payroll fields are not exposed through reports, audits, notifications, or ordinary roles.
6. **Final breadth:** all named modules work, but no low-priority feature has displaced core security verification.

## 14. Known assignment compromises to state explicitly

| Assignment choice | Enterprise implementation |
| --- | --- |
| One Express process | Separately deploy bounded contexts when justified by ownership, scale, or risk. |
| One shared SQLite database | PostgreSQL with RLS and tiered dedicated databases/storage placement. |
| In-process service call context | Workload identity, TLS/mTLS, audience-restricted tokens, and network policy. |
| Synchronous local event dispatch | Transactional outbox plus durable broker and idempotent consumers. |
| Local/database rate limit and revocation | Redis or managed distributed store with explicit failure behavior. |
| Local password login | Enterprise IdP federation, MFA, SCIM, account recovery, and risk controls. |
| Small JSON report results | Authorized analytics pipeline/object storage with retention and download controls. |
| Application append-only audit table | Tamper-evident/WORM audit pipeline, SIEM, retention, legal hold, and monitored delivery. |
| Simulated notifications | Provider integrations, retry/backoff, preferences, templates, suppression, and delivery telemetry. |
| Direct local run | Containers, CI/CD, orchestration, secret injection, HA, backups, and disaster recovery. |

These are conscious scope choices, not hidden limitations.

## 15. Final implementation alignment notes (P8-T03)

This section records the review performed under P8-T03. All deviations from the original design are explained here. Reviewers can use this alongside the code to distinguish what was implemented, what was simulated, and what remains future scope.

### 15.1 Module structure versus design

The final backend module set under `code/backend/src/modules/` matches the design plan:

| Module folder | Maps to design boundary |
| --- | --- |
| `authentication` | Authentication and session |
| `user-management` | User Management (tenants, memberships, org-units) |
| `access-control` | Access Control / PDP |
| `audit` | Audit |
| `service-trust` | Service-to-service trust context |
| `outbox` | Transactional outbox and in-process dispatcher |
| `expense` | Expense |
| `invoice` | Invoice |
| `payroll` | Payroll |
| `reporting` | Reporting |
| `workflow` | Workflow |
| `notification` | Notification |
| `health` | Liveness probe |

No module imports another module's repository directly; all cross-module calls use the `getPublicAPI()` contract.

### 15.2 Permission catalog deviations

The `DATA_MODELS.md` file listed `payroll:read_own` as a representative permission key. The final implementation does not include a separate `payroll:read_own` key. Instead, payroll self-view is handled by the `payroll:read` permission gated to an `own` scope assignment. This avoids introducing a special-cased permission when the scoped RBAC model already handles it through standard `own`-scope evaluation. The `ASSUMPTIONS_AND_DECISIONS.md` document has been updated accordingly.

The final catalog adds `payroll:create` and `payroll:update` which were implied but not explicitly listed in the DATA_MODELS representative list.

### 15.3 Assignment revocation endpoint

The design proposed `DELETE /api/tenants/:tenantId/assignments/:assignmentId`. The final implementation uses `POST .../assignments/:assignmentId/revoke` which sets `revoked_at` and preserves the history record. This is consistent with the data model note that revocation timestamps are preserved.

### 15.4 Membership API path naming

The design used `/members` in the API outline. The final implementation uses `/memberships` to match the database entity name and internal module terminology consistently. This does not affect behavior.

### 15.5 Redis seam implementation

The Redis seam is implemented as follows:

- **Rate limiter:** `MemoryRateLimiter` class in `authentication/rate-limiter.js` — in-memory, single-process. A Redis-backed adapter would swap this class behind the same interface.
- **Session revocation:** Sessions are loaded by ID on every authenticated request and checked for `revoked_at` and `expires_at` directly from the SQLite sessions table. No Redis lookup occurs; the authoritative DB is always consulted.
- **Authorization cache:** Authorization decisions evaluate live from the database on every request (assignments, roles, membership status). No Redis caching layer exists. The `authz_version` field on tenants is incremented on role/assignment changes so a future cache can detect staleness by version.

All three seams behave correctly without Redis. A production deployment would wire Redis-backed implementations behind the same interfaces without changing correctness semantics.

### 15.6 `is_tenant_admin` membership flag

A boolean `is_tenant_admin` flag was added to the `memberships` table as a bootstrap mechanism. This is documented in `ASSUMPTIONS_AND_DECISIONS.md` under the temporary bootstrap note. It allows the seed to mark initial tenant admins before RBAC assignments are fully seeded. In production, this flag would be replaced by a properly seeded role assignment checked through the normal RBAC path.

### 15.7 Diagrams versus final code

The Mermaid diagrams in sections 2, 5, and 7 of this document accurately represent the final implementation. The enterprise diagrams in `PRODUCTION_DESIGN.md` represent the hypothetical production target; they are clearly labeled as such and do not claim to describe deployed systems.

### 15.8 Elements labeled by status

| Element | Status |
| --- | --- |
| Assignment revocation (history-preserving) | **Implemented** |
| `payroll:read` own-scope self-view | **Implemented** |
| In-process service trust context | **Implemented** (simulates workload identity) |
| Synchronous in-process outbox dispatch | **Implemented** (simulates broker consumer) |
| Memory rate limiter | **Implemented** (Redis adapter seam defined) |
| Notification delivery simulation | **Implemented** (delivery_status field only; no real provider) |
| Redis integration | **Seam only** — never on the correctness path |
| OIDC/SAML/MFA | **Documentation only** |
| Report artifact object storage | **Not implemented** — results returned inline as bounded JSON |
| Payroll bank file / payment batch | **Not implemented** — scope explicitly excluded |
| Audit WORM/SIEM export | **Not implemented** — search/view only |
| Docker / container orchestration | **Out of scope** — direct npm scripts only |

# Phase 1 — Identity and Tenancy

## Outcome

The system has deterministic SQLite lifecycle management, local authentication, revocable sessions, active tenant context, tenant membership administration, and safe organizational hierarchy behavior. Two tenants prove the baseline isolation boundary before authorization roles are added.

## P1-T01 — Migration runner and database lifecycle

**Depends on:** P0-T05

**Goal:** Create deterministic development/test database management.

**Work:**

- Implement ordered, versioned migrations with a migration-history table.
- Enable SQLite foreign keys and configure safe concurrency pragmas appropriate for the local assignment.
- Provide commands to migrate, reset local demo data explicitly, and create isolated test databases.
- Centralize transactions and connection lifecycle behind shared database infrastructure.
- Make destructive reset opt-in and development/test only.

**Acceptance:** Empty database migrates to current; re-running is idempotent; failed migration rolls back where SQLite permits; tests never reuse the developer database.

**Tests:** Empty migration, repeat migration, version order, foreign-key enforcement, transaction rollback, isolated test cleanup.

## P1-T02 — Identity, tenant, membership, and org-unit schema/repositories

**Depends on:** P1-T01

**Goal:** Implement the Phase 1 subset of `docs/DATA_MODELS.md`.

**Work:**

- Add migrations for `users`, `tenants`, `memberships`, `org_units`, and `sessions`.
- Add required constraints and tenant-leading indexes.
- Implement module-owned repositories with explicit tenant arguments for tenant data.
- Ensure membership/org-unit writes validate same-tenant relationships.
- Use UUID/ULID generation, UTC timestamps, and enumerated status validation.

**Acceptance:** Repositories cannot fetch/update tenant records without tenant ID; duplicate membership and cross-tenant org placement fail; foreign keys and indexes exist.

**Tests:** Repository CRUD, uniqueness, cross-tenant relationship rejection, status constraints, tenant-qualified update/delete, and rollback.

## P1-T03 — Password authentication and server sessions

**Depends on:** P1-T02

**Goal:** Implement reproducible local authentication safely.

**Work:**

- Implement password hashing/verification using the chosen P0 dependency.
- Implement login with normalized email and non-enumerating errors.
- Create opaque, high-entropy, expiring, server-backed sessions.
- Issue secure HTTP-only SameSite cookies with environment-correct `Secure` behavior.
- Implement logout/revocation and authentication middleware.
- Add the local rate-limiter interface/implementation selected for MVP.
- Never return or log password hashes, cookie values, or raw session credentials.

**Acceptance:** Valid login establishes a session; invalid credentials behave uniformly; expired/revoked/suspended-user sessions fail; logout prevents reuse.

**Tests:** Hash behavior, normalization, valid/invalid login, enumeration resistance, cookie flags, expiry, revocation, suspension, rate limit, and redaction.

## P1-T04 — Active-tenant authentication context

**Depends on:** P1-T03

**Goal:** Bind each protected request to an active tenant membership.

**Work:**

- Implement `/api/auth/me` and active-tenant selection.
- Validate active tenant, tenant status, membership status, session, and user on every tenant-scoped request.
- Construct immutable request auth context containing safe user/session/tenant/membership references.
- Compare tenant path parameter to trusted active tenant context.
- Add CSRF protection for cookie-authenticated mutations.
- Do not allow request body or arbitrary headers to override context.

**Acceptance:** Multi-tenant users can select only active memberships; inactive/foreign selection fails; forged headers/body tenant values have no authority; CSRF-less mutations fail.

**Tests:** Multi-membership selection, inactive tenant/member, path mismatch, forged context headers, CSRF success/failure, session status recheck.

## P1-T05 — Tenant/member administration APIs

**Depends on:** P1-T04

**Goal:** Implement working platform tenant and tenant membership lifecycle APIs before general RBAC exists.

**Work:**

- Implement a narrowly defined bootstrap/platform-operator mechanism that cannot be granted through tenant roles.
- Implement create/inspect/suspend/reactivate tenant operations through platform authority.
- Implement tenant member list/create-or-invite/suspend/reactivate operations through a temporary bootstrap tenant-admin guard that Phase 2 replaces with permission checks.
- Paginate collection responses and validate inputs.
- Prevent a tenant administrator from changing foreign-tenant membership data.

**Acceptance:** Platform and tenant authorities are separated; suspension removes access on the next request; foreign IDs do not disclose data.

**Tests:** Platform-only tenant changes, tenant-local member changes, pagination, validation, suspension effect, cross-tenant substitutions.

**Temporary behavior:** Clearly mark the bootstrap tenant-admin guard for replacement in P2-T05. Do not spread it across controllers.

## P1-T06 — Organization hierarchy APIs and descendant queries

**Depends on:** P1-T05

**Goal:** Provide safe organizational structures used by scoped access.

**Work:**

- Implement list/create/rename/move/archive org-unit APIs.
- Implement membership placement changes.
- Reject self-parenting, cycles, archived/foreign parents, and cross-tenant placements.
- Implement a tested descendant-query contract using recursive CTE or chosen strategy.
- Define archive behavior for children, memberships, and future assignments; reject unsafe archives rather than silently orphaning data.

**Acceptance:** Trees can be created and moved safely; descendant results are tenant-correct; invalid cycles/relationships fail transactionally.

**Tests:** Root/child creation, deep descendants, move, cycle attempts, foreign parent/unit, archived unit, membership placement, query isolation.

## P1-T07 — Two-tenant identity isolation suite and seed baseline

**Depends on:** P1-T06

**Goal:** Establish reusable demo identities and adversarial tenant tests.

**Work:**

- Create deterministic development seeds for at least two tenants.
- Include global multi-tenant user, tenant-local users, platform operator, initial tenant administrators, active/suspended memberships, and multi-level org trees.
- Keep development credentials documented and obviously non-production.
- Build reusable test factories/helpers that always make tenant ownership explicit.
- Add an API sweep replacing tenant/member/org IDs with second-tenant IDs.

**Acceptance:** Seed is repeatable without duplicates; demo login paths are documented; every Phase 1 tenant route resists ID substitution and does not leak foreign existence.

**Tests:** Full Phase 1 suite plus seed repeatability and cross-tenant API matrix.

## Phase completion gate

- A user can log in, select an active tenant, and manage allowed identity/hierarchy operations.
- Suspension and revocation take effect promptly.
- Two-tenant adversarial tests pass before role-based authorization is introduced.

# Phase 2 — Access Control Core

## Outcome

Tenant administrators can manage roles and scoped assignments, and every protected module can request deterministic authorization decisions. Tenant, exact-org-unit, descendant, and own-resource semantics are comprehensively tested. Phase 1 temporary administration guards are removed.

## P2-T01 — Permission catalog and seeded roles

**Depends on:** P1-T07

**Goal:** Establish application-owned atomic permissions and representative roles.

**Work:**

- Migrate `permissions`, `roles`, and `role_permissions`.
- Define permission keys per logical service in module-owned definitions; aggregate them through Access Control registration.
- Seed the role catalog listed in `docs/ASSUMPTIONS_AND_DECISIONS.md` for each demo tenant with deliberate permissions.
- Classify permission risk and document role contents.
- Make permission registration/seed repeatable and reject conflicting key ownership.

**Acceptance:** All planned APIs map to an explicit permission; tenants cannot invent unknown permission keys; seed roles are deterministic.

**Tests:** Catalog uniqueness/ownership, repeat seeding, risk metadata, tenant role isolation, expected role-permission matrix.

## P2-T02 — Role and role-permission administration

**Depends on:** P2-T01

**Goal:** Implement tenant role lifecycle and composition.

**Work:**

- Implement paginated role and permission reads.
- Implement custom role create/update/archive and transactional permission replacement.
- Protect reserved role invariants and reject foreign/unknown permission references.
- Increment `tenants.authz_version` in the same transaction as an effective role change.
- Return safe concurrency/version information for updates.

**Acceptance:** Role changes are tenant-local, atomic, versioned, and cannot corrupt reserved roles.

**Tests:** CRUD, duplicate names, reserved protection, unknown permission, foreign role, atomic rollback, version increment/no-op behavior, concurrent/stale update behavior if implemented.

## P2-T03 — Scoped role assignments and safeguards

**Depends on:** P2-T02

**Goal:** Grant roles to memberships with valid tenant/org/own scopes.

**Work:**

- Migrate and implement `role_assignments`.
- Implement list/create/revoke APIs with tenant, org-unit, and own scope validation.
- Default `include_descendants` to false and permit it only for org-unit scope.
- Support assignment validity windows if retained at low cost.
- Reject duplicate active assignments and all cross-tenant references.
- Protect against removal of the last effective tenant administrator.
- Increment `authz_version` transactionally for effective changes.

**Acceptance:** Assignment lifecycle is correct and auditable-ready; invalid scope shapes and privilege lockout attempts fail.

**Tests:** Every scope, descendant flag rules, duplicate/revoked/regrant, future/expired window, foreign references, last-admin protection, versioning.

## P2-T04 — Authorization decision contract and evaluator

**Depends on:** P2-T03

**Goal:** Implement the central deterministic PDP contract.

**Work:**

- Define JSDoc-documented decision input/output types.
- Validate active user/session/tenant/membership and optional service context.
- Resolve matching active role assignments and permission membership.
- Evaluate tenant, own, exact org-unit, and optional descendant scopes using trusted resource facts.
- Return allow/deny, stable reason code, authz version, correlation ID, and internal matched-grant explanation.
- Separate safe public decision output from privileged internal explanation.
- Default deny on missing/invalid input and avoid logging sensitive resource fields.

**Acceptance:** Same inputs and authorization version produce deterministic decisions; unknown permission/context fails closed; scope semantics match `docs/DATA_MODELS.md`.

**Tests:** Unit matrix for all statuses, assignment states, permission misses, each scope, hierarchy boundary, missing facts, malformed context, and deterministic reason codes.

## P2-T05 — PEP middleware and collection-scope constraints

**Depends on:** P2-T04

**Goal:** Make authorization reusable for routes and lists without N+1 decisions.

**Work:**

- Implement route PEP helpers that accept permission and a trusted resource-loader/adapter.
- Implement collection visibility output: tenant-wide, allowed org-unit IDs/subtrees, and own membership.
- Ensure repositories consume scope constraints in SQL rather than filtering browser-side or after unbounded reads.
- Replace Phase 1 temporary tenant-admin guards with actual permissions.
- Add protected authorization-check endpoint only if its safe behavior is useful; it may check only the caller's context.
- Map denials to safe 401/403/404 behavior consistently.

**Acceptance:** Phase 1 admin APIs use the PDP; no controller duplicates role/scope logic; collection contract supports bounded queries.

**Tests:** Middleware allow/deny, resource not found/foreign, safe errors, admin permission replacement, collection constraint generation, bounded-query behavior.

## P2-T06 — Authorization matrix and immediate-revocation suite

**Depends on:** P2-T05

**Goal:** Treat authorization correctness as a release gate.

**Work:**

- Build table-driven integration tests across seeded roles, permissions, statuses, and scopes.
- Verify role-permission edits, assignment revocation, membership suspension, and tenant suspension affect the next decision without login.
- Test forged tenant/user/membership/resource facts through public APIs.
- Test exact-unit versus descendant behavior and foreign branches.
- Test collection visibility does not return unauthorized rows.
- Add regression coverage for last-admin and reserved-role protections.

**Acceptance:** Expected allow/deny matrix is documented in tests; every negative path has a stable outcome; no stale token permission claims exist.

**Verification:** Full root check plus dedicated authorization integration suite.

## Phase completion gate

- Scoped RBAC is the sole tenant authorization mechanism.
- Dynamic changes affect subsequent decisions.
- All Phase 1 protected endpoints use PEP helpers.
- Cross-tenant and forged-context matrix passes.

# Agent Working Context

## Mission

Implement the multi-tenant access-control assignment described in this repository. The executable application is a JavaScript React + Express modular monolith backed by SQLite. Its most important qualities are authorization correctness, tenant isolation, service-to-service trust, dynamic privilege changes, auditing, and clear evolution toward the hypothetical production design.

## Required reading before implementation

Read these files in order before taking a task:

1. `raw-requirements.txt`
2. `docs/SCOPE.md`
3. `docs/REQUIREMENTS.md`
4. `docs/ASSUMPTIONS_AND_DECISIONS.md`
5. `docs/DATA_MODELS.md`
6. `docs/DESIGN_AND_PLAN.md`
7. `docs/tasks/README.md`
8. The phase file containing the selected task

Read `docs/PRODUCTION_DESIGN.md` when a task affects service boundaries, data ownership, tenant placement, distributed authorization, events, Redis seams, security/compliance, or production documentation.

## Fixed decisions

- Use JavaScript, not TypeScript.
- Use React for the client and Node.js/Express REST APIs for the server.
- Keep executable code under `code/frontend` and `code/backend`. Keep repository-wide files such as `.gitignore`, the root README, documentation, and workspace scripts at repository root.
- Use SQLite and direct local execution; Docker and Redis are not runtime requirements.
- Implement one process as a modular monolith. Keep logical services separately structured and prohibit cross-module repository access.
- All named domains must have a working, intentionally thin vertical slice: User Management, Expense, Payroll, Reporting, Workflow, Notification, and Invoice.
- Use scoped RBAC with tenant, org-unit, optional descendant, and own-resource scopes.
- Do not add arbitrary policy code, explicit deny rules, role inheritance, nested groups, or matrix organizations.
- Every tenant-owned record carries `tenant_id`. Every tenant repository operation requires trusted tenant context.
- UI permission checks improve UX only; protected APIs enforce every decision server-side.
- Redis may appear only behind an adapter/placeholder. Security behavior must be correct without it.
- Prefer secure, HTTP-only cookie-based server sessions with CSRF protection for mutations.
- Store money as integer minor units plus currency and timestamps in UTC.

## Task execution protocol

1. Select only a task whose dependencies are complete in `docs/tasks/README.md`.
2. Restate the selected task ID and inspect existing work before editing.
3. Stay inside the task's stated scope. Do not implement future tasks opportunistically unless a tiny prerequisite is unavoidable.
4. Preserve module ownership. Backend modules under `code/backend/src/modules` call public application-service contracts; they never import another module's repository.
5. Add or update tests required by the task. Negative authorization and cross-tenant cases are mandatory where relevant.
6. Run the task's verification commands and relevant existing regression tests.
7. Update the task status and completion notes in `docs/tasks/README.md` only after acceptance criteria pass.
8. Record material design deviations in `docs/ASSUMPTIONS_AND_DECISIONS.md` and adjust affected documentation.
9. Hand off using the template below.

## Security invariants

- Never trust tenant, user, membership, service identity, ownership, org unit, or permission claims from an arbitrary request body/header.
- Establish user/session/tenant context through authentication middleware.
- Load authorization resource facts from the owning server-side module.
- Deny when identity, tenant, membership, assignment, resource, or required context is missing/inactive/invalid.
- A service principal cannot widen the delegated user's privilege; delegated calls check both authorities.
- Foreign-tenant resources should appear nonexistent to unauthorized callers.
- Role/assignment changes, domain transitions, and their audit/outbox records are transactional where applicable.
- Do not log passwords, cookies, raw credentials, payroll values, or unnecessarily sensitive request bodies.

## Definition of a completed task

A task is complete only when its implementation, required tests, documentation updates, lint/static checks, and listed acceptance criteria pass. A scaffold with TODOs is incomplete unless the task explicitly requests an extension seam or placeholder.

## Handoff template

```text
Task: <ID and title>
Status: complete | partial | blocked
Changed: <files/modules>
Verified: <commands and results>
Decisions: <material choices or “none”>
Remaining: <follow-up work or “none”>
Risks: <known concerns or “none”>
Next eligible tasks: <IDs>
```

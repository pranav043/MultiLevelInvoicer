# Requirements

## 1. Requirement conventions

- **Must** indicates executable assignment scope.
- **Design** indicates a production requirement covered in documentation and by an extension seam where useful.
- Authorization is server-side. UI visibility is convenience, never enforcement.

## 2. Functional requirements

### 2.1 Authentication

| ID | Requirement | Level |
| --- | --- | --- |
| AUTH-01 | Authenticate a local user by normalized email and password. | Must |
| AUTH-02 | Store only a strong salted password hash and never log secrets. | Must |
| AUTH-03 | Issue a short-lived credential referencing a server-backed session rather than embedding mutable roles. | Must |
| AUTH-04 | Validate signature, issuer, audience, expiry, subject, session, and user status on protected requests. | Must |
| AUTH-05 | Permit selection only of a tenant with an active membership. | Must |
| AUTH-06 | Support logout, session revocation, and administrative suspension. | Must |
| AUTH-07 | Return non-enumerating login errors and expose a rate-limiter abstraction. | Must |
| AUTH-08 | Describe OIDC/SAML, MFA, SCIM, password reset, and secret rotation. | Design |

### 2.2 Tenant, user, and organization management

| ID | Requirement | Level |
| --- | --- | --- |
| IAM-01 | Create, inspect, suspend, and reactivate tenants through platform authority. | Must |
| IAM-02 | Create/invite, list, suspend, and reactivate tenant memberships. | Must |
| IAM-03 | Allow one global user to hold isolated memberships in multiple tenants. | Must |
| IAM-04 | Create, rename, move, and archive organizational units. | Must |
| IAM-05 | Reject hierarchy cycles and every cross-tenant relationship. | Must |
| IAM-06 | Attach a membership to one primary organizational unit. | Must |
| IAM-07 | Ensure tenant or membership suspension promptly removes effective access. | Must |

### 2.3 Roles, permissions, and assignments

| ID | Requirement | Level |
| --- | --- | --- |
| ACL-01 | Maintain an application-defined catalog of atomic `resource:action` permissions. | Must |
| ACL-02 | Create, edit, archive, and inspect tenant roles. | Must |
| ACL-03 | Add and remove catalog permissions from a role transactionally. | Must |
| ACL-04 | Assign a role to a membership within tenant, org-unit, or own-resource scope. | Must |
| ACL-05 | Let org-unit assignments explicitly include or exclude descendants; default is excluded. | Must |
| ACL-06 | Reject unknown permissions, malformed scopes, duplicate grants, and cross-tenant references. | Must |
| ACL-07 | Protect seeded system roles and the last effective tenant administrator from unsafe mutation. | Must |
| ACL-08 | Apply authorization-data changes without a new login by incrementing a tenant authorization version. | Must |
| ACL-09 | Document time-limited access, explicit deny, role inheritance, and delegated administration as extensions. | Design |

### 2.4 Authorization decisions

| ID | Requirement | Level |
| --- | --- | --- |
| DEC-01 | Evaluate subject, tenant, permission, resource, scope, session, and entity status for every protected operation. | Must |
| DEC-02 | Deny when required identity, tenant, resource, or policy input is absent or invalid. | Must |
| DEC-03 | Load decisive resource attributes from trusted server-side data, never request assertions. | Must |
| DEC-04 | Return a stable decision/rejection reason code and correlation ID. | Must |
| DEC-05 | Filter collections in the repository/query layer using authorized scope. | Must |
| DEC-06 | Avoid one remote-style authorization query for each row in a list. | Must |
| DEC-07 | Make foreign-tenant resources indistinguishable from nonexistent resources to unauthorized callers. | Must |
| DEC-08 | Provide a restricted administrator decision-explanation/simulation capability. | Design |

### 2.5 Service-to-service security

| ID | Requirement | Level |
| --- | --- | --- |
| SVC-01 | Give each logical service a distinct service principal and internal-operation permissions. | Must |
| SVC-02 | Authenticate simulated internal calls through trusted in-process call context, not arbitrary HTTP headers. | Must |
| SVC-03 | Preserve the original membership/session when one module acts for a user. | Must |
| SVC-04 | Require both service authority and user authority for delegated operations. | Must |
| SVC-05 | Record executing service and initiating/delegated actor separately in audit events. | Must |
| SVC-06 | Describe mTLS/workload identity, audience-restricted short-lived tokens, retries, and network failure handling. | Design |

### 2.6 Domain-service requirements

| ID | Requirement | Level |
| --- | --- | --- |
| EXP-01 | Create, read, list, submit, approve, and reject expenses according to scope and state. | Must |
| PAY-01 | Create/read payroll runs and entries, support self-view, and finalize runs through privileged permission. | Must |
| REP-01 | Run predefined reports whose inputs/results remain constrained to caller-authorized data. | Must |
| WFL-01 | Create and act on approval tasks while rechecking the underlying domain action. | Must |
| NOT-01 | Create/list simulated in-app notifications using minimal, non-authoritative event data. | Must |
| INV-01 | Create, read, list, submit, approve, and reject invoices according to scope and state. | Must |

### 2.7 Audit and operations

| ID | Requirement | Level |
| --- | --- | --- |
| AUD-01 | Record login attempts, authorization denials, sensitive allows, administration changes, and domain transitions. | Must |
| AUD-02 | Capture actor, delegated actor, tenant, action, target, outcome, reason, timestamp, source, and correlation ID. | Must |
| AUD-03 | Make audit records append-only through application APIs and tenant-scoped for viewers. | Must |
| AUD-04 | Redact passwords, credentials, secrets, and unnecessary payroll or personal data. | Must |
| AUD-05 | Search audit events with pagination and bounded filters; no export is required. | Must |
| AUD-06 | Describe tamper-evident storage, retention, legal hold, and SIEM export. | Design |

## 3. Non-functional requirements

### 3.1 Security

- All protected endpoints fail closed.
- All tenant-owned database records carry `tenant_id`; all repository entry points require tenant context.
- Relationships between tenant-owned records are validated as same-tenant inside the mutation transaction.
- IDs are UUID/ULID values. Unguessability is defense in depth and never authorization.
- Requests are schema-validated, queries parameterized, body sizes bounded, and errors sanitized.
- Browser authentication uses secure HTTP-only SameSite cookies where practical, with CSRF protection for mutations and an explicit CORS origin.
- Password hashing uses Argon2id or bcrypt with an appropriate cost.
- Platform and tenant administration are separate authorities.
- Sensitive domain operations and access-control mutations are audited.

### 3.2 Performance

For normal seeded data on typical developer hardware:

- Local single-resource authorization checks should normally complete under 50 ms at p95.
- Ordinary local API reads should normally complete under 300 ms at p95, excluding browser/network rendering.
- Collections are paginated and page sizes bounded.
- Tenant, subject, status, scope, resource, and timestamp lookup paths are indexed.
- Collection routes avoid unbounded reads and N+1 authorization queries.

These are reference targets, not production SLOs.

### 3.3 Reliability and consistency

- Privilege updates and domain state transitions use transactions.
- Session, membership, tenant, and assignment revocation favors security over stale availability.
- Repeated requests cannot create invalid duplicate assignments or repeat terminal workflow transitions.
- Audit/outbox data commits with its initiating local mutation when applicable.
- Production event consumers are idempotent and use a transactional outbox.

### 3.4 Observability

- Each request receives a propagated correlation ID.
- Structured logs include module, route/operation, outcome, latency, safe tenant/actor references, and reason code.
- Proposed metrics include request rate/latency/errors, allow/deny counts, login failure rate, stale authorization versions, cache results, and audit failures.
- Liveness and readiness have separate semantics in the enterprise design.

### 3.5 Maintainability and portability

- JavaScript modules use a consistent lint/format standard and JSDoc for important contracts.
- Each logical service owns its routes, application logic, repository, permission definitions, and tests.
- Modules communicate through service contracts, not by importing another module's repository.
- SQLite-specific behavior is isolated so production migration to PostgreSQL is feasible.
- Schema migrations and seed data are deterministic and version controlled.

### 3.6 Compliance design

- Data minimization, least privilege, retention configuration, access review, audit integrity, incident investigation, and subject-data obligations are addressed in design.
- The codebase does not claim SOC 2, ISO 27001, GDPR, HIPAA, or PCI certification; those require organizational controls beyond application code.

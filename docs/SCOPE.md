# Project Scope

## 1. Objective

Build an executable reference implementation of access control across the logical services of a multi-tenant SaaS platform. The implementation must prove that authentication, tenant isolation, scoped authorization, service identity, dynamic privilege management, and auditing work consistently across several different business domains.

The assignment will run as one Node.js process and one SQLite database to keep setup and debugging practical. Code will be divided into service-shaped modules with explicit contracts so the modules could be deployed separately later.

## 2. What we will emphasize

The raw assignment is principally an **access-control and distributed-systems design exercise**, not an exercise in building full accounting, payroll, or messaging products. Work will therefore be prioritized as follows:

1. **Authorization correctness and explainability** — permission evaluation, scope rules, default deny, reason codes, and adversarial tests.
2. **Tenant isolation** — tenant-bound identity, tenant-qualified data access, relationship validation, and cross-tenant attack tests.
3. **Authentication and cross-service trust** — human sessions, service principals, delegated-user context, and prevention of header-based impersonation.
4. **Dynamic administration** — roles, permissions, scoped assignments, suspension, and revocation taking effect without a new login.
5. **Auditability and security operations** — immutable application-level audit events, correlation IDs, redaction, metrics/logging design, and debugging paths.
6. **Microservice evolution and scale design** — clear code boundaries now, plus a credible enterprise design for independent services, production databases, workload identity, caching, events, and failure modes.
7. **Business-domain breadth** — a working but intentionally small vertical slice of each named service, sufficient to prove different access patterns.
8. **UI polish and deep domain logic** — useful and coherent, but lower priority than security behavior and tests.

## 3. Technology scope

### Assignment implementation

- React with JavaScript for the web UI
- Node.js with JavaScript and Express for the REST API
- SQLite for local persistence
- Direct local execution with package scripts
- REST between browser and server
- In-process calls through module contracts between logical services
- Mermaid diagrams in Markdown
- Automated tests for security and domain flows

### Documented, not operated in the assignment

- Independently deployed microservices
- PostgreSQL and stronger tenant storage isolation
- Redis-backed distributed rate limits, revocation, and versioned authorization caches
- Message broker and transactional outbox consumers
- OIDC/SAML, SCIM, MFA, and enterprise secrets/workload identity
- Docker and container orchestration

## 4. Executable modules

Every service named in the raw brief will have working code. Business depth is deliberately bounded.

### 4.1 Authentication and session module

Implements local email/password login, logout, server-backed revocable sessions, active-tenant selection, current-user/session lookup, password hashing, and rate-limit hooks. External identity providers and MFA are extension points.

### 4.2 User Management module

Implements tenants, memberships, status changes, organizational units, hierarchy moves, and membership placement. Invitation email delivery is excluded; an administrator creates/invites a membership directly for the demo.

### 4.3 Access Control module

Implements the permission catalog, tenant roles, role-to-permission mappings, scoped role assignments, authorization decisions, reason codes, and authorization-data versioning. Supported scopes are tenant, organizational unit (optionally descendants), and own resource.

### 4.4 Expense Management module

Implements create, list, view, submit, approve, and reject. It demonstrates owner access, manager subtree access, tenant-wide access, workflow state restrictions, and amount-bearing resources.

### 4.5 Payroll module

Implements payroll-run creation, employee payroll entries, run viewing, and run finalization. It demonstrates highly sensitive permissions, employee self-view, payroll-administrator tenant access, and separation between viewing and finalizing payroll.

It does not calculate taxes, deductions, statutory compliance, bank files, payslip PDFs, or actual payments.

### 4.6 Reporting module

Implements a small catalog of predefined reports, report-run requests, status/results metadata, and tenant-filtered summary results. It demonstrates that reports respect the caller's resource scope and cannot become a route around domain authorization.

It does not provide an arbitrary SQL/query builder, scheduled reporting, data warehouse, or large file export.

### 4.7 Workflow module

Implements workflow instances and approval tasks for supported business objects. A submitted expense or invoice can create a task; an authorized assignee can approve or reject it. It demonstrates delegated domain actions and preservation of the initiating actor.

It does not provide a tenant-authored workflow language, visual designer, timers, escalation rules, or complex parallel steps.

### 4.8 Notification module

Implements creation and listing of in-app notification records plus a simulated delivery state. It consumes only minimum event data and does not decide whether the underlying resource is accessible.

It does not send real email, SMS, or push messages and does not integrate third-party providers.

### 4.9 Invoice Management module

Implements create, list, view, submit, approve, and reject. It demonstrates creator/owner access, organizational approval, tenant finance access, amount/state constraints, and workflow integration.

It does not implement tax calculation, payment collection, reconciliation, accounting-ledger integration, or PDF generation.

### 4.10 Audit module

Implements append-only application writes and tenant-scoped searching of authentication, authorization, administration, and domain events. Audit export is future scope.

## 5. Shared UI scope

- Login and tenant selection
- Current tenant/user/roles summary
- Membership and organization-unit administration
- Role editor, permission selection, and scoped assignments
- Expense screens
- Payroll run and employee-entry screens
- Report catalog and run/result screens
- Workflow task inbox
- In-app notification list
- Invoice screens
- Tenant audit-event viewer
- Consistent forbidden, unauthenticated, loading, and error states

The UI may be visually modest. Server-side enforcement and security-state clarity are mandatory.

## 6. In scope across all modules

- Validated REST requests and consistent error envelopes
- Pagination for collection APIs
- Tenant-qualified repositories
- Transactions for privilege changes and domain state transitions
- Correlation IDs
- Audit-event generation
- Seed data for at least two tenants
- Positive and negative authorization tests
- Cross-tenant identifier-substitution tests
- Documentation of enterprise alternatives and tradeoffs

## 7. Out of scope for executable code

- Arbitrary tenant-authored policy expressions or executable policy code
- Explicit deny policies, role inheritance, nested groups, and matrix organizations
- Real OIDC/SAML/SCIM/MFA integrations
- Real notification delivery or file exports
- Full financial, payroll, tax, payment, or accounting behavior
- Production Redis, message broker, SIEM, KMS/HSM, or service mesh
- Docker, Kubernetes, multi-region deployment, and production cloud resources
- Formal compliance certification
- Production load targets using SQLite

These omissions must be described as assignment boundaries, not recommended enterprise architecture.

## 8. Definition of done

1. The application installs, migrates, seeds, and starts through documented local commands.
2. All modules in section 4 expose working API behavior and corresponding usable UI surfaces.
3. Seed data contains at least two tenants, organizational hierarchies, representative roles, users, assignments, and domain records.
4. A user with multiple memberships can select only an active tenant membership.
5. Role/assignment changes, suspension, and revocation affect subsequent decisions without requiring another login.
6. Own, organizational-subtree, and tenant-wide scopes work for representative resources.
7. Every domain denies cross-tenant identifier substitution without disclosing whether the foreign resource exists.
8. A service identity cannot widen the delegated user's permissions.
9. Sensitive payroll access is separated into self-view, privileged view, and finalize capabilities.
10. Reports filter through authorized domain access rather than returning all tenant data indiscriminately.
11. Workflow actions verify both task authority and the underlying domain action.
12. Notifications reveal no protected resource content beyond what their design permits.
13. Security-relevant activity produces redacted, tenant-correct audit events with correlation IDs.
14. Automated tests cover the authorization matrix, inactive actors/tenants, token/session errors, hierarchy boundaries, domain state, and cross-tenant attacks.
15. The design documentation explains how the assignment architecture evolves into an enterprise deployment.

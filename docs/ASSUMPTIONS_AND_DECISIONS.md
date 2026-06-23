# Assumptions and Confirmed Decisions

## 1. Confirmed implementation decisions

| Topic                | Decision                                                                                                  | Reason / consequence                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Deployment           | One modular Node.js application for the assignment                                                        | Keeps the project executable in limited time; module seams model future services.                         |
| Domain breadth       | Working thin slices for every named business service                                                      | Demonstrates cross-domain authorization without implementing complete business products.                  |
| Product depth        | Design-first proof of concept with a clean, limited UI                                                    | Security correctness and reasoning receive more effort than visual polish.                                |
| Frontend             | React with JavaScript                                                                                     | TypeScript was declined due to time constraints.                                                          |
| Backend              | Node.js, Express, REST, JavaScript                                                                        | Familiar, lightweight, and easy to run locally.                                                           |
| Repository layout    | Executable code in `code/frontend` and `code/backend`; documentation and repository configuration at root | The entire root folder is the GitHub submission while implementation remains easy to identify.            |
| Database             | SQLite for the assignment                                                                                 | Direct local startup; explicitly not the enterprise-scale database.                                       |
| Execution            | Direct Node/npm scripts                                                                                   | Docker is documented as out of scope.                                                                     |
| Authentication       | Local email/password and server-backed revocable sessions                                                 | Reproducible demo; production federation is documented.                                                   |
| Identity             | One global user may have memberships in multiple tenants                                                  | Tenant role and status remain membership-specific.                                                        |
| MFA                  | Documentation only                                                                                        | Important enterprise requirement, excluded from executable scope.                                         |
| Authorization        | Scoped RBAC                                                                                               | Tenant, org-unit, descendant, and own-resource access cover the selected use cases.                       |
| Conditional policies | No tenant-authored arbitrary policy DSL in MVP                                                            | Avoids unsafe or underspecified policy execution.                                                         |
| Deny rules           | Additive grants only; no explicit deny rules                                                              | Avoids unclear conflict precedence. Absence of a matching grant denies.                                   |
| Organization         | One primary org unit per membership                                                                       | Matrix organizations are future scope.                                                                    |
| Descendant scope     | Explicit opt-in, default false                                                                            | Reduces surprising privilege expansion.                                                                   |
| Time-bounded grants  | Data model can accommodate them; UI/behavior deferred                                                     | Leaves an extension path without spending MVP effort.                                                     |
| Roles                | Seed a comprehensive representative role catalog                                                          | Includes platform, tenant, domain, manager, employee, and audit roles.                                    |
| Tenant storage       | Shared SQLite tables with required `tenant_id` in assignment                                              | Simplest reliable demo; enterprise isolation alternatives are explicit.                                   |
| Audit retention      | Retain local/demo records; production retention configurable                                              | No artificial purge behavior needed for the demo.                                                         |
| Audit export         | Future scope only                                                                                         | Search/view works; export does not.                                                                       |
| Redis                | Documentation and code seam only                                                                          | No Redis runtime. A no-op/database-backed adapter or commented stub may demonstrate intended integration. |
| Diagrams             | Mermaid in Markdown                                                                                       | Reviewable in source and sufficient for submission.                                                       |

## 1.1 Runtime and dependency decisions

### Environment

| Decision     | Value                      | Reason                                            |
| ------------ | -------------------------- | ------------------------------------------------- |
| Node minimum | 22.0.0 (verified: 22.15.0) | LTS/stable; ES2024 features; native crypto/fetch. |
| npm minimum  | 10.0.0 (verified: 11.3.0)  | Workspaces support; deterministic lock files.     |

### Core dependencies

| Category                | Selection                            | Reason / alternatives considered                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **React build**         | Vite                                 | Fast HMR, no eject, simple config, modern ESM. Create React App abandoned; Webpack too complex for this scope.                                                                                                                                                                                                                       |
| **SQLite driver**       | sql.js (pure JavaScript)             | No native compilation required (portable to Windows/Mac/Linux without build tools). File persistence via Node.js fs. Considered: better-sqlite3 (requires native build on Windows with Visual Studio); sqlite3 npm (similar build complexity). Production alternative: native driver with prebuilt binaries or build infrastructure. |
| **Database migrations** | Handled via Node scripts + SQL files | Native code approach avoids complexity; aligns with postgres portability. Flyway-style versioning.                                                                                                                                                                                                                                   |
| **Schema validation**   | Zod                                  | Runtime validation, clear errors, works without TypeScript. Alternatives: Yup (heavier), Joi (overkill for this scope).                                                                                                                                                                                                              |
| **Password hashing**    | bcryptjs                             | JavaScript-only, no native deps. Cost factor 12. Production alternative: Argon2id where available.                                                                                                                                                                                                                                   |
| **Sessions/cookies**    | express-session + cookie             | Standard Express middleware. Cookie library for manual cookie signing; express-session for server-backed store (default: memory for MVP, SQLite adapter for persistence).                                                                                                                                                            |
| **HTTP utility**        | Express.js (already chosen)          | Established, lightweight REST routing and middleware.                                                                                                                                                                                                                                                                                |
| **Test runner**         | Vitest                               | Fast, ESM-first, works with Vite frontend, simple API. Alternative: Jest (slower, requires more config).                                                                                                                                                                                                                             |
| **API testing**         | Supertest                            | Standard HTTP assertions for Express. No in-memory browser (assignment does not require it).                                                                                                                                                                                                                                         |
| **Linter**              | ESLint with flat config              | Modern config system, community plugins.                                                                                                                                                                                                                                                                                             |
| **Formatter**           | Prettier                             | Opinionated, widely supported, enforces consistency. Paired with ESLint.                                                                                                                                                                                                                                                             |
| **UUID generation**     | crypto.randomUUID() (Node.js native) | Built-in, no extra dependency.                                                                                                                                                                                                                                                                                                       |
| **Structured logging**  | Console + structured JSON format     | Custom formatter in shared layer. JSON lines enable log aggregation patterns; no external logger needed for MVP.                                                                                                                                                                                                                     |

### Rejected alternatives

| Category                     | Rejected                    | Reason                                                                                   |
| ---------------------------- | --------------------------- | ---------------------------------------------------------------------------------------- |
| **Frameworks**               | NextJS, Remix, NestJS, tRPC | Over-engineer assignment scope. Explicit routing/modules preferred.                      |
| **TypeScript**               | Declined                    | Adds build step, install burden, IDE dependency. Assignment fits well within JavaScript. |
| **Docker/Docker Compose**    | Out of scope                | Direct npm scripts sufficient for local development.                                     |
| **Redis**                    | Not required at runtime     | Code seams defined; local/SQLite adapter used in MVP.                                    |
| **External auth**            | OIDC/SAML                   | Local email/password demonstrated; federation documented as future.                      |
| **Prisma/Sequelize/TypeORM** | ORM overhead                | Direct SQL/better-sqlite3 keeps patterns explicit and portable.                          |
| **Jest**                     | Vitest preferred            | Faster, simpler config, better ESM support.                                              |

## 2. Architecture assumptions

1. A request operates in exactly one active tenant.
2. The server derives user, membership, session, service, and active tenant context from trusted authentication state. Client body fields and arbitrary headers cannot establish identity or authority.
3. Permissions are defined by application modules. Tenants may compose permissions into roles but cannot invent permissions that no module understands.
4. Authorization grants are attached to memberships rather than global users.
5. Resource attributes used in authorization—owner, org unit, amount, state—come from the owning module's repository.
6. The access-control module answers permission/scope questions; the domain module still enforces business invariants and valid state transitions.
7. Platform operators and service principals are distinct from tenant memberships.
8. Internal in-process calls carry an unforgeable application-created call context. This simulates workload authentication without pretending a JavaScript function call is a real network security boundary.
9. No module may import another domain module's repository directly. It uses a documented application-service contract or emits an event through the internal abstraction.
10. SQLite foreign keys are enabled. Same-tenant composite invariants are additionally checked transactionally because ORM/tooling support may vary.

11. Seeded tenant roles are representative and tenant-local; the access-control catalog is application-owned and repeatable, with reserved-role safeguards for tenant administrator bootstrap coverage.

12. `payroll:read_own` does not exist as a separate permission key. The `own` scope on a `payroll:read` assignment covers employee self-view. This avoids a special-cased permission when scoped RBAC already handles it through standard `own`-scope evaluation.

13. Assignment revocation uses `POST .../assignments/:id/revoke` (sets `revoked_at`) rather than `DELETE`. History preservation is consistent with the data model's revocation timestamp field.

## 3. Data assumptions

1. UUIDs or ULIDs are stored as strings for primary/public identifiers.
2. Timestamps are stored and evaluated in UTC and localized only in the UI.
3. Money uses integer minor units plus an ISO currency code; binary floating point is prohibited.
4. Local-login email is globally unique after normalization. Enterprise federation would identify users by provider issuer plus provider subject.
5. Each tenant-owned table contains a non-null `tenant_id`, including child/domain records where denormalization strengthens safe queries.
6. Archival/status fields are preferred where history matters; destructive deletion is not a normal MVP administration operation.
7. Audit metadata uses schema-controlled JSON with redaction and size limits.
8. Reports are predefined application reports, not arbitrary SQL.
9. Notification bodies contain minimal display information and never become the authority for access to the linked resource.

## 4. Assignment versus enterprise position

The project must be candid about compromises:

- **Assignment:** modular monolith, shared SQLite database, synchronous in-process module calls, local authentication, simulated notification delivery, and no distributed cache.
- **Enterprise:** independently deployable services where scaling/ownership justify them, PostgreSQL, workload identity and TLS, asynchronous events with transactional outbox, distributed observability, secrets management, HA/DR, and tiered tenant storage isolation.

The assignment code should create credible extraction seams, but it must not claim to have demonstrated network partitions, distributed transactions, independent deployments, or production-scale isolation.

## 5. Tenant-storage decision

The executable assignment uses shared tables with `tenant_id`. Dynamic table names such as `expenses_1302` are rejected because they cause migration fan-out, catalog growth, difficult ORM/query handling, poor cross-tenant operations, and less isolation than separate databases.

For a real enterprise system, the proposed default is tiered:

- Shared PostgreSQL tables with strict tenant context and Row-Level Security for most tenants.
- Dedicated database per tenant for large, regulated, residency-constrained, or contractually isolated tenants.
- Schema-per-tenant only if tenant count, migration automation, pooling, and operational tooling make it worthwhile.

The storage locator belongs in a control-plane tenant registry so application contracts do not depend on the physical placement model.

## 6. Seeded role catalog

Roles are tenant-local unless marked platform-level. Suggested seeds are:

- Platform Operator
- Tenant Administrator
- User Administrator
- Access Administrator
- Employee
- Manager
- Expense Administrator
- Payroll Administrator
- Payroll Employee Self-Service
- Report Viewer
- Workflow Administrator
- Notification Operator
- Invoice Administrator
- Auditor

Seeded roles demonstrate defaults; custom tenant roles remain supported. Reserved-role safeguards and permission contents will be explicit in seed data and tests.

## 7. Redis extension seam

Redis is not installed or required. Code may define small interfaces such as session-revocation lookup, rate limiter, and authorization-cache adapter, with local/database-backed implementations. A clearly marked placeholder can show where Redis would be wired.

Placeholder code must never silently claim caching or revocation guarantees it does not provide. Security-critical behavior must work correctly without Redis.

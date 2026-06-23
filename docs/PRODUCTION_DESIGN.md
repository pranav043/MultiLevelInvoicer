# Hypothetical Production Design

## 1. Purpose and status

This document describes how the access-control platform could be built for the scale and enterprise expectations in `raw-requirements.txt`: thousands of tenants, millions of users, high throughput, multiple independently operated services, strict tenant isolation, dynamic access management, and compliance-grade auditability.

It is intentionally theoretical. It is not the architecture implemented by the assignment code and does not claim that these systems have been deployed or load-tested.

## 2. Production assumptions

1. Business capabilities are independently deployable services with separate ownership, release cadence, and scaling.
2. Each service owns its database or database cluster. Services never query another service's tables directly.
3. A database per service is different from a database per tenant. Each service chooses tenant placement independently through a shared tenant control plane.
4. Most tenants use shared PostgreSQL tables protected by tenant context and Row-Level Security. Selected tenants receive dedicated databases for regulatory, residency, scale, or contractual reasons.
5. Human authentication is delegated to an enterprise identity provider using OIDC/SAML, MFA, and risk controls.
6. Workloads authenticate using short-lived workload identities and mTLS or equivalent platform identity.
7. Authorization uses scoped RBAC plus constrained attribute-based policies. Arbitrary tenant code is not executed.
8. A highly available Policy Decision Point (PDP) or a locally embedded decision engine evaluates versioned authorization data.
9. Cross-service state changes are asynchronous where possible and use transactional outbox, a durable event broker, idempotent consumers, and versioned schemas.
10. Security audit events are delivered to tamper-evident long-term storage and a SIEM.
11. Redis is an acceleration/coordination layer, never the durable source of roles, policy, or business data.
12. Multi-region operation, recovery targets, and data residency are defined by service tier and customer contract rather than assumed to be identical for all tenants.

## 3. System context

```mermaid
flowchart LR
    USERS["Employees, managers, tenant administrators"]
    OPS["Platform operators and security teams"]
    IDP["Enterprise identity providers"]
    PLATFORM["Multi-tenant SaaS platform"]
    SIEM["Customer/platform SIEM"]
    PROVIDERS["Email, SMS and payment providers"]

    USERS --> PLATFORM
    OPS --> PLATFORM
    PLATFORM <--> IDP
    PLATFORM --> SIEM
    PLATFORM --> PROVIDERS
```

## 4. Production service architecture

```mermaid
flowchart TB
    CLIENTS["Web, mobile and API clients"] --> EDGE["CDN / WAF / API gateway"]
    EDGE --> BFF["Web BFF / public API"]
    EDGE --> IDENTITY["Identity and Session Service"]

    BFF --> TENANT["Tenant and User Management Service"]
    BFF --> ACCESS["Access Administration Service"]
    BFF --> EXPENSE["Expense Service"]
    BFF --> PAYROLL["Payroll Service"]
    BFF --> REPORTING["Reporting Service"]
    BFF --> WORKFLOW["Workflow Service"]
    BFF --> NOTIFICATION["Notification Service"]
    BFF --> INVOICE["Invoice Service"]

    IDENTITY --> IDDB[("Identity DB")]
    TENANT --> TENANTDB[("Tenant/User DB")]
    ACCESS --> AUTHZDB[("Authorization DB")]
    EXPENSE --> EXPDB[("Expense DB")]
    PAYROLL --> PAYDB[("Payroll DB")]
    REPORTING --> REPDB[("Reporting DB / read models")]
    WORKFLOW --> WFLDB[("Workflow DB")]
    NOTIFICATION --> NOTDB[("Notification DB")]
    INVOICE --> INVDB[("Invoice DB")]

    BFF --> PDP["Authorization PDP cluster"]
    TENANT --> PDP
    EXPENSE --> PDP
    PAYROLL --> PDP
    REPORTING --> PDP
    WORKFLOW --> PDP
    NOTIFICATION --> PDP
    INVOICE --> PDP
    PDP --> AUTHZDB
    PDP -. "versioned cache" .-> REDIS[("Redis cluster")]

    IDENTITY --> BUS["Event broker"]
    TENANT --> BUS
    ACCESS --> BUS
    EXPENSE --> BUS
    PAYROLL --> BUS
    WORKFLOW --> BUS
    INVOICE --> BUS
    BUS --> REPORTING
    BUS --> NOTIFICATION
    BUS --> AUDIT["Audit ingestion service"]
    AUDIT --> WORM[("Tamper-evident audit store")]
    AUDIT --> SIEM["SIEM / security analytics"]

    CONTROL["Tenant placement control plane"] --> TENANTDB
    CONTROL --> AUTHZDB
    CONTROL --> EXPDB
    CONTROL --> PAYDB
    CONTROL --> REPDB
    CONTROL --> WFLDB
    CONTROL --> NOTDB
    CONTROL --> INVDB

    OBS["Metrics, logs and tracing platform"] -. telemetry .-> IDENTITY
    OBS -. telemetry .-> PDP
    OBS -. telemetry .-> EXPENSE
    OBS -. telemetry .-> PAYROLL
```

Only representative telemetry arrows are shown; every component emits metrics, logs, and traces.

## 5. Service responsibilities and databases

| Service | Responsibility | Owned durable data |
| --- | --- | --- |
| Identity and Session | Federation, MFA integration, token/session lifecycle, risk signals, credential revocation | Identity links, sessions, authentication events, device/risk references |
| Tenant and User Management | Tenants, memberships, organization hierarchy, lifecycle/status | Tenants, memberships, org units, provisioning state, tenant storage placement metadata |
| Access Administration | Permission catalog, roles, assignments, policy documents, policy versions | Roles, permissions, assignments, constrained policies, access-change outbox |
| Authorization PDP | Low-latency decisions and explanations | Usually no unique business source of truth; versioned projections/cache and decision telemetry |
| Expense | Expense lifecycle and expense-owned authorization attributes | Expenses, attachments metadata, local audit/outbox |
| Payroll | Payroll lifecycle and highly restricted employee pay data | Payroll runs, entries, calculation/payment references, local audit/outbox |
| Reporting | Authorized projections and report execution | Read models, report definitions/runs, generated-object references |
| Workflow | Approval definitions, instances, tasks, timers/escalations | Workflow definitions/versions, instances, tasks, local audit/outbox |
| Notification | Preferences, templates, delivery orchestration and receipts | Notifications, preferences, templates, provider attempts |
| Invoice | Invoice lifecycle and accounting/payment references | Invoices, lines, attachments metadata, local audit/outbox |
| Audit ingestion | Immutable security/business event intake and export | Append-only/tamper-evident event records and export checkpoints |
| Tenant placement control plane | Maps each tenant/service pair to its storage deployment | Placement, residency, encryption-key reference, migration state |

The Reporting service receives purpose-built events or calls authorized domain APIs. It is not allowed to query Expense, Invoice, or Payroll databases directly.

## 6. Database-per-service and tenant placement

### 6.1 Meaning of database per service

`Expense Service -> Expense DB` means Expense is the only owner and writer of its database. It does not necessarily mean one physical database server, and it does not mean one database for every tenant.

Benefits:

- Independent schema evolution and deployment
- Clear ownership and reduced accidental coupling
- Service-specific scaling, backup, encryption, retention, and availability controls
- Smaller breach/failure domains when credentials and infrastructure are separated
- No distributed joins hidden inside application code

Costs:

- No cross-service foreign keys or ACID transactions
- Eventual consistency and more complex workflows
- Duplicate projections and identifiers
- Harder debugging and data reconciliation
- More database fleets, migrations, credentials, backups, and operational cost

### 6.2 Placement model within each service

```mermaid
flowchart LR
    REQUEST["Request with authenticated tenant"] --> ROUTER["Service tenant-storage router"]
    ROUTER --> REGISTRY["Cached placement registry"]
    REGISTRY --> SHARED["Shared PostgreSQL cluster + RLS"]
    REGISTRY --> REGION["Regional shared cluster + RLS"]
    REGISTRY --> DEDICATED["Dedicated tenant database"]
```

Example registry record:

```text
tenant_id
service_name
placement_type        shared | regional_shared | dedicated
region
cluster/database alias
schema version
encryption key reference
migration state
```

The application never constructs dynamic table names such as `expenses_1302`. It resolves a trusted storage target, then uses stable schema/table names inside that target.

### 6.3 Recommended tenant tiers

| Tier | Storage pattern | Intended use |
| --- | --- | --- |
| Standard | Shared PostgreSQL tables with `tenant_id` and RLS | Large number of ordinary tenants; efficient fleet operations |
| Regional | Shared tables in a tenant-selected region | Data-residency requirements without dedicated infrastructure |
| Dedicated | Separate database/cluster per tenant for selected services | Regulated, very large, high-risk, or contractually isolated tenants |

A tenant may be dedicated only in Payroll while sharing infrastructure for Notification. Placement is service-specific.

### 6.4 Tenant movement

Moving a tenant between placements requires an orchestrated state machine:

1. Provision target and apply current schema.
2. Backfill tenant data with integrity checks.
3. Stream changes using CDC/outbox or briefly quiesce tenant writes.
4. Validate counts, checksums, authorization behavior, and residency rules.
5. Atomically switch the placement version used by callers.
6. Monitor, retain rollback capability, and retire source according to retention policy.

## 7. Identity, tokens, and trust boundaries

### 7.1 Human identity

- The enterprise IdP authenticates users with MFA/risk controls.
- The Identity service maps `(issuer, provider_subject)` to a global platform user.
- The Tenant service resolves active membership and tenant status.
- Access tokens are short-lived and audience restricted. They contain stable identity/session references and selected immutable context, not a long-lived full role list.
- Refresh/session credentials are rotated and revocable.

### 7.2 Workload identity

- Every service receives a distinct cryptographic workload identity from the orchestration/cloud identity system.
- Services use mTLS or signed short-lived tokens with issuer, audience, expiry, workload subject, and replay protections.
- Static shared internal API keys are prohibited.
- Network policy limits which workloads can connect; authorization still validates the workload at the application layer.

### 7.3 Delegation

A downstream service receives two independent identities:

- `calling_service`: which workload made the call
- `delegated_subject`: which user/membership initiated the operation, when applicable

The receiver checks both. A trusted service cannot automatically perform every action for a user, and a privileged user cannot call an internal-only operation through an unauthorized service.

## 8. Authentication and authorization flows

### 8.1 Interactive sign-in and API request

```mermaid
sequenceDiagram
    actor User
    participant Client
    participant IdP
    participant Identity
    participant Tenant
    participant Domain
    participant PDP
    participant Audit

    User->>Client: Sign in
    Client->>IdP: OIDC authorization + MFA
    IdP-->>Identity: Authorization code / asserted identity
    Identity->>Identity: Validate issuer, state, nonce and claims
    Identity->>Tenant: Resolve memberships
    Identity-->>Client: Short-lived platform session/token
    Client->>Domain: Request with active tenant
    Domain->>Identity: Validate token/session or local verification data
    Domain->>Tenant: Validate active membership/status if not locally projected
    Domain->>PDP: Subject + tenant + service + action + trusted resource facts
    PDP-->>Domain: Allow/deny + policy version + reason
    Domain->>Audit: Decision and operation event
    Domain-->>Client: Authorized result or safe denial
```

### 8.2 Authorization-data change propagation

```mermaid
sequenceDiagram
    actor Admin
    participant Access as Access Administration
    participant AuthDB as Authorization DB
    participant Bus as Event Broker
    participant PDP as PDP Cluster
    participant Cache as Redis

    Admin->>Access: Change role or assignment
    Access->>AuthDB: Commit mutation + increment tenant policy version + outbox
    Access-->>Admin: Success with new version
    Access->>Bus: Publish versioned authorization change
    Bus->>PDP: Deliver invalidation/projection event
    PDP->>Cache: Invalidate/version-bump tenant entries
    Note over PDP,Cache: Old-version keys can no longer satisfy new decisions
```

Sensitive changes such as tenant/membership suspension may additionally update a fast revocation index. Correctness does not depend on receiving an unordered best-effort cache invalidation.

### 8.3 Service-to-service delegated operation

```mermaid
sequenceDiagram
    participant Workflow
    participant Expense
    participant PDP
    participant ExpenseDB
    participant Outbox

    Workflow->>Expense: Approve expense with workload credential and delegated subject
    Expense->>Expense: Authenticate workload and validate audience
    Expense->>ExpenseDB: Load resource by tenant and ID
    Expense->>PDP: Check service permission and delegated user's expense:approve scope
    PDP-->>Expense: Allow/deny
    alt allowed and state is submitted
        Expense->>ExpenseDB: Commit approved state + outbox atomically
        Expense-->>Workflow: Success
    else denied or invalid state
        Expense-->>Workflow: Safe failure
    end
```

## 9. Production authorization architecture

### 9.1 Model

- Application-defined atomic permissions
- Tenant-defined roles composed from those permissions
- Assignments scoped to tenant, organizational subtree, own resource, or a constrained supported scope
- Constrained policies for attributes such as approval amount, region, resource classification, or workflow state
- Explicit policy version and deterministic precedence
- Default deny

If explicit deny is later supported, precedence should be specified formally—for example mandatory platform deny, then tenant deny, then allow—along with protections preventing tenant policies from overriding platform invariants.

### 9.2 PDP placement alternatives

| Model | Advantages | Risks |
| --- | --- | --- |
| Central remote PDP | Consistent logic, centralized audit/explanation, easy policy updates | Network hop, latency and availability dependency |
| Sidecar/local PDP | Low latency and reduced central dependency | Policy distribution/version consistency and operational footprint |
| Embedded library | Fastest and simplest request path | Language coupling, rollout coordination, harder centralized governance |

A practical system may use a standardized local/sidecar evaluator with signed, versioned policy bundles and a central administration/distribution plane. Highly sensitive or explanation-heavy decisions can call a central PDP.

### 9.3 Decision caching

Cache keys include at least:

```text
tenant_id
membership_id
calling_service
permission
resource/scope fingerprint
authorization version
relevant context fingerprint
```

TTL is short and entries are bounded. Dynamic facts such as resource state may make full-decision caching unsafe; caching role/assignment inputs or compiled policy bundles is often safer.

## 10. Cross-service data model rules

There is no global relational ER diagram with foreign keys spanning services. Production ER diagrams stop at service boundaries.

Cross-service references are opaque IDs plus tenant ID, validated through API/event contracts:

```text
Expense.owner_membership_id -> opaque reference to Tenant service membership
Workflow.resource_id        -> opaque reference resolved by owning domain service
Notification.resource_id    -> navigation reference, never authorization proof
Report projection IDs       -> source service ID + event version
```

Rules:

- No service joins directly to another service's database.
- Every event carries event ID, schema version, occurred time, tenant ID, producer, correlation/causation IDs, and minimal payload.
- Consumers are idempotent and tolerate duplicates, delay, reordering where declared, and schema evolution.
- Deletion/suspension events create tombstones or projection updates; consumers do not infer absence from missed events.

## 11. Production ER diagrams by service

The following models are representative rather than exhaustive.

### 11.1 Identity and Tenant services

These may be separate databases even though shown together for conceptual relationships.

```mermaid
erDiagram
    USERS ||--o{ FEDERATED_IDENTITIES : links
    USERS ||--o{ SESSIONS : opens
    USERS ||--o{ MEMBERSHIPS : has_reference
    TENANTS ||--o{ MEMBERSHIPS : contains
    TENANTS ||--o{ ORG_UNITS : contains
    ORG_UNITS ||--o{ ORG_UNITS : parent_of
    ORG_UNITS o|--o{ MEMBERSHIPS : places
    TENANTS ||--o{ SERVICE_PLACEMENTS : routes

    USERS {
      uuid id PK
      string status
      timestamp created_at
    }
    FEDERATED_IDENTITIES {
      uuid id PK
      uuid user_id
      string issuer
      string provider_subject
    }
    SESSIONS {
      uuid id PK
      uuid user_id
      timestamp expires_at
      timestamp revoked_at
    }
    TENANTS {
      uuid id PK
      string status
      bigint authz_version
    }
    MEMBERSHIPS {
      uuid id PK
      uuid tenant_id
      uuid user_id_ref
      uuid org_unit_id
      string status
    }
    ORG_UNITS {
      uuid id PK
      uuid tenant_id
      uuid parent_id
      string name
    }
    SERVICE_PLACEMENTS {
      uuid tenant_id
      string service_name
      string placement_type
      string region
      string storage_alias
      int schema_version
    }
```

`user_id_ref` in the Tenant database is an external reference, not a cross-database foreign key.

### 11.2 Access Administration service

```mermaid
erDiagram
    ROLES ||--o{ ROLE_PERMISSIONS : contains
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : maps
    ROLES ||--o{ ROLE_ASSIGNMENTS : granted_as
    POLICIES ||--o{ POLICY_VERSIONS : versioned_as
    TENANT_POLICY_STATE ||--o{ ROLES : versions

    TENANT_POLICY_STATE {
      uuid tenant_id PK
      bigint version
      timestamp updated_at
    }
    PERMISSIONS {
      uuid id PK
      string key UK
      string owning_service
      string risk_level
    }
    ROLES {
      uuid id PK
      uuid tenant_id
      string name
      string status
    }
    ROLE_PERMISSIONS {
      uuid role_id
      uuid permission_id
    }
    ROLE_ASSIGNMENTS {
      uuid id PK
      uuid tenant_id
      uuid membership_id_ref
      uuid role_id
      string scope_type
      uuid scope_resource_id
      timestamp valid_until
      timestamp revoked_at
    }
    POLICIES {
      uuid id PK
      uuid tenant_id
      string name
      string status
    }
    POLICY_VERSIONS {
      uuid id PK
      uuid policy_id
      int version
      json condition_document
      string effect
    }
```

### 11.3 Expense service

```mermaid
erDiagram
    EXPENSES ||--o{ EXPENSE_LINES : contains
    EXPENSES ||--o{ EXPENSE_ATTACHMENTS : has
    EXPENSES ||--o{ EXPENSE_HISTORY : changes
    EXPENSES ||--o{ OUTBOX_EVENTS : emits

    EXPENSES {
      uuid id PK
      uuid tenant_id
      uuid owner_membership_id_ref
      uuid org_unit_id_ref
      bigint total_minor
      string currency
      string status
      bigint version
    }
    EXPENSE_LINES {
      uuid id PK
      uuid tenant_id
      uuid expense_id
      string category
      bigint amount_minor
    }
    EXPENSE_ATTACHMENTS {
      uuid id PK
      uuid tenant_id
      uuid expense_id
      string object_key
      string malware_scan_status
    }
    EXPENSE_HISTORY {
      uuid id PK
      uuid tenant_id
      uuid expense_id
      string event_type
      uuid actor_ref
      timestamp occurred_at
    }
    OUTBOX_EVENTS {
      uuid id PK
      uuid tenant_id
      string event_type
      int schema_version
      json payload
    }
```

Attachment bytes live in encrypted object storage; the database owns metadata and authorization linkage.

### 11.4 Payroll service

```mermaid
erDiagram
    PAYROLL_RUNS ||--o{ PAYROLL_ENTRIES : contains
    PAYROLL_ENTRIES ||--o{ PAYROLL_COMPONENTS : itemizes
    PAYROLL_RUNS ||--o{ PAYMENT_BATCHES : produces
    PAYROLL_RUNS ||--o{ OUTBOX_EVENTS : emits

    PAYROLL_RUNS {
      uuid id PK
      uuid tenant_id
      date period_start
      date period_end
      string status
      bigint version
    }
    PAYROLL_ENTRIES {
      uuid id PK
      uuid tenant_id
      uuid payroll_run_id
      uuid membership_id_ref
      bigint gross_minor
      bigint net_minor
      string currency
    }
    PAYROLL_COMPONENTS {
      uuid id PK
      uuid tenant_id
      uuid payroll_entry_id
      string component_type
      bigint amount_minor
    }
    PAYMENT_BATCHES {
      uuid id PK
      uuid tenant_id
      uuid payroll_run_id
      string provider_reference
      string status
    }
    OUTBOX_EVENTS {
      uuid id PK
      uuid tenant_id
      string event_type
      json minimal_payload
    }
```

Payroll uses stronger field-level access, encryption, logging redaction, support-access controls, retention, and possibly dedicated tenant placement.

### 11.5 Workflow service

```mermaid
erDiagram
    WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_DEFINITION_VERSIONS : versions
    WORKFLOW_DEFINITION_VERSIONS ||--o{ WORKFLOW_INSTANCES : instantiates
    WORKFLOW_INSTANCES ||--o{ WORKFLOW_TASKS : contains
    WORKFLOW_TASKS ||--o{ TASK_ACTIONS : records
    WORKFLOW_INSTANCES ||--o{ OUTBOX_EVENTS : emits

    WORKFLOW_DEFINITIONS {
      uuid id PK
      uuid tenant_id
      string resource_type
      string status
    }
    WORKFLOW_DEFINITION_VERSIONS {
      uuid id PK
      uuid definition_id
      int version
      json validated_definition
    }
    WORKFLOW_INSTANCES {
      uuid id PK
      uuid tenant_id
      uuid definition_version_id
      string resource_type
      uuid resource_id_ref
      string status
    }
    WORKFLOW_TASKS {
      uuid id PK
      uuid tenant_id
      uuid instance_id
      string required_permission
      string status
      timestamp due_at
    }
    TASK_ACTIONS {
      uuid id PK
      uuid tenant_id
      uuid task_id
      uuid actor_membership_id_ref
      string action
      timestamp acted_at
    }
    OUTBOX_EVENTS {
      uuid id PK
      uuid tenant_id
      string event_type
      json payload
    }
```

### 11.6 Reporting service

```mermaid
erDiagram
    REPORT_DEFINITIONS ||--o{ REPORT_RUNS : executes
    REPORT_RUNS ||--o{ REPORT_ARTIFACTS : produces
    PROJECTION_CHECKPOINTS ||--o{ DOMAIN_PROJECTIONS : tracks

    REPORT_DEFINITIONS {
      uuid id PK
      string key UK
      string sensitivity
      string required_permission
    }
    REPORT_RUNS {
      uuid id PK
      uuid tenant_id
      uuid requested_by_ref
      uuid definition_id
      json authorized_scope_snapshot
      string status
    }
    REPORT_ARTIFACTS {
      uuid id PK
      uuid tenant_id
      uuid report_run_id
      string encrypted_object_key
      timestamp expires_at
    }
    DOMAIN_PROJECTIONS {
      uuid tenant_id
      string source_service
      uuid source_id
      bigint source_version
      json minimized_fields
    }
    PROJECTION_CHECKPOINTS {
      string consumer
      string partition
      bigint offset
    }
```

Sensitive Payroll projections are minimized and separately permission-gated. Artifact URLs are short-lived and require authorization at retrieval.

### 11.7 Notification service

```mermaid
erDiagram
    NOTIFICATION_TEMPLATES ||--o{ NOTIFICATIONS : renders
    NOTIFICATIONS ||--o{ DELIVERY_ATTEMPTS : attempts
    RECIPIENT_PREFERENCES ||--o{ NOTIFICATIONS : influences

    NOTIFICATION_TEMPLATES {
      uuid id PK
      uuid tenant_id
      string event_type
      int version
      string sensitivity_class
    }
    RECIPIENT_PREFERENCES {
      uuid tenant_id
      uuid membership_id_ref
      string channel
      boolean enabled
    }
    NOTIFICATIONS {
      uuid id PK
      uuid tenant_id
      uuid recipient_ref
      uuid template_id
      string resource_type
      uuid resource_id_ref
      string status
    }
    DELIVERY_ATTEMPTS {
      uuid id PK
      uuid tenant_id
      uuid notification_id
      string provider
      string status
      string provider_reference
    }
```

### 11.8 Invoice service

```mermaid
erDiagram
    INVOICES ||--o{ INVOICE_LINES : contains
    INVOICES ||--o{ INVOICE_ATTACHMENTS : has
    INVOICES ||--o{ INVOICE_HISTORY : changes
    INVOICES ||--o{ OUTBOX_EVENTS : emits

    INVOICES {
      uuid id PK
      uuid tenant_id
      uuid created_by_ref
      uuid org_unit_id_ref
      string vendor_reference
      bigint total_minor
      string currency
      string status
      bigint version
    }
    INVOICE_LINES {
      uuid id PK
      uuid tenant_id
      uuid invoice_id
      string description
      bigint amount_minor
    }
    INVOICE_ATTACHMENTS {
      uuid id PK
      uuid tenant_id
      uuid invoice_id
      string object_key
      string malware_scan_status
    }
    INVOICE_HISTORY {
      uuid id PK
      uuid tenant_id
      uuid invoice_id
      string event_type
      timestamp occurred_at
    }
    OUTBOX_EVENTS {
      uuid id PK
      uuid tenant_id
      string event_type
      json payload
    }
```

## 12. Distributed workflows and consistency

No request opens a transaction across service databases. Common patterns are:

- **Local ACID:** update domain data plus local outbox in one database transaction.
- **Eventual consistency:** publish outbox events and update downstream projections asynchronously.
- **Saga/process manager:** Workflow coordinates multi-step operations with explicit failure/compensation states.
- **Idempotency:** mutation APIs and consumers use idempotency/event IDs.
- **Optimistic concurrency:** mutable aggregates carry versions; stale updates fail predictably.
- **Reconciliation:** scheduled controls compare authoritative states with projections/provider results.

Example: approving an invoice commits inside Invoice, publishes `InvoiceApproved`, then Workflow completes its task and Notification creates delivery work. Notification failure never rolls back the invoice. A reconciliation process resolves a missed workflow update.

## 13. Security and compliance design

### 13.1 Preventive controls

- Least-privilege user and workload permissions
- Default-deny network and application authorization
- Per-service database credentials and secret rotation
- TLS in transit and managed encryption at rest
- Tenant-aware RLS or dedicated storage
- Strong input validation, parameterized queries, output encoding, CSRF/CORS controls, and rate limits
- Signed builds/images, dependency and container scanning, SAST/DAST, and protected deployment pipelines
- Privileged access management and just-in-time operator access
- Attachment malware scanning and safe content handling

### 13.2 Detective controls

- Correlated decision, access, data-change, and administration events
- Alerts for cross-tenant attempts, unusual denials, privileged role changes, high-risk payroll access, and audit delivery gaps
- Service-to-service identity and authorization telemetry
- Periodic access reviews and dormant privilege detection
- Data integrity and projection reconciliation jobs

### 13.3 Audit integrity

Audit ingestion accepts authenticated, schema-validated events. Events contain producer, actor, delegated actor, tenant, action, target, outcome, reason, policy version, correlation/causation IDs, and timestamps while excluding secrets and unnecessary sensitive data.

Long-term storage is append-only/tamper-evident or WORM-capable. Export checkpoints, delivery lag, rejected events, and clock skew are monitored. Retention and legal hold are policy driven.

### 13.4 Privacy and residency

- Collect and propagate only data necessary for each service purpose.
- Avoid sensitive data in tokens, events, logs, notification bodies, and cache keys/values.
- Support regional placement and documented subprocessors.
- Define retention/deletion behavior, backups, legal holds, data-subject workflows, and tenant offboarding.
- Encrypt especially sensitive fields where threat analysis justifies application-level encryption, with managed key references and rotation.

## 14. Reliability, scale, and SLO examples

Actual SLOs require product and risk agreement. Illustrative targets:

| Capability | Illustrative objective |
| --- | --- |
| Interactive authentication | 99.95% monthly availability |
| Authorization decision service | 99.99% availability; p99 under 20 ms within region for normal checks |
| Core write APIs | 99.9–99.95% depending on domain criticality |
| Audit ingestion | No acknowledged event loss; monitored end-to-end lag |
| Notification delivery | Provider-dependent; business operation remains independent |
| Role/suspension propagation | High-risk revocations visible within a defined short security window |

Scale mechanisms:

- Stateless service replicas behind load balancers
- Tenant-aware partitioning and hot-tenant isolation
- Connection pooling and database proxying
- Read replicas for safe workloads; never use stale replicas for security-critical state without a bounded policy
- Versioned local/PDP policy caches
- Broker partitioning by tenant/resource with declared ordering guarantees
- Backpressure, bounded queues, timeouts, circuit breakers, bulkheads, retries with jitter, and load shedding
- Per-tenant rate limits and quotas to reduce noisy-neighbor effects

## 15. Failure behavior

| Failure | Expected behavior |
| --- | --- |
| Identity/session status unavailable | Reject new sensitive operations or use explicitly bounded validated session data according to risk tier. |
| PDP unavailable | Sensitive operations fail closed; low-risk reads may use a fresh signed/versioned local policy bundle if designed and approved. |
| Redis unavailable | Fall back to authoritative data or reduce availability; never convert an uncertain decision into allow. |
| Event broker unavailable | Domain mutation commits with outbox; publisher retries without losing the event. |
| Notification provider unavailable | Retry and surface delivery state; do not roll back domain action. |
| Reporting projection stale | Display freshness/checkpoint and avoid claiming real-time results. |
| Tenant database unavailable | Isolate impact to placement/tenant where possible; route only through tested failover. |
| Audit sink lagging | Buffer durably, alert, and apply backpressure/fail-closed rules to selected privileged operations. |

## 16. Operational model

- Infrastructure and application configuration are version controlled and promoted through environments.
- Database migrations are backward compatible, observable, resumable, and fleet-aware.
- Tenant placement and dedicated database provisioning are automated.
- Each service publishes dashboards for traffic, errors, latency, saturation, dependency health, authorization outcomes, and event lag.
- Distributed traces propagate correlation and causation IDs without sensitive payloads.
- Runbooks cover PDP degradation, policy propagation delay, cross-tenant incident response, key rotation, tenant movement, database restore, event replay, and audit backlog.
- Backups are encrypted; restore and regional failover are tested rather than assumed.
- Support tooling uses separately audited just-in-time access and never bypasses tenant authorization invisibly.

## 17. Production deployment view

```mermaid
flowchart TB
    subgraph REGION_A["Primary region"]
        EDGEA["Regional ingress"]
        APPA["Stateless service replicas across zones"]
        PDPA["PDP replicas"]
        DBA[("HA service databases")]
        REDISA[("Redis cluster")]
        BUSA["Event broker"]
        EDGEA --> APPA
        APPA --> PDPA
        APPA --> DBA
        PDPA --> REDISA
        APPA --> BUSA
    end

    subgraph REGION_B["Recovery / residency region"]
        EDGEB["Regional ingress"]
        APPB["Warm/active service replicas"]
        PDPB["PDP replicas"]
        DBB[("Regional databases")]
        REDISB[("Redis cluster")]
        BUSB["Event broker"]
        EDGEB --> APPB
        APPB --> PDPB
        APPB --> DBB
        PDPB --> REDISB
        APPB --> BUSB
    end

    GLOBAL["Global traffic and tenant residency routing"] --> EDGEA
    GLOBAL --> EDGEB
    DBA -. "approved replication/backup" .-> DBB
    BUSA -. "approved event replication" .-> BUSB
```

Cross-region replication is enabled only where residency and privacy requirements permit it. “Multi-region” does not automatically mean every tenant's data is copied globally.

## 18. Differences from the assignment implementation

| Concern | Assignment | Hypothetical production |
| --- | --- | --- |
| Processes | One Express modular monolith | Independently deployed services/BFF/PDP |
| Data ownership | One SQLite database with module-owned tables | Database/cluster per service; no cross-service queries |
| Tenant isolation | Shared tables plus application checks/tests | RLS/shared tiers plus service-specific dedicated databases |
| Authentication | Local email/password | Federated IdP, MFA, risk and lifecycle integration |
| Workload security | Trusted in-process service context | Workload identity, mTLS, short-lived audience tokens, network policy |
| Authorization | In-process access-control contract | HA PDP/local evaluator with versioned policy distribution |
| Events | Synchronous/local outbox abstraction | Durable broker, transactional outbox, idempotency and replay |
| Redis | Interface/placeholders only | Distributed rate limits, revocation and bounded versioned caches |
| Reporting | Small synchronous predefined results | Authorized projections, asynchronous runs and protected artifacts |
| Notifications | In-app simulated delivery | Multi-provider delivery, retry, preferences and telemetry |
| Audit | Application append-only SQLite table | Durable authenticated ingestion, WORM/tamper evidence and SIEM |
| Operations | Direct local execution | CI/CD, orchestration, autoscaling, secrets, HA/DR and runbooks |

## 19. Tradeoff summary

This production design optimizes for isolation, independent ownership, auditability, and horizontal scale. It pays for those qualities with eventual consistency, infrastructure cost, operational complexity, duplicated projections, fleet migrations, and more difficult incident diagnosis.

The assignment architecture deliberately avoids that operational surface while preserving the concepts most important to evaluate: tenant-bound identity, explicit module ownership, scoped authorization, dual user/service trust, safe resource facts, versioned access changes, audit context, and extractable contracts.

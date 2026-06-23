# Data Models

## 1. Modeling rules

- SQLite is the assignment store; models remain relational and portable toward PostgreSQL.
- All primary identifiers are UUID/ULID strings.
- All timestamps are UTC.
- Money is stored as integer minor units with an ISO currency code.
- Every tenant-owned table has a non-null `tenant_id`, even when it could be inferred through a parent. This makes safe filtering and indexes direct.
- Foreign keys are enabled. Mutation services also verify that related records share a tenant.
- Tenant-qualified unique constraints and indexes begin with `tenant_id` where appropriate.
- Status and audit history are preferred over destructive deletion for security-relevant records.
- JSON is limited to versioned metadata/result shapes that do not need relational constraints.

## 2. Ownership boundaries

| Logical module | Owned tables |
| --- | --- |
| Authentication | `users`, `sessions` |
| User Management | `tenants`, `memberships`, `org_units` |
| Access Control | `permissions`, `roles`, `role_permissions`, `role_assignments`, `service_principals`, `service_permissions` |
| Expense | `expenses` |
| Payroll | `payroll_runs`, `payroll_entries` |
| Reporting | `report_definitions`, `report_runs` |
| Workflow | `workflow_instances`, `workflow_tasks` |
| Notification | `notifications` |
| Invoice | `invoices` |
| Audit/Infrastructure | `audit_events`, `outbox_events` |

In the assignment these tables share one database. Module ownership still matters: another module must use the owner's application contract rather than importing its repository.

## 3. Identity and tenancy

### 3.1 `users`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Global identity ID. |
| `email` | text not null | Display/original normalized form used by MVP. |
| `email_normalized` | text unique not null | Case-normalized login key. |
| `display_name` | text not null | Human-readable name. |
| `password_hash` | text not null | Strong password hash; never returned. |
| `status` | text not null | `active`, `suspended`, `deleted`. |
| `created_at`, `updated_at` | text not null | UTC lifecycle timestamps. |

### 3.2 `tenants`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Tenant security boundary. |
| `slug` | text unique not null | URL-safe identifier. |
| `name` | text not null | Display name. |
| `status` | text not null | `active`, `suspended`. |
| `authz_version` | integer not null default 1 | Increments when effective authorization data changes. |
| `created_at`, `updated_at` | text not null | UTC lifecycle timestamps. |

### 3.3 `memberships`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Tenant-specific human subject. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `user_id` | text FK not null | Global user. |
| `org_unit_id` | text FK nullable | One primary organizational placement. |
| `employee_ref` | text nullable | Tenant-local employee identifier. |
| `status` | text not null | `invited`, `active`, `suspended`. |
| `created_at`, `updated_at` | text not null | UTC lifecycle timestamps. |

Constraints/indexes:

- Unique (`tenant_id`, `user_id`).
- Unique (`tenant_id`, `employee_ref`) when `employee_ref` is present.
- Index (`tenant_id`, `status`, `org_unit_id`).
- `org_unit_id` must refer to the same tenant.

### 3.4 `org_units`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Unit ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `parent_id` | text FK nullable | Parent within same tenant. |
| `name` | text not null | Unit name. |
| `status` | text not null | `active`, `archived`. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

Moves reject self-parenting and cycles. The MVP may use a recursive CTE for descendant checks; an enterprise implementation may use a closure table/materialized path when measurements justify it.

### 3.5 `sessions`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Opaque server-backed session reference. |
| `user_id` | text FK not null | Authenticated user. |
| `credential_hash` | text nullable | Hash of refresh/session-family secret if used. |
| `expires_at` | text not null | Absolute expiry. |
| `revoked_at` | text nullable | Revocation timestamp. |
| `revoke_reason` | text nullable | Safe administrative reason. |
| `created_at`, `last_seen_at` | text not null | Lifecycle timestamps. |

The selected tenant is validated per request/session context rather than being permanent session authority.

## 4. Access Control

### 4.1 `permissions`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Catalog ID. |
| `key` | text unique not null | Atomic `resource:action` key. |
| `service` | text not null | Owning logical module. |
| `description` | text not null | Administrator-facing meaning. |
| `risk_level` | text not null | `normal`, `sensitive`, `privileged`. |
| `created_at` | text not null | Catalog timestamp. |

Representative keys include `user:read`, `user:manage`, `role:manage`, `expense:read`, `expense:approve`, `payroll:read_own`, `payroll:read`, `payroll:finalize`, `report:run`, `workflow:act`, `notification:read`, `invoice:approve`, and `audit:read`.

### 4.2 `roles`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Role ID. |
| `tenant_id` | text FK not null | Tenant owner. Platform authority is modeled separately. |
| `name` | text not null | Tenant-unique role name. |
| `description` | text not null | Role purpose. |
| `is_system` | integer/boolean not null | Protects seeded reserved roles. |
| `status` | text not null | `active`, `archived`. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

Constraint: unique (`tenant_id`, `name`).

### 4.3 `role_permissions`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `role_id` | text FK | Role. |
| `permission_id` | text FK | Catalog permission. |
| `created_at` | text not null | Grant timestamp. |

Primary key: (`role_id`, `permission_id`).

### 4.4 `role_assignments`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Assignment ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `membership_id` | text FK not null | Recipient. |
| `role_id` | text FK not null | Granted role. |
| `scope_type` | text not null | `tenant`, `org_unit`, `own`. |
| `scope_org_unit_id` | text FK nullable | Required only for org-unit scope. |
| `include_descendants` | integer/boolean not null default false | Descendant expansion. |
| `valid_from`, `valid_until` | text nullable | Optional validity window. |
| `created_by_membership_id` | text FK not null | Granting administrator. |
| `created_at` | text not null | Grant time. |
| `revoked_at` | text nullable | Revocation time; preserves history. |

Checks:

- All membership, role, scope unit, and creator references share `tenant_id`.
- `tenant` and `own` scopes have null `scope_org_unit_id` and false `include_descendants`.
- `org_unit` scope requires a same-tenant active unit.
- Only active, currently valid, non-revoked assignments participate in decisions.

### 4.5 `service_principals`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Workload identity. |
| `name` | text unique not null | Logical service name. |
| `status` | text not null | `active`, `suspended`. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

### 4.6 `service_permissions`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `service_principal_id` | text FK | Workload. |
| `permission_key` | text | Internal operation/audience key. |

Primary key: (`service_principal_id`, `permission_key`). Secrets are never stored here in plaintext.

## 5. Expense Management

### 5.1 `expenses`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Expense ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `owner_membership_id` | text FK not null | Employee owner. |
| `org_unit_id` | text FK not null | Organizational ownership snapshot/current unit for MVP. |
| `amount_minor` | integer not null | Positive amount in minor units. |
| `currency` | text not null | ISO currency. |
| `description` | text not null | Bounded user text. |
| `status` | text not null | `draft`, `submitted`, `approved`, `rejected`. |
| `submitted_at`, `decided_at` | text nullable | Workflow timestamps. |
| `decided_by_membership_id` | text FK nullable | Approver/rejector. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

Valid transitions: `draft -> submitted`; `submitted -> approved|rejected`. Scope authority never bypasses these state rules.

## 6. Payroll

### 6.1 `payroll_runs`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Run ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `period_start`, `period_end` | text not null | Inclusive payroll period dates. |
| `currency` | text not null | Run currency for MVP. |
| `status` | text not null | `draft`, `finalized`. |
| `created_by_membership_id` | text FK not null | Payroll administrator. |
| `finalized_by_membership_id` | text FK nullable | Finalizer. |
| `finalized_at` | text nullable | Finalization timestamp. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

Unique (`tenant_id`, `period_start`, `period_end`) for the MVP.

### 6.2 `payroll_entries`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Entry ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `payroll_run_id` | text FK not null | Owning run. |
| `membership_id` | text FK not null | Employee. |
| `gross_minor` | integer not null | Demo gross amount. |
| `deductions_minor` | integer not null | Demo total deductions. |
| `net_minor` | integer not null | Demo net amount. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

Unique (`tenant_id`, `payroll_run_id`, `membership_id`). Entries in a finalized run are immutable. Self-view checks compare the caller membership with `membership_id`.

## 7. Reporting

### 7.1 `report_definitions`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Application report ID. |
| `key` | text unique not null | Stable predefined report key. |
| `name`, `description` | text not null | UI metadata. |
| `required_permission` | text not null | Permission required to request it. |
| `sensitivity` | text not null | `normal`, `sensitive`. |

Definitions are application-owned seed data, not tenant-authored SQL.

### 7.2 `report_runs`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Report execution ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `report_definition_id` | text FK not null | Selected report. |
| `requested_by_membership_id` | text FK not null | Caller. |
| `parameters_json` | text/JSON not null | Validated, versioned parameters. |
| `scope_snapshot_json` | text/JSON not null | Non-secret effective scope used for traceability. |
| `status` | text not null | `pending`, `completed`, `failed`. |
| `result_json` | text/JSON nullable | Small bounded demo result only. |
| `failure_code` | text nullable | Safe failure reason. |
| `created_at`, `completed_at` | text nullable/not null | Lifecycle timestamps. |

Results must be generated through domain-owned authorized query contracts.

## 8. Workflow

### 8.1 `workflow_instances`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Workflow ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `resource_type` | text not null | Allowlisted type such as `expense` or `invoice`. |
| `resource_id` | text not null | Domain resource ID. |
| `initiated_by_membership_id` | text FK not null | Original actor. |
| `status` | text not null | `active`, `approved`, `rejected`, `cancelled`. |
| `created_at`, `completed_at` | text nullable/not null | Lifecycle timestamps. |

Unique active workflow per (`tenant_id`, `resource_type`, `resource_id`). Polymorphic resource integrity is enforced through the domain contract, not a database foreign key.

### 8.2 `workflow_tasks`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Task ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `workflow_instance_id` | text FK not null | Parent workflow. |
| `required_permission` | text not null | Domain permission needed to act. |
| `scope_org_unit_id` | text FK nullable | Optional routing hint, not sole authority. |
| `status` | text not null | `pending`, `approved`, `rejected`, `cancelled`. |
| `acted_by_membership_id` | text FK nullable | Actor. |
| `acted_at` | text nullable | Action timestamp. |
| `created_at` | text not null | Creation timestamp. |

Completing a task invokes the owning domain operation, which rechecks current authorization and state.

## 9. Notification

### 9.1 `notifications`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Notification ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `recipient_membership_id` | text FK not null | Recipient. |
| `event_type` | text not null | Allowlisted source event. |
| `title`, `body` | text not null | Bounded, non-sensitive display text. |
| `resource_type`, `resource_id` | text nullable | Optional navigation reference, not authorization proof. |
| `delivery_status` | text not null | `pending`, `delivered`, `failed` (simulated). |
| `read_at` | text nullable | In-app read state. |
| `created_at`, `delivered_at` | text nullable/not null | Lifecycle timestamps. |

Only the recipient (or explicitly privileged notification operator for operational metadata) may list records. Opening a linked resource invokes its normal domain authorization.

## 10. Invoice Management

### 10.1 `invoices`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Invoice ID. |
| `tenant_id` | text FK not null | Tenant boundary. |
| `created_by_membership_id` | text FK not null | Creator/owner for own scope. |
| `org_unit_id` | text FK not null | Owning business unit. |
| `vendor_name` | text not null | Bounded demo vendor name. |
| `amount_minor` | integer not null | Positive minor-unit amount. |
| `currency` | text not null | ISO currency. |
| `status` | text not null | `draft`, `submitted`, `approved`, `rejected`. |
| `submitted_at`, `decided_at` | text nullable | Workflow timestamps. |
| `decided_by_membership_id` | text FK nullable | Approver/rejector. |
| `created_at`, `updated_at` | text not null | Lifecycle timestamps. |

Valid transitions mirror Expense for the assignment, while permissions remain domain-specific.

## 11. Audit and reliable events

### 11.1 `audit_events`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Time-sortable event ID. |
| `tenant_id` | text nullable | Null only for platform/auth events without tenant context. |
| `actor_type`, `actor_id` | text not null | User, membership, service, or system actor. |
| `delegated_actor_id` | text nullable | Original membership for service execution. |
| `action` | text not null | Stable event/action key. |
| `target_type`, `target_id` | text nullable | Affected object. |
| `outcome` | text not null | `success`, `failure`, `allow`, `deny`. |
| `reason_code` | text not null | Safe machine-readable explanation. |
| `correlation_id` | text not null | Request/trace linkage. |
| `source_ip`, `user_agent` | text nullable | Minimized security context. |
| `metadata_json` | text/JSON not null | Redacted, bounded structured metadata. |
| `occurred_at` | text not null | Immutable event time. |

No update/delete application route exists for audit events.

### 11.2 `outbox_events`

| Column | Type/constraint | Purpose |
| --- | --- | --- |
| `id` | text PK | Event ID. |
| `tenant_id` | text nullable | Tenant context. |
| `topic`, `event_type` | text not null | Routing metadata. |
| `schema_version` | integer not null | Contract version. |
| `payload_json` | text/JSON not null | Minimal event payload. |
| `created_at` | text not null | Transactional creation time. |
| `published_at` | text nullable | Processing marker. |
| `attempt_count` | integer not null default 0 | Retry metadata. |

The assignment can dispatch outbox events synchronously/in-process while preserving the contract. The enterprise design publishes them to a broker using an idempotent worker.

## 12. Authorization evaluation model

For a requested permission and optional resource:

1. Validate user, session, tenant, membership, and service-principal status.
2. Load the resource using both `tenant_id` and `resource_id` from its owning repository.
3. Obtain active assignments whose active role contains the requested permission.
4. Evaluate each assignment:
   - `tenant`: matches any resource in the active tenant.
   - `own`: caller membership equals the resource owner/subject field defined by the domain adapter.
   - `org_unit`: resource unit equals the assignment unit, or is a descendant only when `include_descendants` is true.
5. Apply any validity window and domain state requirements.
6. Allow when at least one assignment matches; otherwise deny with a stable reason code.

Collection visibility is converted into query constraints (own membership, allowed org-unit IDs, or entire tenant) rather than authorizing each returned row independently.

## 13. Relationship overview

```mermaid
erDiagram
    USERS ||--o{ MEMBERSHIPS : has
    TENANTS ||--o{ MEMBERSHIPS : contains
    TENANTS ||--o{ ORG_UNITS : contains
    ORG_UNITS ||--o{ ORG_UNITS : parent_of
    ORG_UNITS o|--o{ MEMBERSHIPS : places
    MEMBERSHIPS ||--o{ ROLE_ASSIGNMENTS : receives
    ROLES ||--o{ ROLE_ASSIGNMENTS : granted_as
    ROLES ||--o{ ROLE_PERMISSIONS : contains
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : included_in
    MEMBERSHIPS ||--o{ EXPENSES : owns
    MEMBERSHIPS ||--o{ PAYROLL_ENTRIES : receives
    PAYROLL_RUNS ||--o{ PAYROLL_ENTRIES : contains
    MEMBERSHIPS ||--o{ REPORT_RUNS : requests
    REPORT_DEFINITIONS ||--o{ REPORT_RUNS : defines
    WORKFLOW_INSTANCES ||--o{ WORKFLOW_TASKS : contains
    MEMBERSHIPS ||--o{ NOTIFICATIONS : receives
    MEMBERSHIPS ||--o{ INVOICES : creates
    TENANTS ||--o{ AUDIT_EVENTS : scopes
```

The diagram omits many tenant edges for readability; every tenant-owned model listed above is directly tenant-bound.

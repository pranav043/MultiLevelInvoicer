CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_by_membership_id TEXT NOT NULL,
  org_unit_id TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  submitted_at TEXT,
  decided_at TEXT,
  decided_by_membership_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (created_by_membership_id) REFERENCES memberships(id),
  FOREIGN KEY (org_unit_id) REFERENCES org_units(id),
  FOREIGN KEY (decided_by_membership_id) REFERENCES memberships(id)
);

CREATE INDEX IF NOT EXISTS idx_invoices_tenant_status_created
  ON invoices (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_tenant_creator
  ON invoices (tenant_id, created_by_membership_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_tenant_org
  ON invoices (tenant_id, org_unit_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workflow_instances (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  initiated_by_membership_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'approved', 'rejected', 'cancelled')),
  created_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (initiated_by_membership_id) REFERENCES memberships(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_instances_active_resource
  ON workflow_instances (tenant_id, resource_type, resource_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_workflow_instances_tenant_status_created
  ON workflow_instances (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS workflow_tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workflow_instance_id TEXT NOT NULL,
  required_permission TEXT NOT NULL,
  scope_org_unit_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  acted_by_membership_id TEXT,
  acted_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (workflow_instance_id) REFERENCES workflow_instances(id),
  FOREIGN KEY (scope_org_unit_id) REFERENCES org_units(id),
  FOREIGN KEY (acted_by_membership_id) REFERENCES memberships(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_tasks_instance
  ON workflow_tasks (workflow_instance_id);

CREATE INDEX IF NOT EXISTS idx_workflow_tasks_tenant_status_org
  ON workflow_tasks (tenant_id, status, scope_org_unit_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  recipient_membership_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('pending', 'delivered', 'failed')),
  read_at TEXT,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (recipient_membership_id) REFERENCES memberships(id)
);

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_recipient_created
  ON notifications (tenant_id, recipient_membership_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_status_created
  ON notifications (tenant_id, delivery_status, created_at DESC);

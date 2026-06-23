CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_membership_id TEXT NOT NULL,
  org_unit_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  submitted_at TEXT,
  decided_at TEXT,
  decided_by_membership_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (owner_membership_id) REFERENCES memberships(id),
  FOREIGN KEY (org_unit_id) REFERENCES org_units(id),
  FOREIGN KEY (decided_by_membership_id) REFERENCES memberships(id)
);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_status_created
  ON expenses (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_owner
  ON expenses (tenant_id, owner_membership_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_org
  ON expenses (tenant_id, org_unit_id, created_at DESC);

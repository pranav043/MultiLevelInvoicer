CREATE TABLE IF NOT EXISTS payroll_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'finalized')),
  created_by_membership_id TEXT NOT NULL,
  finalized_by_membership_id TEXT,
  finalized_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (created_by_membership_id) REFERENCES memberships(id),
  FOREIGN KEY (finalized_by_membership_id) REFERENCES memberships(id),
  UNIQUE (tenant_id, period_start, period_end)
);

CREATE TABLE IF NOT EXISTS payroll_entries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  payroll_run_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  gross_minor INTEGER NOT NULL CHECK (gross_minor >= 0),
  deductions_minor INTEGER NOT NULL CHECK (deductions_minor >= 0),
  net_minor INTEGER NOT NULL CHECK (net_minor >= 0 AND net_minor = gross_minor - deductions_minor),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id),
  FOREIGN KEY (membership_id) REFERENCES memberships(id),
  UNIQUE (tenant_id, payroll_run_id, membership_id)
);

CREATE INDEX IF NOT EXISTS idx_payroll_runs_tenant_status_created
  ON payroll_runs (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payroll_runs_tenant_period
  ON payroll_runs (tenant_id, period_start, period_end);

CREATE INDEX IF NOT EXISTS idx_payroll_entries_tenant_run
  ON payroll_entries (tenant_id, payroll_run_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_payroll_entries_tenant_membership
  ON payroll_entries (tenant_id, membership_id, created_at DESC);

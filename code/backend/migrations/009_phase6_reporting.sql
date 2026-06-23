CREATE TABLE IF NOT EXISTS report_definitions (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  required_permission TEXT NOT NULL,
  sensitivity TEXT NOT NULL CHECK (sensitivity IN ('normal', 'sensitive')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS report_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  report_definition_id TEXT NOT NULL,
  requested_by_membership_id TEXT NOT NULL,
  parameters_json TEXT NOT NULL,
  scope_snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  result_json TEXT,
  error_code TEXT,
  error_message TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (report_definition_id) REFERENCES report_definitions(id),
  FOREIGN KEY (requested_by_membership_id) REFERENCES memberships(id)
);

CREATE INDEX IF NOT EXISTS idx_report_runs_tenant_created
  ON report_runs(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_report_runs_tenant_status
  ON report_runs(tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_report_runs_tenant_requestor
  ON report_runs(tenant_id, requested_by_membership_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_report_runs_tenant_definition
  ON report_runs(tenant_id, report_definition_id, created_at DESC);

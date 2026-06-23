ALTER TABLE sessions ADD COLUMN active_tenant_id TEXT;
ALTER TABLE sessions ADD COLUMN active_membership_id TEXT;
ALTER TABLE sessions ADD COLUMN csrf_token TEXT;

ALTER TABLE memberships ADD COLUMN is_tenant_admin INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_sessions_active_tenant
  ON sessions (active_tenant_id, active_membership_id);

CREATE INDEX IF NOT EXISTS idx_memberships_tenant_admin
  ON memberships (tenant_id, is_tenant_admin, status);

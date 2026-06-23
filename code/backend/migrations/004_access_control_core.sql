CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  service TEXT NOT NULL,
  description TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('normal', 'sensitive', 'privileged')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, name),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (permission_id) REFERENCES permissions(id)
);

CREATE TABLE IF NOT EXISTS role_assignments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('tenant', 'org_unit', 'own')),
  scope_org_unit_id TEXT,
  include_descendants INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT,
  valid_until TEXT,
  created_by_membership_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (membership_id) REFERENCES memberships(id),
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (scope_org_unit_id) REFERENCES org_units(id),
  FOREIGN KEY (created_by_membership_id) REFERENCES memberships(id)
);

CREATE INDEX IF NOT EXISTS idx_roles_tenant_status
  ON roles (tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_role_assignments_tenant_membership
  ON role_assignments (tenant_id, membership_id, revoked_at);

CREATE INDEX IF NOT EXISTS idx_role_assignments_role
  ON role_assignments (tenant_id, role_id, revoked_at);

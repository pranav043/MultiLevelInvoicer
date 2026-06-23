import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class AccessControlRepository {
  constructor(db) {
    this.db = db;
  }

  listPermissions() {
    return this.db.all('SELECT * FROM permissions ORDER BY key ASC;');
  }

  getPermissionByKey(permissionKey) {
    return this.db.getOne('SELECT * FROM permissions WHERE key = $key;', {
      $key: permissionKey,
    });
  }

  registerPermissionCatalog(definitions) {
    for (const definition of definitions) {
      const existing = this.db.getOne('SELECT * FROM permissions WHERE key = $key;', {
        $key: definition.key,
      });

      if (existing && existing.service !== definition.service) {
        throw new Error(`Permission key ownership conflict for ${definition.key}`);
      }

      if (!existing) {
        this.db.run(
          `
          INSERT INTO permissions (id, key, service, description, risk_level, created_at)
          VALUES ($id, $key, $service, $description, $riskLevel, $createdAt);
        `,
          {
            $id: randomUUID(),
            $key: definition.key,
            $service: definition.service,
            $description: definition.description,
            $riskLevel: definition.riskLevel,
            $createdAt: now(),
          }
        );
      }
    }
  }

  incrementAuthzVersion(tenantId) {
    this.db.run(
      `
      UPDATE tenants
      SET authz_version = authz_version + 1,
          updated_at = $updatedAt
      WHERE id = $tenantId;
    `,
      {
        $tenantId: tenantId,
        $updatedAt: now(),
      }
    );
  }

  countActiveTenantAdminGrants(tenantId, { excludeRoleId = null } = {}) {
    const params = {
      $tenantId: tenantId,
      $permissionKey: 'assignment:manage',
      $now: now(),
    };

    let excludeClause = '';
    if (excludeRoleId) {
      excludeClause = 'AND ra.role_id != $excludeRoleId';
      params.$excludeRoleId = excludeRoleId;
    }

    const row = this.db.getOne(
      `
      SELECT COUNT(*) AS total
      FROM role_assignments ra
      JOIN roles r ON r.id = ra.role_id
      JOIN role_permissions rp ON rp.role_id = r.id
      JOIN permissions p ON p.id = rp.permission_id
      WHERE ra.tenant_id = $tenantId
        AND ra.revoked_at IS NULL
        AND r.status = 'active'
        AND p.key = $permissionKey
        AND ra.scope_type = 'tenant'
        AND (ra.valid_from IS NULL OR ra.valid_from <= $now)
        AND (ra.valid_until IS NULL OR ra.valid_until > $now)
        ${excludeClause};
    `,
      params
    );

    return Number(row?.total || 0);
  }

  listRoles(tenantId, { page = 1, pageSize = 20 } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT r.*
      FROM roles r
      WHERE r.tenant_id = $tenantId
      ORDER BY r.created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM roles WHERE tenant_id = $tenantId;',
      {
        $tenantId: tenantId,
      }
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  getRoleById(tenantId, roleId) {
    return this.db.getOne('SELECT * FROM roles WHERE tenant_id = $tenantId AND id = $roleId;', {
      $tenantId: tenantId,
      $roleId: roleId,
    });
  }

  getRoleByName(tenantId, name) {
    return this.db.getOne('SELECT * FROM roles WHERE tenant_id = $tenantId AND name = $name;', {
      $tenantId: tenantId,
      $name: name,
    });
  }

  createRole(tenantId, { name, description, isSystem = false }) {
    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO roles (id, tenant_id, name, description, is_system, status, created_at, updated_at)
      VALUES ($id, $tenantId, $name, $description, $isSystem, 'active', $createdAt, $updatedAt);
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $name: name,
        $description: description,
        $isSystem: isSystem ? 1 : 0,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getRoleById(tenantId, id);
  }

  updateRole(tenantId, roleId, { name, description, status }) {
    this.db.run(
      `
      UPDATE roles
      SET name = COALESCE($name, name),
          description = COALESCE($description, description),
          status = COALESCE($status, status),
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $roleId;
    `,
      {
        $tenantId: tenantId,
        $roleId: roleId,
        $name: name ?? null,
        $description: description ?? null,
        $status: status ?? null,
        $updatedAt: now(),
      }
    );

    this.incrementAuthzVersion(tenantId);
    return this.getRoleById(tenantId, roleId);
  }

  listRolePermissions(tenantId, roleId) {
    return this.db.all(
      `
      SELECT p.*
      FROM role_permissions rp
      JOIN roles r ON r.id = rp.role_id
      JOIN permissions p ON p.id = rp.permission_id
      WHERE r.tenant_id = $tenantId AND r.id = $roleId
      ORDER BY p.key ASC;
    `,
      {
        $tenantId: tenantId,
        $roleId: roleId,
      }
    );
  }

  replaceRolePermissions(tenantId, roleId, permissionKeys) {
    const roleHasAdminPermission = this.roleHasPermission(roleId, 'assignment:manage');
    const nextHasAdminPermission = permissionKeys.includes('assignment:manage');
    if (roleHasAdminPermission && !nextHasAdminPermission) {
      const remainingAdmins = this.countActiveTenantAdminGrants(tenantId, {
        excludeRoleId: roleId,
      });
      if (remainingAdmins === 0) {
        throw new Error('Cannot remove last tenant administrator capability');
      }
    }

    const role = this.getRoleById(tenantId, roleId);
    if (!role) {
      throw new Error('Role not found');
    }

    const permissionRows = permissionKeys.map((key) =>
      this.db.getOne('SELECT * FROM permissions WHERE key = $key;', { $key: key })
    );

    if (permissionRows.some((row) => !row)) {
      throw new Error('Unknown permission key');
    }

    this.db.run('DELETE FROM role_permissions WHERE role_id = $roleId;', { $roleId: roleId });

    for (const permission of permissionRows) {
      this.db.run(
        `
        INSERT INTO role_permissions (role_id, permission_id, created_at)
        VALUES ($roleId, $permissionId, $createdAt);
      `,
        {
          $roleId: roleId,
          $permissionId: permission.id,
          $createdAt: now(),
        }
      );
    }

    this.incrementAuthzVersion(tenantId);
    return this.listRolePermissions(tenantId, roleId);
  }

  seedSystemRolesForTenant(tenantId, systemRoles) {
    for (const roleDef of systemRoles) {
      let role = this.getRoleByName(tenantId, roleDef.name);
      if (!role) {
        role = this.createRole(tenantId, {
          name: roleDef.name,
          description: roleDef.description,
          isSystem: true,
        });
      }

      this.replaceRolePermissions(tenantId, role.id, roleDef.permissionKeys);
    }
  }

  findActiveAssignment(tenantId, input) {
    return this.db.getOne(
      `
      SELECT *
      FROM role_assignments
      WHERE tenant_id = $tenantId
        AND membership_id = $membershipId
        AND role_id = $roleId
        AND scope_type = $scopeType
        AND COALESCE(scope_org_unit_id, '') = COALESCE($scopeOrgUnitId, '')
        AND include_descendants = $includeDescendants
        AND revoked_at IS NULL;
    `,
      {
        $tenantId: tenantId,
        $membershipId: input.membershipId,
        $roleId: input.roleId,
        $scopeType: input.scopeType,
        $scopeOrgUnitId: input.scopeOrgUnitId || null,
        $includeDescendants: input.includeDescendants ? 1 : 0,
      }
    );
  }

  listAssignments(tenantId, { page = 1, pageSize = 20 } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT ra.*, r.name AS role_name
      FROM role_assignments ra
      JOIN roles r ON r.id = ra.role_id
      WHERE ra.tenant_id = $tenantId
      ORDER BY ra.created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM role_assignments WHERE tenant_id = $tenantId;',
      {
        $tenantId: tenantId,
      }
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  getAssignmentById(tenantId, assignmentId) {
    return this.db.getOne(
      'SELECT * FROM role_assignments WHERE tenant_id = $tenantId AND id = $assignmentId;',
      {
        $tenantId: tenantId,
        $assignmentId: assignmentId,
      }
    );
  }

  createAssignment(tenantId, input) {
    const role = this.getRoleById(tenantId, input.roleId);
    if (!role || role.status !== 'active') {
      throw new Error('Role not found');
    }

    const membership = this.db.getOne(
      'SELECT * FROM memberships WHERE tenant_id = $tenantId AND id = $membershipId;',
      {
        $tenantId: tenantId,
        $membershipId: input.membershipId,
      }
    );
    if (!membership) {
      throw new Error('Membership not found');
    }

    if (input.scopeType !== 'org_unit' && input.scopeOrgUnitId) {
      throw new Error('scope_org_unit_id only allowed for org_unit scope');
    }
    if (input.scopeType !== 'org_unit' && input.includeDescendants) {
      throw new Error('include_descendants only allowed for org_unit scope');
    }

    if (input.scopeType === 'org_unit') {
      const orgUnit = this.db.getOne(
        "SELECT * FROM org_units WHERE tenant_id = $tenantId AND id = $orgUnitId AND status = 'active';",
        {
          $tenantId: tenantId,
          $orgUnitId: input.scopeOrgUnitId,
        }
      );
      if (!orgUnit) {
        throw new Error('Org unit not found');
      }
    }

    const duplicate = this.findActiveAssignment(tenantId, input);
    if (duplicate) {
      throw new Error('Duplicate active assignment');
    }

    const assignmentId = randomUUID();
    this.db.run(
      `
      INSERT INTO role_assignments (
        id, tenant_id, membership_id, role_id, scope_type, scope_org_unit_id,
        include_descendants, valid_from, valid_until, created_by_membership_id, created_at, revoked_at
      )
      VALUES (
        $id, $tenantId, $membershipId, $roleId, $scopeType, $scopeOrgUnitId,
        $includeDescendants, $validFrom, $validUntil, $createdByMembershipId, $createdAt, NULL
      );
    `,
      {
        $id: assignmentId,
        $tenantId: tenantId,
        $membershipId: input.membershipId,
        $roleId: input.roleId,
        $scopeType: input.scopeType,
        $scopeOrgUnitId: input.scopeOrgUnitId || null,
        $includeDescendants: input.includeDescendants ? 1 : 0,
        $validFrom: input.validFrom || null,
        $validUntil: input.validUntil || null,
        $createdByMembershipId: input.createdByMembershipId,
        $createdAt: now(),
      }
    );

    this.incrementAuthzVersion(tenantId);
    return this.getAssignmentById(tenantId, assignmentId);
  }

  revokeAssignment(tenantId, assignmentId) {
    const assignment = this.getAssignmentById(tenantId, assignmentId);
    if (!assignment || assignment.revoked_at) {
      return assignment;
    }

    if (
      assignment.scope_type === 'tenant' &&
      this.roleHasPermission(assignment.role_id, 'assignment:manage')
    ) {
      const activeAdmins = this.countActiveTenantAdminGrants(tenantId);
      if (activeAdmins <= 1) {
        throw new Error('Cannot remove last tenant administrator capability');
      }
    }

    this.db.run(
      `
      UPDATE role_assignments
      SET revoked_at = $revokedAt
      WHERE tenant_id = $tenantId AND id = $assignmentId AND revoked_at IS NULL;
    `,
      {
        $tenantId: tenantId,
        $assignmentId: assignmentId,
        $revokedAt: now(),
      }
    );

    this.incrementAuthzVersion(tenantId);
    return this.getAssignmentById(tenantId, assignmentId);
  }

  listEffectiveAssignmentsForMembership(tenantId, membershipId) {
    return this.db.all(
      `
      SELECT ra.*, r.status AS role_status
      FROM role_assignments ra
      JOIN roles r ON r.id = ra.role_id
      WHERE ra.tenant_id = $tenantId
        AND ra.membership_id = $membershipId
        AND ra.revoked_at IS NULL
        AND r.status = 'active'
        AND (ra.valid_from IS NULL OR ra.valid_from <= $now)
        AND (ra.valid_until IS NULL OR ra.valid_until > $now)
      ORDER BY ra.created_at ASC;
    `,
      {
        $tenantId: tenantId,
        $membershipId: membershipId,
        $now: now(),
      }
    );
  }

  roleHasPermission(roleId, permissionKey) {
    const row = this.db.getOne(
      `
      SELECT COUNT(*) AS total
      FROM role_permissions rp
      JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = $roleId AND p.key = $permissionKey;
    `,
      {
        $roleId: roleId,
        $permissionKey: permissionKey,
      }
    );

    return Number(row?.total || 0) > 0;
  }
}

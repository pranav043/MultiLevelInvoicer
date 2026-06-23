import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

const requireTenantId = (tenantId) => {
  if (!tenantId) {
    throw new Error('tenantId is required');
  }
};

export class MembershipRepository {
  constructor(db) {
    this.db = db;
  }

  create({
    tenantId,
    userId,
    orgUnitId = null,
    employeeRef = null,
    status = 'invited',
    isTenantAdmin = false,
  }) {
    requireTenantId(tenantId);

    if (orgUnitId) {
      const orgUnit = this.db.getOne('SELECT id, tenant_id FROM org_units WHERE id = $id;', {
        $id: orgUnitId,
      });

      if (!orgUnit || orgUnit.tenant_id !== tenantId) {
        throw new Error('Membership org unit must belong to the same tenant');
      }
    }

    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO memberships (id, tenant_id, user_id, org_unit_id, employee_ref, status, is_tenant_admin, created_at, updated_at)
      VALUES ($id, $tenantId, $userId, $orgUnitId, $employeeRef, $status, $isTenantAdmin, $createdAt, $updatedAt);
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $userId: userId,
        $orgUnitId: orgUnitId,
        $employeeRef: employeeRef,
        $status: status,
        $isTenantAdmin: isTenantAdmin ? 1 : 0,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getById(tenantId, id);
  }

  getById(tenantId, id) {
    requireTenantId(tenantId);
    return this.db.getOne('SELECT * FROM memberships WHERE tenant_id = $tenantId AND id = $id;', {
      $tenantId: tenantId,
      $id: id,
    });
  }

  getByUserAndTenant(userId, tenantId) {
    requireTenantId(tenantId);
    return this.db.getOne(
      'SELECT * FROM memberships WHERE tenant_id = $tenantId AND user_id = $userId;',
      {
        $tenantId: tenantId,
        $userId: userId,
      }
    );
  }

  listByUser(userId) {
    return this.db.all(
      `
      SELECT m.*, t.name AS tenant_name, t.status AS tenant_status,
             u.display_name AS user_display_name, u.email AS user_email
      FROM memberships m
      JOIN tenants t ON t.id = m.tenant_id
      JOIN users u ON u.id = m.user_id
      WHERE m.user_id = $userId
      ORDER BY m.created_at ASC;
    `,
      { $userId: userId }
    );
  }

  listByTenant(tenantId, { page = 1, pageSize = 20 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT m.*, u.email, u.display_name
      FROM memberships m
      JOIN users u ON u.id = m.user_id
      WHERE m.tenant_id = $tenantId
      ORDER BY m.created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM memberships WHERE tenant_id = $tenantId;',
      { $tenantId: tenantId }
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  listByTenantScoped(tenantId, constraints, { page = 1, pageSize = 20 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    if (!constraints || constraints.mode === 'tenant') {
      return this.listByTenant(tenantId, { page, pageSize });
    }

    if (constraints.mode === 'none') {
      return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
    }

    if (constraints.mode === 'own') {
      const items = this.db.all(
        `
        SELECT m.*, u.email, u.display_name
        FROM memberships m
        JOIN users u ON u.id = m.user_id
        WHERE m.tenant_id = $tenantId AND m.id = $membershipId
        ORDER BY m.created_at ASC
        LIMIT $limit OFFSET $offset;
      `,
        {
          $tenantId: tenantId,
          $membershipId: constraints.membershipId,
          $limit: limit,
          $offset: offset,
        }
      );

      return {
        items,
        page: Math.max(1, Number(page)),
        pageSize: limit,
        total: items.length,
      };
    }

    const orgUnitIds = constraints.orgUnitIds || [];
    if (orgUnitIds.length === 0 && constraints.mode !== 'mixed') {
      return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
    }

    if (constraints.mode === 'mixed' && orgUnitIds.length === 0) {
      return this.listByTenantScoped(
        tenantId,
        { mode: 'own', membershipId: constraints.membershipId },
        {
          page,
          pageSize,
        }
      );
    }

    const orgPlaceholders = orgUnitIds.map((_, idx) => `$orgUnit${idx}`);
    const params = {
      $tenantId: tenantId,
      $limit: limit,
      $offset: offset,
    };
    orgUnitIds.forEach((id, idx) => {
      params[`$orgUnit${idx}`] = id;
    });

    let where = `m.tenant_id = $tenantId AND m.org_unit_id IN (${orgPlaceholders.join(', ')})`;
    if (constraints.mode === 'mixed') {
      where = `(${where} OR m.id = $membershipId)`;
      params.$membershipId = constraints.membershipId;
    }

    const items = this.db.all(
      `
      SELECT m.*, u.email, u.display_name
      FROM memberships m
      JOIN users u ON u.id = m.user_id
      WHERE ${where}
      ORDER BY m.created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      params
    );

    const totalRow = this.db.getOne(
      `SELECT COUNT(*) AS total FROM memberships m WHERE ${where};`,
      params
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  updateStatus(tenantId, id, status) {
    requireTenantId(tenantId);
    const updatedAt = now();

    this.db.run(
      `
      UPDATE memberships
      SET status = $status, updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $id;
    `,
      {
        $tenantId: tenantId,
        $id: id,
        $status: status,
        $updatedAt: updatedAt,
      }
    );

    return this.getById(tenantId, id);
  }

  updateOrgUnit(tenantId, membershipId, orgUnitId) {
    requireTenantId(tenantId);

    if (orgUnitId) {
      const orgUnit = this.db.getOne(
        'SELECT id, tenant_id, status FROM org_units WHERE id = $id;',
        {
          $id: orgUnitId,
        }
      );

      if (!orgUnit || orgUnit.tenant_id !== tenantId || orgUnit.status !== 'active') {
        throw new Error('Membership org unit must be active and belong to the same tenant');
      }
    }

    this.db.run(
      `
      UPDATE memberships
      SET org_unit_id = $orgUnitId, updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $membershipId;
    `,
      {
        $tenantId: tenantId,
        $membershipId: membershipId,
        $orgUnitId: orgUnitId,
        $updatedAt: now(),
      }
    );

    return this.getById(tenantId, membershipId);
  }

  setTenantAdminFlag(tenantId, id, isTenantAdmin) {
    requireTenantId(tenantId);
    this.db.run(
      `
      UPDATE memberships
      SET is_tenant_admin = $isTenantAdmin, updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $id;
    `,
      {
        $tenantId: tenantId,
        $id: id,
        $isTenantAdmin: isTenantAdmin ? 1 : 0,
        $updatedAt: now(),
      }
    );

    return this.getById(tenantId, id);
  }

  deleteById(tenantId, id) {
    requireTenantId(tenantId);
    this.db.run('DELETE FROM memberships WHERE tenant_id = $tenantId AND id = $id;', {
      $tenantId: tenantId,
      $id: id,
    });
  }
}

import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

const requireTenantId = (tenantId) => {
  if (!tenantId) {
    throw new Error('tenantId is required');
  }
};

export class OrgUnitRepository {
  constructor(db) {
    this.db = db;
  }

  create({ tenantId, parentId = null, name, status = 'active' }) {
    requireTenantId(tenantId);

    if (parentId) {
      const parent = this.db.getOne('SELECT id, tenant_id FROM org_units WHERE id = $id;', {
        $id: parentId,
      });

      if (!parent || parent.tenant_id !== tenantId) {
        throw new Error('Parent org unit must belong to the same tenant');
      }
    }

    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO org_units (id, tenant_id, parent_id, name, status, created_at, updated_at)
      VALUES ($id, $tenantId, $parentId, $name, $status, $createdAt, $updatedAt);
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $parentId: parentId,
        $name: name,
        $status: status,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getById(tenantId, id);
  }

  getById(tenantId, id) {
    requireTenantId(tenantId);
    return this.db.getOne('SELECT * FROM org_units WHERE tenant_id = $tenantId AND id = $id;', {
      $tenantId: tenantId,
      $id: id,
    });
  }

  listByTenant(tenantId, { page = 1, pageSize = 50 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(200, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT *
      FROM org_units
      WHERE tenant_id = $tenantId
      ORDER BY created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM org_units WHERE tenant_id = $tenantId;',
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

  listByTenantScoped(tenantId, constraints, { page = 1, pageSize = 50 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(200, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    if (!constraints || constraints.mode === 'tenant') {
      return this.listByTenant(tenantId, { page, pageSize });
    }

    if (constraints.mode === 'none' || constraints.mode === 'own') {
      return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
    }

    const orgUnitIds = constraints.orgUnitIds || [];
    if (orgUnitIds.length === 0) {
      return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
    }

    const placeholders = orgUnitIds.map((_, idx) => `$orgUnit${idx}`);
    const params = {
      $tenantId: tenantId,
      $limit: limit,
      $offset: offset,
    };
    orgUnitIds.forEach((id, idx) => {
      params[`$orgUnit${idx}`] = id;
    });

    const items = this.db.all(
      `
      SELECT *
      FROM org_units
      WHERE tenant_id = $tenantId AND id IN (${placeholders.join(', ')})
      ORDER BY created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      params
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: items.length,
    };
  }

  listDescendants(tenantId, orgUnitId) {
    requireTenantId(tenantId);

    return this.db.all(
      `
      WITH RECURSIVE descendants AS (
        SELECT id, tenant_id, parent_id, name, status, created_at, updated_at
        FROM org_units
        WHERE tenant_id = $tenantId AND id = $orgUnitId

        UNION ALL

        SELECT child.id, child.tenant_id, child.parent_id, child.name, child.status, child.created_at, child.updated_at
        FROM org_units child
        JOIN descendants d ON child.parent_id = d.id
        WHERE child.tenant_id = $tenantId
      )
      SELECT *
      FROM descendants
      WHERE id != $orgUnitId
      ORDER BY created_at ASC;
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
      }
    );
  }

  rename(tenantId, orgUnitId, name) {
    requireTenantId(tenantId);
    this.db.run(
      `
      UPDATE org_units
      SET name = $name, updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $orgUnitId;
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
        $name: name,
        $updatedAt: now(),
      }
    );

    return this.getById(tenantId, orgUnitId);
  }

  move(tenantId, orgUnitId, newParentId) {
    requireTenantId(tenantId);

    const orgUnit = this.getById(tenantId, orgUnitId);
    if (!orgUnit) {
      throw new Error('Org unit not found');
    }

    if (newParentId === orgUnitId) {
      throw new Error('Org unit cannot be its own parent');
    }

    if (newParentId) {
      const newParent = this.getById(tenantId, newParentId);
      if (!newParent || newParent.status !== 'active') {
        throw new Error('Parent org unit must be active and in the same tenant');
      }

      const descendants = this.listDescendants(tenantId, orgUnitId);
      if (descendants.some((unit) => unit.id === newParentId)) {
        throw new Error('Org unit move would create a cycle');
      }
    }

    this.db.run(
      `
      UPDATE org_units
      SET parent_id = $parentId, updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $orgUnitId;
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
        $parentId: newParentId,
        $updatedAt: now(),
      }
    );

    return this.getById(tenantId, orgUnitId);
  }

  archive(tenantId, orgUnitId) {
    requireTenantId(tenantId);

    const children = this.db.getOne(
      `
      SELECT COUNT(*) AS total
      FROM org_units
      WHERE tenant_id = $tenantId AND parent_id = $orgUnitId AND status = 'active';
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
      }
    );

    if (Number(children?.total || 0) > 0) {
      throw new Error('Cannot archive org unit with active children');
    }

    const members = this.db.getOne(
      `
      SELECT COUNT(*) AS total
      FROM memberships
      WHERE tenant_id = $tenantId AND org_unit_id = $orgUnitId AND status IN ('invited', 'active');
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
      }
    );

    if (Number(members?.total || 0) > 0) {
      throw new Error('Cannot archive org unit with active memberships');
    }

    this.db.run(
      `
      UPDATE org_units
      SET status = 'archived', updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $orgUnitId;
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
        $updatedAt: now(),
      }
    );

    return this.getById(tenantId, orgUnitId);
  }
}

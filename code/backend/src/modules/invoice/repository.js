import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

const requireTenantId = (tenantId) => {
  if (!tenantId) {
    throw new Error('tenantId is required');
  }
};

export class InvoiceRepository {
  constructor(db) {
    this.db = db;
  }

  getCreatorMembership(tenantId, membershipId) {
    return this.db.getOne(
      `
      SELECT id, tenant_id, org_unit_id, status
      FROM memberships
      WHERE tenant_id = $tenantId AND id = $membershipId;
    `,
      {
        $tenantId: tenantId,
        $membershipId: membershipId,
      }
    );
  }

  getOrgUnit(tenantId, orgUnitId) {
    return this.db.getOne(
      `
      SELECT id, tenant_id, status
      FROM org_units
      WHERE tenant_id = $tenantId AND id = $orgUnitId;
    `,
      {
        $tenantId: tenantId,
        $orgUnitId: orgUnitId,
      }
    );
  }

  create(tenantId, input) {
    requireTenantId(tenantId);

    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error('amount_minor must be a positive integer');
    }

    const creator = this.getCreatorMembership(tenantId, input.createdByMembershipId);
    if (!creator || creator.status !== 'active') {
      throw new Error('Creator membership must exist and be active in tenant');
    }

    const derivedOrgUnitId = creator.org_unit_id;
    const effectiveOrgUnitId = input.orgUnitId || derivedOrgUnitId;
    if (!effectiveOrgUnitId) {
      throw new Error('Creator membership must have an org unit');
    }

    if (input.orgUnitId && input.orgUnitId !== derivedOrgUnitId) {
      throw new Error('Invoice org unit must match creator membership org unit');
    }

    const orgUnit = this.getOrgUnit(tenantId, effectiveOrgUnitId);
    if (!orgUnit || orgUnit.status !== 'active') {
      throw new Error('Invoice org unit must be active and belong to tenant');
    }

    const timestamp = now();
    const id = randomUUID();

    this.db.run(
      `
      INSERT INTO invoices (
        id,
        tenant_id,
        created_by_membership_id,
        org_unit_id,
        vendor_name,
        amount_minor,
        currency,
        status,
        submitted_at,
        decided_at,
        decided_by_membership_id,
        created_at,
        updated_at
      )
      VALUES (
        $id,
        $tenantId,
        $createdByMembershipId,
        $orgUnitId,
        $vendorName,
        $amountMinor,
        $currency,
        'draft',
        NULL,
        NULL,
        NULL,
        $createdAt,
        $updatedAt
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $createdByMembershipId: input.createdByMembershipId,
        $orgUnitId: effectiveOrgUnitId,
        $vendorName: input.vendorName,
        $amountMinor: input.amountMinor,
        $currency: input.currency,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getById(tenantId, id);
  }

  getById(tenantId, invoiceId) {
    requireTenantId(tenantId);
    return this.db.getOne(
      `
      SELECT i.*
      FROM invoices i
      WHERE i.tenant_id = $tenantId AND i.id = $invoiceId;
    `,
      {
        $tenantId: tenantId,
        $invoiceId: invoiceId,
      }
    );
  }

  listByTenantScoped(tenantId, constraints, { page = 1, pageSize = 20 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    if (!constraints || constraints.mode === 'tenant') {
      const items = this.db.all(
        `
        SELECT i.*
        FROM invoices i
        WHERE i.tenant_id = $tenantId
        ORDER BY i.created_at DESC
        LIMIT $limit OFFSET $offset;
      `,
        {
          $tenantId: tenantId,
          $limit: limit,
          $offset: offset,
        }
      );

      const totalRow = this.db.getOne(
        'SELECT COUNT(*) AS total FROM invoices WHERE tenant_id = $tenantId;',
        { $tenantId: tenantId }
      );

      return {
        items,
        page: Math.max(1, Number(page)),
        pageSize: limit,
        total: Number(totalRow?.total || 0),
      };
    }

    if (constraints.mode === 'none') {
      return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
    }

    if (constraints.mode === 'own') {
      const items = this.db.all(
        `
        SELECT i.*
        FROM invoices i
        WHERE i.tenant_id = $tenantId AND i.created_by_membership_id = $membershipId
        ORDER BY i.created_at DESC
        LIMIT $limit OFFSET $offset;
      `,
        {
          $tenantId: tenantId,
          $membershipId: constraints.membershipId,
          $limit: limit,
          $offset: offset,
        }
      );

      const totalRow = this.db.getOne(
        `
        SELECT COUNT(*) AS total
        FROM invoices i
        WHERE i.tenant_id = $tenantId AND i.created_by_membership_id = $membershipId;
      `,
        {
          $tenantId: tenantId,
          $membershipId: constraints.membershipId,
        }
      );

      return {
        items,
        page: Math.max(1, Number(page)),
        pageSize: limit,
        total: Number(totalRow?.total || 0),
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
        { page, pageSize }
      );
    }

    const params = {
      $tenantId: tenantId,
      $limit: limit,
      $offset: offset,
    };
    const orgPlaceholders = orgUnitIds.map((_, index) => `$orgUnit${index}`);
    orgUnitIds.forEach((id, index) => {
      params[`$orgUnit${index}`] = id;
    });

    let where = `i.tenant_id = $tenantId AND i.org_unit_id IN (${orgPlaceholders.join(', ')})`;
    if (constraints.mode === 'mixed') {
      where = `(${where} OR i.created_by_membership_id = $membershipId)`;
      params.$membershipId = constraints.membershipId;
    }

    const items = this.db.all(
      `
      SELECT i.*
      FROM invoices i
      WHERE ${where}
      ORDER BY i.created_at DESC
      LIMIT $limit OFFSET $offset;
    `,
      params
    );

    const totalRow = this.db.getOne(
      `SELECT COUNT(*) AS total FROM invoices i WHERE ${where};`,
      params
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  transitionToSubmitted(tenantId, invoiceId) {
    const existing = this.getById(tenantId, invoiceId);
    if (!existing) {
      throw new Error('Invoice not found');
    }
    if (existing.status !== 'draft') {
      throw new Error('Invalid invoice state transition');
    }

    const timestamp = now();
    this.db.run(
      `
      UPDATE invoices
      SET status = 'submitted',
          submitted_at = $submittedAt,
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $invoiceId AND status = 'draft';
    `,
      {
        $tenantId: tenantId,
        $invoiceId: invoiceId,
        $submittedAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    const updated = this.getById(tenantId, invoiceId);
    if (!updated || updated.status !== 'submitted') {
      throw new Error('Stale invoice state transition');
    }

    return updated;
  }

  transitionToDecision(tenantId, invoiceId, status, decidedByMembershipId) {
    if (!['approved', 'rejected'].includes(status)) {
      throw new Error('Invalid invoice decision state');
    }

    const existing = this.getById(tenantId, invoiceId);
    if (!existing) {
      throw new Error('Invoice not found');
    }
    if (existing.status !== 'submitted') {
      throw new Error('Invalid invoice state transition');
    }

    const decider = this.getCreatorMembership(tenantId, decidedByMembershipId);
    if (!decider || decider.status !== 'active') {
      throw new Error('Deciding membership must be active in tenant');
    }

    const timestamp = now();
    this.db.run(
      `
      UPDATE invoices
      SET status = $status,
          decided_at = $decidedAt,
          decided_by_membership_id = $decidedByMembershipId,
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $invoiceId AND status = 'submitted';
    `,
      {
        $tenantId: tenantId,
        $invoiceId: invoiceId,
        $status: status,
        $decidedAt: timestamp,
        $decidedByMembershipId: decidedByMembershipId,
        $updatedAt: timestamp,
      }
    );

    const updated = this.getById(tenantId, invoiceId);
    if (!updated || updated.status !== status) {
      throw new Error('Stale invoice state transition');
    }

    return updated;
  }
}

import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

const requireTenantId = (tenantId) => {
  if (!tenantId) {
    throw new Error('tenantId is required');
  }
};

const isDateString = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

export class PayrollRepository {
  constructor(db) {
    this.db = db;
  }

  getMembership(tenantId, membershipId) {
    return this.db.getOne(
      `
      SELECT id, tenant_id, status, org_unit_id
      FROM memberships
      WHERE tenant_id = $tenantId AND id = $membershipId;
    `,
      { $tenantId: tenantId, $membershipId: membershipId }
    );
  }

  createRun(tenantId, input) {
    requireTenantId(tenantId);

    if (!isDateString(input.periodStart) || !isDateString(input.periodEnd)) {
      throw new Error('Payroll period must be an ISO date string');
    }
    if (input.periodEnd < input.periodStart) {
      throw new Error('Payroll period end must be on or after period start');
    }
    if (!/^[A-Z]{3}$/.test(input.currency || '')) {
      throw new Error('currency must be a 3-letter uppercase ISO code');
    }

    const existing = this.getRunByPeriod(tenantId, input.periodStart, input.periodEnd);
    if (existing) {
      throw new Error('Duplicate payroll run period');
    }

    const creator = this.getMembership(tenantId, input.createdByMembershipId);
    if (!creator) {
      throw new Error('Creator membership not found');
    }
    if (creator.status !== 'active') {
      throw new Error('Creator membership must be active in tenant');
    }

    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO payroll_runs (
        id, tenant_id, period_start, period_end, currency, status,
        created_by_membership_id, finalized_by_membership_id, finalized_at,
        created_at, updated_at
      ) VALUES (
        $id, $tenantId, $periodStart, $periodEnd, $currency, 'draft',
        $createdByMembershipId, NULL, NULL, $createdAt, $updatedAt
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $periodStart: input.periodStart,
        $periodEnd: input.periodEnd,
        $currency: input.currency,
        $createdByMembershipId: input.createdByMembershipId,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getRunById(tenantId, id);
  }

  getRunById(tenantId, runId) {
    requireTenantId(tenantId);
    return this.db.getOne(
      'SELECT * FROM payroll_runs WHERE tenant_id = $tenantId AND id = $runId;',
      { $tenantId: tenantId, $runId: runId }
    );
  }

  getRunByPeriod(tenantId, periodStart, periodEnd) {
    requireTenantId(tenantId);
    return this.db.getOne(
      `
      SELECT *
      FROM payroll_runs
      WHERE tenant_id = $tenantId AND period_start = $periodStart AND period_end = $periodEnd;
    `,
      { $tenantId: tenantId, $periodStart: periodStart, $periodEnd: periodEnd }
    );
  }

  listRunsByTenant(tenantId, { page = 1, pageSize = 20 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT *
      FROM payroll_runs
      WHERE tenant_id = $tenantId
      ORDER BY created_at DESC
      LIMIT $limit OFFSET $offset;
    `,
      { $tenantId: tenantId, $limit: limit, $offset: offset }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM payroll_runs WHERE tenant_id = $tenantId;',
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

  getEntryById(tenantId, entryId) {
    return this.db.getOne(
      'SELECT * FROM payroll_entries WHERE tenant_id = $tenantId AND id = $entryId;',
      { $tenantId: tenantId, $entryId: entryId }
    );
  }

  listEntriesByRun(tenantId, payrollRunId, { page = 1, pageSize = 20 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT *
      FROM payroll_entries
      WHERE tenant_id = $tenantId AND payroll_run_id = $payrollRunId
      ORDER BY created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      { $tenantId: tenantId, $payrollRunId: payrollRunId, $limit: limit, $offset: offset }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM payroll_entries WHERE tenant_id = $tenantId AND payroll_run_id = $payrollRunId;',
      { $tenantId: tenantId, $payrollRunId: payrollRunId }
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  listEntriesByMembership(tenantId, membershipId, { page = 1, pageSize = 20 } = {}) {
    requireTenantId(tenantId);
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT
        e.*,
        r.period_start,
        r.period_end,
        r.currency,
        r.status AS run_status,
        r.finalized_at AS run_finalized_at,
        r.finalized_by_membership_id AS run_finalized_by_membership_id
      FROM payroll_entries e
      JOIN payroll_runs r ON r.id = e.payroll_run_id AND r.tenant_id = e.tenant_id
      WHERE e.tenant_id = $tenantId AND e.membership_id = $membershipId
      ORDER BY e.created_at DESC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $membershipId: membershipId,
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM payroll_entries WHERE tenant_id = $tenantId AND membership_id = $membershipId;',
      {
        $tenantId: tenantId,
        $membershipId: membershipId,
      }
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  countEntriesByRun(tenantId, payrollRunId) {
    requireTenantId(tenantId);
    const row = this.db.getOne(
      'SELECT COUNT(*) AS total FROM payroll_entries WHERE tenant_id = $tenantId AND payroll_run_id = $payrollRunId;',
      { $tenantId: tenantId, $payrollRunId: payrollRunId }
    );
    return Number(row?.total || 0);
  }

  addEntry(tenantId, payrollRunId, input) {
    requireTenantId(tenantId);

    const run = this.getRunById(tenantId, payrollRunId);
    if (!run) {
      throw new Error('Payroll run not found');
    }
    if (run.status !== 'draft') {
      throw new Error('Finalized payroll runs are immutable');
    }

    const membership = this.getMembership(tenantId, input.membershipId);
    if (!membership) {
      throw new Error('Payroll entry membership not found');
    }
    if (membership.status !== 'active') {
      throw new Error('Payroll entry membership must be active in tenant');
    }

    const existing = this.db.getOne(
      `
      SELECT id
      FROM payroll_entries
      WHERE tenant_id = $tenantId AND payroll_run_id = $payrollRunId AND membership_id = $membershipId;
    `,
      { $tenantId: tenantId, $payrollRunId: payrollRunId, $membershipId: input.membershipId }
    );
    if (existing) {
      throw new Error('Duplicate payroll entry');
    }

    if (!Number.isInteger(input.grossMinor) || input.grossMinor < 0) {
      throw new Error('grossMinor must be a nonnegative integer');
    }
    if (!Number.isInteger(input.deductionsMinor) || input.deductionsMinor < 0) {
      throw new Error('deductionsMinor must be a nonnegative integer');
    }
    if (!Number.isInteger(input.netMinor) || input.netMinor < 0) {
      throw new Error('netMinor must be a nonnegative integer');
    }
    if (input.grossMinor - input.deductionsMinor !== input.netMinor) {
      throw new Error('gross minus deductions must equal net');
    }

    const id = randomUUID();
    const timestamp = now();
    this.db.run(
      `
      INSERT INTO payroll_entries (
        id, tenant_id, payroll_run_id, membership_id, gross_minor,
        deductions_minor, net_minor, created_at, updated_at
      ) VALUES (
        $id, $tenantId, $payrollRunId, $membershipId, $grossMinor,
        $deductionsMinor, $netMinor, $createdAt, $updatedAt
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $payrollRunId: payrollRunId,
        $membershipId: input.membershipId,
        $grossMinor: input.grossMinor,
        $deductionsMinor: input.deductionsMinor,
        $netMinor: input.netMinor,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getEntryById(tenantId, id);
  }

  finalizeRun(tenantId, payrollRunId, finalizedByMembershipId) {
    requireTenantId(tenantId);
    const membership = this.getMembership(tenantId, finalizedByMembershipId);
    if (!membership) {
      throw new Error('Finalizer membership not found');
    }
    if (membership.status !== 'active') {
      throw new Error('Finalizer membership must be active in tenant');
    }

    const existing = this.getRunById(tenantId, payrollRunId);
    if (!existing) {
      throw new Error('Payroll run not found');
    }
    if (existing.status !== 'draft') {
      throw new Error('Finalized payroll runs are immutable');
    }

    const timestamp = now();
    this.db.run(
      `
      UPDATE payroll_runs
      SET status = 'finalized',
          finalized_by_membership_id = $finalizedByMembershipId,
          finalized_at = $finalizedAt,
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $payrollRunId AND status = 'draft';
    `,
      {
        $tenantId: tenantId,
        $payrollRunId: payrollRunId,
        $finalizedByMembershipId: finalizedByMembershipId,
        $finalizedAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    const run = this.getRunById(tenantId, payrollRunId);
    if (run.status !== 'finalized') {
      throw new Error('Stale payroll run finalization');
    }
    return run;
  }

  updateEntry(tenantId, entryId, patch) {
    requireTenantId(tenantId);
    const existing = this.getEntryById(tenantId, entryId);
    if (!existing) {
      throw new Error('Payroll entry not found');
    }

    const run = this.getRunById(tenantId, existing.payroll_run_id);
    if (!run || run.status !== 'draft') {
      throw new Error('Finalized payroll runs are immutable');
    }

    const grossMinor = patch.grossMinor ?? existing.gross_minor;
    const deductionsMinor = patch.deductionsMinor ?? existing.deductions_minor;
    const netMinor = patch.netMinor ?? existing.net_minor;

    if (!Number.isInteger(grossMinor) || grossMinor < 0) {
      throw new Error('grossMinor must be a nonnegative integer');
    }
    if (!Number.isInteger(deductionsMinor) || deductionsMinor < 0) {
      throw new Error('deductionsMinor must be a nonnegative integer');
    }
    if (!Number.isInteger(netMinor) || netMinor < 0) {
      throw new Error('netMinor must be a nonnegative integer');
    }
    if (grossMinor - deductionsMinor !== netMinor) {
      throw new Error('gross minus deductions must equal net');
    }

    this.db.run(
      `
      UPDATE payroll_entries
      SET gross_minor = $grossMinor,
          deductions_minor = $deductionsMinor,
          net_minor = $netMinor,
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $entryId;
    `,
      {
        $tenantId: tenantId,
        $entryId: entryId,
        $grossMinor: grossMinor,
        $deductionsMinor: deductionsMinor,
        $netMinor: netMinor,
        $updatedAt: now(),
      }
    );

    return this.getEntryById(tenantId, entryId);
  }

  getEntryByMembership(tenantId, payrollRunId, membershipId) {
    return this.db.getOne(
      `
      SELECT *
      FROM payroll_entries
      WHERE tenant_id = $tenantId AND payroll_run_id = $payrollRunId AND membership_id = $membershipId;
    `,
      { $tenantId: tenantId, $payrollRunId: payrollRunId, $membershipId: membershipId }
    );
  }
}

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';
import { PayrollRepository } from '../src/modules/payroll/repository.js';
import { PayrollService } from '../src/modules/payroll/service.js';

let bundle;
let db;
let audit;
let payrollRepo;
let payrollService;

const getTenantBySlug = (slug) =>
  db.getOne('SELECT * FROM tenants WHERE slug = $slug;', {
    $slug: slug,
  });

const getMembershipByEmail = (tenantId, email) =>
  db.getOne(
    `
    SELECT m.*
    FROM memberships m
    JOIN users u ON u.id = m.user_id
    WHERE m.tenant_id = $tenantId AND u.email_normalized = $email;
  `,
    {
      $tenantId: tenantId,
      $email: email.trim().toLowerCase(),
    }
  );

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  db = bundle.db;
  audit = bundle.modules.audit;
  payrollRepo = new PayrollRepository(db);
  payrollService = new PayrollService({ repo: payrollRepo });
  await runSeed(db, 8);
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P6 payroll lifecycle', () => {
  it('creates draft runs, adds entries, and finalizes once', () => {
    const alpha = getTenantBySlug('alpha-corp');
    const admin = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');
    const employee = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const run = payrollService.createRun(alpha.id, {
      createdByMembershipId: admin.id,
      periodStart: '2026-06-01',
      periodEnd: '2026-06-15',
      currency: 'USD',
    });
    expect(run.status).toBe('draft');

    const entry = payrollService.addEntry(alpha.id, run.id, {
      membershipId: employee.id,
      grossMinor: 120000,
      deductionsMinor: 20000,
      netMinor: 100000,
    });
    expect(entry.net_minor).toBe(100000);

    const finalized = payrollService.finalizeRun(alpha.id, run.id, admin.id);
    expect(finalized.status).toBe('finalized');
    expect(finalized.finalized_by_membership_id).toBe(admin.id);

    const list = payrollRepo.listRunsByTenant(alpha.id, { page: 1, pageSize: 10 });
    expect(list.total).toBe(1);
    expect(list.items[0].status).toBe('finalized');
  });

  it('rejects invalid periods, duplicates, foreign membership, and math mismatches', () => {
    const alpha = getTenantBySlug('alpha-corp');
    const beta = getTenantBySlug('beta-inc');
    const admin = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');
    const betaMember = getMembershipByEmail(beta.id, 'beta.admin@example.com');

    expect(() =>
      payrollService.createRun(alpha.id, {
        createdByMembershipId: admin.id,
        periodStart: '2026-06-20',
        periodEnd: '2026-06-10',
        currency: 'USD',
      })
    ).toThrow('Payroll period end must be on or after period start');

    const run = payrollService.createRun(alpha.id, {
      createdByMembershipId: admin.id,
      periodStart: '2026-06-16',
      periodEnd: '2026-06-30',
      currency: 'USD',
    });

    expect(() =>
      payrollService.createRun(alpha.id, {
        createdByMembershipId: admin.id,
        periodStart: '2026-06-16',
        periodEnd: '2026-06-30',
        currency: 'USD',
      })
    ).toThrow('Duplicate payroll run period');

    expect(() =>
      payrollService.addEntry(alpha.id, run.id, {
        membershipId: betaMember.id,
        grossMinor: 1000,
        deductionsMinor: 0,
        netMinor: 1000,
      })
    ).toThrow('Resource not found');

    expect(() =>
      payrollService.addEntry(alpha.id, run.id, {
        membershipId: admin.id,
        grossMinor: 1000,
        deductionsMinor: 400,
        netMinor: 700,
      })
    ).toThrow('gross minus deductions must equal net');
  });

  it('prevents duplicate entries and post-finalization edits', () => {
    const alpha = getTenantBySlug('alpha-corp');
    const admin = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');
    const employee = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const run = payrollService.createRun(alpha.id, {
      createdByMembershipId: admin.id,
      periodStart: '2026-07-01',
      periodEnd: '2026-07-15',
      currency: 'USD',
    });

    const entry = payrollService.addEntry(alpha.id, run.id, {
      membershipId: employee.id,
      grossMinor: 85000,
      deductionsMinor: 15000,
      netMinor: 70000,
    });
    expect(entry.gross_minor).toBe(85000);

    expect(() =>
      payrollService.addEntry(alpha.id, run.id, {
        membershipId: employee.id,
        grossMinor: 85000,
        deductionsMinor: 15000,
        netMinor: 70000,
      })
    ).toThrow('Duplicate payroll entry');

    const finalized = payrollService.finalizeRun(alpha.id, run.id, admin.id);
    expect(finalized.status).toBe('finalized');

    expect(() =>
      payrollService.updateEntry(alpha.id, entry.id, {
        grossMinor: 90000,
        deductionsMinor: 15000,
        netMinor: 75000,
      })
    ).toThrow('Finalized payroll runs are immutable');

    expect(() => payrollService.finalizeRun(alpha.id, run.id, admin.id)).toThrow(
      'Finalized payroll runs are immutable'
    );
  });

  it('redacts payroll metadata from audit events', () => {
    const alpha = getTenantBySlug('alpha-corp');
    const admin = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');
    const run = payrollService.createRun(alpha.id, {
      createdByMembershipId: admin.id,
      periodStart: '2026-08-01',
      periodEnd: '2026-08-15',
      currency: 'USD',
    });

    audit.append({
      tenantId: alpha.id,
      actorType: 'membership',
      actorId: admin.id,
      action: 'payroll.read',
      targetType: 'payroll_run',
      targetId: run.id,
      outcome: 'success',
      reasonCode: 'OK',
      correlationId: 'corr-payroll-redaction',
      metadata: {
        safe: 'keep',
        payrollRunId: run.id,
        gross_minor: 120000,
        deductions_minor: 20000,
        net_minor: 100000,
      },
    });

    const events = audit.searchTenantEvents(alpha.id, {
      action: 'payroll.read',
      page: 1,
      pageSize: 10,
    });
    expect(events.items[0].metadata.safe).toBe('keep');
    expect(JSON.stringify(events.items[0].metadata)).not.toContain('gross_minor');
    expect(JSON.stringify(events.items[0].metadata)).not.toContain('120000');
  });
});

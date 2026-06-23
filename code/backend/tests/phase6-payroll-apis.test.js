import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let bundle;
let app;
let db;
let accessControl;
let audit;

const login = async (email, password) => {
  const response = await request(app).post('/api/auth/login').send({ email, password });
  return {
    status: response.status,
    cookie: response.headers['set-cookie']?.[0],
    csrfToken: response.body.csrfToken,
  };
};

const selectTenant = async ({ cookie, tenantId }) => {
  return request(app).post('/api/auth/active-tenant').set('Cookie', cookie).send({ tenantId });
};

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

const assignRole = async ({
  adminCookie,
  csrfToken,
  tenantId,
  membershipId,
  roleName,
  scopeType,
  scopeOrgUnitId,
}) => {
  const role = accessControl.getRoleByName(tenantId, roleName);
  expect(role).toBeTruthy();

  const response = await request(app)
    .post(`/api/tenants/${tenantId}/assignments`)
    .set('Cookie', adminCookie)
    .set('x-csrf-token', csrfToken)
    .send({
      membershipId,
      roleId: role.id,
      scopeType,
      scopeOrgUnitId,
    });

  expect(response.status).toBe(201);
  return response.body.assignment;
};

const createMembership = async ({
  adminCookie,
  csrfToken,
  tenantId,
  email,
  displayName,
  orgUnitId,
}) => {
  const response = await request(app)
    .post(`/api/tenants/${tenantId}/memberships`)
    .set('Cookie', adminCookie)
    .set('x-csrf-token', csrfToken)
    .send({ email, displayName, password: 'Password123!', status: 'active', orgUnitId });

  expect(response.status).toBe(201);
  return response.body.membership;
};

const createPayrollRun = async ({ tenantId, cookie, csrfToken, body }) => {
  return request(app)
    .post(`/api/tenants/${tenantId}/payroll-runs`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send(body);
};

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  app = bundle.app;
  db = bundle.db;
  accessControl = bundle.modules.accessControl;
  audit = bundle.modules.audit;
  await runSeed(db, 8);
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P6 payroll APIs and authorization', () => {
  it('lets employees self-view only own payroll entries', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const payrollAdminMembership = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');
    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: payrollAdminMembership.id,
      roleName: 'Payroll Administrator',
      scopeType: 'tenant',
    });

    const employeeMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');
    const coworkerMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.coworker@example.com',
      displayName: 'Alpha Coworker',
      orgUnitId: employeeMembership.org_unit_id,
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: employeeMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });

    const runResponse = await createPayrollRun({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      body: {
        periodStart: '2026-09-01',
        periodEnd: '2026-09-15',
        currency: 'USD',
      },
    });
    expect(runResponse.status).toBe(201);

    const runId = runResponse.body.run.id;

    const employeeEntry = await request(app)
      .post(`/api/tenants/${alpha.id}/payroll-runs/${runId}/entries`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        membershipId: employeeMembership.id,
        grossMinor: 150000,
        deductionsMinor: 25000,
        netMinor: 125000,
      });
    expect(employeeEntry.status).toBe(201);

    const coworkerEntry = await request(app)
      .post(`/api/tenants/${alpha.id}/payroll-runs/${runId}/entries`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        membershipId: coworkerMembership.id,
        grossMinor: 90000,
        deductionsMinor: 10000,
        netMinor: 80000,
      });
    expect(coworkerEntry.status).toBe(201);

    const employeeAuth = await login('global.user@example.com', 'Password123!');
    await selectTenant({ cookie: employeeAuth.cookie, tenantId: alpha.id });

    const ownPayroll = await request(app)
      .get(`/api/tenants/${alpha.id}/my-payroll`)
      .set('Cookie', employeeAuth.cookie);
    expect(ownPayroll.status).toBe(200);
    expect(ownPayroll.body.total).toBe(1);
    expect(ownPayroll.body.items[0].entry.membership_id).toBe(employeeMembership.id);
    expect(ownPayroll.body.items[0].entry.gross_minor).toBe(150000);
    expect(ownPayroll.body.items[0].payrollRun.periodStart).toBe('2026-09-01');

    const ownRunList = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs`)
      .set('Cookie', employeeAuth.cookie);
    expect(ownRunList.status).toBe(403);
  });

  it('requires explicit payroll capabilities for tenant admins and managers', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const managerMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.manager@example.com',
      displayName: 'Alpha Manager',
      orgUnitId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').org_unit_id,
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: managerMembership.id,
      roleName: 'Manager',
      scopeType: 'org_unit',
      scopeOrgUnitId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').org_unit_id,
    });

    const adminBeforeGrant = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs`)
      .set('Cookie', adminAuth.cookie);
    expect(adminBeforeGrant.status).toBe(403);

    const managerAuth = await login('alpha.manager@example.com', 'Password123!');
    await selectTenant({ cookie: managerAuth.cookie, tenantId: alpha.id });

    const managerDenied = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs`)
      .set('Cookie', managerAuth.cookie);
    expect(managerDenied.status).toBe(403);

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Payroll Administrator',
      scopeType: 'tenant',
    });

    const adminAfterGrant = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs`)
      .set('Cookie', adminAuth.cookie);
    expect(adminAfterGrant.status).toBe(200);
  });

  it('supports privileged payroll editing, finalization, and foreign-id denial', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const beta = getTenantBySlug('beta-inc');

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Payroll Administrator',
      scopeType: 'tenant',
    });

    const employeeMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');
    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: employeeMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });

    const runResponse = await createPayrollRun({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      body: {
        periodStart: '2026-10-01',
        periodEnd: '2026-10-15',
        currency: 'USD',
      },
    });
    expect(runResponse.status).toBe(201);

    const runId = runResponse.body.run.id;

    const entryResponse = await request(app)
      .post(`/api/tenants/${alpha.id}/payroll-runs/${runId}/entries`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        membershipId: employeeMembership.id,
        grossMinor: 180000,
        deductionsMinor: 30000,
        netMinor: 150000,
      });
    expect(entryResponse.status).toBe(201);

    const entryId = entryResponse.body.entry.id;

    const updatedEntry = await request(app)
      .patch(`/api/tenants/${alpha.id}/payroll-entries/${entryId}`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        grossMinor: 190000,
        deductionsMinor: 30000,
        netMinor: 160000,
      });
    expect(updatedEntry.status).toBe(200);
    expect(updatedEntry.body.entry.net_minor).toBe(160000);

    const runDetail = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs/${runId}`)
      .set('Cookie', adminAuth.cookie);
    expect(runDetail.status).toBe(200);
    expect(runDetail.body.entryCount).toBe(1);

    const runEntries = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs/${runId}/entries`)
      .set('Cookie', adminAuth.cookie);
    expect(runEntries.status).toBe(200);
    expect(runEntries.body.items[0].entry.id).toBe(entryId);

    const finalized = await request(app)
      .post(`/api/tenants/${alpha.id}/payroll-runs/${runId}/finalize`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(finalized.status).toBe(200);
    expect(finalized.body.run.status).toBe('finalized');

    const updateAfterFinalize = await request(app)
      .patch(`/api/tenants/${alpha.id}/payroll-entries/${entryId}`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        grossMinor: 200000,
        deductionsMinor: 30000,
        netMinor: 170000,
      });
    expect(updateAfterFinalize.status).toBe(409);
    expect(updateAfterFinalize.body.reason).toBe('PAYROLL_FINALIZED');

    const betaAuth = await login('beta.admin@example.com', 'Password123!');
    const betaSelection = await selectTenant({ cookie: betaAuth.cookie, tenantId: beta.id });

    await assignRole({
      adminCookie: betaAuth.cookie,
      csrfToken: betaSelection.body.csrfToken,
      tenantId: beta.id,
      membershipId: getMembershipByEmail(beta.id, 'beta.admin@example.com').id,
      roleName: 'Payroll Administrator',
      scopeType: 'tenant',
    });

    const betaRun = await createPayrollRun({
      tenantId: beta.id,
      cookie: betaAuth.cookie,
      csrfToken: betaSelection.body.csrfToken,
      body: {
        periodStart: '2026-10-01',
        periodEnd: '2026-10-15',
        currency: 'USD',
      },
    });
    expect(betaRun.status).toBe(201);

    const foreignLookup = await request(app)
      .get(`/api/tenants/${alpha.id}/payroll-runs/${betaRun.body.run.id}`)
      .set('Cookie', adminAuth.cookie);
    expect(foreignLookup.status).toBe(404);

    const readEvents = audit.searchTenantEvents(alpha.id, {
      action: 'payroll.read',
      page: 1,
      pageSize: 20,
    });
    expect(readEvents.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(readEvents.items[0].metadata)).not.toContain('gross_minor');
    expect(JSON.stringify(readEvents.items[0].metadata)).not.toContain('190000');
  });
});

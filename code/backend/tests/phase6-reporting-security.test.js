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

const createExpense = async ({ tenantId, cookie, csrfToken, amountMinor = 10000 }) =>
  request(app)
    .post(`/api/tenants/${tenantId}/expenses`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send({
      amountMinor,
      currency: 'USD',
      description: 'Expense for reporting',
    });

const createInvoice = async ({ tenantId, cookie, csrfToken, amountMinor = 20000 }) =>
  request(app)
    .post(`/api/tenants/${tenantId}/invoices`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send({
      vendorName: 'Reporting Vendor',
      amountMinor,
      currency: 'USD',
    });

const submitInvoice = async ({ tenantId, invoiceId, cookie, csrfToken }) =>
  request(app)
    .post(`/api/tenants/${tenantId}/invoices/${invoiceId}/submit`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send({});

const createPayrollRun = async ({ tenantId, cookie, csrfToken, periodStart, periodEnd }) =>
  request(app)
    .post(`/api/tenants/${tenantId}/payroll-runs`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send({
      periodStart,
      periodEnd,
      currency: 'USD',
    });

const addPayrollEntry = async ({ tenantId, runId, cookie, csrfToken, membershipId, grossMinor }) =>
  request(app)
    .post(`/api/tenants/${tenantId}/payroll-runs/${runId}/entries`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send({
      membershipId,
      grossMinor,
      deductionsMinor: 1000,
      netMinor: grossMinor - 1000,
    });

const runReport = async ({ tenantId, cookie, csrfToken, reportKey, parameters }) =>
  request(app)
    .post(`/api/tenants/${tenantId}/report-runs`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send({ reportKey, parameters: parameters || {} });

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

describe('P6 reporting security and leakage', () => {
  it('enforces normal-vs-sensitive report permissions and cross-tenant isolation', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const beta = getTenantBySlug('beta-inc');

    const alphaAdminAuth = await login('alpha.admin@example.com', 'Password123!');
    const alphaAdminTenant = await selectTenant({
      cookie: alphaAdminAuth.cookie,
      tenantId: alpha.id,
    });

    await assignRole({
      adminCookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Payroll Administrator',
      scopeType: 'tenant',
    });

    await assignRole({
      adminCookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Expense Administrator',
      scopeType: 'tenant',
    });

    await assignRole({
      adminCookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Invoice Administrator',
      scopeType: 'tenant',
    });

    await assignRole({
      adminCookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Reporting Analyst',
      scopeType: 'tenant',
    });

    const alphaExpense = await createExpense({
      tenantId: alpha.id,
      cookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      amountMinor: 12345,
    });
    expect(alphaExpense.status).toBe(201);

    const alphaInvoice = await createInvoice({
      tenantId: alpha.id,
      cookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      amountMinor: 22345,
    });
    expect(alphaInvoice.status).toBe(201);

    const alphaInvoiceSubmit = await submitInvoice({
      tenantId: alpha.id,
      invoiceId: alphaInvoice.body.invoice.id,
      cookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
    });
    expect(alphaInvoiceSubmit.status).toBe(200);

    const payrollRun = await createPayrollRun({
      tenantId: alpha.id,
      cookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-15',
    });
    expect(payrollRun.status).toBe(201);

    const alphaMember = getMembershipByEmail(alpha.id, 'global.user@example.com');
    const alphaPayrollEntry = await addPayrollEntry({
      tenantId: alpha.id,
      runId: payrollRun.body.run.id,
      cookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      membershipId: alphaMember.id,
      grossMinor: 50000,
    });
    expect(alphaPayrollEntry.status).toBe(201);

    const employeeAuth = await login('global.user@example.com', 'Password123!');
    const employeeTenant = await selectTenant({ cookie: employeeAuth.cookie, tenantId: alpha.id });

    await assignRole({
      adminCookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'global.user@example.com').id,
      roleName: 'Reporting Viewer',
      scopeType: 'own',
    });

    const employeeNormal = await runReport({
      tenantId: alpha.id,
      cookie: employeeAuth.cookie,
      csrfToken: employeeTenant.body.csrfToken,
      reportKey: 'expense_summary',
    });
    expect(employeeNormal.status).toBe(201);

    const employeeSensitive = await runReport({
      tenantId: alpha.id,
      cookie: employeeAuth.cookie,
      csrfToken: employeeTenant.body.csrfToken,
      reportKey: 'payroll_run_summary',
    });
    expect(employeeSensitive.status).toBe(404);

    const adminSensitive = await runReport({
      tenantId: alpha.id,
      cookie: alphaAdminAuth.cookie,
      csrfToken: alphaAdminTenant.body.csrfToken,
      reportKey: 'payroll_run_summary',
    });
    expect(adminSensitive.status).toBe(201);
    expect(adminSensitive.body.run.result.totals.grossMinor).toBe(50000);

    const betaAdminAuth = await login('beta.admin@example.com', 'Password123!');
    const betaAdminTenant = await selectTenant({ cookie: betaAdminAuth.cookie, tenantId: beta.id });

    await assignRole({
      adminCookie: betaAdminAuth.cookie,
      csrfToken: betaAdminTenant.body.csrfToken,
      tenantId: beta.id,
      membershipId: getMembershipByEmail(beta.id, 'beta.admin@example.com').id,
      roleName: 'Reporting Analyst',
      scopeType: 'tenant',
    });

    const foreignRead = await request(app)
      .get(`/api/tenants/${beta.id}/report-runs/${adminSensitive.body.run.id}`)
      .set('Cookie', betaAdminAuth.cookie);
    expect(foreignRead.status).toBe(404);
  });

  it('applies org/own scope to report output and minimizes result shape', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminTenant = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Reporting Analyst',
      scopeType: 'tenant',
    });

    const employeeMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const managerMembershipResponse = await request(app)
      .post(`/api/tenants/${alpha.id}/memberships`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminTenant.body.csrfToken)
      .send({
        email: 'alpha.scope.manager@example.com',
        displayName: 'Scope Manager',
        password: 'Password123!',
        status: 'active',
        orgUnitId: employeeMembership.org_unit_id,
      });
    expect(managerMembershipResponse.status).toBe(201);

    const managerMembership = managerMembershipResponse.body.membership;

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: managerMembership.id,
      roleName: 'Manager',
      scopeType: 'org_unit',
      scopeOrgUnitId: employeeMembership.org_unit_id,
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: managerMembership.id,
      roleName: 'Reporting Analyst',
      scopeType: 'org_unit',
      scopeOrgUnitId: employeeMembership.org_unit_id,
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: employeeMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });

    const expense1 = await createExpense({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      amountMinor: 5000,
    });
    expect(expense1.status).toBe(201);

    const managerAuth = await login('alpha.scope.manager@example.com', 'Password123!');
    const managerTenant = await selectTenant({ cookie: managerAuth.cookie, tenantId: alpha.id });

    const employeeAuth = await login('global.user@example.com', 'Password123!');
    const employeeTenant = await selectTenant({ cookie: employeeAuth.cookie, tenantId: alpha.id });

    const scopedExpense = await createExpense({
      tenantId: alpha.id,
      cookie: employeeAuth.cookie,
      csrfToken: employeeTenant.body.csrfToken,
      amountMinor: 6100,
    });
    expect(scopedExpense.status).toBe(201);

    const managerReport = await runReport({
      tenantId: alpha.id,
      cookie: managerAuth.cookie,
      csrfToken: managerTenant.body.csrfToken,
      reportKey: 'expense_summary',
    });
    expect(managerReport.status).toBe(201);
    expect(managerReport.body.run.result.totalVisibleExpenses).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(managerReport.body.run.result)).not.toContain('description');

    const ownReport = await runReport({
      tenantId: alpha.id,
      cookie: employeeAuth.cookie,
      csrfToken: employeeTenant.body.csrfToken,
      reportKey: 'tenant_member_summary',
    });
    expect(ownReport.status).toBe(404);
  });

  it('records reporting audit events without salary leakage and rejects unsupported definitions', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminTenant = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      tenantId: alpha.id,
      membershipId: getMembershipByEmail(alpha.id, 'alpha.admin@example.com').id,
      roleName: 'Reporting Analyst',
      scopeType: 'tenant',
    });

    const unsupported = await runReport({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      reportKey: 'does_not_exist',
    });
    expect(unsupported.status).toBe(404);

    const expenseSummary = await runReport({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminTenant.body.csrfToken,
      reportKey: 'expense_summary',
    });
    expect(expenseSummary.status).toBe(201);

    const runId = expenseSummary.body.run.id;
    const fetched = await request(app)
      .get(`/api/tenants/${alpha.id}/report-runs/${runId}`)
      .set('Cookie', adminAuth.cookie);
    expect(fetched.status).toBe(200);

    const events = audit.searchTenantEvents(alpha.id, {
      action: 'reporting.read',
      page: 1,
      pageSize: 20,
    });
    expect(events.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(events.items[0].metadata)).not.toContain('gross_minor');
    expect(JSON.stringify(events.items[0].metadata)).not.toContain('net_minor');
  });
});

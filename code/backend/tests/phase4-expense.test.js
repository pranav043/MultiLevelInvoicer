import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let bundle;
let app;
let db;
let accessControl;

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
    .send({
      email,
      displayName,
      password: 'Password123!',
      status: 'active',
      orgUnitId,
    });

  expect(response.status).toBe(201);
  return response.body.membership;
};

const assignRole = async ({
  adminCookie,
  csrfToken,
  tenantId,
  membershipId,
  roleName,
  scopeType,
  scopeOrgUnitId = null,
  includeDescendants = false,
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
      includeDescendants,
    });

  expect(response.status).toBe(201);
  return response.body.assignment;
};

const createExpense = async ({ tenantId, cookie, csrfToken, body, correlationId = null }) => {
  const req = request(app)
    .post(`/api/tenants/${tenantId}/expenses`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send(body);

  if (correlationId) {
    req.set('x-correlation-id', correlationId);
  }

  return req;
};

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  app = bundle.app;
  db = bundle.db;
  accessControl = bundle.modules.accessControl;
  await runSeed(db, 8);
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P4 expense vertical slice', () => {
  it('enforces money validation and state transitions', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const invalidMoney = await createExpense({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      body: {
        amountMinor: 0,
        currency: 'USD',
        description: 'Invalid',
      },
    });
    expect(invalidMoney.status).toBe(400);

    const created = await createExpense({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      body: {
        amountMinor: 12345,
        currency: 'USD',
        description: 'Laptop accessories',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.expense.status).toBe('draft');

    const submitted = await request(app)
      .post(`/api/tenants/${alpha.id}/expenses/${created.body.expense.id}/submit`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(submitted.status).toBe(200);
    expect(submitted.body.expense.status).toBe('submitted');

    const approved = await request(app)
      .post(`/api/tenants/${alpha.id}/expenses/${created.body.expense.id}/approve`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body.expense.status).toBe('approved');

    const staleSecondApprove = await request(app)
      .post(`/api/tenants/${alpha.id}/expenses/${created.body.expense.id}/approve`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(staleSecondApprove.status).toBe(409);
    expect(staleSecondApprove.body.reason).toBe('INVALID_EXPENSE_STATE');
  });

  it('applies own and descendant-org scopes and supports immediate revocation', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const alphaRoot = db.getOne(
      "SELECT * FROM org_units WHERE tenant_id = $tenantId AND name = 'Alpha Root';",
      { $tenantId: alpha.id }
    );
    const alphaFinance = db.getOne(
      "SELECT * FROM org_units WHERE tenant_id = $tenantId AND name = 'Alpha Finance';",
      { $tenantId: alpha.id }
    );

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const managerMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.manager@example.com',
      displayName: 'Alpha Manager',
      orgUnitId: alphaRoot.id,
    });

    const coworkerMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.finance@example.com',
      displayName: 'Alpha Finance User',
      orgUnitId: alphaFinance.id,
    });

    const globalMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const globalAssignment = await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: globalMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: coworkerMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: managerMembership.id,
      roleName: 'Manager',
      scopeType: 'org_unit',
      scopeOrgUnitId: alphaRoot.id,
      includeDescendants: true,
    });

    const globalAuth = await login('global.user@example.com', 'Password123!');
    const globalSelection = await selectTenant({ cookie: globalAuth.cookie, tenantId: alpha.id });

    const coworkerAuth = await login('alpha.finance@example.com', 'Password123!');
    const coworkerSelection = await selectTenant({
      cookie: coworkerAuth.cookie,
      tenantId: alpha.id,
    });

    const managerAuth = await login('alpha.manager@example.com', 'Password123!');
    await selectTenant({ cookie: managerAuth.cookie, tenantId: alpha.id });

    const globalExpense = await createExpense({
      tenantId: alpha.id,
      cookie: globalAuth.cookie,
      csrfToken: globalSelection.body.csrfToken,
      body: {
        amountMinor: 5000,
        currency: 'USD',
        description: 'Global member expense',
      },
    });
    expect(globalExpense.status).toBe(201);

    const coworkerExpense = await createExpense({
      tenantId: alpha.id,
      cookie: coworkerAuth.cookie,
      csrfToken: coworkerSelection.body.csrfToken,
      body: {
        amountMinor: 6500,
        currency: 'USD',
        description: 'Coworker finance expense',
      },
    });
    expect(coworkerExpense.status).toBe(201);

    const globalList = await request(app)
      .get(`/api/tenants/${alpha.id}/expenses`)
      .set('Cookie', globalAuth.cookie);
    expect(globalList.status).toBe(200);
    expect(globalList.body.total).toBe(1);
    expect(globalList.body.items[0].id).toBe(globalExpense.body.expense.id);

    const managerList = await request(app)
      .get(`/api/tenants/${alpha.id}/expenses`)
      .set('Cookie', managerAuth.cookie);
    expect(managerList.status).toBe(200);
    const managerIds = managerList.body.items.map((item) => item.id);
    expect(managerIds).toContain(globalExpense.body.expense.id);
    expect(managerIds).toContain(coworkerExpense.body.expense.id);

    const forbiddenDirectRead = await request(app)
      .get(`/api/tenants/${alpha.id}/expenses/${coworkerExpense.body.expense.id}`)
      .set('Cookie', globalAuth.cookie);
    expect(forbiddenDirectRead.status).toBe(403);

    const revoke = await request(app)
      .post(`/api/tenants/${alpha.id}/assignments/${globalAssignment.id}/revoke`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(revoke.status).toBe(200);

    const deniedAfterRevoke = await request(app)
      .get(`/api/tenants/${alpha.id}/expenses`)
      .set('Cookie', globalAuth.cookie);
    expect(deniedAfterRevoke.status).toBe(403);

    const denyAudit = db.getOne(
      `
      SELECT *
      FROM audit_events
      WHERE tenant_id = $tenantId
        AND action = 'authz.deny'
      ORDER BY occurred_at DESC
      LIMIT 1;
    `,
      { $tenantId: alpha.id }
    );
    expect(denyAudit).toBeTruthy();
  });

  it('blocks forged service headers and cross-tenant identifier substitution', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const beta = getTenantBySlug('beta-inc');

    const betaAuth = await login('beta.admin@example.com', 'Password123!');
    const betaSelection = await selectTenant({ cookie: betaAuth.cookie, tenantId: beta.id });

    const betaExpense = await createExpense({
      tenantId: beta.id,
      cookie: betaAuth.cookie,
      csrfToken: betaSelection.body.csrfToken,
      body: {
        amountMinor: 1111,
        currency: 'USD',
        description: 'Beta expense',
      },
    });
    expect(betaExpense.status).toBe(201);

    const alphaAuth = await login('alpha.admin@example.com', 'Password123!');
    await selectTenant({ cookie: alphaAuth.cookie, tenantId: alpha.id });

    const forged = await request(app)
      .get(`/api/tenants/${alpha.id}/expenses`)
      .set('Cookie', alphaAuth.cookie)
      .set('x-service-name', 'expense');
    expect(forged.status).toBe(403);
    expect(forged.body.reason).toBe('FORGED_SERVICE_CONTEXT');

    const foreignLookup = await request(app)
      .get(`/api/tenants/${alpha.id}/expenses/${betaExpense.body.expense.id}`)
      .set('Cookie', alphaAuth.cookie);
    expect(foreignLookup.status).toBe(404);
  });

  it('records audit and outbox events for successful transitions and skips side effects on failures', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const corrCreate = 'corr-expense-create';
    const created = await createExpense({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      correlationId: corrCreate,
      body: {
        amountMinor: 9000,
        currency: 'USD',
        description: 'Expense for audit/outbox checks',
      },
    });
    expect(created.status).toBe(201);

    const corrSubmit = 'corr-expense-submit';
    const submitted = await request(app)
      .post(`/api/tenants/${alpha.id}/expenses/${created.body.expense.id}/submit`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .set('x-correlation-id', corrSubmit)
      .send({});
    expect(submitted.status).toBe(200);

    const createAudit = db.getOne(
      `
      SELECT *
      FROM audit_events
      WHERE tenant_id = $tenantId AND action = 'expense.create' AND target_id = $expenseId;
    `,
      { $tenantId: alpha.id, $expenseId: created.body.expense.id }
    );
    expect(createAudit).toBeTruthy();
    expect(createAudit.correlation_id).toBe(corrCreate);

    const submitAudit = db.getOne(
      `
      SELECT *
      FROM audit_events
      WHERE tenant_id = $tenantId AND action = 'expense.submit' AND target_id = $expenseId;
    `,
      { $tenantId: alpha.id, $expenseId: created.body.expense.id }
    );
    expect(submitAudit).toBeTruthy();
    expect(submitAudit.correlation_id).toBe(corrSubmit);

    const outboxRows = db.all(
      `
      SELECT event_type, payload_json, correlation_id
      FROM outbox_events
      WHERE tenant_id = $tenantId AND topic = 'expense' AND payload_json LIKE $expenseIdPattern
      ORDER BY created_at ASC;
    `,
      {
        $tenantId: alpha.id,
        $expenseIdPattern: `%${created.body.expense.id}%`,
      }
    );

    expect(outboxRows.length).toBe(2);
    expect(outboxRows.map((row) => row.event_type)).toEqual([
      'expense.created',
      'expense.submitted',
    ]);
    expect(outboxRows[0].correlation_id).toBe(corrCreate);
    expect(outboxRows[1].correlation_id).toBe(corrSubmit);

    const auditCountBeforeFailure = Number(
      db.getOne(
        'SELECT COUNT(*) AS total FROM audit_events WHERE tenant_id = $tenantId AND target_id = $expenseId;',
        {
          $tenantId: alpha.id,
          $expenseId: created.body.expense.id,
        }
      ).total
    );

    const outboxCountBeforeFailure = Number(
      db.getOne(
        'SELECT COUNT(*) AS total FROM outbox_events WHERE tenant_id = $tenantId AND payload_json LIKE $expenseIdPattern;',
        {
          $tenantId: alpha.id,
          $expenseIdPattern: `%${created.body.expense.id}%`,
        }
      ).total
    );

    const invalidRepeatSubmit = await request(app)
      .post(`/api/tenants/${alpha.id}/expenses/${created.body.expense.id}/submit`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(invalidRepeatSubmit.status).toBe(409);

    const auditCountAfterFailure = Number(
      db.getOne(
        'SELECT COUNT(*) AS total FROM audit_events WHERE tenant_id = $tenantId AND target_id = $expenseId;',
        {
          $tenantId: alpha.id,
          $expenseId: created.body.expense.id,
        }
      ).total
    );

    const outboxCountAfterFailure = Number(
      db.getOne(
        'SELECT COUNT(*) AS total FROM outbox_events WHERE tenant_id = $tenantId AND payload_json LIKE $expenseIdPattern;',
        {
          $tenantId: alpha.id,
          $expenseIdPattern: `%${created.body.expense.id}%`,
        }
      ).total
    );

    expect(auditCountAfterFailure).toBe(auditCountBeforeFailure);
    expect(outboxCountAfterFailure).toBe(outboxCountBeforeFailure);
  });
});

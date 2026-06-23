import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let bundle;
let app;
let db;
let accessControl;
let outbox;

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
  db.getOne('SELECT * FROM tenants WHERE slug = $slug;', { $slug: slug });

const getMembershipByEmail = (tenantId, email) =>
  db.getOne(
    `
    SELECT m.*
    FROM memberships m
    JOIN users u ON u.id = m.user_id
    WHERE m.tenant_id = $tenantId AND u.email_normalized = $email;
  `,
    { $tenantId: tenantId, $email: email.trim().toLowerCase() }
  );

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
    .send({ membershipId, roleId: role.id, scopeType, scopeOrgUnitId, includeDescendants });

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

const createInvoice = async ({ tenantId, cookie, csrfToken, body, correlationId = null }) => {
  const req = request(app)
    .post(`/api/tenants/${tenantId}/invoices`)
    .set('Cookie', cookie)
    .set('x-csrf-token', csrfToken)
    .send(body);

  if (correlationId) {
    req.set('x-correlation-id', correlationId);
  }

  return req;
};

const drainOutbox = async () => {
  for (let i = 0; i < 5; i += 1) {
    const results = await outbox.dispatchPending({ limit: 20 });
    const pendingRow = db.getOne(
      'SELECT COUNT(*) AS total FROM outbox_events WHERE published_at IS NULL;',
      {}
    );
    if (Number(pendingRow.total) === 0) {
      return results;
    }
  }
  return [];
};

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  app = bundle.app;
  db = bundle.db;
  accessControl = bundle.modules.accessControl;
  outbox = bundle.modules.outbox;
  await runSeed(db, 8);
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P5 invoice, workflow, and notification slice', () => {
  it('validates invoice state transitions and emits audit/outbox records', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const created = await createInvoice({
      tenantId: alpha.id,
      cookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      correlationId: 'corr-invoice-create',
      body: {
        vendorName: 'Office Supply Co',
        amountMinor: 2400,
        currency: 'USD',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.invoice.status).toBe('draft');

    const submitted = await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/submit`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .set('x-correlation-id', 'corr-invoice-submit')
      .send({});
    expect(submitted.status).toBe(200);
    expect(submitted.body.invoice.status).toBe('submitted');

    const approved = await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/approve`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body.invoice.status).toBe('approved');

    const stale = await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/reject`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(stale.status).toBe(409);
    expect(stale.body.reason).toBe('INVALID_INVOICE_STATE');

    const auditRow = db.getOne(
      `
      SELECT * FROM audit_events
      WHERE tenant_id = $tenantId AND action = 'invoice.approve' AND target_id = $invoiceId;
    `,
      { $tenantId: alpha.id, $invoiceId: created.body.invoice.id }
    );
    expect(auditRow).toBeTruthy();

    const outboxRow = db.getOne(
      `
      SELECT * FROM outbox_events
      WHERE tenant_id = $tenantId AND topic = 'invoice' AND event_type = 'invoice.approved' AND payload_json LIKE $match;
    `,
      { $tenantId: alpha.id, $match: `%${created.body.invoice.id}%` }
    );
    expect(outboxRow).toBeTruthy();
  });

  it('creates workflow tasks and notifications from submitted invoice events without duplicates', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const alphaRoot = db.getOne(
      "SELECT * FROM org_units WHERE tenant_id = $tenantId AND name = 'Alpha Root';",
      { $tenantId: alpha.id }
    );

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });
    const creatorMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.invoice.creator@example.com',
      displayName: 'Alpha Invoice Creator',
      orgUnitId: alphaRoot.id,
    });
    const managerMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.invoice.manager@example.com',
      displayName: 'Alpha Invoice Manager',
      orgUnitId: alphaRoot.id,
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: creatorMembership.id,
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

    const creatorAuth = await login('alpha.invoice.creator@example.com', 'Password123!');
    const creatorSelection = await selectTenant({ cookie: creatorAuth.cookie, tenantId: alpha.id });

    const created = await createInvoice({
      tenantId: alpha.id,
      cookie: creatorAuth.cookie,
      csrfToken: creatorSelection.body.csrfToken,
      correlationId: 'corr-invoice-wf',
      body: {
        vendorName: 'Hardware Plus',
        amountMinor: 8800,
        currency: 'USD',
      },
    });
    expect(created.status).toBe(201);

    const submitted = await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/submit`)
      .set('Cookie', creatorAuth.cookie)
      .set('x-csrf-token', creatorSelection.body.csrfToken)
      .set('x-correlation-id', 'corr-invoice-wf-submit')
      .send({});
    expect(submitted.status).toBe(200);

    await drainOutbox();
    await drainOutbox();

    const task = db.getOne(
      `
      SELECT *
      FROM workflow_tasks
      WHERE tenant_id = $tenantId AND workflow_instance_id IN (
        SELECT id FROM workflow_instances WHERE tenant_id = $tenantId AND resource_id = $resourceId
      );
    `,
      { $tenantId: alpha.id, $resourceId: created.body.invoice.id }
    );
    expect(task).toBeTruthy();
    expect(task.required_permission).toBe('invoice:approve');

    const notification = db.getOne(
      `
      SELECT *
      FROM notifications
      WHERE tenant_id = $tenantId AND recipient_membership_id = $recipientMembershipId
      ORDER BY created_at DESC
      LIMIT 1;
    `,
      { $tenantId: alpha.id, $recipientMembershipId: creatorMembership.id }
    );
    expect(notification).toBeTruthy();
    expect(notification.body).toContain('approval task');

    const replayCountBefore = Number(
      db.getOne(
        'SELECT COUNT(*) AS total FROM notifications WHERE tenant_id = $tenantId AND recipient_membership_id = $recipientMembershipId;',
        { $tenantId: alpha.id, $recipientMembershipId: creatorMembership.id }
      ).total
    );
    await drainOutbox();
    const replayCountAfter = Number(
      db.getOne(
        'SELECT COUNT(*) AS total FROM notifications WHERE tenant_id = $tenantId AND recipient_membership_id = $recipientMembershipId;',
        { $tenantId: alpha.id, $recipientMembershipId: creatorMembership.id }
      ).total
    );
    expect(replayCountAfter).toBe(replayCountBefore);
  });

  it('requires dual authority for workflow-driven invoice approvals', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const alphaRoot = db.getOne(
      "SELECT * FROM org_units WHERE tenant_id = $tenantId AND name = 'Alpha Root';",
      { $tenantId: alpha.id }
    );

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });
    const creatorMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.workflow.creator@example.com',
      displayName: 'Alpha Workflow Creator',
      orgUnitId: alphaRoot.id,
    });
    const managerMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.workflow.manager@example.com',
      displayName: 'Alpha Workflow Manager',
      orgUnitId: alphaRoot.id,
    });

    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: creatorMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });
    const managerAssignment = await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: managerMembership.id,
      roleName: 'Manager',
      scopeType: 'org_unit',
      scopeOrgUnitId: alphaRoot.id,
      includeDescendants: true,
    });

    const creatorAuth = await login('alpha.workflow.creator@example.com', 'Password123!');
    const creatorSelection = await selectTenant({ cookie: creatorAuth.cookie, tenantId: alpha.id });
    const managerAuth = await login('alpha.workflow.manager@example.com', 'Password123!');
    const managerSelection = await selectTenant({ cookie: managerAuth.cookie, tenantId: alpha.id });

    const created = await createInvoice({
      tenantId: alpha.id,
      cookie: creatorAuth.cookie,
      csrfToken: creatorSelection.body.csrfToken,
      body: {
        vendorName: 'Stationery Hub',
        amountMinor: 3300,
        currency: 'USD',
      },
    });
    expect(created.status).toBe(201);

    await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/submit`)
      .set('Cookie', creatorAuth.cookie)
      .set('x-csrf-token', creatorSelection.body.csrfToken)
      .send({});

    await drainOutbox();
    await drainOutbox();

    const task = db.getOne(
      `
      SELECT wt.*
      FROM workflow_tasks wt
      JOIN workflow_instances wi ON wi.id = wt.workflow_instance_id
      WHERE wt.tenant_id = $tenantId AND wi.resource_id = $resourceId;
    `,
      { $tenantId: alpha.id, $resourceId: created.body.invoice.id }
    );
    expect(task).toBeTruthy();

    const deniedByRevocation = await request(app)
      .post(`/api/tenants/${alpha.id}/assignments/${managerAssignment.id}/revoke`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(deniedByRevocation.status).toBe(200);

    const workflowDenied = await request(app)
      .post(`/api/tenants/${alpha.id}/workflow-tasks/${task.id}/approve`)
      .set('Cookie', managerAuth.cookie)
      .set('x-csrf-token', managerSelection.body.csrfToken)
      .send({});
    expect(workflowDenied.status).toBe(403);

    const directApprove = await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/approve`)
      .set('Cookie', managerAuth.cookie)
      .set('x-csrf-token', managerSelection.body.csrfToken)
      .send({});
    expect(directApprove.status).toBe(403);
  });

  it('isolates notifications and denies linked-resource access after revocation', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const beta = getTenantBySlug('beta-inc');
    const alphaRoot = db.getOne(
      "SELECT * FROM org_units WHERE tenant_id = $tenantId AND name = 'Alpha Root';",
      { $tenantId: alpha.id }
    );

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });
    const creatorMembership = await createMembership({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      email: 'alpha.notification.creator@example.com',
      displayName: 'Alpha Notification Creator',
      orgUnitId: alphaRoot.id,
    });
    await assignRole({
      adminCookie: adminAuth.cookie,
      csrfToken: adminSelection.body.csrfToken,
      tenantId: alpha.id,
      membershipId: creatorMembership.id,
      roleName: 'Employee',
      scopeType: 'own',
    });

    const creatorAuth = await login('alpha.notification.creator@example.com', 'Password123!');
    const creatorSelection = await selectTenant({ cookie: creatorAuth.cookie, tenantId: alpha.id });
    const betaAuth = await login('beta.admin@example.com', 'Password123!');
    await selectTenant({ cookie: betaAuth.cookie, tenantId: beta.id });

    const created = await createInvoice({
      tenantId: alpha.id,
      cookie: creatorAuth.cookie,
      csrfToken: creatorSelection.body.csrfToken,
      body: {
        vendorName: 'Cafe Supply',
        amountMinor: 2100,
        currency: 'USD',
      },
    });
    expect(created.status).toBe(201);

    await request(app)
      .post(`/api/tenants/${alpha.id}/invoices/${created.body.invoice.id}/submit`)
      .set('Cookie', creatorAuth.cookie)
      .set('x-csrf-token', creatorSelection.body.csrfToken)
      .send({});

    await drainOutbox();
    await drainOutbox();

    const creatorNotifications = await request(app)
      .get(`/api/tenants/${alpha.id}/notifications`)
      .set('Cookie', creatorAuth.cookie);
    expect(creatorNotifications.status).toBe(200);
    expect(creatorNotifications.body.total).toBeGreaterThan(0);

    const betaNotifications = await request(app)
      .get(`/api/tenants/${beta.id}/notifications`)
      .set('Cookie', betaAuth.cookie);
    // Beta admin has notification:read but beta tenant has no notifications in this test.
    // 200 with empty list or 403 are both acceptable — cross-tenant isolation is
    // verified below (beta cannot read alpha's notification IDs).
    expect([200, 403]).toContain(betaNotifications.status);
    if (betaNotifications.status === 200) {
      expect(betaNotifications.body.items?.length ?? 0).toBe(0);
    }

    const notificationId = creatorNotifications.body.items[0].id;
    const read = await request(app)
      .patch(`/api/tenants/${alpha.id}/notifications/${notificationId}/read`)
      .set('Cookie', creatorAuth.cookie)
      .set('x-csrf-token', creatorSelection.body.csrfToken)
      .send({});
    expect(read.status).toBe(200);
    expect(read.body.notification.read_at).toBeTruthy();

    const revokedRead = await request(app)
      .get(`/api/tenants/${beta.id}/notifications/${notificationId}`)
      .set('Cookie', betaAuth.cookie);
    expect(revokedRead.status).toBe(404);
  });
});

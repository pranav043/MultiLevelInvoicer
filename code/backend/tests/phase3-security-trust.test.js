import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let bundle;
let app;
let db;
let audit;
let accessControl;
let serviceTrust;
let outbox;
let userManagement;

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

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  app = bundle.app;
  db = bundle.db;
  audit = bundle.modules.audit;
  accessControl = bundle.modules.accessControl;
  serviceTrust = bundle.modules.serviceTrust;
  outbox = bundle.modules.outbox;
  userManagement = bundle.modules.userManagement;
  await runSeed(db, 8);
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P3 security, trust, and outbox seams', () => {
  it('redacts audit metadata and supports tenant search', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const admin = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');

    audit.append({
      tenantId: alpha.id,
      actorType: 'membership',
      actorId: admin.id,
      action: 'test.secret',
      targetType: 'membership',
      targetId: admin.id,
      outcome: 'success',
      reasonCode: 'OK',
      correlationId: 'corr-secret',
      metadata: {
        safe: 'keep',
        password: 'hide-me',
        token: 'hide-me-too',
        nested: { secret: 'hide-me', allowed: true },
      },
    });

    const auth = await login('alpha.admin@example.com', 'Password123!');
    await selectTenant({ cookie: auth.cookie, tenantId: alpha.id });

    const response = await request(app)
      .get(`/api/tenants/${alpha.id}/audit-events`)
      .set('Cookie', auth.cookie)
      .query({ action: 'test.secret', page: 1, pageSize: 10 });

    expect(response.status).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.body.items[0].metadata.safe).toBe('keep');
    expect(JSON.stringify(response.body.items[0].metadata)).not.toContain('hide-me');
  });

  it('records login/logout events and blocks forged service headers', async () => {
    const badLogin = await login('alpha.admin@example.com', 'wrong-password');
    expect(badLogin.status).toBe(401);

    const goodLogin = await login('alpha.admin@example.com', 'Password123!');
    expect(goodLogin.status).toBe(200);

    const loginEvents = audit.searchPlatformEvents({ action: 'auth.login', pageSize: 10 });
    expect(loginEvents.items.some((event) => event.outcome === 'failure')).toBe(true);
    expect(loginEvents.items.some((event) => event.outcome === 'success')).toBe(true);

    const logout = await request(app).post('/api/auth/logout').set('Cookie', goodLogin.cookie);
    expect(logout.status).toBe(200);

    const logoutEvents = audit.searchPlatformEvents({ action: 'auth.logout', pageSize: 10 });
    expect(logoutEvents.items.some((event) => event.reason_code === 'LOGOUT')).toBe(true);

    expect(() =>
      serviceTrust.rejectPublicServiceHeaders({
        'x-service-name': 'access-control',
        'x-delegated-membership-id': 'forged',
      })
    ).toThrow('Public service context headers are not allowed');
  });

  it('evaluates trusted service and delegated user authority together', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const adminMembership = getMembershipByEmail(alpha.id, 'alpha.admin@example.com');
    const globalMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const allowedContext = serviceTrust.createInternalCallContext({
      serviceName: 'access-control',
      delegatedAuth: {
        tenantId: alpha.id,
        membershipId: adminMembership.id,
        userId: adminMembership.user_id,
      },
      operation: 'role:manage',
      correlationId: 'corr-allowed',
    });
    const allowedDecision = await serviceTrust.authorizeInternalCall({
      serviceContext: allowedContext,
      permissionKey: 'role:manage',
      tenantId: alpha.id,
      auth: {
        tenantId: alpha.id,
        membershipId: adminMembership.id,
      },
      correlationId: 'corr-allowed',
    });
    expect(allowedDecision.allowed).toBe(true);

    const serviceDeniedContext = serviceTrust.createInternalCallContext({
      serviceName: 'audit',
      delegatedAuth: {
        tenantId: alpha.id,
        membershipId: adminMembership.id,
        userId: adminMembership.user_id,
      },
      operation: 'audit:read',
      correlationId: 'corr-service-deny',
    });
    const deniedByService = await serviceTrust.authorizeInternalCall({
      serviceContext: serviceDeniedContext,
      permissionKey: 'role:manage',
      tenantId: alpha.id,
      auth: {
        tenantId: alpha.id,
        membershipId: adminMembership.id,
      },
      correlationId: 'corr-service-deny',
    });
    expect(deniedByService.allowed).toBe(false);
    expect(deniedByService.reasonCode).toBe('SERVICE_FORBIDDEN');

    const userDeniedContext = serviceTrust.createInternalCallContext({
      serviceName: 'access-control',
      delegatedAuth: {
        tenantId: alpha.id,
        membershipId: globalMembership.id,
        userId: globalMembership.user_id,
      },
      operation: 'role:manage',
      correlationId: 'corr-user-deny',
    });
    const deniedByUser = await serviceTrust.authorizeInternalCall({
      serviceContext: userDeniedContext,
      permissionKey: 'role:manage',
      tenantId: alpha.id,
      auth: {
        tenantId: alpha.id,
        membershipId: globalMembership.id,
      },
      correlationId: 'corr-user-deny',
    });
    expect(deniedByUser.allowed).toBe(false);
    expect(deniedByUser.reasonCode).toBe('NO_ACTIVE_ASSIGNMENTS');

    db.run("UPDATE service_principals SET status = 'suspended' WHERE name = 'access-control';");
    expect(() =>
      serviceTrust.createInternalCallContext({
        serviceName: 'access-control',
        delegatedAuth: null,
        operation: 'role:read',
      })
    ).toThrow('Inactive service principal');
  });

  it('dispatches outbox events once and retries failures', async () => {
    const seen = [];
    let flakyAttempts = 0;

    outbox.registerConsumer('demo', 'ping', async (event) => {
      seen.push(event.id);
    });

    outbox.registerConsumer('demo', 'flaky', async () => {
      flakyAttempts += 1;
      if (flakyAttempts === 1) {
        throw new Error('boom');
      }
    });

    db.transaction(() => {
      outbox.enqueue({
        tenantId: null,
        producerService: 'test-suite',
        topic: 'demo',
        eventType: 'ping',
        payload: { ok: true },
        correlationId: 'corr-outbox-1',
      });
    });

    expect(() =>
      db.transaction(() => {
        outbox.enqueue({
          tenantId: null,
          producerService: 'test-suite',
          topic: 'demo',
          eventType: 'ping',
          payload: { rollback: true },
          correlationId: 'corr-outbox-rollback',
        });
        throw new Error('rollback');
      })
    ).toThrow('rollback');

    expect(seen).toEqual([]);

    db.transaction(() => {
      outbox.enqueue({
        tenantId: null,
        producerService: 'test-suite',
        topic: 'demo',
        eventType: 'flaky',
        payload: { retry: true },
        correlationId: 'corr-outbox-flaky',
      });
    });

    const firstDispatch = await outbox.dispatchPending({ limit: 10 });
    expect(firstDispatch.some((entry) => entry.status === 'published')).toBe(true);
    expect(firstDispatch.some((entry) => entry.status === 'failed')).toBe(true);
    expect(seen.length).toBe(1);

    const secondDispatch = await outbox.dispatchPending({ limit: 10 });
    expect(secondDispatch.some((entry) => entry.status === 'published')).toBe(true);
    expect(seen.length).toBe(1);

    const unknownVersion = outbox.enqueue({
      tenantId: null,
      producerService: 'test-suite',
      topic: 'demo',
      eventType: 'ping',
      schemaVersion: 2,
      payload: { unsupported: true },
      correlationId: 'corr-outbox-unknown',
    });
    expect(unknownVersion.schema_version).toBe(2);

    const thirdDispatch = await outbox.dispatchPending({ limit: 10 });
    expect(thirdDispatch.some((entry) => entry.reasonCode === 'UNKNOWN_EVENT')).toBe(true);
  });
});

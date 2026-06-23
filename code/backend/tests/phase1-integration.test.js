import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let bundle;
let app;
let authApi;
let userApi;

const platformKey = 'platform-dev-key';

const createLoginUser = async ({ email, password, displayName = 'User' }) => {
  const hash = await bcrypt.hash(password, 8);
  return authApi.users.create({
    email,
    displayName,
    passwordHash: hash,
    status: 'active',
  });
};

const login = async (email, password) => {
  const response = await request(app).post('/api/auth/login').send({ email, password });
  return {
    status: response.status,
    cookie: response.headers['set-cookie']?.[0],
    csrfToken: response.body.csrfToken,
    body: response.body,
  };
};

const selectTenant = async ({ cookie, tenantId }) => {
  return request(app).post('/api/auth/active-tenant').set('Cookie', cookie).send({ tenantId });
};

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  app = bundle.app;
  authApi = bundle.modules.authentication;
  userApi = bundle.modules.userManagement;
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P1-T04 active tenant context', () => {
  it('allows selecting only active memberships in active tenants', async () => {
    const user = await createLoginUser({ email: 'multi@example.com', password: 'Password123!' });
    const tenantA = userApi.tenants.create({ slug: 't-a', name: 'Tenant A' });
    const tenantB = userApi.tenants.create({ slug: 't-b', name: 'Tenant B' });

    userApi.memberships.create({
      tenantId: tenantA.id,
      userId: user.id,
      status: 'active',
      isTenantAdmin: false,
    });
    userApi.memberships.create({
      tenantId: tenantB.id,
      userId: user.id,
      status: 'suspended',
      isTenantAdmin: false,
    });

    const auth = await login('multi@example.com', 'Password123!');
    expect(auth.status).toBe(200);

    const okSelection = await selectTenant({ cookie: auth.cookie, tenantId: tenantA.id });
    expect(okSelection.status).toBe(200);

    const deniedSelection = await selectTenant({ cookie: auth.cookie, tenantId: tenantB.id });
    expect(deniedSelection.status).toBe(403);
  });

  it('rejects inactive tenant selection and tenant path mismatch', async () => {
    const user = await createLoginUser({ email: 'ctx@example.com', password: 'Password123!' });
    const tenantA = userApi.tenants.create({ slug: 'ctx-a', name: 'Ctx A' });
    const tenantB = userApi.tenants.create({ slug: 'ctx-b', name: 'Ctx B' });

    userApi.memberships.create({ tenantId: tenantA.id, userId: user.id, status: 'active' });
    userApi.memberships.create({ tenantId: tenantB.id, userId: user.id, status: 'active' });

    userApi.tenants.updateStatus(tenantB.id, 'suspended');

    const auth = await login('ctx@example.com', 'Password123!');
    const selectA = await selectTenant({ cookie: auth.cookie, tenantId: tenantA.id });
    expect(selectA.status).toBe(200);

    const selectB = await selectTenant({ cookie: auth.cookie, tenantId: tenantB.id });
    expect(selectB.status).toBe(403);

    const mismatch = await request(app)
      .get(`/api/tenants/${tenantB.id}/memberships`)
      .set('Cookie', auth.cookie);
    expect(mismatch.status).toBe(404);
  });

  it('enforces CSRF for tenant-scoped mutations', async () => {
    const admin = await createLoginUser({ email: 'admin@example.com', password: 'Password123!' });
    const memberUser = await createLoginUser({
      email: 'member@example.com',
      password: 'Password123!',
    });
    const tenant = userApi.tenants.create({ slug: 'csrf-a', name: 'CSRF A' });

    userApi.memberships.create({
      tenantId: tenant.id,
      userId: admin.id,
      status: 'active',
      isTenantAdmin: true,
    });
    const member = userApi.memberships.create({
      tenantId: tenant.id,
      userId: memberUser.id,
      status: 'active',
      isTenantAdmin: false,
    });

    const auth = await login('admin@example.com', 'Password123!');
    const selection = await selectTenant({ cookie: auth.cookie, tenantId: tenant.id });
    const csrfToken = selection.body.csrfToken;

    const missingCsrf = await request(app)
      .patch(`/api/tenants/${tenant.id}/memberships/${member.id}/status`)
      .set('Cookie', auth.cookie)
      .send({ status: 'suspended' });
    expect(missingCsrf.status).toBe(403);

    const withCsrf = await request(app)
      .patch(`/api/tenants/${tenant.id}/memberships/${member.id}/status`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ status: 'suspended' });
    expect(withCsrf.status).toBe(200);
  });
});

describe('P1-T05 platform and membership admin APIs', () => {
  it('separates platform operator authority from tenant operations', async () => {
    const denied = await request(app)
      .post('/api/platform/tenants')
      .send({ slug: 'p1', name: 'Platform One' });
    expect(denied.status).toBe(403);

    const created = await request(app)
      .post('/api/platform/tenants')
      .set('x-platform-operator-key', platformKey)
      .send({ slug: 'p1', name: 'Platform One' });
    expect(created.status).toBe(201);

    const listed = await request(app)
      .get('/api/platform/tenants?page=1&pageSize=10')
      .set('x-platform-operator-key', platformKey);
    expect(listed.status).toBe(200);
    expect(Array.isArray(listed.body.items)).toBe(true);
  });

  it('blocks foreign-tenant membership substitution without leaking existence', async () => {
    const admin = await createLoginUser({
      email: 'tenant.admin@example.com',
      password: 'Password123!',
    });
    const target = await createLoginUser({ email: 'target@example.com', password: 'Password123!' });
    const tenantA = userApi.tenants.create({ slug: 'sub-a', name: 'Sub A' });
    const tenantB = userApi.tenants.create({ slug: 'sub-b', name: 'Sub B' });

    userApi.memberships.create({
      tenantId: tenantA.id,
      userId: admin.id,
      status: 'active',
      isTenantAdmin: true,
    });
    userApi.memberships.create({
      tenantId: tenantB.id,
      userId: target.id,
      status: 'active',
      isTenantAdmin: false,
    });

    const auth = await login('tenant.admin@example.com', 'Password123!');
    const selected = await selectTenant({ cookie: auth.cookie, tenantId: tenantA.id });
    const csrfToken = selected.body.csrfToken;

    const foreignMembership = userApi.memberships.listByTenant(tenantB.id, {
      page: 1,
      pageSize: 10,
    }).items[0];

    const crossTenant = await request(app)
      .patch(`/api/tenants/${tenantA.id}/memberships/${foreignMembership.id}/status`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ status: 'suspended' });

    expect(crossTenant.status).toBe(404);
  });

  it('enforces suspension impact on next request', async () => {
    const admin = await createLoginUser({
      email: 'sus.admin@example.com',
      password: 'Password123!',
    });
    const tenant = userApi.tenants.create({ slug: 'sus-t', name: 'Sus Tenant' });
    const adminMembership = userApi.memberships.create({
      tenantId: tenant.id,
      userId: admin.id,
      status: 'active',
      isTenantAdmin: true,
    });

    const auth = await login('sus.admin@example.com', 'Password123!');
    const selected = await selectTenant({ cookie: auth.cookie, tenantId: tenant.id });
    expect(selected.status).toBe(200);

    userApi.memberships.updateStatus(tenant.id, adminMembership.id, 'suspended');

    const blocked = await request(app)
      .get(`/api/tenants/${tenant.id}/memberships`)
      .set('Cookie', auth.cookie);

    expect(blocked.status).toBe(403);
  });
});

describe('P1-T06 organization hierarchy APIs', () => {
  it('supports descendants query and rejects cycle moves', async () => {
    const admin = await createLoginUser({
      email: 'org.admin@example.com',
      password: 'Password123!',
    });
    const tenant = userApi.tenants.create({ slug: 'org-t', name: 'Org Tenant' });
    userApi.memberships.create({
      tenantId: tenant.id,
      userId: admin.id,
      status: 'active',
      isTenantAdmin: true,
    });

    const auth = await login('org.admin@example.com', 'Password123!');
    const selection = await selectTenant({ cookie: auth.cookie, tenantId: tenant.id });
    const csrfToken = selection.body.csrfToken;

    const root = await request(app)
      .post(`/api/tenants/${tenant.id}/org-units`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ name: 'Root' });
    const child = await request(app)
      .post(`/api/tenants/${tenant.id}/org-units`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ name: 'Child', parentId: root.body.orgUnit.id });
    const grandChild = await request(app)
      .post(`/api/tenants/${tenant.id}/org-units`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ name: 'GrandChild', parentId: child.body.orgUnit.id });

    expect(grandChild.status).toBe(201);

    const descendants = await request(app)
      .get(`/api/tenants/${tenant.id}/org-units/${root.body.orgUnit.id}/descendants`)
      .set('Cookie', auth.cookie);
    expect(descendants.status).toBe(200);
    expect(descendants.body.items.length).toBe(2);

    const cycleAttempt = await request(app)
      .patch(`/api/tenants/${tenant.id}/org-units/${root.body.orgUnit.id}`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ parentId: grandChild.body.orgUnit.id });

    expect(cycleAttempt.status).toBe(409);
  });

  it('rejects unsafe archive and cross-tenant membership placement', async () => {
    const admin = await createLoginUser({
      email: 'archive.admin@example.com',
      password: 'Password123!',
    });
    const other = await createLoginUser({
      email: 'other.user@example.com',
      password: 'Password123!',
    });
    const tenantA = userApi.tenants.create({ slug: 'arc-a', name: 'Archive A' });
    const tenantB = userApi.tenants.create({ slug: 'arc-b', name: 'Archive B' });

    userApi.memberships.create({
      tenantId: tenantA.id,
      userId: admin.id,
      status: 'active',
      isTenantAdmin: true,
    });
    const targetMembership = userApi.memberships.create({
      tenantId: tenantA.id,
      userId: other.id,
      status: 'active',
      isTenantAdmin: false,
    });

    const auth = await login('archive.admin@example.com', 'Password123!');
    const selection = await selectTenant({ cookie: auth.cookie, tenantId: tenantA.id });
    const csrfToken = selection.body.csrfToken;

    const root = await request(app)
      .post(`/api/tenants/${tenantA.id}/org-units`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ name: 'Root' });

    const place = await request(app)
      .patch(`/api/tenants/${tenantA.id}/memberships/${targetMembership.id}/org-unit`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ orgUnitId: root.body.orgUnit.id });
    expect(place.status).toBe(200);

    const archiveWithMember = await request(app)
      .patch(`/api/tenants/${tenantA.id}/org-units/${root.body.orgUnit.id}/archive`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({});
    expect(archiveWithMember.status).toBe(409);

    const otherTenantUnit = userApi.orgUnits.create({
      tenantId: tenantB.id,
      name: 'Other Tenant Unit',
    });

    const crossPlacement = await request(app)
      .patch(`/api/tenants/${tenantA.id}/memberships/${targetMembership.id}/org-unit`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', csrfToken)
      .send({ orgUnitId: otherTenantUnit.id });

    expect(crossPlacement.status).toBe(400);
  });
});

describe('P1-T07 seeds and adversarial matrix', () => {
  it('seed is repeatable without duplicates', async () => {
    await runSeed(bundle.db, 4);
    await runSeed(bundle.db, 4);

    const userCount = bundle.db.getOne('SELECT COUNT(*) AS total FROM users;');
    const tenantCount = bundle.db.getOne('SELECT COUNT(*) AS total FROM tenants;');
    const membershipCount = bundle.db.getOne('SELECT COUNT(*) AS total FROM memberships;');

    expect(Number(userCount.total)).toBe(5);
    expect(Number(tenantCount.total)).toBe(2);
    expect(Number(membershipCount.total)).toBe(5);
  });

  it('cross-tenant ID substitution matrix returns non-disclosing responses', async () => {
    await runSeed(bundle.db, 4);

    const auth = await login('alpha.admin@example.com', 'Password123!');
    const alphaTenant = '11111111-1111-4111-8111-111111111111';
    const betaTenant = '22222222-2222-4222-8222-222222222222';
    const selection = await selectTenant({ cookie: auth.cookie, tenantId: alphaTenant });
    const csrfToken = selection.body.csrfToken;

    const checks = await Promise.all([
      request(app).get(`/api/tenants/${betaTenant}/memberships`).set('Cookie', auth.cookie),
      request(app).get(`/api/tenants/${betaTenant}/org-units`).set('Cookie', auth.cookie),
      request(app)
        .post(`/api/tenants/${alphaTenant}/org-units`)
        .set('Cookie', auth.cookie)
        .set('x-csrf-token', csrfToken)
        .send({ name: 'Allowed in alpha only' }),
    ]);

    expect(checks[0].status).toBe(404);
    expect(checks[1].status).toBe(404);
    expect(checks[2].status).toBe(201);
  });
});

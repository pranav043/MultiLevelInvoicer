import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSeed } from '../scripts/seed.js';
import { AccessControlRepository } from '../src/modules/access-control/repository.js';
import { cleanupTempDirs, createIsolatedTestApp } from './helpers/test-app.js';

let bundle;
let app;
let db;
let accessApi;
let authApi;
let userApi;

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

beforeEach(async () => {
  bundle = await createIsolatedTestApp();
  app = bundle.app;
  db = bundle.db;
  accessApi = bundle.modules.accessControl;
  authApi = bundle.modules.authentication;
  userApi = bundle.modules.userManagement;
  await runSeed(db, 8);
});

afterEach(() => {
  bundle.close();
});

afterAll(() => {
  cleanupTempDirs();
});

describe('P2 access control core', () => {
  it('rejects conflicting permission key ownership', () => {
    const repo = new AccessControlRepository(db);
    expect(() =>
      repo.registerPermissionCatalog([
        {
          key: 'tenant:read',
          service: 'malicious-module',
          description: 'conflict',
          riskLevel: 'normal',
        },
      ])
    ).toThrow('Permission key ownership conflict');
  });

  it('keeps seeded role and assignment catalog deterministic across repeated seeding', async () => {
    await runSeed(db, 8);

    const alpha = getTenantBySlug('alpha-corp');
    const roleCountRow = db.getOne(
      'SELECT COUNT(*) AS total FROM roles WHERE tenant_id = $tenantId;',
      {
        $tenantId: alpha.id,
      }
    );
    const assignmentCountRow = db.getOne(
      'SELECT COUNT(*) AS total FROM role_assignments WHERE tenant_id = $tenantId AND revoked_at IS NULL;',
      {
        $tenantId: alpha.id,
      }
    );

    expect(Number(roleCountRow.total)).toBeGreaterThanOrEqual(2);
    expect(Number(assignmentCountRow.total)).toBe(1);
  });

  it('enforces reserved-role and unknown-permission protections', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const auth = await login('alpha.admin@example.com', 'Password123!');
    const selection = await selectTenant({ cookie: auth.cookie, tenantId: alpha.id });

    const unknownPermission = await request(app)
      .post(`/api/tenants/${alpha.id}/roles`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', selection.body.csrfToken)
      .send({
        name: 'Unknown Perm Role',
        description: 'bad role',
        permissionKeys: ['does:not-exist'],
      });

    expect(unknownPermission.status).toBe(400);

    const tenantAdminRole = accessApi.getRoleByName(alpha.id, 'Tenant Administrator');
    const reservedUpdate = await request(app)
      .patch(`/api/tenants/${alpha.id}/roles/${tenantAdminRole.id}`)
      .set('Cookie', auth.cookie)
      .set('x-csrf-token', selection.body.csrfToken)
      .send({ status: 'archived' });

    expect(reservedUpdate.status).toBe(409);
    expect(reservedUpdate.body.reason).toBe('RESERVED_ROLE_PROTECTED');
  });

  it('applies own-scope collection constraints and revocation immediately', async () => {
    const alpha = getTenantBySlug('alpha-corp');

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const roleResponse = await request(app)
      .post(`/api/tenants/${alpha.id}/roles`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        name: 'Own Membership Reader',
        description: 'Read only own membership rows',
        permissionKeys: ['membership:read'],
      });
    expect(roleResponse.status).toBe(201);

    const globalMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const assignmentResponse = await request(app)
      .post(`/api/tenants/${alpha.id}/assignments`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        membershipId: globalMembership.id,
        roleId: roleResponse.body.role.id,
        scopeType: 'own',
      });

    expect(assignmentResponse.status).toBe(201);

    const globalAuth = await login('global.user@example.com', 'Password123!');
    await selectTenant({ cookie: globalAuth.cookie, tenantId: alpha.id });

    const ownOnly = await request(app)
      .get(`/api/tenants/${alpha.id}/memberships`)
      .set('Cookie', globalAuth.cookie);

    expect(ownOnly.status).toBe(200);
    expect(ownOnly.body.total).toBe(1);
    expect(ownOnly.body.items[0].id).toBe(globalMembership.id);

    const revoked = await request(app)
      .post(`/api/tenants/${alpha.id}/assignments/${assignmentResponse.body.assignment.id}/revoke`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({});
    expect(revoked.status).toBe(200);

    const deniedAfterRevoke = await request(app)
      .get(`/api/tenants/${alpha.id}/memberships`)
      .set('Cookie', globalAuth.cookie);

    expect(deniedAfterRevoke.status).toBe(403);
  });

  it('rejects cross-tenant role assignment references and illegal descendant flag usage', async () => {
    const alpha = getTenantBySlug('alpha-corp');
    const beta = getTenantBySlug('beta-inc');
    const betaTenantAdmin = accessApi.getRoleByName(beta.id, 'Tenant Administrator');
    const targetMembership = getMembershipByEmail(alpha.id, 'global.user@example.com');

    const adminAuth = await login('alpha.admin@example.com', 'Password123!');
    const adminSelection = await selectTenant({ cookie: adminAuth.cookie, tenantId: alpha.id });

    const foreignRoleAssignment = await request(app)
      .post(`/api/tenants/${alpha.id}/assignments`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        membershipId: targetMembership.id,
        roleId: betaTenantAdmin.id,
        scopeType: 'tenant',
      });
    expect(foreignRoleAssignment.status).toBe(404);

    const ownRoleResponse = await request(app)
      .post(`/api/tenants/${alpha.id}/roles`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        name: 'Descendant Rule Probe',
        description: 'For scope validation checks',
        permissionKeys: ['assignment:read'],
      });
    expect(ownRoleResponse.status).toBe(201);

    const invalidDescendants = await request(app)
      .post(`/api/tenants/${alpha.id}/assignments`)
      .set('Cookie', adminAuth.cookie)
      .set('x-csrf-token', adminSelection.body.csrfToken)
      .send({
        membershipId: targetMembership.id,
        roleId: ownRoleResponse.body.role.id,
        scopeType: 'tenant',
        includeDescendants: true,
      });

    expect(invalidDescendants.status).toBe(400);
  });
});

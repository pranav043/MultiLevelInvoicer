import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/shared/database/engine.js';
import { runMigrations } from '../src/shared/database/migrator.js';
import { UserRepository } from '../src/modules/authentication/repositories/user-repository.js';
import { TenantRepository } from '../src/modules/user-management/repositories/tenant-repository.js';
import { OrgUnitRepository } from '../src/modules/user-management/repositories/org-unit-repository.js';
import { MembershipRepository } from '../src/modules/user-management/repositories/membership-repository.js';

const tempDirs = [];

const createTestDb = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'payoneer-repo-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'repo.db');
  const db = await openDatabase({ dbPath });
  runMigrations({ db, migrationsDir: path.resolve(process.cwd(), 'migrations') });
  return db;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Identity/Tenancy repositories (P1-T02)', () => {
  it('supports repository CRUD with tenant-qualified access', async () => {
    const db = await createTestDb();
    try {
      const users = new UserRepository(db);
      const tenants = new TenantRepository(db);
      const orgUnits = new OrgUnitRepository(db);
      const memberships = new MembershipRepository(db);

      const user = users.create({
        email: 'alice@example.com',
        displayName: 'Alice',
        passwordHash: 'hash',
      });
      const tenant = tenants.create({ slug: 'acme', name: 'Acme Corp' });
      const orgUnit = orgUnits.create({ tenantId: tenant.id, name: 'Finance' });
      const membership = memberships.create({
        tenantId: tenant.id,
        userId: user.id,
        orgUnitId: orgUnit.id,
        status: 'active',
      });

      expect(memberships.getById(tenant.id, membership.id)?.id).toBe(membership.id);
      expect(memberships.getById('other-tenant', membership.id)).toBeNull();

      const updated = memberships.updateStatus(tenant.id, membership.id, 'suspended');
      expect(updated.status).toBe('suspended');

      memberships.deleteById(tenant.id, membership.id);
      expect(memberships.getById(tenant.id, membership.id)).toBeNull();
    } finally {
      db.close();
    }
  });

  it('rejects duplicate membership within the same tenant', async () => {
    const db = await createTestDb();
    try {
      const users = new UserRepository(db);
      const tenants = new TenantRepository(db);
      const memberships = new MembershipRepository(db);

      const user = users.create({
        email: 'bob@example.com',
        displayName: 'Bob',
        passwordHash: 'hash',
      });
      const tenant = tenants.create({ slug: 'globex', name: 'Globex' });

      memberships.create({ tenantId: tenant.id, userId: user.id, status: 'active' });

      expect(() => {
        memberships.create({ tenantId: tenant.id, userId: user.id, status: 'active' });
      }).toThrow();
    } finally {
      db.close();
    }
  });

  it('rejects cross-tenant org unit placement', async () => {
    const db = await createTestDb();
    try {
      const users = new UserRepository(db);
      const tenants = new TenantRepository(db);
      const orgUnits = new OrgUnitRepository(db);
      const memberships = new MembershipRepository(db);

      const user = users.create({
        email: 'charlie@example.com',
        displayName: 'Charlie',
        passwordHash: 'hash',
      });
      const tenantA = tenants.create({ slug: 'tenant-a', name: 'Tenant A' });
      const tenantB = tenants.create({ slug: 'tenant-b', name: 'Tenant B' });
      const orgUnitA = orgUnits.create({ tenantId: tenantA.id, name: 'A-Team' });

      expect(() => {
        memberships.create({
          tenantId: tenantB.id,
          userId: user.id,
          orgUnitId: orgUnitA.id,
          status: 'active',
        });
      }).toThrow('same tenant');
    } finally {
      db.close();
    }
  });

  it('enforces status constraints at schema level', async () => {
    const db = await createTestDb();
    try {
      expect(() => {
        db.run(
          `
          INSERT INTO tenants (id, slug, name, status, authz_version, created_at, updated_at)
          VALUES ('t-invalid', 'invalid-status', 'Invalid', 'broken', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        `
        );
      }).toThrow();
    } finally {
      db.close();
    }
  });

  it('requires tenant argument for tenant-owned repository calls', async () => {
    const db = await createTestDb();
    try {
      const memberships = new MembershipRepository(db);
      expect(() => memberships.getById(undefined, 'x')).toThrow('tenantId is required');
      expect(() => memberships.updateStatus('', 'x', 'active')).toThrow('tenantId is required');
      expect(() => memberships.deleteById(null, 'x')).toThrow('tenantId is required');
    } finally {
      db.close();
    }
  });

  it('creates tenant-leading indexes expected by phase requirements', async () => {
    const db = await createTestDb();
    try {
      const membershipIndexes = db.all('PRAGMA index_list(memberships);');
      const indexNames = membershipIndexes.map((index) => index.name);

      expect(indexNames).toContain('idx_memberships_tenant_status_org');
      expect(indexNames).toContain('idx_memberships_tenant_employee_ref');
    } finally {
      db.close();
    }
  });

  it('rolls back transaction on cross-tenant parent org unit', async () => {
    const db = await createTestDb();
    try {
      const tenants = new TenantRepository(db);
      const orgUnits = new OrgUnitRepository(db);

      const tenantA = tenants.create({ slug: 'roll-a', name: 'Roll A' });
      const tenantB = tenants.create({ slug: 'roll-b', name: 'Roll B' });
      const parentA = orgUnits.create({ tenantId: tenantA.id, name: 'Parent A' });

      expect(() => {
        orgUnits.create({ tenantId: tenantB.id, parentId: parentA.id, name: 'Invalid Child' });
      }).toThrow('same tenant');

      const leaked = db.getOne('SELECT * FROM org_units WHERE name = $name;', {
        $name: 'Invalid Child',
      });
      expect(leaked).toBeNull();
    } finally {
      db.close();
    }
  });
});

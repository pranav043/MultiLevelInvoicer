import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from '../src/shared/config.js';
import {
  createBootstrappedDatabase,
  defaultMigrationsDir,
} from '../src/shared/database/bootstrap.js';
import { AccessControlRepository } from '../src/modules/access-control/repository.js';
import {
  SYSTEM_ROLES,
  PERMISSION_DEFINITIONS,
  SERVICE_PRINCIPAL_DEFINITIONS,
} from '../src/modules/access-control/definitions.js';
import { ServiceTrustRepository } from '../src/modules/service-trust/repository.js';

const IDS = {
  tenants: {
    alpha: '11111111-1111-4111-8111-111111111111',
    beta: '22222222-2222-4222-8222-222222222222',
  },
  users: {
    platform: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    global: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    alphaAdmin: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    betaAdmin: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    suspended: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
  },
  orgUnits: {
    alphaRoot: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    alphaFinance: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    alphaEngineering: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
    betaRoot: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
    betaOperations: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
  },
  memberships: {
    alphaAdmin: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    betaAdmin: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
    globalAlpha: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
    globalBeta: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4',
    suspendedAlpha: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5',
  },
};

const now = () => new Date().toISOString();

const upsertTenant = (db, { id, slug, name, status }) => {
  const timestamp = now();
  db.run(
    `
    INSERT OR IGNORE INTO tenants (id, slug, name, status, authz_version, created_at, updated_at)
    VALUES ($id, $slug, $name, $status, 1, $createdAt, $updatedAt);
  `,
    {
      $id: id,
      $slug: slug,
      $name: name,
      $status: status,
      $createdAt: timestamp,
      $updatedAt: timestamp,
    }
  );
};

const upsertUser = (db, { id, email, displayName, passwordHash, status }) => {
  const timestamp = now();
  db.run(
    `
    INSERT OR IGNORE INTO users (id, email, email_normalized, display_name, password_hash, status, created_at, updated_at)
    VALUES ($id, $email, $emailNormalized, $displayName, $passwordHash, $status, $createdAt, $updatedAt);
  `,
    {
      $id: id,
      $email: email,
      $emailNormalized: email.toLowerCase(),
      $displayName: displayName,
      $passwordHash: passwordHash,
      $status: status,
      $createdAt: timestamp,
      $updatedAt: timestamp,
    }
  );
};

const upsertOrgUnit = (db, { id, tenantId, parentId, name }) => {
  const timestamp = now();
  db.run(
    `
    INSERT OR IGNORE INTO org_units (id, tenant_id, parent_id, name, status, created_at, updated_at)
    VALUES ($id, $tenantId, $parentId, $name, 'active', $createdAt, $updatedAt);
  `,
    {
      $id: id,
      $tenantId: tenantId,
      $parentId: parentId,
      $name: name,
      $createdAt: timestamp,
      $updatedAt: timestamp,
    }
  );
};

const upsertMembership = (db, { id, tenantId, userId, orgUnitId, status, isTenantAdmin }) => {
  const timestamp = now();
  db.run(
    `
    INSERT OR IGNORE INTO memberships
      (id, tenant_id, user_id, org_unit_id, employee_ref, status, is_tenant_admin, created_at, updated_at)
    VALUES
      ($id, $tenantId, $userId, $orgUnitId, NULL, $status, $isTenantAdmin, $createdAt, $updatedAt);
  `,
    {
      $id: id,
      $tenantId: tenantId,
      $userId: userId,
      $orgUnitId: orgUnitId,
      $status: status,
      $isTenantAdmin: isTenantAdmin ? 1 : 0,
      $createdAt: timestamp,
      $updatedAt: timestamp,
    }
  );
};

export const runSeed = async (db, bcryptRounds = 10) => {
  const defaultPassword = await bcrypt.hash('Password123!', bcryptRounds);
  const accessControl = new AccessControlRepository(db);
  const serviceTrust = new ServiceTrustRepository(db);

  db.transaction(() => {
    accessControl.registerPermissionCatalog(PERMISSION_DEFINITIONS);
    serviceTrust.seedServiceCatalog(SERVICE_PRINCIPAL_DEFINITIONS);

    upsertTenant(db, {
      id: IDS.tenants.alpha,
      slug: 'alpha-corp',
      name: 'Alpha Corp',
      status: 'active',
    });
    upsertTenant(db, {
      id: IDS.tenants.beta,
      slug: 'beta-inc',
      name: 'Beta Inc',
      status: 'active',
    });

    upsertUser(db, {
      id: IDS.users.platform,
      email: 'platform.operator@example.com',
      displayName: 'Platform Operator',
      passwordHash: defaultPassword,
      status: 'active',
    });
    upsertUser(db, {
      id: IDS.users.global,
      email: 'global.user@example.com',
      displayName: 'Global User',
      passwordHash: defaultPassword,
      status: 'active',
    });
    upsertUser(db, {
      id: IDS.users.alphaAdmin,
      email: 'alpha.admin@example.com',
      displayName: 'Alpha Admin',
      passwordHash: defaultPassword,
      status: 'active',
    });
    upsertUser(db, {
      id: IDS.users.betaAdmin,
      email: 'beta.admin@example.com',
      displayName: 'Beta Admin',
      passwordHash: defaultPassword,
      status: 'active',
    });
    upsertUser(db, {
      id: IDS.users.suspended,
      email: 'suspended.user@example.com',
      displayName: 'Suspended User',
      passwordHash: defaultPassword,
      status: 'active',
    });

    upsertOrgUnit(db, {
      id: IDS.orgUnits.alphaRoot,
      tenantId: IDS.tenants.alpha,
      parentId: null,
      name: 'Alpha Root',
    });
    upsertOrgUnit(db, {
      id: IDS.orgUnits.alphaFinance,
      tenantId: IDS.tenants.alpha,
      parentId: IDS.orgUnits.alphaRoot,
      name: 'Alpha Finance',
    });
    upsertOrgUnit(db, {
      id: IDS.orgUnits.alphaEngineering,
      tenantId: IDS.tenants.alpha,
      parentId: IDS.orgUnits.alphaRoot,
      name: 'Alpha Engineering',
    });

    upsertOrgUnit(db, {
      id: IDS.orgUnits.betaRoot,
      tenantId: IDS.tenants.beta,
      parentId: null,
      name: 'Beta Root',
    });
    upsertOrgUnit(db, {
      id: IDS.orgUnits.betaOperations,
      tenantId: IDS.tenants.beta,
      parentId: IDS.orgUnits.betaRoot,
      name: 'Beta Operations',
    });

    upsertMembership(db, {
      id: IDS.memberships.alphaAdmin,
      tenantId: IDS.tenants.alpha,
      userId: IDS.users.alphaAdmin,
      orgUnitId: IDS.orgUnits.alphaRoot,
      status: 'active',
      isTenantAdmin: true,
    });
    upsertMembership(db, {
      id: IDS.memberships.betaAdmin,
      tenantId: IDS.tenants.beta,
      userId: IDS.users.betaAdmin,
      orgUnitId: IDS.orgUnits.betaRoot,
      status: 'active',
      isTenantAdmin: true,
    });
    upsertMembership(db, {
      id: IDS.memberships.globalAlpha,
      tenantId: IDS.tenants.alpha,
      userId: IDS.users.global,
      orgUnitId: IDS.orgUnits.alphaEngineering,
      status: 'active',
      isTenantAdmin: false,
    });
    upsertMembership(db, {
      id: IDS.memberships.globalBeta,
      tenantId: IDS.tenants.beta,
      userId: IDS.users.global,
      orgUnitId: IDS.orgUnits.betaOperations,
      status: 'active',
      isTenantAdmin: false,
    });
    upsertMembership(db, {
      id: IDS.memberships.suspendedAlpha,
      tenantId: IDS.tenants.alpha,
      userId: IDS.users.suspended,
      orgUnitId: IDS.orgUnits.alphaFinance,
      status: 'suspended',
      isTenantAdmin: false,
    });

    accessControl.seedSystemRolesForTenant(IDS.tenants.alpha, SYSTEM_ROLES);
    accessControl.seedSystemRolesForTenant(IDS.tenants.beta, SYSTEM_ROLES);

    const alphaAdminRole = accessControl.getRoleByName(IDS.tenants.alpha, 'Tenant Administrator');
    const betaAdminRole = accessControl.getRoleByName(IDS.tenants.beta, 'Tenant Administrator');

    const alphaAssignmentInput = {
      membershipId: IDS.memberships.alphaAdmin,
      roleId: alphaAdminRole.id,
      scopeType: 'tenant',
      scopeOrgUnitId: null,
      includeDescendants: false,
      validFrom: null,
      validUntil: null,
      createdByMembershipId: IDS.memberships.alphaAdmin,
    };

    if (!accessControl.findActiveAssignment(IDS.tenants.alpha, alphaAssignmentInput)) {
      accessControl.createAssignment(IDS.tenants.alpha, alphaAssignmentInput);
    }

    const betaAssignmentInput = {
      membershipId: IDS.memberships.betaAdmin,
      roleId: betaAdminRole.id,
      scopeType: 'tenant',
      scopeOrgUnitId: null,
      includeDescendants: false,
      validFrom: null,
      validUntil: null,
      createdByMembershipId: IDS.memberships.betaAdmin,
    };

    if (!accessControl.findActiveAssignment(IDS.tenants.beta, betaAssignmentInput)) {
      accessControl.createAssignment(IDS.tenants.beta, betaAssignmentInput);
    }
  });
};

const runCli = async () => {
  const db = await createBootstrappedDatabase({
    dbPath: config.database.path,
    migrationsDir: defaultMigrationsDir(),
  });

  try {
    await runSeed(db, config.bcrypt.rounds);
    db.save();
    console.log('Seed complete.');
    console.log('Demo credentials (all users except suspended have Password123!):');
    console.log('- platform.operator@example.com');
    console.log('- alpha.admin@example.com');
    console.log('- beta.admin@example.com');
    console.log('- global.user@example.com');
    console.log('- suspended.user@example.com (membership suspended in Alpha)');
  } finally {
    db.close();
  }
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  runCli().catch((error) => {
    console.error('Seed failed:', error.message);
    process.exit(1);
  });
}

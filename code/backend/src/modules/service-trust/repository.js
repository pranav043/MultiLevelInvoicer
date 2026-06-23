import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class ServiceTrustRepository {
  constructor(db) {
    this.db = db;
  }

  upsertServicePrincipal({ name, status = 'active' }) {
    const existing = this.getByName(name);
    if (existing) {
      return existing;
    }

    const id = randomUUID();
    const timestamp = now();
    this.db.run(
      `
      INSERT INTO service_principals (id, name, status, created_at, updated_at)
      VALUES ($id, $name, $status, $createdAt, $updatedAt);
    `,
      {
        $id: id,
        $name: name,
        $status: status,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getByName(name);
  }

  grantPermissions(serviceName, permissionKeys) {
    const service = this.getByName(serviceName);
    if (!service) {
      throw new Error(`Service principal not found: ${serviceName}`);
    }

    for (const permissionKey of permissionKeys) {
      this.db.run(
        `
        INSERT OR IGNORE INTO service_permissions (service_principal_id, permission_key, created_at)
        VALUES ($servicePrincipalId, $permissionKey, $createdAt);
      `,
        {
          $servicePrincipalId: service.id,
          $permissionKey: permissionKey,
          $createdAt: now(),
        }
      );
    }
  }

  seedServiceCatalog(definitions) {
    for (const definition of definitions) {
      this.upsertServicePrincipal({ name: definition.name, status: 'active' });
      this.grantPermissions(definition.name, definition.permissionKeys);
    }
  }

  getByName(name) {
    return this.db.getOne('SELECT * FROM service_principals WHERE name = $name;', { $name: name });
  }

  getPermissionsForService(serviceName) {
    return this.db.all(
      `
      SELECT sp.permission_key
      FROM service_permissions sp
      JOIN service_principals s ON s.id = sp.service_principal_id
      WHERE s.name = $name AND s.status = 'active';
    `,
      { $name: serviceName }
    );
  }

  isActive(serviceName) {
    const row = this.getByName(serviceName);
    return Boolean(row && row.status === 'active');
  }
}

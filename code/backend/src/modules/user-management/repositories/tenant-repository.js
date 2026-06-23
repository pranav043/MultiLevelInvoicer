import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class TenantRepository {
  constructor(db) {
    this.db = db;
  }

  create({ slug, name, status = 'active' }) {
    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO tenants (id, slug, name, status, authz_version, created_at, updated_at)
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

    return this.getById(id);
  }

  getById(id) {
    return this.db.getOne('SELECT * FROM tenants WHERE id = $id;', { $id: id });
  }

  updateStatus(id, status) {
    this.db.run(
      `
      UPDATE tenants
      SET status = $status, updated_at = $updatedAt
      WHERE id = $id;
    `,
      {
        $id: id,
        $status: status,
        $updatedAt: now(),
      }
    );

    return this.getById(id);
  }

  list({ page = 1, pageSize = 20 } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    const items = this.db.all(
      `
      SELECT *
      FROM tenants
      ORDER BY created_at ASC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne('SELECT COUNT(*) AS total FROM tenants;');

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }
}

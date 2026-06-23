import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class UserRepository {
  constructor(db) {
    this.db = db;
  }

  create({ email, displayName, passwordHash, status = 'active' }) {
    const id = randomUUID();
    const timestamp = now();
    const emailNormalized = email.trim().toLowerCase();

    this.db.run(
      `
      INSERT INTO users (id, email, email_normalized, display_name, password_hash, status, created_at, updated_at)
      VALUES ($id, $email, $emailNormalized, $displayName, $passwordHash, $status, $createdAt, $updatedAt);
    `,
      {
        $id: id,
        $email: email,
        $emailNormalized: emailNormalized,
        $displayName: displayName,
        $passwordHash: passwordHash,
        $status: status,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getById(id);
  }

  getById(id) {
    return this.db.getOne('SELECT * FROM users WHERE id = $id;', { $id: id });
  }

  getByNormalizedEmail(emailNormalized) {
    return this.db.getOne('SELECT * FROM users WHERE email_normalized = $emailNormalized;', {
      $emailNormalized: emailNormalized.trim().toLowerCase(),
    });
  }

  updateStatus(userId, status) {
    this.db.run(
      `
      UPDATE users
      SET status = $status, updated_at = $updatedAt
      WHERE id = $id;
    `,
      {
        $id: userId,
        $status: status,
        $updatedAt: now(),
      }
    );
  }
}

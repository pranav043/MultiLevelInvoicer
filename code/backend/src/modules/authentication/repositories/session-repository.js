import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class SessionRepository {
  constructor(db) {
    this.db = db;
  }

  create({ userId, expiresAt, credentialHash = null }) {
    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO sessions (id, user_id, credential_hash, expires_at, revoked_at, revoke_reason, created_at, last_seen_at)
      VALUES ($id, $userId, $credentialHash, $expiresAt, NULL, NULL, $createdAt, $lastSeenAt);
    `,
      {
        $id: id,
        $userId: userId,
        $credentialHash: credentialHash,
        $expiresAt: expiresAt,
        $createdAt: timestamp,
        $lastSeenAt: timestamp,
      }
    );

    return this.getById(id);
  }

  getById(id) {
    return this.db.getOne('SELECT * FROM sessions WHERE id = $id;', { $id: id });
  }

  updateLastSeen(sessionId) {
    this.db.run(
      `
      UPDATE sessions
      SET last_seen_at = $lastSeenAt
      WHERE id = $sessionId;
    `,
      {
        $sessionId: sessionId,
        $lastSeenAt: now(),
      }
    );
  }

  revoke(sessionId, reason = 'logout') {
    this.db.run(
      `
      UPDATE sessions
      SET revoked_at = $revokedAt, revoke_reason = $reason
      WHERE id = $sessionId;
    `,
      {
        $sessionId: sessionId,
        $revokedAt: now(),
        $reason: reason,
      }
    );
  }

  setActiveContext(sessionId, { tenantId, membershipId, csrfToken }) {
    this.db.run(
      `
      UPDATE sessions
      SET active_tenant_id = $tenantId,
          active_membership_id = $membershipId,
          csrf_token = $csrfToken,
          last_seen_at = $lastSeenAt
      WHERE id = $sessionId;
    `,
      {
        $sessionId: sessionId,
        $tenantId: tenantId,
        $membershipId: membershipId,
        $csrfToken: csrfToken,
        $lastSeenAt: now(),
      }
    );

    return this.getById(sessionId);
  }

  clearActiveContext(sessionId) {
    this.db.run(
      `
      UPDATE sessions
      SET active_tenant_id = NULL,
          active_membership_id = NULL,
          csrf_token = NULL,
          last_seen_at = $lastSeenAt
      WHERE id = $sessionId;
    `,
      {
        $sessionId: sessionId,
        $lastSeenAt: now(),
      }
    );
  }
}

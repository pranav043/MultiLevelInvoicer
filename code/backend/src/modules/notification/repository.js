import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class NotificationRepository {
  constructor(db) {
    this.db = db;
  }

  create(tenantId, input) {
    const id = randomUUID();
    const timestamp = now();
    this.db.run(
      `
      INSERT INTO notifications (
        id, tenant_id, recipient_membership_id, event_type, title, body,
        resource_type, resource_id, delivery_status, read_at, created_at, delivered_at
      ) VALUES (
        $id, $tenantId, $recipientMembershipId, $eventType, $title, $body,
        $resourceType, $resourceId, $deliveryStatus, NULL, $createdAt, $deliveredAt
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $recipientMembershipId: input.recipientMembershipId,
        $eventType: input.eventType,
        $title: input.title,
        $body: input.body,
        $resourceType: input.resourceType ?? null,
        $resourceId: input.resourceId ?? null,
        $deliveryStatus: input.deliveryStatus || 'delivered',
        $createdAt: timestamp,
        $deliveredAt: input.deliveryStatus === 'failed' ? null : timestamp,
      }
    );
    return this.getById(tenantId, id);
  }

  getById(tenantId, notificationId) {
    return this.db.getOne(
      'SELECT * FROM notifications WHERE tenant_id = $tenantId AND id = $notificationId;',
      { $tenantId: tenantId, $notificationId: notificationId }
    );
  }

  listByTenantRecipient(tenantId, recipientMembershipId, { page = 1, pageSize = 20 } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;
    const items = this.db.all(
      `
      SELECT *
      FROM notifications
      WHERE tenant_id = $tenantId AND recipient_membership_id = $recipientMembershipId
      ORDER BY created_at DESC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $recipientMembershipId: recipientMembershipId,
        $limit: limit,
        $offset: offset,
      }
    );
    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM notifications WHERE tenant_id = $tenantId AND recipient_membership_id = $recipientMembershipId;',
      { $tenantId: tenantId, $recipientMembershipId: recipientMembershipId }
    );
    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  markRead(tenantId, notificationId) {
    this.db.run(
      `
      UPDATE notifications
      SET read_at = COALESCE(read_at, $readAt)
      WHERE tenant_id = $tenantId AND id = $notificationId;
    `,
      { $tenantId: tenantId, $notificationId: notificationId, $readAt: now() }
    );
    return this.getById(tenantId, notificationId);
  }
}

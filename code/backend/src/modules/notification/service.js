import { NotFoundError } from '../../shared/errors.js';

export class NotificationService {
  constructor({ repo }) {
    this.repo = repo;
    this.processedEvents = new Set();
  }

  consumeWorkflowTaskCreated(event) {
    if (this.processedEvents.has(event.id)) {
      return null;
    }
    this.processedEvents.add(event.id);

    const payload = JSON.parse(event.payload_json);
    return this.repo.create(event.tenant_id, {
      recipientMembershipId: payload.recipientMembershipId,
      eventType: event.event_type,
      title: `${payload.resourceType} approval task created`,
      body: `A new ${payload.resourceType} approval task is waiting.`,
      resourceType: payload.resourceType,
      resourceId: payload.resourceId,
      deliveryStatus: 'delivered',
    });
  }

  listForRecipient(tenantId, recipientMembershipId, pagination) {
    return this.repo.listByTenantRecipient(tenantId, recipientMembershipId, pagination);
  }

  read(tenantId, notificationId) {
    const notification = this.repo.getById(tenantId, notificationId);
    if (!notification) {
      throw new NotFoundError('Resource not found');
    }
    return this.repo.markRead(tenantId, notificationId);
  }
}

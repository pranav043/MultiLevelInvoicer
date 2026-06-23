export class OutboxService {
  constructor({ repo, defaultProducerService = 'local' }) {
    this.repo = repo;
    this.defaultProducerService = defaultProducerService;
    this.consumers = new Map();
  }

  registerConsumer(topic, eventType, handler, { consumerKey } = {}) {
    const key = consumerKey || `${topic}:${eventType}`;
    this.consumers.set(key, { topic, eventType, handler, consumerKey: key });
    return key;
  }

  enqueue(event) {
    const correlationId = event.correlationId || event.causationId || `outbox-${Date.now()}`;
    const record = this.repo.append({
      tenantId: event.tenantId ?? null,
      producerService: event.producerService || this.defaultProducerService,
      topic: event.topic,
      eventType: event.eventType,
      schemaVersion: event.schemaVersion || 1,
      payloadJson: JSON.stringify(event.payload || {}),
      correlationId,
      causationId: event.causationId ?? null,
      createdAt: event.createdAt,
    });

    // In this single-process implementation, dispatch pending events immediately
    // after enqueue so consumers (e.g. workflow task creation) run synchronously
    // within the same request lifecycle. A production system would use a broker instead.
    setImmediate(() => {
      this.dispatchPending({ limit: 50 }).catch(() => {
        // Dispatch errors are non-fatal — events remain in the table for retry
      });
    });

    return record;
  }

  async dispatchPending({ limit = 50 } = {}) {
    const pending = this.repo.listPending(limit);
    const results = [];

    for (const event of pending) {
      const consumerKey = `${event.topic}:${event.event_type}`;
      const consumer = this.consumers.get(consumerKey);

      if (!consumer || event.schema_version !== 1) {
        this.repo.incrementAttempt(event.id);
        results.push({ eventId: event.id, status: 'failed', reasonCode: 'UNKNOWN_EVENT' });
        continue;
      }

      if (this.repo.hasCheckpoint(consumer.consumerKey, event.id)) {
        this.repo.markPublished(event.id);
        results.push({ eventId: event.id, status: 'skipped', reasonCode: 'ALREADY_PROCESSED' });
        continue;
      }

      try {
        await consumer.handler({
          ...event,
          payload: JSON.parse(event.payload_json),
        });
        this.repo.recordCheckpoint(consumer.consumerKey, event.id);
        this.repo.markPublished(event.id);
        results.push({ eventId: event.id, status: 'published' });
      } catch (error) {
        this.repo.incrementAttempt(event.id);
        results.push({ eventId: event.id, status: 'failed', reasonCode: 'DISPATCH_FAILED' });
      }
    }

    return results;
  }

  transactionalAppend(db, event, work) {
    return db.transaction(() => {
      const result = work();
      this.enqueue(event);
      return result;
    });
  }
}

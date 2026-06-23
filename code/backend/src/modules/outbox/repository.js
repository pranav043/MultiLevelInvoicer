import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class OutboxRepository {
  constructor(db) {
    this.db = db;
  }

  append(event) {
    const id = event.id || randomUUID();
    this.db.run(
      `
      INSERT INTO outbox_events (
        id, tenant_id, producer_service, topic, event_type, schema_version,
        payload_json, correlation_id, causation_id, created_at, published_at, attempt_count
      )
      VALUES (
        $id, $tenantId, $producerService, $topic, $eventType, $schemaVersion,
        $payloadJson, $correlationId, $causationId, $createdAt, NULL, 0
      );
    `,
      {
        $id: id,
        $tenantId: event.tenantId ?? null,
        $producerService: event.producerService,
        $topic: event.topic,
        $eventType: event.eventType,
        $schemaVersion: event.schemaVersion,
        $payloadJson: event.payloadJson,
        $correlationId: event.correlationId,
        $causationId: event.causationId ?? null,
        $createdAt: event.createdAt || now(),
      }
    );

    return this.getById(id);
  }

  getById(id) {
    return this.db.getOne('SELECT * FROM outbox_events WHERE id = $id;', { $id: id });
  }

  listPending(limit = 50) {
    return this.db.all(
      `
      SELECT *
      FROM outbox_events
      WHERE published_at IS NULL
      ORDER BY created_at ASC
      LIMIT $limit;
    `,
      { $limit: limit }
    );
  }

  markPublished(id) {
    this.db.run(
      `
      UPDATE outbox_events
      SET published_at = $publishedAt
      WHERE id = $id;
    `,
      {
        $id: id,
        $publishedAt: now(),
      }
    );
  }

  incrementAttempt(id) {
    this.db.run(
      `
      UPDATE outbox_events
      SET attempt_count = attempt_count + 1
      WHERE id = $id;
    `,
      { $id: id }
    );
  }

  recordCheckpoint(consumerKey, eventId) {
    this.db.run(
      `
      INSERT OR IGNORE INTO outbox_dispatch_checkpoints (consumer_key, outbox_event_id, processed_at)
      VALUES ($consumerKey, $eventId, $processedAt);
    `,
      {
        $consumerKey: consumerKey,
        $eventId: eventId,
        $processedAt: now(),
      }
    );
  }

  hasCheckpoint(consumerKey, eventId) {
    const row = this.db.getOne(
      `
      SELECT 1 AS ok
      FROM outbox_dispatch_checkpoints
      WHERE consumer_key = $consumerKey AND outbox_event_id = $eventId;
    `,
      {
        $consumerKey: consumerKey,
        $eventId: eventId,
      }
    );

    return Boolean(row?.ok);
  }
}

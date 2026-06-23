import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class AuditRepository {
  constructor(db) {
    this.db = db;
  }

  append(event) {
    const id = event.id || randomUUID();
    this.db.run(
      `
      INSERT INTO audit_events (
        id, tenant_id, actor_type, actor_id, delegated_actor_id, calling_service,
        action, target_type, target_id, outcome, reason_code, correlation_id,
        source_ip, user_agent, metadata_json, occurred_at
      )
      VALUES (
        $id, $tenantId, $actorType, $actorId, $delegatedActorId, $callingService,
        $action, $targetType, $targetId, $outcome, $reasonCode, $correlationId,
        $sourceIp, $userAgent, $metadataJson, $occurredAt
      );
    `,
      {
        $id: id,
        $tenantId: event.tenantId ?? null,
        $actorType: event.actorType,
        $actorId: event.actorId,
        $delegatedActorId: event.delegatedActorId ?? null,
        $callingService: event.callingService ?? null,
        $action: event.action,
        $targetType: event.targetType ?? null,
        $targetId: event.targetId ?? null,
        $outcome: event.outcome,
        $reasonCode: event.reasonCode,
        $correlationId: event.correlationId,
        $sourceIp: event.sourceIp ?? null,
        $userAgent: event.userAgent ?? null,
        $metadataJson: event.metadataJson,
        $occurredAt: event.occurredAt || now(),
      }
    );

    return this.getById(id);
  }

  getById(id) {
    return this.db.getOne('SELECT * FROM audit_events WHERE id = $id;', { $id: id });
  }

  search({ tenantId = null, platformOnly = false, page = 1, pageSize = 20, filters = {} } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;
    const where = [];
    const params = { $limit: limit, $offset: offset };

    // All WHERE conditions use ae. prefix to avoid ambiguity with JOINed tables
    if (platformOnly) {
      where.push('ae.tenant_id IS NULL');
    } else if (tenantId) {
      where.push('ae.tenant_id = $tenantId');
      params.$tenantId = tenantId;
    }
    if (filters.action)     { where.push('ae.action = $action');          params.$action = filters.action; }
    if (filters.outcome)    { where.push('ae.outcome = $outcome');         params.$outcome = filters.outcome; }
    if (filters.actorType)  { where.push('ae.actor_type = $actorType');    params.$actorType = filters.actorType; }
    if (filters.targetType) { where.push('ae.target_type = $targetType');  params.$targetType = filters.targetType; }

    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    // JOIN memberships+users to resolve display names for human actors/delegation
    const items = this.db.all(
      `
      SELECT
        ae.*,
        COALESCE(u.display_name, u.email, ae.actor_id)             AS actor_display,
        COALESCE(du.display_name, du.email, ae.delegated_actor_id) AS delegated_actor_display
      FROM audit_events ae
      LEFT JOIN memberships am
        ON ae.actor_type IN ('membership', 'user') AND am.id = ae.actor_id
      LEFT JOIN users u
        ON u.id = COALESCE(am.user_id, CASE WHEN ae.actor_type = 'user' THEN ae.actor_id END)
      LEFT JOIN memberships dm
        ON dm.id = ae.delegated_actor_id
      LEFT JOIN users du
        ON du.id = dm.user_id
      ${clause}
      ORDER BY ae.occurred_at DESC
      LIMIT $limit OFFSET $offset;
      `,
      params
    );

    // Count query: strip the ae. prefix since it uses plain audit_events without alias
    const countWhere = where.length > 0
      ? `WHERE ${where.join(' AND ').replace(/ae\./g, '')}`
      : '';
    const countParams = { ...params };
    delete countParams.$limit;
    delete countParams.$offset;

    const totalRow = this.db.getOne(
      `SELECT COUNT(*) AS total FROM audit_events ${countWhere};`,
      countParams
    );

    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }
}

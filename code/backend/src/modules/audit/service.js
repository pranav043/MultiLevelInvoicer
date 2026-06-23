import { randomUUID } from 'crypto';

const SENSITIVE_KEY_PATTERNS = [
  /password/i,
  /token/i,
  /cookie/i,
  /secret/i,
  /authorization/i,
  /csrf/i,
  /session/i,
  /credential/i,
  /payroll/i,
  /gross_minor/i,
  /deductions_minor/i,
  /net_minor/i,
  /amount_minor/i,
];

const MAX_METADATA_JSON_LENGTH = 2048;

const now = () => new Date().toISOString();

const isSensitiveKey = (key) => SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key));

const sanitizeObject = (value) => {
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeObject(entry));
  }

  if (value && typeof value === 'object') {
    const output = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        continue;
      }
      output[key] = sanitizeObject(nestedValue);
    }
    return output;
  }

  return value;
};

export class AuditService {
  constructor({ repo }) {
    this.repo = repo;
  }

  sanitizeMetadata(metadata = {}) {
    const sanitized = sanitizeObject(metadata);
    const json = JSON.stringify(sanitized);
    if (json.length > MAX_METADATA_JSON_LENGTH) {
      return JSON.stringify({ truncated: true });
    }

    return json;
  }

  append(event) {
    const correlationId = event.correlationId || randomUUID();
    return this.repo.append({
      id: event.id || randomUUID(),
      tenantId: event.tenantId ?? null,
      actorType: event.actorType,
      actorId: event.actorId,
      delegatedActorId: event.delegatedActorId ?? null,
      callingService: event.callingService ?? null,
      action: event.action,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      outcome: event.outcome,
      reasonCode: event.reasonCode,
      correlationId,
      sourceIp: event.sourceIp ?? null,
      userAgent: event.userAgent ?? null,
      metadataJson: this.sanitizeMetadata(event.metadata ?? {}),
      occurredAt: event.occurredAt || now(),
    });
  }

  recordDecision({
    auth,
    serviceContext = null,
    permissionKey,
    tenantId,
    allowed,
    reasonCode,
    correlationId,
    resourceOrgUnitId = null,
    resourceOwnerMembershipId = null,
    targetType = 'authorization',
    targetId = permissionKey,
  }) {
    return this.append({
      tenantId,
      actorType: serviceContext ? 'service' : 'membership',
      actorId: serviceContext ? serviceContext.serviceName : auth.membershipId,
      delegatedActorId: serviceContext?.delegatedAuth?.membershipId || null,
      callingService: serviceContext?.serviceName || null,
      action: `authz.${allowed ? 'allow' : 'deny'}`,
      targetType,
      targetId,
      outcome: allowed ? 'allow' : 'deny',
      reasonCode,
      correlationId,
      metadata: {
        permissionKey,
        resourceOrgUnitId,
        resourceOwnerMembershipId,
        serviceName: serviceContext?.serviceName || null,
      },
    });
  }

  recordMutation({
    tenantId,
    auth,
    action,
    targetType,
    targetId,
    outcome = 'success',
    reasonCode = 'OK',
    correlationId,
    metadata = {},
    callingService = null,
    delegatedActorId = null,
  }) {
    return this.append({
      tenantId,
      actorType: callingService ? 'service' : 'membership',
      actorId: callingService ? callingService : auth.membershipId,
      delegatedActorId,
      callingService,
      action,
      targetType,
      targetId,
      outcome,
      reasonCode,
      correlationId,
      metadata,
    });
  }

  recordAuth({
    outcome,
    reasonCode,
    correlationId,
    actorType = 'user',
    actorId = 'unknown',
    tenantId = null,
    delegatedActorId = null,
    callingService = null,
    action,
    metadata = {},
  }) {
    return this.append({
      tenantId,
      actorType,
      actorId,
      delegatedActorId,
      callingService,
      action,
      targetType: 'session',
      targetId: null,
      outcome,
      reasonCode,
      correlationId,
      metadata,
    });
  }

  searchTenantEvents(tenantId, query = {}) {
    const result = this.repo.search({
      tenantId,
      page: query.page,
      pageSize: query.pageSize,
      filters: query,
    });
    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        metadata: JSON.parse(item.metadata_json),
      })),
    };
  }

  searchPlatformEvents(query = {}) {
    const result = this.repo.search({
      platformOnly: true,
      page: query.page,
      pageSize: query.pageSize,
      filters: query,
    });
    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        metadata: JSON.parse(item.metadata_json),
      })),
    };
  }
}

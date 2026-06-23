import { AuthorizationError } from '../../shared/errors.js';

export class ServiceTrustService {
  constructor({ repo, accessControlApi = null, auditApi = null }) {
    this.repo = repo;
    this.accessControlApi = accessControlApi;
    this.auditApi = auditApi;
  }

  setAccessControlApi(accessControlApi) {
    this.accessControlApi = accessControlApi;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
  }

  createInternalCallContext({
    serviceName,
    delegatedAuth = null,
    operation = null,
    correlationId = null,
    causationId = null,
  }) {
    const service = this.repo.getByName(serviceName);
    if (!service || service.status !== 'active') {
      throw new AuthorizationError('Inactive service principal', 'SERVICE_INACTIVE');
    }

    const allowedPermissions = this.repo
      .getPermissionsForService(serviceName)
      .map((row) => row.permission_key);

    return Object.freeze({
      trusted: true,
      serviceName,
      servicePrincipalId: service.id,
      allowedPermissions,
      delegatedAuth: delegatedAuth
        ? {
            tenantId: delegatedAuth.tenantId,
            membershipId: delegatedAuth.membershipId,
            userId: delegatedAuth.userId,
          }
        : null,
      operation,
      correlationId,
      causationId,
    });
  }

  rejectPublicServiceHeaders(headers = {}) {
    const suspicious = ['x-service-name', 'x-delegated-membership-id', 'x-delegated-user-id'];
    if (suspicious.some((name) => headers[name])) {
      throw new AuthorizationError(
        'Public service context headers are not allowed',
        'FORGED_SERVICE_CONTEXT'
      );
    }
  }

  async authorizeInternalCall({
    serviceContext,
    permissionKey,
    tenantId,
    auth,
    resourceOrgUnitId = null,
    resourceOwnerMembershipId = null,
    correlationId = null,
  }) {
    if (!serviceContext || !serviceContext.trusted) {
      throw new AuthorizationError('Trusted service context required', 'SERVICE_CONTEXT_REQUIRED');
    }

    if (!this.accessControlApi) {
      throw new AuthorizationError('Authorization service unavailable', 'SERVICE_CONTEXT_REQUIRED');
    }

    return this.accessControlApi.decide({
      auth: auth || serviceContext.delegatedAuth,
      serviceContext,
      permissionKey,
      tenantId,
      resourceOrgUnitId,
      resourceOwnerMembershipId,
      correlationId,
    });
  }
}

import { AuthorizationError } from '../../shared/errors.js';

const isWithinScope = ({ assignment, resourceOrgUnitId, descendantsByOrgUnit }) => {
  if (assignment.scope_type === 'tenant') {
    return true;
  }

  if (assignment.scope_type === 'own') {
    return true;
  }

  if (assignment.scope_type !== 'org_unit') {
    return false;
  }

  if (!resourceOrgUnitId || !assignment.scope_org_unit_id) {
    return false;
  }

  if (resourceOrgUnitId === assignment.scope_org_unit_id) {
    return true;
  }

  if (!assignment.include_descendants) {
    return false;
  }

  const descendants = descendantsByOrgUnit.get(assignment.scope_org_unit_id) || new Set();
  return descendants.has(resourceOrgUnitId);
};

export class AccessControlService {
  constructor({ repo, membershipRepo, orgUnitRepo }) {
    this.repo = repo;
    this.membershipRepo = membershipRepo;
    this.orgUnitRepo = orgUnitRepo;
    this.auditApi = null;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
  }

  getTenantAuthzVersion(tenantId) {
    const row = this.repo.db.getOne('SELECT authz_version FROM tenants WHERE id = $tenantId;', {
      $tenantId: tenantId,
    });
    return Number(row?.authz_version || 0);
  }

  ensureTenantAccess({ auth, tenantId }) {
    if (!auth || !auth.tenantId || auth.tenantId !== tenantId) {
      throw new AuthorizationError('Tenant context mismatch', 'TENANT_CONTEXT_MISMATCH');
    }
  }

  /**
   * @param {{
   * auth: {membershipId?: string, tenantId?: string},
   * permissionKey: string,
   * tenantId: string,
   * resourceOrgUnitId?: string | null,
   * resourceOwnerMembershipId?: string | null,
   * correlationId?: string | null,
   * }} input
   */
  async decide(input) {
    const {
      auth,
      permissionKey,
      tenantId,
      resourceOrgUnitId = null,
      resourceOwnerMembershipId = null,
      correlationId = null,
      allowOwnScopeWithoutResourceContext = false,
      serviceContext = null,
    } = input;

    const denied = (reasonCode) => ({
      allowed: false,
      reasonCode,
      authzVersion: this.getTenantAuthzVersion(tenantId),
      correlationId,
      internal: { matchedAssignmentId: null },
    });

    if (!permissionKey || !tenantId || !auth || !auth.membershipId) {
      const decision = denied('INVALID_CONTEXT');
      this.auditApi?.recordDecision({
        auth: auth || { membershipId: 'unknown' },
        serviceContext,
        permissionKey,
        tenantId,
        allowed: false,
        reasonCode: decision.reasonCode,
        correlationId,
        resourceOrgUnitId,
        resourceOwnerMembershipId,
      });
      return decision;
    }

    if (auth.tenantId !== tenantId) {
      const decision = denied('TENANT_CONTEXT_MISMATCH');
      this.auditApi?.recordDecision({
        auth,
        serviceContext,
        permissionKey,
        tenantId,
        allowed: false,
        reasonCode: decision.reasonCode,
        correlationId,
        resourceOrgUnitId,
        resourceOwnerMembershipId,
      });
      return decision;
    }

    const membership = this.membershipRepo.getById(tenantId, auth.membershipId);
    if (!membership || membership.status !== 'active') {
      const decision = denied('MEMBERSHIP_INACTIVE');
      this.auditApi?.recordDecision({
        auth,
        serviceContext,
        permissionKey,
        tenantId,
        allowed: false,
        reasonCode: decision.reasonCode,
        correlationId,
        resourceOrgUnitId,
        resourceOwnerMembershipId,
      });
      return decision;
    }

    if (serviceContext) {
      const serviceAllows =
        Array.isArray(serviceContext.allowedPermissions) &&
        serviceContext.allowedPermissions.includes(permissionKey);
      const operationAllows = serviceContext.operation === permissionKey;

      if (!serviceContext.trusted || !Array.isArray(serviceContext.allowedPermissions)) {
        const decision = denied('SERVICE_CONTEXT_REQUIRED');
        this.auditApi?.recordDecision({
          auth,
          serviceContext,
          permissionKey,
          tenantId,
          allowed: false,
          reasonCode: decision.reasonCode,
          correlationId,
          resourceOrgUnitId,
          resourceOwnerMembershipId,
        });
        return decision;
      }

      if (!serviceAllows && !operationAllows) {
        const decision = denied('SERVICE_FORBIDDEN');
        this.auditApi?.recordDecision({
          auth,
          serviceContext,
          permissionKey,
          tenantId,
          allowed: false,
          reasonCode: decision.reasonCode,
          correlationId,
          resourceOrgUnitId,
          resourceOwnerMembershipId,
        });
        return decision;
      }
    }

    const assignments = this.repo.listEffectiveAssignmentsForMembership(
      tenantId,
      auth.membershipId
    );
    if (assignments.length === 0) {
      if (membership.is_tenant_admin === 1) {
        return {
          allowed: true,
          reasonCode: 'ALLOW_BOOTSTRAP_ADMIN',
          authzVersion: this.getTenantAuthzVersion(tenantId),
          correlationId,
          internal: { matchedAssignmentId: null },
        };
      }

      return denied('NO_ACTIVE_ASSIGNMENTS');
    }

    const descendantsByOrgUnit = new Map();
    const scopedOrgUnitIds = [
      ...new Set(assignments.map((a) => a.scope_org_unit_id).filter(Boolean)),
    ];
    for (const orgUnitId of scopedOrgUnitIds) {
      const descendants = this.orgUnitRepo.listDescendants(tenantId, orgUnitId);
      descendantsByOrgUnit.set(orgUnitId, new Set(descendants.map((item) => item.id)));
    }

    for (const assignment of assignments) {
      if (!this.repo.roleHasPermission(assignment.role_id, permissionKey)) {
        continue;
      }

      if (assignment.scope_type === 'own') {
        if (!resourceOwnerMembershipId && allowOwnScopeWithoutResourceContext) {
          const decision = {
            allowed: true,
            reasonCode: 'ALLOW_COLLECTION_OWN_SCOPE',
            authzVersion: this.getTenantAuthzVersion(tenantId),
            correlationId,
            internal: { matchedAssignmentId: assignment.id },
          };
          this.auditApi?.recordDecision({
            auth,
            serviceContext,
            permissionKey,
            tenantId,
            allowed: true,
            reasonCode: decision.reasonCode,
            correlationId,
            resourceOrgUnitId,
            resourceOwnerMembershipId,
          });
          return decision;
        }

        if (!resourceOwnerMembershipId || resourceOwnerMembershipId !== auth.membershipId) {
          continue;
        }
      } else if (
        !isWithinScope({
          assignment,
          resourceOrgUnitId,
          descendantsByOrgUnit,
        })
      ) {
        continue;
      }

      return {
        allowed: true,
        reasonCode: 'ALLOW',
        authzVersion: this.getTenantAuthzVersion(tenantId),
        correlationId,
        internal: { matchedAssignmentId: assignment.id },
      };
    }

    const decision = denied('PERMISSION_OR_SCOPE_MISS');
    this.auditApi?.recordDecision({
      auth,
      serviceContext,
      permissionKey,
      tenantId,
      allowed: false,
      reasonCode: decision.reasonCode,
      correlationId,
      resourceOrgUnitId,
      resourceOwnerMembershipId,
    });
    return decision;
  }

  async can(input) {
    const decision = await this.decide(input);
    return decision.allowed;
  }

  getCollectionConstraints({ auth, permissionKey, tenantId }) {
    if (!auth || !auth.membershipId || auth.tenantId !== tenantId) {
      return { mode: 'none' };
    }

    const membership = this.membershipRepo.getById(tenantId, auth.membershipId);
    if (!membership || membership.status !== 'active') {
      return { mode: 'none' };
    }

    const assignments = this.repo.listEffectiveAssignmentsForMembership(
      tenantId,
      auth.membershipId
    );
    if (assignments.length === 0 && membership.is_tenant_admin === 1) {
      return { mode: 'tenant' };
    }

    const orgUnitIds = new Set();
    let hasTenantScope = false;
    let hasOwnScope = false;

    for (const assignment of assignments) {
      if (!this.repo.roleHasPermission(assignment.role_id, permissionKey)) {
        continue;
      }

      if (assignment.scope_type === 'tenant') {
        hasTenantScope = true;
        break;
      }

      if (assignment.scope_type === 'own') {
        hasOwnScope = true;
        continue;
      }

      if (assignment.scope_type === 'org_unit' && assignment.scope_org_unit_id) {
        orgUnitIds.add(assignment.scope_org_unit_id);
        if (assignment.include_descendants) {
          const descendants = this.orgUnitRepo.listDescendants(
            tenantId,
            assignment.scope_org_unit_id
          );
          for (const descendant of descendants) {
            orgUnitIds.add(descendant.id);
          }
        }
      }
    }

    if (hasTenantScope) {
      return { mode: 'tenant' };
    }

    if (orgUnitIds.size > 0 && hasOwnScope) {
      return {
        mode: 'mixed',
        orgUnitIds: [...orgUnitIds],
        membershipId: auth.membershipId,
      };
    }

    if (orgUnitIds.size > 0) {
      return { mode: 'org_units', orgUnitIds: [...orgUnitIds] };
    }

    if (hasOwnScope) {
      return { mode: 'own', membershipId: auth.membershipId };
    }

    return { mode: 'none' };
  }

  requirePermission(permissionKey, options = {}) {
    return async (req, _res, next) => {
      try {
        const tenantId = req.params.tenantId || req.auth?.tenantId;
        if (!tenantId) {
          throw new AuthorizationError('Tenant context required', 'TENANT_CONTEXT_REQUIRED');
        }

        this.ensureTenantAccess({ auth: req.auth, tenantId });

        const resourceOrgUnitId =
          typeof options.resolveResourceOrgUnitId === 'function'
            ? await options.resolveResourceOrgUnitId(req)
            : null;
        const resourceOwnerMembershipId =
          typeof options.resolveResourceOwnerMembershipId === 'function'
            ? await options.resolveResourceOwnerMembershipId(req)
            : null;

        const decision = await this.decide({
          auth: req.auth,
          permissionKey,
          tenantId,
          resourceOrgUnitId,
          resourceOwnerMembershipId,
          correlationId: req.get('x-correlation-id') || null,
          allowOwnScopeWithoutResourceContext: options.allowOwnScopeWithoutResourceContext || false,
          serviceContext: options.serviceContext || null,
        });

        req.authzDecision = {
          allowed: decision.allowed,
          reasonCode: decision.reasonCode,
          authzVersion: decision.authzVersion,
          correlationId: decision.correlationId,
        };

        if (!decision.allowed) {
          throw new AuthorizationError('Forbidden', decision.reasonCode || 'FORBIDDEN');
        }

        next();
      } catch (error) {
        next(error);
      }
    };
  }
}

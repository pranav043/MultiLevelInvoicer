import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateRequest } from '../../shared/validation.js';
import { NotFoundError, ValidationError, ConflictError } from '../../shared/errors.js';
import { MembershipRepository } from '../user-management/repositories/membership-repository.js';
import { OrgUnitRepository } from '../user-management/repositories/org-unit-repository.js';
import { AccessControlRepository } from './repository.js';
import { AccessControlService } from './service.js';
import { PERMISSION_DEFINITIONS, SYSTEM_ROLES } from './definitions.js';

const roleCreateSchema = z.object({
  name: z.string().min(2),
  description: z.string().min(2),
  permissionKeys: z.array(z.string().min(1)).min(1),
});

const roleUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  description: z.string().min(2).optional(),
  status: z.enum(['active', 'archived']).optional(),
  permissionKeys: z.array(z.string().min(1)).min(1).optional(),
});

const assignmentCreateSchema = z.object({
  membershipId: z.string().min(1),
  roleId: z.string().min(1),
  scopeType: z.enum(['tenant', 'org_unit', 'own']),
  scopeOrgUnitId: z.string().nullable().optional(),
  includeDescendants: z.boolean().optional().default(false),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
});

const authzCheckSchema = z.object({
  permissionKey: z.string().min(1),
  resourceOrgUnitId: z.string().nullable().optional(),
  resourceOwnerMembershipId: z.string().nullable().optional(),
});

class AccessControlModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new AccessControlRepository(deps.db);
    this.memberships = new MembershipRepository(deps.db);
    this.orgUnits = new OrgUnitRepository(deps.db);
    this.service = new AccessControlService({
      repo: this.repo,
      membershipRepo: this.memberships,
      orgUnitRepo: this.orgUnits,
    });

    this.authService = deps.authService;
    this.auditApi = deps.auditApi || null;
    this.outboxApi = deps.outboxApi || null;
    this.repo.registerPermissionCatalog(PERMISSION_DEFINITIONS);
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
    this.service.setAuditApi(auditApi);
  }

  setOutboxApi(outboxApi) {
    this.outboxApi = outboxApi;
  }

  seedDefaultsForTenant(tenantId) {
    this.repo.seedSystemRolesForTenant(tenantId, SYSTEM_ROLES);
  }

  toSafeError(error) {
    if (
      error instanceof NotFoundError ||
      error instanceof ValidationError ||
      error instanceof ConflictError
    ) {
      return error;
    }

    const message = error?.message || 'Invalid request';
    if (message.includes('not found')) {
      return new NotFoundError('Resource not found');
    }
    if (message.includes('Duplicate')) {
      return new ConflictError(message, 'DUPLICATE_ASSIGNMENT');
    }
    if (message.includes('Unknown permission')) {
      return new ValidationError(message, 'UNKNOWN_PERMISSION_KEY');
    }
    if (message.includes('scope_org_unit_id') || message.includes('include_descendants')) {
      return new ValidationError(message, 'INVALID_SCOPE_SHAPE');
    }
    if (message.includes('last tenant administrator')) {
      return new ConflictError(message, 'LAST_ADMIN_PROTECTION');
    }

    return error;
  }

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();
    const requireCsrf = this.authService.requireCsrfForMutation();

    router.get('/permissions', requireTenantContext, (_req, res) => {
      const items = this.repo.listPermissions();
      res.status(200).json({
        items,
        page: 1,
        pageSize: items.length,
        total: items.length,
      });
    });

    router.post(
      '/tenants/:tenantId/authz/check',
      requireTenantContext,
      validateRequest(authzCheckSchema),
      async (req, res, next) => {
        try {
          const decision = await this.service.decide({
            auth: req.auth,
            permissionKey: req.validatedBody.permissionKey,
            tenantId: req.params.tenantId,
            resourceOrgUnitId: req.validatedBody.resourceOrgUnitId || null,
            resourceOwnerMembershipId: req.validatedBody.resourceOwnerMembershipId || null,
            correlationId: req.get('x-correlation-id') || null,
          });

          res.status(200).json({
            allowed: decision.allowed,
            reasonCode: decision.reasonCode,
            authzVersion: decision.authzVersion,
            correlationId: decision.correlationId,
          });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/roles',
      requireTenantContext,
      this.service.requirePermission('role:read'),
      (req, res) => {
        res.status(200).json(this.repo.listRoles(req.params.tenantId, this.parsePagination(req)));
      }
    );

    router.post(
      '/tenants/:tenantId/roles',
      requireTenantContext,
      requireCsrf,
      this.service.requirePermission('role:manage'),
      validateRequest(roleCreateSchema),
      (req, res, next) => {
        try {
          const result = this.repo.db.transaction(() => {
            const duplicate = this.repo.getRoleByName(req.params.tenantId, req.validatedBody.name);
            if (duplicate) {
              throw new ConflictError('Role name already exists', 'DUPLICATE_ROLE_NAME');
            }

            const role = this.repo.createRole(req.params.tenantId, {
              name: req.validatedBody.name,
              description: req.validatedBody.description,
            });

            const permissions = this.repo.replaceRolePermissions(
              req.params.tenantId,
              role.id,
              req.validatedBody.permissionKeys
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'role.create',
              targetType: 'role',
              targetId: role.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { roleName: role.name, permissionCount: permissions.length },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'access-control',
              topic: 'access-control',
              eventType: 'role.created',
              payload: { roleId: role.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return { role, permissions };
          });

          res.status(201).json({
            ...result,
            authzVersion: this.service.getTenantAuthzVersion(req.params.tenantId),
          });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.patch(
      '/tenants/:tenantId/roles/:roleId',
      requireTenantContext,
      requireCsrf,
      this.service.requirePermission('role:manage'),
      validateRequest(roleUpdateSchema),
      (req, res, next) => {
        try {
          const result = this.repo.db.transaction(() => {
            const existing = this.repo.getRoleById(req.params.tenantId, req.params.roleId);
            if (!existing) {
              throw new NotFoundError('Resource not found');
            }

            if (
              existing.is_system === 1 &&
              (req.validatedBody.name ||
                req.validatedBody.status === 'archived' ||
                req.validatedBody.permissionKeys)
            ) {
              throw new ConflictError(
                'Reserved role cannot be modified',
                'RESERVED_ROLE_PROTECTED'
              );
            }

            if (
              req.validatedBody.name &&
              req.validatedBody.name !== existing.name &&
              this.repo.getRoleByName(req.params.tenantId, req.validatedBody.name)
            ) {
              throw new ConflictError('Role name already exists', 'DUPLICATE_ROLE_NAME');
            }

            const role = this.repo.updateRole(req.params.tenantId, req.params.roleId, {
              name: req.validatedBody.name,
              description: req.validatedBody.description,
              status: req.validatedBody.status,
            });

            let permissions = this.repo.listRolePermissions(req.params.tenantId, req.params.roleId);
            if (req.validatedBody.permissionKeys) {
              permissions = this.repo.replaceRolePermissions(
                req.params.tenantId,
                req.params.roleId,
                req.validatedBody.permissionKeys
              );
            }

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'role.update',
              targetType: 'role',
              targetId: role.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { roleName: role.name, permissionCount: permissions.length },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'access-control',
              topic: 'access-control',
              eventType: 'role.updated',
              payload: { roleId: role.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return { role, permissions };
          });

          res.status(200).json({
            ...result,
            authzVersion: this.service.getTenantAuthzVersion(req.params.tenantId),
          });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.get(
      '/tenants/:tenantId/assignments',
      requireTenantContext,
      this.service.requirePermission('assignment:read'),
      (req, res) => {
        res
          .status(200)
          .json(this.repo.listAssignments(req.params.tenantId, this.parsePagination(req)));
      }
    );

    router.post(
      '/tenants/:tenantId/assignments',
      requireTenantContext,
      requireCsrf,
      this.service.requirePermission('assignment:manage'),
      validateRequest(assignmentCreateSchema),
      (req, res, next) => {
        try {
          const assignment = this.repo.db.transaction(() => {
            const created = this.repo.createAssignment(req.params.tenantId, {
              membershipId: req.validatedBody.membershipId,
              roleId: req.validatedBody.roleId,
              scopeType: req.validatedBody.scopeType,
              scopeOrgUnitId: req.validatedBody.scopeOrgUnitId || null,
              includeDescendants: req.validatedBody.includeDescendants,
              validFrom: req.validatedBody.validFrom || null,
              validUntil: req.validatedBody.validUntil || null,
              createdByMembershipId: req.auth.membershipId,
            });

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'assignment.create',
              targetType: 'assignment',
              targetId: created.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                roleId: req.validatedBody.roleId,
                membershipId: req.validatedBody.membershipId,
                scopeType: req.validatedBody.scopeType,
              },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'access-control',
              topic: 'access-control',
              eventType: 'assignment.created',
              payload: { assignmentId: created.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return created;
          });

          res.status(201).json({
            assignment,
            authzVersion: this.service.getTenantAuthzVersion(req.params.tenantId),
          });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.post(
      '/tenants/:tenantId/assignments/:assignmentId/revoke',
      requireTenantContext,
      requireCsrf,
      this.service.requirePermission('assignment:manage'),
      (req, res, next) => {
        try {
          const assignment = this.repo.db.transaction(() => {
            const existing = this.repo.getAssignmentById(
              req.params.tenantId,
              req.params.assignmentId
            );
            if (!existing) {
              throw new NotFoundError('Resource not found');
            }

            const revoked = this.repo.revokeAssignment(
              req.params.tenantId,
              req.params.assignmentId
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'assignment.revoke',
              targetType: 'assignment',
              targetId: revoked.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { roleId: revoked.role_id, membershipId: revoked.membership_id },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'access-control',
              topic: 'access-control',
              eventType: 'assignment.revoked',
              payload: { assignmentId: revoked.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return revoked;
          });
          res.status(200).json({
            assignment,
            authzVersion: this.service.getTenantAuthzVersion(req.params.tenantId),
          });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );
  }

  parsePagination(req) {
    return {
      page: Number(req.query.page || 1),
      pageSize: Number(req.query.pageSize || 20),
    };
  }

  getPublicAPI() {
    return {
      decide: (input) => this.service.decide(input),
      requirePermission: (permissionKey, options) =>
        this.service.requirePermission(permissionKey, options),
      can: (input) => this.service.can(input),
      seedDefaultsForTenant: (tenantId) => this.seedDefaultsForTenant(tenantId),
      getRoleByName: (tenantId, name) => this.repo.getRoleByName(tenantId, name),
      createAssignment: (tenantId, input) => this.repo.createAssignment(tenantId, input),
      listPermissions: () => this.repo.listPermissions(),
      getCollectionConstraints: (input) => this.service.getCollectionConstraints(input),
    };
  }
}

export default AccessControlModule;

import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateRequest } from '../../shared/validation.js';
import {
  AuthorizationError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../shared/errors.js';
import { TenantRepository } from './repositories/tenant-repository.js';
import { MembershipRepository } from './repositories/membership-repository.js';
import { OrgUnitRepository } from './repositories/org-unit-repository.js';
import { UserRepository } from '../authentication/repositories/user-repository.js';

const tenantCreateSchema = z.object({
  slug: z.string().min(2),
  name: z.string().min(2),
});

const tenantStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
});

const membershipCreateSchema = z.object({
  email: z.string().email(),
  displayName: z.string().min(1),
  password: z.string().min(8),
  status: z.enum(['invited', 'active', 'suspended']).default('invited'),
  employeeRef: z.string().optional().nullable(),
  orgUnitId: z.string().optional().nullable(),
  isTenantAdmin: z.boolean().optional().default(false),
});

const membershipStatusSchema = z.object({
  status: z.enum(['invited', 'active', 'suspended']),
});

const membershipOrgUnitSchema = z.object({
  orgUnitId: z.string().nullable(),
});

const orgCreateSchema = z.object({
  name: z.string().min(1),
  parentId: z.string().nullable().optional(),
});

const orgUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  parentId: z.string().nullable().optional(),
});

class UserManagementModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.tenants = new TenantRepository(deps.db);
    this.memberships = new MembershipRepository(deps.db);
    this.orgUnits = new OrgUnitRepository(deps.db);
    this.users = new UserRepository(deps.db);
    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.auditApi = deps.auditApi || null;
    this.outboxApi = deps.outboxApi || null;
    this.config = deps.config;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
  }

  setOutboxApi(outboxApi) {
    this.outboxApi = outboxApi;
  }

  requirePlatformOperator() {
    return (req, _res, next) => {
      const key = req.get('x-platform-operator-key');
      if (!key || key !== this.config.platform.bootstrapOperatorKey) {
        return next(new AuthorizationError('Platform operator key required', 'PLATFORM_FORBIDDEN'));
      }
      next();
    };
  }

  parsePagination(req) {
    return {
      page: Number(req.query.page || 1),
      pageSize: Number(req.query.pageSize || 20),
    };
  }

  ensureTenantExists(tenantId) {
    const tenant = this.tenants.getById(tenantId);
    if (!tenant) {
      throw new NotFoundError('Resource not found');
    }
    return tenant;
  }

  toSafeError(error) {
    if (
      error instanceof AuthorizationError ||
      error instanceof NotFoundError ||
      error instanceof ValidationError ||
      error instanceof ConflictError
    ) {
      return error;
    }

    const message = error?.message || 'Invalid request';
    if (
      message.includes('cycle') ||
      message.includes('active children') ||
      message.includes('active memberships')
    ) {
      return new ConflictError(message, 'ORG_HIERARCHY_CONFLICT');
    }
    if (message.includes('same tenant') || message.includes('active and belong')) {
      return new ValidationError(message);
    }

    return error;
  }

  registerRoutes(router) {
    router.get('/platform/tenants', this.requirePlatformOperator(), (req, res) => {
      const result = this.tenants.list(this.parsePagination(req));
      res.status(200).json(result);
    });

    router.post(
      '/platform/tenants',
      this.requirePlatformOperator(),
      validateRequest(tenantCreateSchema),
      (req, res, next) => {
        try {
          const tenant = this.tenants.db.transaction(() => {
            const created = this.tenants.create(req.validatedBody);
            this.auditApi?.recordMutation({
              tenantId: created.id,
              auth: req.auth || { membershipId: 'platform' },
              action: 'tenant.create',
              targetType: 'tenant',
              targetId: created.id,
              correlationId: req.get('x-correlation-id') || null,
              callingService: null,
              metadata: { slug: created.slug, status: created.status },
            });

            this.outboxApi?.enqueue({
              tenantId: created.id,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'tenant.created',
              payload: { tenantId: created.id },
              correlationId: req.get('x-correlation-id') || null,
            });

            return created;
          });
          res.status(201).json({ tenant });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.get('/platform/tenants/:tenantId', this.requirePlatformOperator(), (req, res, next) => {
      try {
        const tenant = this.ensureTenantExists(req.params.tenantId);
        res.status(200).json({ tenant });
      } catch (error) {
        next(error);
      }
    });

    router.patch(
      '/platform/tenants/:tenantId/status',
      this.requirePlatformOperator(),
      validateRequest(tenantStatusSchema),
      (req, res, next) => {
        try {
          const tenant = this.tenants.db.transaction(() => {
            this.ensureTenantExists(req.params.tenantId);
            const updated = this.tenants.updateStatus(
              req.params.tenantId,
              req.validatedBody.status
            );
            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth || { membershipId: 'platform' },
              action: 'tenant.status.update',
              targetType: 'tenant',
              targetId: req.params.tenantId,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { status: updated.status },
            });
            return updated;
          });
          res.status(200).json({ tenant });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.get(
      '/tenants/:tenantId/memberships',
      this.authService.requireTenantContext(),
      this.accessControl.requirePermission('membership:read', {
        allowOwnScopeWithoutResourceContext: true,
      }),
      (req, res) => {
        const constraints = this.accessControl.getCollectionConstraints({
          auth: req.auth,
          permissionKey: 'membership:read',
          tenantId: req.params.tenantId,
        });
        const result = this.memberships.listByTenantScoped(
          req.params.tenantId,
          constraints,
          this.parsePagination(req)
        );
        res.status(200).json(result);
      }
    );

    router.post(
      '/tenants/:tenantId/memberships',
      this.authService.requireTenantContext(),
      this.authService.requireCsrfForMutation(),
      this.accessControl.requirePermission('membership:manage'),
      validateRequest(membershipCreateSchema),
      async (req, res, next) => {
        try {
          const normalizedEmail = req.validatedBody.email.trim().toLowerCase();
          let passwordHash = null;
          let user = this.users.getByNormalizedEmail(normalizedEmail);
          if (!user) {
            passwordHash = await bcrypt.hash(req.validatedBody.password, this.config.bcrypt.rounds);
          }

          const membership = await this.memberships.db.transaction(() => {
            const tenantId = req.params.tenantId;
            this.ensureTenantExists(tenantId);

            if (!user) {
              user = this.users.create({
                email: req.validatedBody.email,
                displayName: req.validatedBody.displayName,
                passwordHash,
                status: 'active',
              });
            }

            const created = this.memberships.create({
              tenantId,
              userId: user.id,
              orgUnitId: req.validatedBody.orgUnitId || null,
              employeeRef: req.validatedBody.employeeRef || null,
              status: req.validatedBody.status,
              isTenantAdmin: req.validatedBody.isTenantAdmin,
            });

            this.auditApi?.recordMutation({
              tenantId,
              auth: req.auth,
              action: 'membership.create',
              targetType: 'membership',
              targetId: created.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                status: created.status,
                isTenantAdmin: created.is_tenant_admin,
                orgUnitId: created.org_unit_id,
              },
            });

            this.outboxApi?.enqueue({
              tenantId,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'membership.created',
              payload: { membershipId: created.id, tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return created;
          });

          res.status(201).json({ membership });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.patch(
      '/tenants/:tenantId/memberships/:membershipId/status',
      this.authService.requireTenantContext(),
      this.authService.requireCsrfForMutation(),
      this.accessControl.requirePermission('membership:manage'),
      validateRequest(membershipStatusSchema),
      (req, res, next) => {
        try {
          const updated = this.memberships.db.transaction(() => {
            const membership = this.memberships.getById(
              req.params.tenantId,
              req.params.membershipId
            );
            if (!membership) {
              throw new NotFoundError('Resource not found');
            }
            const nextMembership = this.memberships.updateStatus(
              req.params.tenantId,
              req.params.membershipId,
              req.validatedBody.status
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'membership.status.update',
              targetType: 'membership',
              targetId: nextMembership.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { status: nextMembership.status },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'membership.status.updated',
              payload: { membershipId: nextMembership.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return nextMembership;
          });
          res.status(200).json({ membership: updated });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.patch(
      '/tenants/:tenantId/memberships/:membershipId/org-unit',
      this.authService.requireTenantContext(),
      this.authService.requireCsrfForMutation(),
      this.accessControl.requirePermission('membership:manage'),
      validateRequest(membershipOrgUnitSchema),
      (req, res, next) => {
        try {
          const updated = this.memberships.db.transaction(() => {
            const membership = this.memberships.getById(
              req.params.tenantId,
              req.params.membershipId
            );
            if (!membership) {
              throw new NotFoundError('Resource not found');
            }
            const nextMembership = this.memberships.updateOrgUnit(
              req.params.tenantId,
              req.params.membershipId,
              req.validatedBody.orgUnitId
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'membership.org_unit.update',
              targetType: 'membership',
              targetId: nextMembership.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { orgUnitId: nextMembership.org_unit_id },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'membership.org_unit.updated',
              payload: { membershipId: nextMembership.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return nextMembership;
          });
          res.status(200).json({ membership: updated });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.get(
      '/tenants/:tenantId/org-units',
      this.authService.requireTenantContext(),
      this.accessControl.requirePermission('org_unit:read', {
        allowOwnScopeWithoutResourceContext: true,
      }),
      (req, res) => {
        const constraints = this.accessControl.getCollectionConstraints({
          auth: req.auth,
          permissionKey: 'org_unit:read',
          tenantId: req.params.tenantId,
        });
        const result = this.orgUnits.listByTenantScoped(
          req.params.tenantId,
          constraints,
          this.parsePagination(req)
        );
        res.status(200).json(result);
      }
    );

    router.post(
      '/tenants/:tenantId/org-units',
      this.authService.requireTenantContext(),
      this.authService.requireCsrfForMutation(),
      this.accessControl.requirePermission('org_unit:manage'),
      validateRequest(orgCreateSchema),
      (req, res, next) => {
        try {
          const unit = this.orgUnits.db.transaction(() => {
            const created = this.orgUnits.create({
              tenantId: req.params.tenantId,
              name: req.validatedBody.name,
              parentId: req.validatedBody.parentId || null,
            });

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'org_unit.create',
              targetType: 'org_unit',
              targetId: created.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { parentId: created.parent_id },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'org_unit.created',
              payload: { orgUnitId: created.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return created;
          });
          res.status(201).json({ orgUnit: unit });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.patch(
      '/tenants/:tenantId/org-units/:orgUnitId',
      this.authService.requireTenantContext(),
      this.authService.requireCsrfForMutation(),
      this.accessControl.requirePermission('org_unit:manage'),
      validateRequest(orgUpdateSchema),
      (req, res, next) => {
        try {
          const unit = this.orgUnits.db.transaction(() => {
            const existing = this.orgUnits.getById(req.params.tenantId, req.params.orgUnitId);
            if (!existing) {
              throw new NotFoundError('Resource not found');
            }

            let nextUnit = existing;
            if (typeof req.validatedBody.name === 'string') {
              nextUnit = this.orgUnits.rename(
                req.params.tenantId,
                req.params.orgUnitId,
                req.validatedBody.name
              );
            }
            if (Object.prototype.hasOwnProperty.call(req.validatedBody, 'parentId')) {
              nextUnit = this.orgUnits.move(
                req.params.tenantId,
                req.params.orgUnitId,
                req.validatedBody.parentId
              );
            }

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'org_unit.update',
              targetType: 'org_unit',
              targetId: nextUnit.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { parentId: nextUnit.parent_id, name: nextUnit.name },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'org_unit.updated',
              payload: { orgUnitId: nextUnit.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return nextUnit;
          });

          res.status(200).json({ orgUnit: unit });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.patch(
      '/tenants/:tenantId/org-units/:orgUnitId/archive',
      this.authService.requireTenantContext(),
      this.authService.requireCsrfForMutation(),
      this.accessControl.requirePermission('org_unit:manage'),
      (req, res, next) => {
        try {
          const archived = this.orgUnits.db.transaction(() => {
            const existing = this.orgUnits.getById(req.params.tenantId, req.params.orgUnitId);
            if (!existing) {
              throw new NotFoundError('Resource not found');
            }
            const nextUnit = this.orgUnits.archive(req.params.tenantId, req.params.orgUnitId);

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'org_unit.archive',
              targetType: 'org_unit',
              targetId: nextUnit.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { status: nextUnit.status },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'user-management',
              topic: 'user-management',
              eventType: 'org_unit.archived',
              payload: { orgUnitId: nextUnit.id, tenantId: req.params.tenantId },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return nextUnit;
          });
          res.status(200).json({ orgUnit: archived });
        } catch (error) {
          next(this.toSafeError(error));
        }
      }
    );

    router.get(
      '/tenants/:tenantId/org-units/:orgUnitId/descendants',
      this.authService.requireTenantContext(),
      this.accessControl.requirePermission('org_unit:read'),
      (req, res, next) => {
        try {
          const existing = this.orgUnits.getById(req.params.tenantId, req.params.orgUnitId);
          if (!existing) {
            throw new NotFoundError('Resource not found');
          }
          const descendants = this.orgUnits.listDescendants(
            req.params.tenantId,
            req.params.orgUnitId
          );
          res.status(200).json({ items: descendants });
        } catch (error) {
          next(error);
        }
      }
    );
  }

  getPublicAPI() {
    return {
      tenants: this.tenants,
      memberships: this.memberships,
      orgUnits: this.orgUnits,
      users: this.users,
      listMembershipsByConstraints: (tenantId, constraints, pagination) =>
        this.memberships.listByTenantScoped(tenantId, constraints, pagination),
      getMembershipForUserTenant: (userId, tenantId) =>
        this.memberships.getByUserAndTenant(userId, tenantId),
      listMembershipsForUser: (userId) => this.memberships.listByUser(userId),
      getTenantById: (tenantId) => this.tenants.getById(tenantId),
    };
  }
}

export default UserManagementModule;

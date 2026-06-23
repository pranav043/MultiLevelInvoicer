import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateQuery, validateRequest } from '../../shared/validation.js';
import { AuthorizationError, NotFoundError } from '../../shared/errors.js';
import { ExpenseRepository } from './repository.js';
import { ExpenseService } from './service.js';
import { MembershipRepository } from '../user-management/repositories/membership-repository.js';

const createExpenseSchema = z.object({
  ownerMembershipId: z.string().min(1).optional(),
  orgUnitId: z.string().min(1).optional(),
  amountMinor: z.number().int().positive(),
  currency: z.string().length(3),
  description: z.string().min(2).max(500),
});

const listSchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

class ExpenseModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new ExpenseRepository(deps.db);
    this.memberships = new MembershipRepository(deps.db);
    this.service = new ExpenseService({
      repo: this.repo,
      accessControl: deps.accessControl,
      membershipRepo: this.memberships,
    });
    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.serviceTrust = deps.serviceTrust;
    this.auditApi = deps.auditApi || null;
    this.outboxApi = deps.outboxApi || null;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
  }

  setOutboxApi(outboxApi) {
    this.outboxApi = outboxApi;
  }

  ensureNoForgedServiceHeaders(req, _res, next) {
    try {
      this.serviceTrust.rejectPublicServiceHeaders(req.headers || {});
      next();
    } catch (error) {
      next(error);
    }
  }

  parsePagination(req) {
    return {
      page: Number(req.query.page || 1),
      pageSize: Number(req.query.pageSize || 20),
    };
  }

  async resolveExpenseOrNotFound(tenantId, expenseId) {
    const expense = this.repo.getById(tenantId, expenseId);
    if (!expense) {
      throw new NotFoundError('Resource not found');
    }
    return expense;
  }

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();
    const requireCsrf = this.authService.requireCsrfForMutation();

    router.get(
      '/tenants/:tenantId/expenses',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      (req, _res, next) => {
        const constraints = this.accessControl.getCollectionConstraints({
          auth: req.auth,
          permissionKey: 'expense:read',
          tenantId: req.params.tenantId,
        });

        if (!constraints || constraints.mode === 'none') {
          return next(new AuthorizationError('Access denied', 'PERMISSION_OR_SCOPE_MISS'));
        }

        req.expenseConstraints = constraints;
        next();
      },
      validateQuery(listSchema),
      (req, res) => {
        const result = this.repo.listByTenantScoped(
          req.params.tenantId,
          req.expenseConstraints,
          this.parsePagination(req)
        );

        res.status(200).json(result);
      }
    );

    router.post(
      '/tenants/:tenantId/expenses',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      validateRequest(createExpenseSchema),
      async (req, _res, next) => {
        try {
          const facts = this.service.resolveCreateResourceFacts(
            req.params.tenantId,
            req.auth,
            req.validatedBody
          );

          const decision = await this.accessControl.decide({
            auth: req.auth,
            permissionKey: 'expense:create',
            tenantId: req.params.tenantId,
            resourceOrgUnitId: facts.resourceOrgUnitId,
            resourceOwnerMembershipId: facts.ownerMembershipId,
            correlationId: req.get('x-correlation-id') || null,
          });

          if (!decision.allowed) {
            throw new AuthorizationError('Access denied', decision.reasonCode);
          }

          req.expenseCreateFacts = facts;
          next();
        } catch (error) {
          next(error);
        }
      },
      (req, res, next) => {
        try {
          const created = this.repo.db.transaction(() => {
            const expense = this.service.create(req.params.tenantId, req.auth, {
              ...req.validatedBody,
              ownerMembershipId: req.expenseCreateFacts.ownerMembershipId,
              orgUnitId: req.expenseCreateFacts.orgUnitId,
            });

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'expense.create',
              targetType: 'expense',
              targetId: expense.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                ownerMembershipId: expense.owner_membership_id,
                orgUnitId: expense.org_unit_id,
                status: expense.status,
                currency: expense.currency,
              },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'expense',
              topic: 'expense',
              eventType: 'expense.created',
              schemaVersion: 1,
              payload: {
                expenseId: expense.id,
                tenantId: req.params.tenantId,
                ownerMembershipId: expense.owner_membership_id,
                orgUnitId: expense.org_unit_id,
                status: expense.status,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return expense;
          });

          res.status(201).json({ expense: created });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/expenses/:expenseId',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.accessControl.requirePermission('expense:read', {
        resolveResourceOrgUnitId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.owner_membership_id;
        },
      }),
      async (req, res, next) => {
        try {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          res.status(200).json({ expense });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/expenses/:expenseId/submit',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('expense:submit', {
        resolveResourceOrgUnitId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.owner_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const expense = this.repo.db.transaction(() => {
            const updated = this.service.submit(req.params.tenantId, req.params.expenseId);

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'expense.submit',
              targetType: 'expense',
              targetId: updated.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                status: updated.status,
              },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'expense',
              topic: 'expense',
              eventType: 'expense.submitted',
              schemaVersion: 1,
              payload: {
                expenseId: updated.id,
                tenantId: req.params.tenantId,
                ownerMembershipId: updated.owner_membership_id,
                orgUnitId: updated.org_unit_id,
                status: updated.status,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return updated;
          });

          res.status(200).json({ expense });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/expenses/:expenseId/approve',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('expense:approve', {
        resolveResourceOrgUnitId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.owner_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const expense = this.repo.db.transaction(() => {
            const updated = this.service.decide(
              req.params.tenantId,
              req.params.expenseId,
              'approved',
              req.auth.membershipId
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'expense.approve',
              targetType: 'expense',
              targetId: updated.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                status: updated.status,
                decidedByMembershipId: req.auth.membershipId,
              },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'expense',
              topic: 'expense',
              eventType: 'expense.approved',
              schemaVersion: 1,
              payload: {
                expenseId: updated.id,
                tenantId: req.params.tenantId,
                ownerMembershipId: updated.owner_membership_id,
                orgUnitId: updated.org_unit_id,
                status: updated.status,
                decidedByMembershipId: req.auth.membershipId,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return updated;
          });

          res.status(200).json({ expense });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/expenses/:expenseId/reject',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('expense:approve', {
        resolveResourceOrgUnitId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const expense = await this.resolveExpenseOrNotFound(
            req.params.tenantId,
            req.params.expenseId
          );
          return expense.owner_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const expense = this.repo.db.transaction(() => {
            const updated = this.service.decide(
              req.params.tenantId,
              req.params.expenseId,
              'rejected',
              req.auth.membershipId
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'expense.reject',
              targetType: 'expense',
              targetId: updated.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                status: updated.status,
                decidedByMembershipId: req.auth.membershipId,
              },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'expense',
              topic: 'expense',
              eventType: 'expense.rejected',
              schemaVersion: 1,
              payload: {
                expenseId: updated.id,
                tenantId: req.params.tenantId,
                ownerMembershipId: updated.owner_membership_id,
                orgUnitId: updated.org_unit_id,
                status: updated.status,
                decidedByMembershipId: req.auth.membershipId,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return updated;
          });

          res.status(200).json({ expense });
        } catch (error) {
          next(error);
        }
      }
    );
  }

  getPublicAPI() {
    return {
      getById: (tenantId, expenseId) => this.repo.getById(tenantId, expenseId),
      listByTenantScoped: (tenantId, constraints, pagination) =>
        this.repo.listByTenantScoped(tenantId, constraints, pagination),
      listForReporting: (tenantId, constraints, pagination) =>
        this.repo.listByTenantScoped(tenantId, constraints, pagination),
      create: (tenantId, auth, input) => this.service.create(tenantId, auth, input),
      submit: (tenantId, expenseId) => this.service.submit(tenantId, expenseId),
      decide: (tenantId, expenseId, status, decidedByMembershipId) =>
        this.service.decide(tenantId, expenseId, status, decidedByMembershipId),
    };
  }
}

export default ExpenseModule;

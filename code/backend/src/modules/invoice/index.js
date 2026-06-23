import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateQuery, validateRequest } from '../../shared/validation.js';
import { AuthorizationError, NotFoundError } from '../../shared/errors.js';
import { InvoiceRepository } from './repository.js';
import { InvoiceService } from './service.js';
import { MembershipRepository } from '../user-management/repositories/membership-repository.js';

const createInvoiceSchema = z.object({
  createdByMembershipId: z.string().min(1).optional(),
  orgUnitId: z.string().min(1).optional(),
  vendorName: z.string().min(2).max(120),
  amountMinor: z.number().int().positive(),
  currency: z.string().length(3),
});

const listSchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

class InvoiceModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new InvoiceRepository(deps.db);
    this.memberships = new MembershipRepository(deps.db);
    this.service = new InvoiceService({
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

  async resolveInvoiceOrNotFound(tenantId, invoiceId) {
    const invoice = this.repo.getById(tenantId, invoiceId);
    if (!invoice) {
      throw new NotFoundError('Resource not found');
    }
    return invoice;
  }

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();
    const requireCsrf = this.authService.requireCsrfForMutation();

    router.get(
      '/tenants/:tenantId/invoices',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      (req, _res, next) => {
        const constraints = this.accessControl.getCollectionConstraints({
          auth: req.auth,
          permissionKey: 'invoice:read',
          tenantId: req.params.tenantId,
        });

        if (!constraints || constraints.mode === 'none') {
          return next(new AuthorizationError('Access denied', 'PERMISSION_OR_SCOPE_MISS'));
        }

        req.invoiceConstraints = constraints;
        next();
      },
      validateQuery(listSchema),
      (req, res) => {
        const result = this.repo.listByTenantScoped(
          req.params.tenantId,
          req.invoiceConstraints,
          this.parsePagination(req)
        );

        res.status(200).json(result);
      }
    );

    router.post(
      '/tenants/:tenantId/invoices',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      validateRequest(createInvoiceSchema),
      async (req, _res, next) => {
        try {
          const facts = this.service.resolveCreateResourceFacts(
            req.params.tenantId,
            req.auth,
            req.validatedBody
          );

          const decision = await this.accessControl.decide({
            auth: req.auth,
            permissionKey: 'invoice:create',
            tenantId: req.params.tenantId,
            resourceOrgUnitId: facts.resourceOrgUnitId,
            resourceOwnerMembershipId: facts.createdByMembershipId,
            correlationId: req.get('x-correlation-id') || null,
          });

          if (!decision.allowed) {
            throw new AuthorizationError('Access denied', decision.reasonCode);
          }

          req.invoiceCreateFacts = facts;
          next();
        } catch (error) {
          next(error);
        }
      },
      (req, res, next) => {
        try {
          const created = this.repo.db.transaction(() => {
            const invoice = this.service.create(req.params.tenantId, req.auth, {
              ...req.validatedBody,
              createdByMembershipId: req.invoiceCreateFacts.createdByMembershipId,
              orgUnitId: req.invoiceCreateFacts.orgUnitId,
            });

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'invoice.create',
              targetType: 'invoice',
              targetId: invoice.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: {
                createdByMembershipId: invoice.created_by_membership_id,
                orgUnitId: invoice.org_unit_id,
                status: invoice.status,
                currency: invoice.currency,
              },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'invoice',
              topic: 'invoice',
              eventType: 'invoice.created',
              schemaVersion: 1,
              payload: {
                invoiceId: invoice.id,
                tenantId: req.params.tenantId,
                createdByMembershipId: invoice.created_by_membership_id,
                orgUnitId: invoice.org_unit_id,
                status: invoice.status,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return invoice;
          });

          res.status(201).json({ invoice: created });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/invoices/:invoiceId',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.accessControl.requirePermission('invoice:read', {
        resolveResourceOrgUnitId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.created_by_membership_id;
        },
      }),
      async (req, res, next) => {
        try {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          res.status(200).json({ invoice });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/invoices/:invoiceId/submit',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('invoice:submit', {
        resolveResourceOrgUnitId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.created_by_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const invoice = this.repo.db.transaction(() => {
            const updated = this.service.submit(req.params.tenantId, req.params.invoiceId);

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'invoice.submit',
              targetType: 'invoice',
              targetId: updated.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { status: updated.status },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'invoice',
              topic: 'invoice',
              eventType: 'invoice.submitted',
              schemaVersion: 1,
              payload: {
                invoiceId: updated.id,
                tenantId: req.params.tenantId,
                createdByMembershipId: updated.created_by_membership_id,
                orgUnitId: updated.org_unit_id,
                status: updated.status,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return updated;
          });

          res.status(200).json({ invoice });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/invoices/:invoiceId/approve',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('invoice:approve', {
        resolveResourceOrgUnitId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.created_by_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const invoice = this.repo.db.transaction(() => {
            const updated = this.service.decide(
              req.params.tenantId,
              req.params.invoiceId,
              'approved',
              req.auth.membershipId
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'invoice.approve',
              targetType: 'invoice',
              targetId: updated.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { status: updated.status, decidedByMembershipId: req.auth.membershipId },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'invoice',
              topic: 'invoice',
              eventType: 'invoice.approved',
              schemaVersion: 1,
              payload: {
                invoiceId: updated.id,
                tenantId: req.params.tenantId,
                createdByMembershipId: updated.created_by_membership_id,
                orgUnitId: updated.org_unit_id,
                status: updated.status,
                decidedByMembershipId: req.auth.membershipId,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return updated;
          });

          res.status(200).json({ invoice });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/invoices/:invoiceId/reject',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('invoice:approve', {
        resolveResourceOrgUnitId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.org_unit_id;
        },
        resolveResourceOwnerMembershipId: async (req) => {
          const invoice = await this.resolveInvoiceOrNotFound(
            req.params.tenantId,
            req.params.invoiceId
          );
          return invoice.created_by_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const invoice = this.repo.db.transaction(() => {
            const updated = this.service.decide(
              req.params.tenantId,
              req.params.invoiceId,
              'rejected',
              req.auth.membershipId
            );

            this.auditApi?.recordMutation({
              tenantId: req.params.tenantId,
              auth: req.auth,
              action: 'invoice.reject',
              targetType: 'invoice',
              targetId: updated.id,
              correlationId: req.get('x-correlation-id') || null,
              metadata: { status: updated.status, decidedByMembershipId: req.auth.membershipId },
            });

            this.outboxApi?.enqueue({
              tenantId: req.params.tenantId,
              producerService: 'invoice',
              topic: 'invoice',
              eventType: 'invoice.rejected',
              schemaVersion: 1,
              payload: {
                invoiceId: updated.id,
                tenantId: req.params.tenantId,
                createdByMembershipId: updated.created_by_membership_id,
                orgUnitId: updated.org_unit_id,
                status: updated.status,
                decidedByMembershipId: req.auth.membershipId,
              },
              correlationId: req.get('x-correlation-id') || null,
              causationId: req.auth?.sessionId || null,
            });

            return updated;
          });

          res.status(200).json({ invoice });
        } catch (error) {
          next(error);
        }
      }
    );
  }

  getPublicAPI() {
    return {
      getById: (tenantId, invoiceId) => this.repo.getById(tenantId, invoiceId),
      listByTenantScoped: (tenantId, constraints, pagination) =>
        this.repo.listByTenantScoped(tenantId, constraints, pagination),
      listForReporting: (tenantId, constraints, pagination) =>
        this.repo.listByTenantScoped(tenantId, constraints, pagination),
      create: (tenantId, auth, input) => this.service.create(tenantId, auth, input),
      submit: (tenantId, invoiceId) => this.service.submit(tenantId, invoiceId),
      decide: (tenantId, invoiceId, status, decidedByMembershipId) =>
        this.service.decide(tenantId, invoiceId, status, decidedByMembershipId),
    };
  }
}

export default InvoiceModule;

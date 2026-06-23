import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateQuery, validateRequest } from '../../shared/validation.js';
import { AuthorizationError, NotFoundError } from '../../shared/errors.js';
import { PayrollRepository } from './repository.js';
import { PayrollService } from './service.js';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const createRunSchema = z.object({
  periodStart: z.string().min(1),
  periodEnd: z.string().min(1),
  currency: z.string().length(3),
});

const addEntrySchema = z.object({
  membershipId: z.string().min(1),
  grossMinor: z.number().int(),
  deductionsMinor: z.number().int(),
  netMinor: z.number().int(),
});

const updateEntrySchema = z
  .object({
    grossMinor: z.number().int().optional(),
    deductionsMinor: z.number().int().optional(),
    netMinor: z.number().int().optional(),
  })
  .refine(
    (value) =>
      value.grossMinor !== undefined ||
      value.deductionsMinor !== undefined ||
      value.netMinor !== undefined,
    {
      message: 'At least one payroll amount field is required',
    }
  );

class PayrollModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new PayrollRepository(deps.db);
    this.service = new PayrollService({ repo: this.repo });
    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.serviceTrust = deps.serviceTrust;
    this.auditApi = deps.auditApi || null;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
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

  requirePayrollRead(req, _res, next) {
    return this.accessControl.requirePermission('payroll:read')(req, _res, next);
  }

  recordPayrollEvent({ req, action, targetType, targetId, metadata }) {
    this.auditApi?.recordMutation({
      tenantId: req.params.tenantId,
      auth: req.auth,
      action,
      targetType,
      targetId,
      correlationId: req.get('x-correlation-id') || null,
      metadata,
    });
  }

  recordPayrollRead({ req, targetType, targetId, metadata }) {
    this.auditApi?.recordMutation({
      tenantId: req.params.tenantId,
      auth: req.auth,
      action: 'payroll.read',
      targetType,
      targetId,
      correlationId: req.get('x-correlation-id') || null,
      metadata,
    });
  }

  shapeEntryRecord(entry) {
    return {
      entry: {
        id: entry.id,
        tenant_id: entry.tenant_id,
        payroll_run_id: entry.payroll_run_id,
        membership_id: entry.membership_id,
        gross_minor: entry.gross_minor,
        deductions_minor: entry.deductions_minor,
        net_minor: entry.net_minor,
        created_at: entry.created_at,
        updated_at: entry.updated_at,
      },
      payrollRun: {
        id: entry.payroll_run_id,
        periodStart: entry.period_start,
        periodEnd: entry.period_end,
        currency: entry.currency,
        status: entry.run_status,
        finalizedAt: entry.run_finalized_at,
        finalizedByMembershipId: entry.run_finalized_by_membership_id,
      },
    };
  }

  resolveRunOrNotFound(tenantId, runId) {
    const run = this.repo.getRunById(tenantId, runId);
    if (!run) {
      throw new NotFoundError('Resource not found');
    }
    return run;
  }

  resolveEntryOrNotFound(tenantId, entryId) {
    const entry = this.repo.getEntryById(tenantId, entryId);
    if (!entry) {
      throw new NotFoundError('Resource not found');
    }
    return entry;
  }

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();
    const requireCsrf = this.authService.requireCsrfForMutation();

    router.get(
      '/tenants/:tenantId/payroll-runs',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.requirePayrollRead.bind(this),
      validateQuery(listSchema),
      (req, res) => {
        const result = this.repo.listRunsByTenant(req.params.tenantId, this.parsePagination(req));
        this.recordPayrollRead({
          req,
          targetType: 'payroll_run_list',
          targetId: req.params.tenantId,
          metadata: {
            scope: 'tenant',
            itemCount: result.items.length,
            page: result.page,
            pageSize: result.pageSize,
          },
        });
        res.status(200).json(result);
      }
    );

    router.post(
      '/tenants/:tenantId/payroll-runs',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('payroll:create'),
      validateRequest(createRunSchema),
      (req, res, next) => {
        try {
          const run = this.repo.db.transaction(() => {
            const created = this.service.createRun(req.params.tenantId, {
              ...req.validatedBody,
              createdByMembershipId: req.auth.membershipId,
            });

            this.recordPayrollEvent({
              req,
              action: 'payroll.create',
              targetType: 'payroll_run',
              targetId: created.id,
              metadata: {
                operation: 'create',
                periodStart: created.period_start,
                periodEnd: created.period_end,
                currency: created.currency,
                status: created.status,
              },
            });

            return created;
          });

          res.status(201).json({ run });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/payroll-runs/:runId',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.requirePayrollRead.bind(this),
      (req, res, next) => {
        try {
          const run = this.resolveRunOrNotFound(req.params.tenantId, req.params.runId);
          const entryCount = this.repo.countEntriesByRun(req.params.tenantId, req.params.runId);
          this.recordPayrollRead({
            req,
            targetType: 'payroll_run',
            targetId: run.id,
            metadata: {
              scope: 'tenant',
              entryCount,
              status: run.status,
            },
          });
          res.status(200).json({ run, entryCount });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/payroll-runs/:runId/entries',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.requirePayrollRead.bind(this),
      validateQuery(listSchema),
      (req, res, next) => {
        try {
          this.resolveRunOrNotFound(req.params.tenantId, req.params.runId);
          const result = this.repo.listEntriesByRun(
            req.params.tenantId,
            req.params.runId,
            this.parsePagination(req)
          );

          this.recordPayrollRead({
            req,
            targetType: 'payroll_entry_list',
            targetId: req.params.runId,
            metadata: {
              scope: 'tenant',
              itemCount: result.items.length,
              page: result.page,
              pageSize: result.pageSize,
            },
          });

          res.status(200).json({
            ...result,
            items: result.items.map((entry) => this.shapeEntryRecord(entry)),
          });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/payroll-runs/:runId/entries',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('payroll:update'),
      validateRequest(addEntrySchema),
      (req, res, next) => {
        try {
          const entry = this.repo.db.transaction(() => {
            const created = this.service.addEntry(
              req.params.tenantId,
              req.params.runId,
              req.validatedBody
            );
            this.recordPayrollEvent({
              req,
              action: 'payroll.entry.add',
              targetType: 'payroll_entry',
              targetId: created.id,
              metadata: {
                operation: 'add',
                runId: req.params.runId,
                membershipId: created.membership_id,
              },
            });
            return created;
          });

          res.status(201).json({ entry });
        } catch (error) {
          next(error);
        }
      }
    );

    router.patch(
      '/tenants/:tenantId/payroll-entries/:entryId',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('payroll:update'),
      validateRequest(updateEntrySchema),
      (req, res, next) => {
        try {
          const entry = this.repo.db.transaction(() => {
            const updated = this.service.updateEntry(
              req.params.tenantId,
              req.params.entryId,
              req.validatedBody
            );
            this.recordPayrollEvent({
              req,
              action: 'payroll.entry.update',
              targetType: 'payroll_entry',
              targetId: updated.id,
              metadata: {
                operation: 'update',
                runId: updated.payroll_run_id,
              },
            });
            return updated;
          });

          res.status(200).json({ entry });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/payroll-runs/:runId/finalize',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('payroll:finalize'),
      (req, res, next) => {
        try {
          const run = this.repo.db.transaction(() => {
            const finalized = this.service.finalizeRun(
              req.params.tenantId,
              req.params.runId,
              req.auth.membershipId
            );

            this.recordPayrollEvent({
              req,
              action: 'payroll.finalize',
              targetType: 'payroll_run',
              targetId: finalized.id,
              metadata: {
                operation: 'finalize',
                status: finalized.status,
              },
            });

            return finalized;
          });

          res.status(200).json({ run });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/my-payroll',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.accessControl.requirePermission('payroll:read', {
        allowOwnScopeWithoutResourceContext: true,
      }),
      validateQuery(listSchema),
      (req, res) => {
        const result = this.repo.listEntriesByMembership(
          req.params.tenantId,
          req.auth.membershipId,
          this.parsePagination(req)
        );

        this.recordPayrollRead({
          req,
          targetType: 'payroll_entry_list',
          targetId: req.auth.membershipId,
          metadata: {
            scope: 'own',
            itemCount: result.items.length,
            page: result.page,
            pageSize: result.pageSize,
          },
        });

        res.status(200).json({
          ...result,
          items: result.items.map((entry) => this.shapeEntryRecord(entry)),
        });
      }
    );
  }

  getPublicAPI() {
    return {
      createRun: (tenantId, input) => this.service.createRun(tenantId, input),
      addEntry: (tenantId, payrollRunId, input) =>
        this.service.addEntry(tenantId, payrollRunId, input),
      updateEntry: (tenantId, entryId, patch) => this.service.updateEntry(tenantId, entryId, patch),
      finalizeRun: (tenantId, payrollRunId, finalizedByMembershipId) =>
        this.service.finalizeRun(tenantId, payrollRunId, finalizedByMembershipId),
      getRunById: (tenantId, runId) => this.repo.getRunById(tenantId, runId),
      getEntryById: (tenantId, entryId) => this.repo.getEntryById(tenantId, entryId),
      listRunsByTenant: (tenantId, pagination) => this.repo.listRunsByTenant(tenantId, pagination),
      listRunsForReporting: (tenantId, pagination) =>
        this.repo.listRunsByTenant(tenantId, pagination),
      listEntriesByRun: (tenantId, payrollRunId, pagination) =>
        this.repo.listEntriesByRun(tenantId, payrollRunId, pagination),
      listEntriesForReporting: (tenantId, payrollRunId, pagination) =>
        this.repo.listEntriesByRun(tenantId, payrollRunId, pagination),
      listEntriesByMembership: (tenantId, membershipId, pagination) =>
        this.repo.listEntriesByMembership(tenantId, membershipId, pagination),
      repo: this.repo,
    };
  }
}

export default PayrollModule;

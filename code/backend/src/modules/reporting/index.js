import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateQuery, validateRequest } from '../../shared/validation.js';
import { NotFoundError } from '../../shared/errors.js';
import { ReportingRepository } from './repository.js';
import { ReportingService } from './service.js';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const runSchema = z.object({
  reportKey: z.string().min(1),
  parameters: z
    .object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
    })
    .optional()
    .default({}),
});

class ReportingModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new ReportingRepository(deps.db);
    this.service = new ReportingService({
      repo: this.repo,
      accessControlApi: deps.accessControl,
      userManagementApi: deps.userManagementApi,
      expenseApi: deps.expenseApi,
      invoiceApi: deps.invoiceApi,
      payrollApi: deps.payrollApi,
    });

    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.serviceTrust = deps.serviceTrust;
    this.auditApi = deps.auditApi || null;

    this.repo.seedDefinitions();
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

  normalizePagination(req) {
    return {
      page: Number(req.query.page || 1),
      pageSize: Number(req.query.pageSize || 20),
    };
  }

  ensureRunReadableOrNotFound(req, run) {
    if (!run) {
      throw new NotFoundError('Resource not found');
    }

    const needsSensitive = run.reportSensitivity === 'sensitive';
    const key = needsSensitive ? 'reporting:run_sensitive' : 'reporting:run';
    const constraints = this.accessControl.getCollectionConstraints({
      auth: req.auth,
      permissionKey: key,
      tenantId: req.params.tenantId,
    });

    if (constraints.mode === 'none') {
      throw new NotFoundError('Resource not found');
    }

    return run;
  }

  recordRead({ req, targetType, targetId, metadata }) {
    this.auditApi?.recordMutation({
      tenantId: req.params.tenantId,
      auth: req.auth,
      action: 'reporting.read',
      targetType,
      targetId,
      correlationId: req.get('x-correlation-id') || null,
      metadata,
    });
  }

  recordMutation({ req, action, targetType, targetId, metadata }) {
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

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();
    const requireCsrf = this.authService.requireCsrfForMutation();

    router.get(
      '/tenants/:tenantId/report-definitions',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.accessControl.requirePermission('reporting:run', {
        allowOwnScopeWithoutResourceContext: true,
      }),
      (req, res) => {
        const definitions = this.service.listDefinitions();
        this.recordRead({
          req,
          targetType: 'report_definition_list',
          targetId: req.params.tenantId,
          metadata: { itemCount: definitions.length },
        });
        res.status(200).json({
          items: definitions,
          page: 1,
          pageSize: definitions.length,
          total: definitions.length,
        });
      }
    );

    router.post(
      '/tenants/:tenantId/report-runs',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      requireCsrf,
      validateRequest(runSchema),
      (req, res, next) => {
        try {
          const run = this.repo.db.transaction(() => {
            const created = this.service.executeReport({
              tenantId: req.params.tenantId,
              auth: req.auth,
              reportKey: req.validatedBody.reportKey,
              parameters: req.validatedBody.parameters,
            });

            this.recordMutation({
              req,
              action: 'reporting.run',
              targetType: 'report_run',
              targetId: created.id,
              metadata: {
                reportKey: created.reportKey,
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
      '/tenants/:tenantId/report-runs',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.accessControl.requirePermission('reporting:run', {
        allowOwnScopeWithoutResourceContext: true,
      }),
      validateQuery(listSchema),
      (req, res) => {
        const result = this.service.listRuns(req.params.tenantId, this.normalizePagination(req));
        this.recordRead({
          req,
          targetType: 'report_run_list',
          targetId: req.params.tenantId,
          metadata: {
            itemCount: result.items.length,
            page: result.page,
            pageSize: result.pageSize,
          },
        });
        res.status(200).json(result);
      }
    );

    router.get(
      '/tenants/:tenantId/report-runs/:runId',
      this.ensureNoForgedServiceHeaders.bind(this),
      requireTenantContext,
      this.accessControl.requirePermission('reporting:run', {
        allowOwnScopeWithoutResourceContext: true,
      }),
      (req, res, next) => {
        try {
          const run = this.service.getRun(req.params.tenantId, req.params.runId);
          this.ensureRunReadableOrNotFound(req, run);

          this.recordRead({
            req,
            targetType: 'report_run',
            targetId: run.id,
            metadata: {
              reportKey: run.reportKey,
              status: run.status,
            },
          });

          res.status(200).json({ run });
        } catch (error) {
          next(error);
        }
      }
    );
  }

  getPublicAPI() {
    return {
      executeReport: (input) => this.service.executeReport(input),
      getRunById: (tenantId, runId) => this.repo.getRunById(tenantId, runId),
      listRuns: (tenantId, pagination) => this.service.listRuns(tenantId, pagination),
      listDefinitions: () => this.service.listDefinitions(),
    };
  }
}

export default ReportingModule;

import { ModuleContract } from '../../shared/modules.js';
import { AuthorizationError, NotFoundError } from '../../shared/errors.js';
import { WorkflowRepository } from './repository.js';
import { WorkflowService } from './service.js';

class WorkflowModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new WorkflowRepository(deps.db);
    this.service = new WorkflowService({
      repo: this.repo,
      accessControl: deps.accessControl,
      serviceTrust: deps.serviceTrust,
      expenseApi: deps.expenseApi || null,
      invoiceApi: deps.invoiceApi || null,
      outboxApi: deps.outboxApi || null,
      auditApi: deps.auditApi || null,
    });
    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.serviceTrust = deps.serviceTrust;
    this.outboxApi = deps.outboxApi || null;
    this.auditApi = deps.auditApi || null;
  }

  setOutboxApi(outboxApi) {
    this.outboxApi = outboxApi;
    this.service.setOutboxApi(outboxApi);
    this.registerConsumers();
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
    this.service.setAuditApi(auditApi);
  }

  setExpenseApi(expenseApi) {
    this.service.setExpenseApi(expenseApi);
  }

  setInvoiceApi(invoiceApi) {
    this.service.setInvoiceApi(invoiceApi);
  }

  registerConsumers() {
    if (!this.outboxApi) {
      return;
    }

    this.outboxApi.registerConsumer('expense', 'expense.submitted', async (event) => {
      const payload = JSON.parse(event.payload_json);
      const result = this.service.createTaskFromEvent({
        tenantId: event.tenant_id,
        resourceType: 'expense',
        resourceId: payload.expenseId,
        initiatedByMembershipId: payload.ownerMembershipId,
        scopeOrgUnitId: payload.orgUnitId,
      });
      if (result.created) {
        this.outboxApi.enqueue({
          tenantId: event.tenant_id,
          producerService: 'workflow',
          topic: 'workflow',
          eventType: 'workflow.task.created',
          payload: {
            tenantId: event.tenant_id,
            resourceType: 'expense',
            resourceId: payload.expenseId,
            recipientMembershipId: payload.ownerMembershipId,
          },
          correlationId: event.correlation_id,
          causationId: event.id,
        });
      }
    });

    this.outboxApi.registerConsumer('invoice', 'invoice.submitted', async (event) => {
      const payload = JSON.parse(event.payload_json);
      const result = this.service.createTaskFromEvent({
        tenantId: event.tenant_id,
        resourceType: 'invoice',
        resourceId: payload.invoiceId,
        initiatedByMembershipId: payload.createdByMembershipId,
        scopeOrgUnitId: payload.orgUnitId,
      });
      if (result.created) {
        this.outboxApi.enqueue({
          tenantId: event.tenant_id,
          producerService: 'workflow',
          topic: 'workflow',
          eventType: 'workflow.task.created',
          payload: {
            tenantId: event.tenant_id,
            resourceType: 'invoice',
            resourceId: payload.invoiceId,
            recipientMembershipId: payload.createdByMembershipId,
          },
          correlationId: event.correlation_id,
          causationId: event.id,
        });
      }
    });
  }

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();
    const requireCsrf = this.authService.requireCsrfForMutation();

    router.get(
      '/tenants/:tenantId/workflow-tasks',
      requireTenantContext,
      (req, _res, next) => {
        const constraints = this.accessControl.getCollectionConstraints({
          auth: req.auth,
          permissionKey: 'workflow:read',
          tenantId: req.params.tenantId,
        });
        if (!constraints || constraints.mode === 'none') {
          return next(new AuthorizationError('Access denied', 'PERMISSION_OR_SCOPE_MISS'));
        }
        req.workflowConstraints = constraints;
        next();
      },
      (req, res) => {
        const result = this.repo.listByTenantScoped(req.params.tenantId, req.workflowConstraints, {
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        });
        res.status(200).json(result);
      }
    );

    router.get(
      '/tenants/:tenantId/workflow-tasks/:taskId',
      requireTenantContext,
      this.accessControl.requirePermission('workflow:read', {
        resolveResourceOrgUnitId: async (req) => {
          const task = this.repo.db.getOne(
            'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
            { $tenantId: req.params.tenantId, $taskId: req.params.taskId }
          );
          if (!task) {
            throw new NotFoundError('Resource not found');
          }
          return task.scope_org_unit_id;
        },
      }),
      (req, res, next) => {
        const task = this.repo.db.getOne(
          'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
          { $tenantId: req.params.tenantId, $taskId: req.params.taskId }
        );
        if (!task) {
          return next(new NotFoundError('Resource not found'));
        }
        res.status(200).json({ task });
      }
    );

    router.post(
      '/tenants/:tenantId/workflow-tasks/:taskId/approve',
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('workflow:act', {
        resolveResourceOrgUnitId: async (req) => {
          const task = this.repo.db.getOne(
            'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
            { $tenantId: req.params.tenantId, $taskId: req.params.taskId }
          );
          if (!task) {
            throw new NotFoundError('Resource not found');
          }
          return task.scope_org_unit_id;
        },
      }),
      async (req, res, next) => {
        try {
          const result = await this.service.dispatchApproval({
            auth: req.auth,
            tenantId: req.params.tenantId,
            taskId: req.params.taskId,
            action: 'approve',
            correlationId: req.get('x-correlation-id') || null,
          });
          res.status(200).json(result);
        } catch (error) {
          next(error);
        }
      }
    );

    router.post(
      '/tenants/:tenantId/workflow-tasks/:taskId/reject',
      requireTenantContext,
      requireCsrf,
      this.accessControl.requirePermission('workflow:act', {
        resolveResourceOrgUnitId: async (req) => {
          const task = this.repo.db.getOne(
            'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
            { $tenantId: req.params.tenantId, $taskId: req.params.taskId }
          );
          if (!task) {
            throw new NotFoundError('Resource not found');
          }
          return task.scope_org_unit_id;
        },
      }),
      async (req, res, next) => {
        try {
          const result = await this.service.dispatchApproval({
            auth: req.auth,
            tenantId: req.params.tenantId,
            taskId: req.params.taskId,
            action: 'reject',
            correlationId: req.get('x-correlation-id') || null,
          });
          res.status(200).json(result);
        } catch (error) {
          next(error);
        }
      }
    );
  }

  getPublicAPI() {
    return {
      createTaskFromEvent: (event) => this.service.createTaskFromEvent(event),
      dispatchApproval: (input) => this.service.dispatchApproval(input),
      registerConsumers: () => this.registerConsumers(),
      repo: this.repo,
    };
  }
}

export default WorkflowModule;

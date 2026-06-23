import { AuthorizationError, ConflictError, NotFoundError } from '../../shared/errors.js';

export class WorkflowService {
  constructor({ repo, accessControl, serviceTrust, expenseApi, invoiceApi, outboxApi, auditApi }) {
    this.repo = repo;
    this.accessControl = accessControl;
    this.serviceTrust = serviceTrust;
    this.expenseApi = expenseApi;
    this.invoiceApi = invoiceApi;
    this.outboxApi = outboxApi;
    this.auditApi = auditApi;
  }

  setExpenseApi(expenseApi) {
    this.expenseApi = expenseApi;
  }

  setInvoiceApi(invoiceApi) {
    this.invoiceApi = invoiceApi;
  }

  setOutboxApi(outboxApi) {
    this.outboxApi = outboxApi;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
  }

  createTaskFromEvent({
    tenantId,
    resourceType,
    resourceId,
    initiatedByMembershipId,
    scopeOrgUnitId,
  }) {
    const instance = this.repo.createOrGetInstance(tenantId, {
      resourceType,
      resourceId,
      initiatedByMembershipId,
    });
    const taskResult = this.repo.createTask(tenantId, {
      workflowInstanceId: instance.id,
      requiredPermission: `${resourceType}:approve`,
      scopeOrgUnitId,
    });
    return { instance, task: taskResult.task, created: taskResult.created };
  }

  async dispatchApproval({ auth, tenantId, taskId, action, correlationId = null }) {
    const task = this.repo.db.getOne(
      'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
      { $tenantId: tenantId, $taskId: taskId }
    );
    if (!task) {
      throw new NotFoundError('Resource not found');
    }

    const workflowInstance = this.repo.db.getOne(
      'SELECT * FROM workflow_instances WHERE tenant_id = $tenantId AND id = $workflowInstanceId;',
      { $tenantId: tenantId, $workflowInstanceId: task.workflow_instance_id }
    );
    if (!workflowInstance) {
      throw new NotFoundError('Resource not found');
    }

    const workflowDecision = await this.accessControl.decide({
      auth,
      permissionKey: 'workflow:act',
      tenantId,
      resourceOrgUnitId: task.scope_org_unit_id,
      correlationId,
    });
    if (!workflowDecision.allowed) {
      throw new AuthorizationError('Access denied', workflowDecision.reasonCode);
    }

    const serviceName = workflowInstance.resource_type;
    const resourceApi = serviceName === 'expense' ? this.expenseApi : this.invoiceApi;
    if (!resourceApi) {
      throw new ConflictError(
        'Workflow resource service unavailable',
        'WORKFLOW_SERVICE_UNAVAILABLE'
      );
    }

    const trustedContext = this.serviceTrust.createInternalCallContext({
      serviceName: 'workflow',
      delegatedAuth: {
        tenantId,
        membershipId: auth.membershipId,
        userId: auth.userId,
      },
      operation: `${serviceName}:approve`,
      correlationId,
      causationId: auth.sessionId,
    });

    const serviceDecision = await this.serviceTrust.authorizeInternalCall({
      serviceContext: trustedContext,
      permissionKey: `${serviceName}:approve`,
      tenantId,
      auth,
      resourceOrgUnitId: task.scope_org_unit_id,
      resourceOwnerMembershipId:
        serviceName === 'expense'
          ? this.repo.db.getOne(
              'SELECT owner_membership_id AS owner FROM expenses WHERE tenant_id = $tenantId AND id = $resourceId;',
              {
                $tenantId: tenantId,
                $resourceId: workflowInstance.resource_id,
              }
            )?.owner
          : this.repo.db.getOne(
              'SELECT created_by_membership_id AS owner FROM invoices WHERE tenant_id = $tenantId AND id = $resourceId;',
              {
                $tenantId: tenantId,
                $resourceId: workflowInstance.resource_id,
              }
            )?.owner,
      correlationId,
    });

    if (!serviceDecision.allowed) {
      throw new AuthorizationError('Access denied', serviceDecision.reasonCode);
    }

    let updatedResource;
    let updatedTask;
    let updatedInstance;

    this.repo.db.transaction(() => {
      const decisionStatus = action === 'approve' ? 'approved' : 'rejected';
      updatedResource = resourceApi.decide(
        tenantId,
        workflowInstance.resource_id,
        decisionStatus,
        auth.membershipId
      );

      updatedTask = this.repo.claimTask(
        tenantId,
        taskId,
        auth.membershipId,
        action === 'approve' ? 'approved' : 'rejected'
      );
      updatedInstance = this.repo.completeInstance(
        tenantId,
        workflowInstance.id,
        action === 'approve' ? 'approved' : 'rejected'
      );
    });

    this.auditApi?.recordMutation({
      tenantId,
      auth,
      action: `workflow.task.${action}`,
      targetType: 'workflow_task',
      targetId: updatedTask.id,
      correlationId,
      callingService: 'workflow',
      delegatedActorId: auth.membershipId,
      metadata: {
        resourceType: workflowInstance.resource_type,
        resourceId: workflowInstance.resource_id,
        workflowInstanceId: workflowInstance.id,
        status: updatedTask.status,
      },
    });

    this.outboxApi?.enqueue({
      tenantId,
      producerService: 'workflow',
      topic: 'workflow',
      eventType: `workflow.task.${action}`,
      schemaVersion: 1,
      payload: {
        workflowInstanceId: updatedInstance.id,
        taskId: updatedTask.id,
        resourceType: workflowInstance.resource_type,
        resourceId: workflowInstance.resource_id,
        tenantId,
        status: updatedInstance.status,
      },
      correlationId,
      causationId: auth.sessionId,
    });

    return { resource: updatedResource, task: updatedTask, instance: updatedInstance };
  }
}

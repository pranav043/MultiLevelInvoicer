import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

export class WorkflowRepository {
  constructor(db) {
    this.db = db;
  }

  getInstanceByResource(tenantId, resourceType, resourceId) {
    return this.db.getOne(
      `
      SELECT *
      FROM workflow_instances
      WHERE tenant_id = $tenantId AND resource_type = $resourceType AND resource_id = $resourceId;
    `,
      {
        $tenantId: tenantId,
        $resourceType: resourceType,
        $resourceId: resourceId,
      }
    );
  }

  getTaskByInstance(tenantId, workflowInstanceId) {
    return this.db.getOne(
      `
      SELECT *
      FROM workflow_tasks
      WHERE tenant_id = $tenantId AND workflow_instance_id = $workflowInstanceId;
    `,
      {
        $tenantId: tenantId,
        $workflowInstanceId: workflowInstanceId,
      }
    );
  }

  createOrGetInstance(tenantId, { resourceType, resourceId, initiatedByMembershipId }) {
    const existing = this.getInstanceByResource(tenantId, resourceType, resourceId);
    if (existing) {
      return existing;
    }

    const id = randomUUID();
    const timestamp = now();
    this.db.run(
      `
      INSERT INTO workflow_instances (
        id, tenant_id, resource_type, resource_id, initiated_by_membership_id,
        status, created_at, completed_at
      ) VALUES (
        $id, $tenantId, $resourceType, $resourceId, $initiatedByMembershipId,
        'active', $createdAt, NULL
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $resourceType: resourceType,
        $resourceId: resourceId,
        $initiatedByMembershipId: initiatedByMembershipId,
        $createdAt: timestamp,
      }
    );

    return this.getInstanceByResource(tenantId, resourceType, resourceId);
  }

  createTask(tenantId, { workflowInstanceId, requiredPermission, scopeOrgUnitId = null }) {
    const existing = this.getTaskByInstance(tenantId, workflowInstanceId);
    if (existing) {
      return { task: existing, created: false };
    }

    const id = randomUUID();
    const timestamp = now();
    this.db.run(
      `
      INSERT INTO workflow_tasks (
        id, tenant_id, workflow_instance_id, required_permission,
        scope_org_unit_id, status, acted_by_membership_id, acted_at, created_at
      ) VALUES (
        $id, $tenantId, $workflowInstanceId, $requiredPermission,
        $scopeOrgUnitId, 'pending', NULL, NULL, $createdAt
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $workflowInstanceId: workflowInstanceId,
        $requiredPermission: requiredPermission,
        $scopeOrgUnitId: scopeOrgUnitId,
        $createdAt: timestamp,
      }
    );

    return { task: this.getTaskByInstance(tenantId, workflowInstanceId), created: true };
  }

  listByTenantScoped(tenantId, constraints, { page = 1, pageSize = 20 } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const offset = (Math.max(1, Number(page)) - 1) * limit;

    if (!constraints || constraints.mode === 'tenant') {
      const items = this.db.all(
        `
        SELECT wt.*
        FROM workflow_tasks wt
        WHERE wt.tenant_id = $tenantId
        ORDER BY wt.created_at DESC
        LIMIT $limit OFFSET $offset;
      `,
        { $tenantId: tenantId, $limit: limit, $offset: offset }
      );
      const totalRow = this.db.getOne(
        'SELECT COUNT(*) AS total FROM workflow_tasks WHERE tenant_id = $tenantId;',
        { $tenantId: tenantId }
      );
      return {
        items,
        page: Math.max(1, Number(page)),
        pageSize: limit,
        total: Number(totalRow?.total || 0),
      };
    }

    if (constraints.mode === 'none') {
      return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
    }

    const params = { $tenantId: tenantId, $limit: limit, $offset: offset };
    let where = 'wt.tenant_id = $tenantId';

    if (constraints.mode === 'own') {
      where += ' AND wt.acted_by_membership_id = $membershipId';
      params.$membershipId = constraints.membershipId;
    } else if (constraints.mode === 'org_units' || constraints.mode === 'mixed') {
      const orgUnitIds = constraints.orgUnitIds || [];
      if (orgUnitIds.length === 0 && constraints.mode !== 'mixed') {
        return { items: [], page: Math.max(1, Number(page)), pageSize: limit, total: 0 };
      }
      const placeholders = orgUnitIds.map((_, index) => `$orgUnit${index}`);
      orgUnitIds.forEach((id, index) => {
        params[`$orgUnit${index}`] = id;
      });
      where += ` AND wt.scope_org_unit_id IN (${placeholders.join(', ')})`;
      if (constraints.mode === 'mixed') {
        where = `(${where} OR wt.acted_by_membership_id = $membershipId)`;
        params.$membershipId = constraints.membershipId;
      }
    }

    const items = this.db.all(
      `
      SELECT wt.*
      FROM workflow_tasks wt
      WHERE ${where}
      ORDER BY wt.created_at DESC
      LIMIT $limit OFFSET $offset;
    `,
      params
    );

    const totalRow = this.db.getOne(
      `SELECT COUNT(*) AS total FROM workflow_tasks wt WHERE ${where};`,
      params
    );
    return {
      items,
      page: Math.max(1, Number(page)),
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  claimTask(tenantId, taskId, actorMembershipId, status) {
    const task = this.db.getOne(
      'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
      { $tenantId: tenantId, $taskId: taskId }
    );
    if (!task) {
      throw new Error('Task not found');
    }
    if (task.status !== 'pending') {
      throw new Error('Invalid workflow task state');
    }

    const updatedAt = now();
    this.db.run(
      `
      UPDATE workflow_tasks
      SET status = $status,
          acted_by_membership_id = $actorMembershipId,
          acted_at = $actedAt
      WHERE tenant_id = $tenantId AND id = $taskId AND status = 'pending';
    `,
      {
        $tenantId: tenantId,
        $taskId: taskId,
        $status: status,
        $actorMembershipId: actorMembershipId,
        $actedAt: updatedAt,
      }
    );

    return this.db.getOne(
      'SELECT * FROM workflow_tasks WHERE tenant_id = $tenantId AND id = $taskId;',
      {
        $tenantId: tenantId,
        $taskId: taskId,
      }
    );
  }

  completeInstance(tenantId, workflowInstanceId, status) {
    const updatedAt = now();
    this.db.run(
      `
      UPDATE workflow_instances
      SET status = $status,
          completed_at = $completedAt
      WHERE tenant_id = $tenantId AND id = $workflowInstanceId AND status = 'active';
    `,
      {
        $tenantId: tenantId,
        $workflowInstanceId: workflowInstanceId,
        $status: status,
        $completedAt: updatedAt,
      }
    );
    return this.db.getOne(
      'SELECT * FROM workflow_instances WHERE tenant_id = $tenantId AND id = $workflowInstanceId;',
      {
        $tenantId: tenantId,
        $workflowInstanceId: workflowInstanceId,
      }
    );
  }
}

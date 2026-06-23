import { randomUUID } from 'crypto';

const now = () => new Date().toISOString();

const REPORT_DEFINITIONS = [
  {
    id: 'f84c95a7-6ea9-4d9d-a9c6-95f709ea8001',
    key: 'tenant_member_summary',
    name: 'Tenant Member Summary',
    description: 'Counts active/suspended memberships visible to the caller.',
    requiredPermission: 'reporting:run',
    sensitivity: 'normal',
  },
  {
    id: 'f84c95a7-6ea9-4d9d-a9c6-95f709ea8002',
    key: 'expense_summary',
    name: 'Expense Summary',
    description: 'Counts and totals expenses by status for authorized scope.',
    requiredPermission: 'reporting:run',
    sensitivity: 'normal',
  },
  {
    id: 'f84c95a7-6ea9-4d9d-a9c6-95f709ea8003',
    key: 'invoice_summary',
    name: 'Invoice Summary',
    description: 'Counts and totals invoices by status for authorized scope.',
    requiredPermission: 'reporting:run',
    sensitivity: 'normal',
  },
  {
    id: 'f84c95a7-6ea9-4d9d-a9c6-95f709ea8004',
    key: 'payroll_run_summary',
    name: 'Payroll Run Summary',
    description: 'Aggregated payroll totals with explicit sensitive-report permission.',
    requiredPermission: 'reporting:run_sensitive',
    sensitivity: 'sensitive',
  },
];

export class ReportingRepository {
  constructor(db) {
    this.db = db;
  }

  seedDefinitions() {
    const timestamp = now();
    for (const definition of REPORT_DEFINITIONS) {
      this.db.run(
        `
        INSERT OR IGNORE INTO report_definitions (
          id, key, name, description, required_permission, sensitivity, created_at, updated_at
        ) VALUES (
          $id, $key, $name, $description, $requiredPermission, $sensitivity, $createdAt, $updatedAt
        );
      `,
        {
          $id: definition.id,
          $key: definition.key,
          $name: definition.name,
          $description: definition.description,
          $requiredPermission: definition.requiredPermission,
          $sensitivity: definition.sensitivity,
          $createdAt: timestamp,
          $updatedAt: timestamp,
        }
      );
    }
  }

  listDefinitions() {
    return this.db.all('SELECT * FROM report_definitions ORDER BY key ASC;');
  }

  getDefinitionByKey(key) {
    return this.db.getOne('SELECT * FROM report_definitions WHERE key = $key;', { $key: key });
  }

  getRunById(tenantId, reportRunId) {
    return this.db.getOne(
      'SELECT * FROM report_runs WHERE tenant_id = $tenantId AND id = $reportRunId;',
      {
        $tenantId: tenantId,
        $reportRunId: reportRunId,
      }
    );
  }

  listRunsByTenant(tenantId, { page = 1, pageSize = 20 } = {}) {
    const limit = Math.max(1, Math.min(100, Number(pageSize)));
    const currentPage = Math.max(1, Number(page));
    const offset = (currentPage - 1) * limit;

    const items = this.db.all(
      `
      SELECT rr.*, rd.key AS report_key, rd.name AS report_name, rd.sensitivity AS report_sensitivity
      FROM report_runs rr
      JOIN report_definitions rd ON rd.id = rr.report_definition_id
      WHERE rr.tenant_id = $tenantId
      ORDER BY rr.created_at DESC
      LIMIT $limit OFFSET $offset;
    `,
      {
        $tenantId: tenantId,
        $limit: limit,
        $offset: offset,
      }
    );

    const totalRow = this.db.getOne(
      'SELECT COUNT(*) AS total FROM report_runs WHERE tenant_id = $tenantId;',
      {
        $tenantId: tenantId,
      }
    );

    return {
      items,
      page: currentPage,
      pageSize: limit,
      total: Number(totalRow?.total || 0),
    };
  }

  createRun({ tenantId, definitionId, requestedByMembershipId, parameters, scopeSnapshot }) {
    const id = randomUUID();
    const timestamp = now();

    this.db.run(
      `
      INSERT INTO report_runs (
        id, tenant_id, report_definition_id, requested_by_membership_id,
        parameters_json, scope_snapshot_json, status, result_json,
        error_code, error_message, started_at, finished_at, created_at, updated_at
      ) VALUES (
        $id, $tenantId, $definitionId, $requestedByMembershipId,
        $parametersJson, $scopeSnapshotJson, 'pending', NULL,
        NULL, NULL, $startedAt, NULL, $createdAt, $updatedAt
      );
    `,
      {
        $id: id,
        $tenantId: tenantId,
        $definitionId: definitionId,
        $requestedByMembershipId: requestedByMembershipId,
        $parametersJson: JSON.stringify(parameters || {}),
        $scopeSnapshotJson: JSON.stringify(scopeSnapshot || {}),
        $startedAt: timestamp,
        $createdAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getRunById(tenantId, id);
  }

  completeRun({ tenantId, runId, result }) {
    const timestamp = now();
    this.db.run(
      `
      UPDATE report_runs
      SET status = 'completed',
          result_json = $resultJson,
          error_code = NULL,
          error_message = NULL,
          finished_at = $finishedAt,
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $runId;
    `,
      {
        $tenantId: tenantId,
        $runId: runId,
        $resultJson: JSON.stringify(result || {}),
        $finishedAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getRunById(tenantId, runId);
  }

  failRun({ tenantId, runId, errorCode, errorMessage }) {
    const timestamp = now();
    this.db.run(
      `
      UPDATE report_runs
      SET status = 'failed',
          result_json = NULL,
          error_code = $errorCode,
          error_message = $errorMessage,
          finished_at = $finishedAt,
          updated_at = $updatedAt
      WHERE tenant_id = $tenantId AND id = $runId;
    `,
      {
        $tenantId: tenantId,
        $runId: runId,
        $errorCode: errorCode,
        $errorMessage: errorMessage,
        $finishedAt: timestamp,
        $updatedAt: timestamp,
      }
    );

    return this.getRunById(tenantId, runId);
  }
}

import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors.js';

const parseIsoDate = (value) => {
  if (!value) {
    return null;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError('Date filters must be ISO date strings (YYYY-MM-DD)');
  }
  return value;
};

const sumMinor = (items, field) =>
  items.reduce((total, item) => total + Number(item?.[field] || 0), 0);

const groupByStatus = (items, statusField, amountField) => {
  const output = {};
  for (const item of items) {
    const status = item?.[statusField] || 'unknown';
    if (!output[status]) {
      output[status] = { count: 0, totalMinor: 0 };
    }
    output[status].count += 1;
    output[status].totalMinor += Number(item?.[amountField] || 0);
  }
  return output;
};

export class ReportingService {
  constructor({ repo, accessControlApi, userManagementApi, expenseApi, invoiceApi, payrollApi }) {
    this.repo = repo;
    this.accessControlApi = accessControlApi;
    this.userManagementApi = userManagementApi;
    this.expenseApi = expenseApi;
    this.invoiceApi = invoiceApi;
    this.payrollApi = payrollApi;
  }

  ensureTenantMembership(tenantId, membershipId) {
    const membership = this.userManagementApi.memberships.getById(tenantId, membershipId);
    if (!membership || membership.status !== 'active') {
      throw new NotFoundError('Resource not found');
    }
    return membership;
  }

  buildScopeSnapshot(constraints) {
    return {
      mode: constraints.mode,
      orgUnitIds: constraints.orgUnitIds || [],
      membershipId: constraints.membershipId || null,
    };
  }

  getConstraints({ tenantId, auth, permissionKey }) {
    const constraints = this.accessControlApi.getCollectionConstraints({
      auth,
      permissionKey,
      tenantId,
    });
    if (constraints.mode === 'none') {
      throw new NotFoundError('Resource not found');
    }
    return constraints;
  }

  summarizeMembers({ tenantId, constraints }) {
    const result = this.userManagementApi.memberships.listByTenantScoped(tenantId, constraints, {
      page: 1,
      pageSize: 100,
    });

    const byStatus = result.items.reduce((acc, membership) => {
      const status = membership.status || 'unknown';
      acc[status] = Number(acc[status] || 0) + 1;
      return acc;
    }, {});

    return {
      kind: 'tenant_member_summary',
      totalVisibleMemberships: result.total,
      byStatus,
    };
  }

  summarizeExpenses({ tenantId, constraints, dateFrom, dateTo }) {
    const result = this.expenseApi.listByTenantScoped(tenantId, constraints, {
      page: 1,
      pageSize: 100,
    });

    const filtered = result.items.filter((expense) => {
      if (dateFrom && expense.created_at.slice(0, 10) < dateFrom) {
        return false;
      }
      if (dateTo && expense.created_at.slice(0, 10) > dateTo) {
        return false;
      }
      return true;
    });

    return {
      kind: 'expense_summary',
      totalVisibleExpenses: filtered.length,
      totalAmountMinor: sumMinor(filtered, 'amount_minor'),
      byStatus: groupByStatus(filtered, 'status', 'amount_minor'),
      currencyHint: filtered[0]?.currency || null,
    };
  }

  summarizeInvoices({ tenantId, constraints, dateFrom, dateTo }) {
    const result = this.invoiceApi.listByTenantScoped(tenantId, constraints, {
      page: 1,
      pageSize: 100,
    });

    const filtered = result.items.filter((invoice) => {
      if (dateFrom && invoice.created_at.slice(0, 10) < dateFrom) {
        return false;
      }
      if (dateTo && invoice.created_at.slice(0, 10) > dateTo) {
        return false;
      }
      return true;
    });

    return {
      kind: 'invoice_summary',
      totalVisibleInvoices: filtered.length,
      totalAmountMinor: sumMinor(filtered, 'amount_minor'),
      byStatus: groupByStatus(filtered, 'status', 'amount_minor'),
      currencyHint: filtered[0]?.currency || null,
    };
  }

  summarizePayroll({ tenantId, constraints, dateFrom, dateTo }) {
    if (constraints.mode !== 'tenant') {
      throw new NotFoundError('Resource not found');
    }

    const runs = this.payrollApi.listRunsByTenant(tenantId, {
      page: 1,
      pageSize: 100,
    });

    const filteredRuns = runs.items.filter((run) => {
      if (dateFrom && run.period_start < dateFrom) {
        return false;
      }
      if (dateTo && run.period_end > dateTo) {
        return false;
      }
      return true;
    });

    let entryCount = 0;
    let grossMinor = 0;
    let deductionsMinor = 0;
    let netMinor = 0;

    for (const run of filteredRuns) {
      const entries = this.payrollApi.listEntriesByRun(tenantId, run.id, {
        page: 1,
        pageSize: 200,
      });
      entryCount += entries.total;
      grossMinor += sumMinor(entries.items, 'gross_minor');
      deductionsMinor += sumMinor(entries.items, 'deductions_minor');
      netMinor += sumMinor(entries.items, 'net_minor');
    }

    return {
      kind: 'payroll_run_summary',
      totalVisibleRuns: filteredRuns.length,
      totalVisibleEntries: entryCount,
      totals: {
        grossMinor,
        deductionsMinor,
        netMinor,
      },
      finalizedRuns: filteredRuns.filter((run) => run.status === 'finalized').length,
      draftRuns: filteredRuns.filter((run) => run.status === 'draft').length,
    };
  }

  executeReport({ tenantId, auth, reportKey, parameters = {} }) {
    const definition = this.repo.getDefinitionByKey(reportKey);
    if (!definition) {
      throw new NotFoundError('Resource not found');
    }

    const dateFrom = parseIsoDate(parameters.dateFrom || null);
    const dateTo = parseIsoDate(parameters.dateTo || null);
    if (dateFrom && dateTo && dateTo < dateFrom) {
      throw new ValidationError('dateTo must be on or after dateFrom');
    }

    this.ensureTenantMembership(tenantId, auth.membershipId);

    const constraints = this.getConstraints({
      tenantId,
      auth,
      permissionKey: definition.required_permission,
    });

    const run = this.repo.createRun({
      tenantId,
      definitionId: definition.id,
      requestedByMembershipId: auth.membershipId,
      parameters: { dateFrom, dateTo },
      scopeSnapshot: this.buildScopeSnapshot(constraints),
    });

    try {
      let result;
      if (definition.key === 'tenant_member_summary') {
        result = this.summarizeMembers({ tenantId, constraints });
      } else if (definition.key === 'expense_summary') {
        result = this.summarizeExpenses({ tenantId, constraints, dateFrom, dateTo });
      } else if (definition.key === 'invoice_summary') {
        result = this.summarizeInvoices({ tenantId, constraints, dateFrom, dateTo });
      } else if (definition.key === 'payroll_run_summary') {
        result = this.summarizePayroll({ tenantId, constraints, dateFrom, dateTo });
      } else {
        throw new ValidationError('Unsupported report definition');
      }

      const completed = this.repo.completeRun({
        tenantId,
        runId: run.id,
        result,
      });

      return this.toRunResponse(completed, definition);
    } catch (error) {
      this.repo.failRun({
        tenantId,
        runId: run.id,
        errorCode: error.reason || 'REPORT_FAILED',
        errorMessage: error.message,
      });

      if (error instanceof NotFoundError || error instanceof ValidationError) {
        throw error;
      }
      if (error instanceof ConflictError) {
        throw error;
      }
      throw new ValidationError(error.message || 'Report execution failed', 'REPORT_FAILED');
    }
  }

  listDefinitions() {
    return this.repo.listDefinitions().map((definition) => ({
      ...definition,
      requiresSensitivePermission: definition.required_permission === 'reporting:run_sensitive',
    }));
  }

  listRuns(tenantId, pagination) {
    const result = this.repo.listRunsByTenant(tenantId, pagination);
    return {
      ...result,
      items: result.items.map((item) => this.toRunListItem(item)),
    };
  }

  getRun(tenantId, runId) {
    const run = this.repo.getRunById(tenantId, runId);
    if (!run) {
      throw new NotFoundError('Resource not found');
    }

    const definition = this.repo
      .listDefinitions()
      .find((item) => item.id === run.report_definition_id);
    return this.toRunResponse(run, definition || null);
  }

  toRunListItem(run) {
    return {
      id: run.id,
      tenantId: run.tenant_id,
      reportDefinitionId: run.report_definition_id,
      reportKey: run.report_key || null,
      reportName: run.report_name || null,
      reportSensitivity: run.report_sensitivity || null,
      requestedByMembershipId: run.requested_by_membership_id,
      status: run.status,
      createdAt: run.created_at,
      finishedAt: run.finished_at,
      errorCode: run.error_code,
    };
  }

  toRunResponse(run, definition) {
    return {
      id: run.id,
      tenantId: run.tenant_id,
      reportDefinitionId: run.report_definition_id,
      reportKey: definition?.key || null,
      reportName: definition?.name || null,
      reportSensitivity: definition?.sensitivity || null,
      requestedByMembershipId: run.requested_by_membership_id,
      parameters: JSON.parse(run.parameters_json || '{}'),
      scopeSnapshot: JSON.parse(run.scope_snapshot_json || '{}'),
      status: run.status,
      result: run.result_json ? JSON.parse(run.result_json) : null,
      error: run.error_code
        ? {
            code: run.error_code,
            message: run.error_message,
          }
        : null,
      createdAt: run.created_at,
      startedAt: run.started_at,
      finishedAt: run.finished_at,
      updatedAt: run.updated_at,
    };
  }
}

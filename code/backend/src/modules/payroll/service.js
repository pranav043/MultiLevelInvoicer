import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors.js';

export class PayrollService {
  constructor({ repo }) {
    this.repo = repo;
  }

  normalizeRunInput(input) {
    return {
      createdByMembershipId: input.createdByMembershipId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      currency: input.currency,
    };
  }

  createRun(tenantId, input) {
    try {
      return this.repo.createRun(tenantId, this.normalizeRunInput(input));
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('period') || error.message.includes('currency')) {
        throw new ValidationError(error.message);
      }
      if (error.message.includes('Duplicate payroll run')) {
        throw new ConflictError(error.message, 'DUPLICATE_PAYROLL_RUN');
      }
      throw error;
    }
  }

  addEntry(tenantId, payrollRunId, input) {
    try {
      return this.repo.addEntry(tenantId, payrollRunId, input);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('immutable')) {
        throw new ConflictError(error.message, 'PAYROLL_FINALIZED');
      }
      if (error.message.includes('Duplicate payroll entry')) {
        throw new ConflictError(error.message, 'DUPLICATE_PAYROLL_ENTRY');
      }
      if (error.message.includes('gross minus deductions')) {
        throw new ValidationError(error.message);
      }
      if (error.message.includes('nonnegative') || error.message.includes('active')) {
        throw new ValidationError(error.message);
      }
      throw error;
    }
  }

  updateEntry(tenantId, entryId, patch) {
    try {
      return this.repo.updateEntry(tenantId, entryId, patch);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('immutable')) {
        throw new ConflictError(error.message, 'PAYROLL_FINALIZED');
      }
      if (
        error.message.includes('gross minus deductions') ||
        error.message.includes('nonnegative')
      ) {
        throw new ValidationError(error.message);
      }
      throw error;
    }
  }

  finalizeRun(tenantId, payrollRunId, finalizedByMembershipId) {
    try {
      return this.repo.finalizeRun(tenantId, payrollRunId, finalizedByMembershipId);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('immutable') || error.message.includes('Stale')) {
        throw new ConflictError(error.message, 'PAYROLL_FINALIZED');
      }
      if (error.message.includes('active')) {
        throw new ValidationError(error.message);
      }
      throw error;
    }
  }

  listRuns(tenantId, query) {
    return this.repo.listRunsByTenant(tenantId, query);
  }

  getRun(tenantId, runId) {
    const run = this.repo.getRunById(tenantId, runId);
    if (!run) {
      throw new NotFoundError('Resource not found');
    }
    return run;
  }

  listEntries(tenantId, runId, query) {
    return this.repo.listEntriesByRun(tenantId, runId, query);
  }
}

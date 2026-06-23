import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors.js';

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

const toMinorUnits = (value) => {
  if (!Number.isInteger(value) || value <= 0) {
    throw new ValidationError('amountMinor must be a positive integer');
  }
  return value;
};

export class ExpenseService {
  constructor({ repo, accessControl, membershipRepo }) {
    this.repo = repo;
    this.accessControl = accessControl;
    this.membershipRepo = membershipRepo;
  }

  validateCreateInput(input) {
    if (!CURRENCY_PATTERN.test(input.currency || '')) {
      throw new ValidationError('currency must be a 3-letter uppercase ISO code');
    }

    const description = (input.description || '').trim();
    if (description.length < 2 || description.length > 500) {
      throw new ValidationError('description must be between 2 and 500 characters');
    }

    return {
      ownerMembershipId: input.ownerMembershipId,
      orgUnitId: input.orgUnitId || null,
      amountMinor: toMinorUnits(input.amountMinor),
      currency: input.currency,
      description,
    };
  }

  resolveCreateResourceFacts(tenantId, auth, input) {
    const ownerMembershipId = input.ownerMembershipId || auth.membershipId;
    const owner = this.membershipRepo.getById(tenantId, ownerMembershipId);
    if (!owner || owner.status !== 'active') {
      throw new NotFoundError('Resource not found');
    }

    return {
      ownerMembershipId,
      resourceOrgUnitId: owner.org_unit_id,
      orgUnitId: input.orgUnitId || owner.org_unit_id,
    };
  }

  create(tenantId, auth, input) {
    const validated = this.validateCreateInput(input);
    return this.repo.create(tenantId, {
      ownerMembershipId: validated.ownerMembershipId,
      orgUnitId: validated.orgUnitId,
      amountMinor: validated.amountMinor,
      currency: validated.currency,
      description: validated.description,
    });
  }

  submit(tenantId, expenseId) {
    try {
      return this.repo.transitionToSubmitted(tenantId, expenseId);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('state')) {
        throw new ConflictError(error.message, 'INVALID_EXPENSE_STATE');
      }
      throw error;
    }
  }

  decide(tenantId, expenseId, status, decidedByMembershipId) {
    try {
      return this.repo.transitionToDecision(tenantId, expenseId, status, decidedByMembershipId);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('state')) {
        throw new ConflictError(error.message, 'INVALID_EXPENSE_STATE');
      }
      if (error.message.includes('Deciding membership')) {
        throw new ValidationError(error.message);
      }
      throw error;
    }
  }
}

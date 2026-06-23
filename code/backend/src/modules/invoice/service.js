import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export class InvoiceService {
  constructor({ repo, accessControl, membershipRepo }) {
    this.repo = repo;
    this.accessControl = accessControl;
    this.membershipRepo = membershipRepo;
  }

  validateCreateInput(input) {
    const vendorName = (input.vendorName || '').trim();
    if (vendorName.length < 2 || vendorName.length > 120) {
      throw new ValidationError('vendorName must be between 2 and 120 characters');
    }

    if (!CURRENCY_PATTERN.test(input.currency || '')) {
      throw new ValidationError('currency must be a 3-letter uppercase ISO code');
    }

    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new ValidationError('amountMinor must be a positive integer');
    }

    return {
      createdByMembershipId: input.createdByMembershipId,
      orgUnitId: input.orgUnitId || null,
      vendorName,
      amountMinor: input.amountMinor,
      currency: input.currency,
    };
  }

  resolveCreateResourceFacts(tenantId, auth, input) {
    const createdByMembershipId = input.createdByMembershipId || auth.membershipId;
    const creator = this.membershipRepo.getById(tenantId, createdByMembershipId);
    if (!creator || creator.status !== 'active') {
      throw new NotFoundError('Resource not found');
    }

    return {
      createdByMembershipId,
      resourceOrgUnitId: creator.org_unit_id,
      orgUnitId: input.orgUnitId || creator.org_unit_id,
    };
  }

  create(tenantId, auth, input) {
    const validated = this.validateCreateInput(input);
    return this.repo.create(tenantId, {
      createdByMembershipId: validated.createdByMembershipId,
      orgUnitId: validated.orgUnitId,
      vendorName: validated.vendorName,
      amountMinor: validated.amountMinor,
      currency: validated.currency,
    });
  }

  submit(tenantId, invoiceId) {
    try {
      return this.repo.transitionToSubmitted(tenantId, invoiceId);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('state')) {
        throw new ConflictError(error.message, 'INVALID_INVOICE_STATE');
      }
      throw error;
    }
  }

  decide(tenantId, invoiceId, status, decidedByMembershipId) {
    try {
      return this.repo.transitionToDecision(tenantId, invoiceId, status, decidedByMembershipId);
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundError('Resource not found');
      }
      if (error.message.includes('state')) {
        throw new ConflictError(error.message, 'INVALID_INVOICE_STATE');
      }
      if (error.message.includes('Deciding membership')) {
        throw new ValidationError(error.message);
      }
      throw error;
    }
  }

  async authorizeApproval({
    auth,
    tenantId,
    resourceOrgUnitId,
    permissionKey,
    correlationId,
    serviceContext,
  }) {
    const decision = await this.accessControl.decide({
      auth,
      permissionKey,
      tenantId,
      resourceOrgUnitId,
      correlationId,
      serviceContext,
    });

    if (!decision.allowed) {
      throw new AuthorizationError('Access denied', decision.reasonCode);
    }

    return decision;
  }
}

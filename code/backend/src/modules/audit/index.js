import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateQuery } from '../../shared/validation.js';
import { AuthorizationError } from '../../shared/errors.js';
import { AuditRepository } from './repository.js';
import { AuditService } from './service.js';

const searchSchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  action: z.string().min(1).optional(),
  outcome: z.enum(['success', 'failure', 'allow', 'deny']).optional(),
  actorType: z.string().min(1).optional(),
  targetType: z.string().min(1).optional(),
});

class AuditModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new AuditRepository(deps.db);
    this.service = new AuditService({ repo: this.repo });
    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.platformKey = deps.config.platform.bootstrapOperatorKey;
  }

  registerRoutes(router) {
    router.get(
      '/tenants/:tenantId/audit-events',
      this.authService.requireTenantContext(),
      this.accessControl.requirePermission('audit:read'),
      validateQuery(searchSchema),
      (req, res) => {
        const result = this.service.searchTenantEvents(req.params.tenantId, req.validatedQuery);
        res.status(200).json(result);
      }
    );

    router.get(
      '/platform/audit-events',
      (req, _res, next) => {
        const key = req.get('x-platform-operator-key');
        if (!key || key !== this.platformKey) {
          return next(
            new AuthorizationError('Platform operator key required', 'PLATFORM_FORBIDDEN')
          );
        }
        next();
      },
      validateQuery(searchSchema),
      (req, res) => {
        const result = this.service.searchPlatformEvents(req.validatedQuery);
        res.status(200).json(result);
      }
    );
  }

  getPublicAPI() {
    return {
      append: (event) => this.service.append(event),
      recordDecision: (input) => this.service.recordDecision(input),
      recordMutation: (input) => this.service.recordMutation(input),
      recordAuth: (input) => this.service.recordAuth(input),
      searchTenantEvents: (tenantId, query) => this.service.searchTenantEvents(tenantId, query),
      searchPlatformEvents: (query) => this.service.searchPlatformEvents(query),
    };
  }
}

export default AuditModule;

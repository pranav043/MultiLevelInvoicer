import { ModuleContract } from '../../shared/modules.js';
import { NotificationRepository } from './repository.js';
import { NotificationService } from './service.js';
import { AuthorizationError, NotFoundError } from '../../shared/errors.js';

class NotificationModule extends ModuleContract {
  constructor(deps) {
    super(deps);
    this.repo = new NotificationRepository(deps.db);
    this.service = new NotificationService({ repo: this.repo });
    this.authService = deps.authService;
    this.accessControl = deps.accessControl;
    this.outboxApi = deps.outboxApi || null;
  }

  setOutboxApi(outboxApi) {
    this.outboxApi = outboxApi;
    this.registerConsumers();
  }

  registerConsumers() {
    if (!this.outboxApi) {
      return;
    }

    this.outboxApi.registerConsumer('workflow', 'workflow.task.created', async (event) => {
      this.service.consumeWorkflowTaskCreated(event);
    });
  }

  registerRoutes(router) {
    const requireTenantContext = this.authService.requireTenantContext();

    router.get(
      '/tenants/:tenantId/notifications',
      requireTenantContext,
      (req, _res, next) => {
        const constraints = this.accessControl.getCollectionConstraints({
          auth: req.auth,
          permissionKey: 'notification:read',
          tenantId: req.params.tenantId,
        });
        if (!constraints || constraints.mode === 'none') {
          return next(new AuthorizationError('Access denied', 'PERMISSION_OR_SCOPE_MISS'));
        }
        req.notificationConstraints = constraints;
        next();
      },
      (req, res) => {
        const result = this.service.listForRecipient(req.params.tenantId, req.auth.membershipId, {
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        });
        res.status(200).json(result);
      }
    );

    router.patch(
      '/tenants/:tenantId/notifications/:notificationId/read',
      requireTenantContext,
      this.accessControl.requirePermission('notification:read', {
        resolveResourceOwnerMembershipId: async (req) => {
          const notification = this.repo.getById(req.params.tenantId, req.params.notificationId);
          if (!notification) {
            throw new NotFoundError('Resource not found');
          }
          return notification.recipient_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const notification = this.service.read(req.params.tenantId, req.params.notificationId);
          res.status(200).json({ notification });
        } catch (error) {
          next(error);
        }
      }
    );

    router.get(
      '/tenants/:tenantId/notifications/:notificationId',
      requireTenantContext,
      this.accessControl.requirePermission('notification:read', {
        resolveResourceOwnerMembershipId: async (req) => {
          const notification = this.repo.getById(req.params.tenantId, req.params.notificationId);
          if (!notification) {
            throw new NotFoundError('Resource not found');
          }
          return notification.recipient_membership_id;
        },
      }),
      (req, res, next) => {
        try {
          const notification = this.service.read(req.params.tenantId, req.params.notificationId);
          res.status(200).json({ notification });
        } catch (error) {
          next(error);
        }
      }
    );
  }

  getPublicAPI() {
    return {
      consumeWorkflowTaskCreated: (event) => this.service.consumeWorkflowTaskCreated(event),
      listForRecipient: (tenantId, recipientMembershipId, pagination) =>
        this.service.listForRecipient(tenantId, recipientMembershipId, pagination),
      read: (tenantId, notificationId) => this.service.read(tenantId, notificationId),
      repo: this.repo,
    };
  }
}

export default NotificationModule;

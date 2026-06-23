import { z } from 'zod';
import { ModuleContract } from '../../shared/modules.js';
import { validateRequest } from '../../shared/validation.js';
import { AuthorizationError, NotFoundError } from '../../shared/errors.js';
import { UserRepository } from './repositories/user-repository.js';
import { SessionRepository } from './repositories/session-repository.js';
import { MemoryRateLimiter } from './rate-limiter.js';
import { AuthenticationService } from './service.js';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const activeTenantSchema = z.object({
  tenantId: z.string().min(1),
});

class AuthenticationModule extends ModuleContract {
  constructor(deps) {
    super(deps);

    this.users = new UserRepository(deps.db);
    this.sessions = new SessionRepository(deps.db);
    this.rateLimiter = new MemoryRateLimiter({ maxAttempts: 5, windowMs: 60_000 });
    this.auth = new AuthenticationService({
      config: deps.config,
      users: this.users,
      sessions: this.sessions,
      rateLimiter: this.rateLimiter,
    });
    this.auditApi = deps.auditApi || null;
    this.userManagement = deps.userManagementApi || null;
  }

  setUserManagementApi(userManagementApi) {
    this.userManagement = userManagementApi;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
    this.auth.setAuditApi(auditApi);
  }

  requireTenantContext() {
    return (req, _res, next) => {
      try {
        const authState = this.auth.authenticateRequest(req);
        req.auth = {
          userId: authState.user.id,
          sessionId: authState.session.id,
          activeTenantId: authState.session.active_tenant_id || null,
          activeMembershipId: authState.session.active_membership_id || null,
          csrfToken: authState.session.csrf_token || null,
        };

        const tenantIdFromPath = req.params.tenantId;
        const activeTenantId = req.auth.activeTenantId;
        const activeMembershipId = req.auth.activeMembershipId;

        if (!activeTenantId || !activeMembershipId) {
          throw new AuthorizationError('Active tenant must be selected', 'ACTIVE_TENANT_REQUIRED');
        }

        if (tenantIdFromPath && tenantIdFromPath !== activeTenantId) {
          throw new NotFoundError('Resource not found');
        }

        const tenant = this.userManagement.getTenantById(activeTenantId);
        if (!tenant || tenant.status !== 'active') {
          throw new AuthorizationError('Active tenant unavailable', 'TENANT_INACTIVE');
        }

        const membership = this.userManagement.getMembershipForUserTenant(
          req.auth.userId,
          activeTenantId
        );
        if (!membership || membership.id !== activeMembershipId || membership.status !== 'active') {
          throw new AuthorizationError('Active membership unavailable', 'MEMBERSHIP_INACTIVE');
        }

        req.auth.tenantId = activeTenantId;
        req.auth.membershipId = activeMembershipId;
        req.auth.membership = membership;

        next();
      } catch (error) {
        next(error);
      }
    };
  }

  requireCsrfForMutation() {
    const csrfMiddleware = this.auth.requireCsrfForMutation();
    return (req, res, next) => csrfMiddleware(req, res, next);
  }

  registerRoutes(router) {
    router.post('/auth/login', validateRequest(loginSchema), async (req, res, next) => {
      try {
        const { email, password } = req.validatedBody;
        const login = await this.auth.login({ req, email, password });

        res.set('Set-Cookie', this.auth.serializeSessionCookie(login.cookieValue, login.expiresAt));
        return res.status(200).json({
          user: {
            id: login.user.id,
            email: login.user.email,
            displayName: login.user.display_name,
          },
          csrfToken: login.csrfToken,
        });
      } catch (error) {
        next(error);
      }
    });

    router.post(
      '/auth/active-tenant',
      this.auth.requireAuth(),
      validateRequest(activeTenantSchema),
      async (req, res, next) => {
        try {
          const tenant = this.userManagement.getTenantById(req.validatedBody.tenantId);
          if (!tenant || tenant.status !== 'active') {
            throw new AuthorizationError('Cannot activate tenant', 'TENANT_NOT_ACTIVE');
          }

          const membership = this.userManagement.getMembershipForUserTenant(
            req.auth.userId,
            req.validatedBody.tenantId
          );

          if (!membership || membership.status !== 'active') {
            throw new AuthorizationError('Cannot activate tenant', 'MEMBERSHIP_NOT_ACTIVE');
          }

          const csrfToken = this.auth.newCsrfToken();
          this.sessions.setActiveContext(req.auth.sessionId, {
            tenantId: tenant.id,
            membershipId: membership.id,
            csrfToken,
          });

          this.auditApi?.recordAuth({
            outcome: 'success',
            reasonCode: 'ACTIVE_TENANT_SELECTED',
            correlationId: req.get('x-correlation-id') || null,
            actorType: 'user',
            actorId: req.auth.userId,
            tenantId: tenant.id,
            delegatedActorId: membership.id,
            action: 'auth.active_tenant.select',
            metadata: { tenantId: tenant.id, membershipId: membership.id },
          });

          res.status(200).json({
            activeTenant: {
              tenantId: tenant.id,
              membershipId: membership.id,
            },
            csrfToken,
          });
        } catch (error) {
          next(error);
        }
      }
    );

    router.post('/auth/logout', (req, res) => {
      this.auth.revokeFromRequest(req, 'logout');
      res.set('Set-Cookie', this.auth.serializeSessionClearCookie());
      res.status(200).json({ ok: true });
    });

    router.get('/auth/me', this.auth.requireAuth(), (req, res) => {
      const user = this.users.getById(req.auth.userId);
      // listByUser now returns tenant_name and user_display_name via JOIN
      const memberships = this.userManagement.listMembershipsForUser(req.auth.userId);

      res.status(200).json({
        user: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          status: user.status,
        },
        memberships,
        activeTenant: req.auth.activeTenantId
          ? {
              tenantId: req.auth.activeTenantId,
              membershipId: req.auth.activeMembershipId,
            }
          : null,
        // Return the session's current CSRF token so the frontend can restore it after a refresh
        csrfToken: req.auth.csrfToken || null,
      });
    });

    // Temporary protected endpoint used to verify auth middleware behavior in tests.
    router.get('/auth/protected', this.auth.requireAuth(), (req, res) => {
      res.status(200).json({
        ok: true,
        userId: req.auth.userId,
        sessionId: req.auth.sessionId,
      });
    });
  }

  getPublicAPI() {
    return {
      hashPassword: (password) => this.auth.hashPassword(password),
      verifyPassword: (password, hash) => this.auth.verifyPassword(password, hash),
      requireTenantContext: () => this.requireTenantContext(),
      requireCsrfForMutation: () => this.requireCsrfForMutation(),
      users: this.users,
      sessions: this.sessions,
    };
  }
}

export default AuthenticationModule;

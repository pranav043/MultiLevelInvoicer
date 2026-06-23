import bcrypt from 'bcryptjs';
import { randomBytes, createHash, timingSafeEqual } from 'crypto';
import { parse as parseCookie, serialize as serializeCookie } from 'cookie';
import { AuthenticationError, AppError, AuthorizationError } from '../../shared/errors.js';

const SESSION_COOKIE_NAME = 'sid';

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

const makeSessionToken = () => randomBytes(32).toString('hex');
const makeCsrfToken = () => randomBytes(24).toString('hex');

const getCookieOptions = (config) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: config.env === 'production',
  path: '/',
});

const genericAuthError = () => new AuthenticationError('Invalid credentials');

export class AuthenticationService {
  constructor({ config, users, sessions, rateLimiter }) {
    this.config = config;
    this.users = users;
    this.sessions = sessions;
    this.rateLimiter = rateLimiter;
    this.auditApi = null;
  }

  setAuditApi(auditApi) {
    this.auditApi = auditApi;
  }

  normalizeEmail(email) {
    return String(email || '')
      .trim()
      .toLowerCase();
  }

  async hashPassword(password) {
    return bcrypt.hash(password, this.config.bcrypt.rounds);
  }

  async verifyPassword(password, passwordHash) {
    return bcrypt.compare(password, passwordHash);
  }

  getRateLimitKey(req, normalizedEmail) {
    return `${req.ip}:${normalizedEmail}`;
  }

  async login({ req, email, password }) {
    const normalizedEmail = this.normalizeEmail(email);
    const rateLimit = this.rateLimiter.consume(this.getRateLimitKey(req, normalizedEmail));
    if (!rateLimit.allowed) {
      this.auditApi?.recordAuth({
        outcome: 'failure',
        reasonCode: 'RATE_LIMITED',
        correlationId: req.get('x-correlation-id') || null,
        actorType: 'user',
        actorId: normalizedEmail || 'unknown',
        action: 'auth.login',
        metadata: { normalizedEmail },
      });
      throw new AppError('Too many login attempts', 429, 'RATE_LIMITED');
    }

    const user = this.users.getByNormalizedEmail(normalizedEmail);
    if (!user || user.status !== 'active') {
      this.auditApi?.recordAuth({
        outcome: 'failure',
        reasonCode: 'AUTH_FAILED',
        correlationId: req.get('x-correlation-id') || null,
        actorType: 'user',
        actorId: user?.id || normalizedEmail || 'unknown',
        action: 'auth.login',
        metadata: { normalizedEmail },
      });
      throw genericAuthError();
    }

    const matches = await this.verifyPassword(password, user.password_hash);
    if (!matches) {
      this.auditApi?.recordAuth({
        outcome: 'failure',
        reasonCode: 'AUTH_FAILED',
        correlationId: req.get('x-correlation-id') || null,
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login',
        metadata: { normalizedEmail },
      });
      throw genericAuthError();
    }

    const token = makeSessionToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const csrfToken = makeCsrfToken();
    const session = this.sessions.db.transaction(() => {
      const createdSession = this.sessions.create({
        userId: user.id,
        expiresAt,
        credentialHash: tokenHash,
      });

      this.sessions.setActiveContext(createdSession.id, {
        tenantId: null,
        membershipId: null,
        csrfToken,
      });

      this.auditApi?.recordAuth({
        outcome: 'success',
        reasonCode: 'AUTH_OK',
        correlationId: req.get('x-correlation-id') || null,
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login',
        metadata: { normalizedEmail },
      });

      return this.sessions.getById(createdSession.id);
    });

    this.rateLimiter.reset(this.getRateLimitKey(req, normalizedEmail));

    return {
      user,
      session: this.sessions.getById(session.id),
      cookieValue: `${session.id}.${token}`,
      expiresAt,
      csrfToken,
    };
  }

  serializeSessionCookie(value, expiresAt) {
    return serializeCookie(SESSION_COOKIE_NAME, value, {
      ...getCookieOptions(this.config),
      expires: new Date(expiresAt),
    });
  }

  serializeSessionClearCookie() {
    return serializeCookie(SESSION_COOKIE_NAME, '', {
      ...getCookieOptions(this.config),
      expires: new Date(0),
      maxAge: 0,
    });
  }

  parseSessionCookie(req) {
    const raw = req.headers.cookie;
    if (!raw) {
      return null;
    }
    const parsed = parseCookie(raw);
    return parsed[SESSION_COOKIE_NAME] || null;
  }

  readSessionParts(req) {
    const cookieValue = this.parseSessionCookie(req);
    if (!cookieValue) {
      return null;
    }

    const parts = cookieValue.split('.');
    if (parts.length !== 2) {
      return null;
    }

    return {
      sessionId: parts[0],
      token: parts[1],
    };
  }

  tokenMatches(sessionToken, tokenHash) {
    const provided = Buffer.from(hashToken(sessionToken), 'hex');
    const expected = Buffer.from(tokenHash || '', 'hex');
    if (provided.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(provided, expected);
  }

  authenticateRequest(req) {
    const parts = this.readSessionParts(req);
    if (!parts) {
      throw new AuthenticationError('Authentication required');
    }

    const session = this.sessions.getById(parts.sessionId);
    if (!session || session.revoked_at) {
      throw new AuthenticationError('Authentication required');
    }

    if (new Date(session.expires_at).getTime() <= Date.now()) {
      throw new AuthenticationError('Authentication required');
    }

    if (!this.tokenMatches(parts.token, session.credential_hash)) {
      throw new AuthenticationError('Authentication required');
    }

    const user = this.users.getById(session.user_id);
    if (!user || user.status !== 'active') {
      throw new AuthenticationError('Authentication required');
    }

    this.sessions.updateLastSeen(session.id);

    return {
      user,
      session,
    };
  }

  requireAuth() {
    return (req, _res, next) => {
      try {
        const authState = this.authenticateRequest(req);

        req.auth = {
          userId: authState.user.id,
          sessionId: authState.session.id,
          activeTenantId: authState.session.active_tenant_id || null,
          activeMembershipId: authState.session.active_membership_id || null,
          csrfToken: authState.session.csrf_token || null,
        };

        next();
      } catch (error) {
        next(error);
      }
    };
  }

  requireCsrfForMutation() {
    const methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
    const exemptPaths = new Set(['/api/auth/login', '/api/auth/logout']);

    return (req, _res, next) => {
      try {
        if (!methods.has(req.method) || exemptPaths.has(req.path)) {
          return next();
        }

        if (!req.auth?.sessionId) {
          return next();
        }

        const token = req.get('x-csrf-token');
        if (!token || token !== req.auth.csrfToken) {
          throw new AuthorizationError('CSRF token required or invalid', 'CSRF_INVALID');
        }

        next();
      } catch (error) {
        next(error);
      }
    };
  }

  newCsrfToken() {
    return makeCsrfToken();
  }

  revokeFromRequest(req, reason = 'logout') {
    const parts = this.readSessionParts(req);
    if (!parts) {
      return;
    }
    this.sessions.revoke(parts.sessionId, reason);
    this.auditApi?.recordAuth({
      outcome: 'success',
      reasonCode: reason === 'logout' ? 'LOGOUT' : 'SESSION_REVOKED',
      correlationId: req.get('x-correlation-id') || null,
      actorType: 'user',
      actorId: req.auth?.userId || 'unknown',
      tenantId: req.auth?.tenantId || null,
      action: 'auth.logout',
      metadata: { reason },
    });
  }
}

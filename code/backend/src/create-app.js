import express from 'express';
import { createLogger } from './shared/logger.js';
import { correlationIdMiddleware, getCorrelationId } from './shared/correlation-id.js';
import { AppError } from './shared/errors.js';
import { ModuleRegistry } from './shared/modules.js';
import { createBootstrappedDatabase, defaultMigrationsDir } from './shared/database/bootstrap.js';
import HealthModule from './modules/health/index.js';
import AuthenticationModule from './modules/authentication/index.js';
import UserManagementModule from './modules/user-management/index.js';
import AccessControlModule from './modules/access-control/index.js';
import AuditModule from './modules/audit/index.js';
import ServiceTrustModule from './modules/service-trust/index.js';
import OutboxModule from './modules/outbox/index.js';
import ExpenseModule from './modules/expense/index.js';
import InvoiceModule from './modules/invoice/index.js';
import PayrollModule from './modules/payroll/index.js';
import ReportingModule from './modules/reporting/index.js';
import WorkflowModule from './modules/workflow/index.js';
import NotificationModule from './modules/notification/index.js';

export const createApp = async ({ config, db: providedDb } = {}) => {
  const db =
    providedDb ||
    (await createBootstrappedDatabase({
      dbPath: config.database.path,
      migrationsDir: defaultMigrationsDir(),
    }));

  const app = express();
  const logger = createLogger('app', config.logging.level);

  app.use(correlationIdMiddleware);

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('X-XSS-Protection', '1; mode=block');
    next();
  });

  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin === config.cors.origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Correlation-ID, x-csrf-token');
      res.set('Access-Control-Allow-Credentials', 'true');
    }

    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }

    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ limit: '1mb', extended: true }));

  app.use((req, _res, next) => {
    req.logger = createLogger(`${req.method} ${req.path}`, config.logging.level);
    next();
  });

  const registry = new ModuleRegistry();

  const moduleDeps = {
    logger,
    db,
    config,
  };

  const healthModule = new HealthModule(moduleDeps);
  const authenticationModule = new AuthenticationModule(moduleDeps);
  const accessControlModule = new AccessControlModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
  });
  const userManagementModule = new UserManagementModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
  });
  const auditModule = new AuditModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
  });
  const serviceTrustModule = new ServiceTrustModule({
    ...moduleDeps,
  });
  const outboxModule = new OutboxModule(moduleDeps);
  const expenseModule = new ExpenseModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
    serviceTrust: serviceTrustModule.getPublicAPI(),
  });
  const invoiceModule = new InvoiceModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
    serviceTrust: serviceTrustModule.getPublicAPI(),
  });
  const workflowModule = new WorkflowModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
    serviceTrust: serviceTrustModule.getPublicAPI(),
    expenseApi: expenseModule.getPublicAPI(),
    invoiceApi: invoiceModule.getPublicAPI(),
  });
  const payrollModule = new PayrollModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
    serviceTrust: serviceTrustModule.getPublicAPI(),
  });
  const reportingModule = new ReportingModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
    serviceTrust: serviceTrustModule.getPublicAPI(),
    userManagementApi: userManagementModule.getPublicAPI(),
    expenseApi: expenseModule.getPublicAPI(),
    invoiceApi: invoiceModule.getPublicAPI(),
    payrollApi: payrollModule.getPublicAPI(),
  });
  const notificationModule = new NotificationModule({
    ...moduleDeps,
    authService: authenticationModule.getPublicAPI(),
    accessControl: accessControlModule.getPublicAPI(),
  });

  authenticationModule.setAuditApi(auditModule.getPublicAPI());
  accessControlModule.setAuditApi(auditModule.getPublicAPI());
  accessControlModule.setOutboxApi(outboxModule.getPublicAPI());
  userManagementModule.setAuditApi(auditModule.getPublicAPI());
  userManagementModule.setOutboxApi(outboxModule.getPublicAPI());
  serviceTrustModule.setAccessControlApi(accessControlModule.getPublicAPI());
  serviceTrustModule.setAuditApi(auditModule.getPublicAPI());
  authenticationModule.setUserManagementApi(userManagementModule.getPublicAPI());
  expenseModule.setAuditApi(auditModule.getPublicAPI());
  expenseModule.setOutboxApi(outboxModule.getPublicAPI());
  invoiceModule.setAuditApi(auditModule.getPublicAPI());
  invoiceModule.setOutboxApi(outboxModule.getPublicAPI());
  payrollModule.setAuditApi(auditModule.getPublicAPI());
  reportingModule.setAuditApi(auditModule.getPublicAPI());
  workflowModule.setAuditApi(auditModule.getPublicAPI());
  workflowModule.setOutboxApi(outboxModule.getPublicAPI());
  notificationModule.setOutboxApi(outboxModule.getPublicAPI());
  workflowModule.setExpenseApi(expenseModule.getPublicAPI());
  workflowModule.setInvoiceApi(invoiceModule.getPublicAPI());

  registry.register('health', healthModule);
  registry.register('authentication', authenticationModule);
  registry.register('access-control', accessControlModule);
  registry.register('audit', auditModule);
  registry.register('service-trust', serviceTrustModule);
  registry.register('outbox', outboxModule);
  registry.register('user-management', userManagementModule);
  registry.register('expense', expenseModule);
  registry.register('invoice', invoiceModule);
  registry.register('payroll', payrollModule);
  registry.register('reporting', reportingModule);
  registry.register('workflow', workflowModule);
  registry.register('notification', notificationModule);

  const apiRouter = express.Router();
  registry.getAll().forEach((module) => {
    module.registerRoutes(apiRouter);
  });

  app.use('/api', apiRouter);

  app.use((req, res) => {
    res.status(404).json({
      error: 'Not Found',
      status: 404,
      correlationId: getCorrelationId(req),
    });
  });

  app.use((err, req, res, _next) => {
    const correlationId = getCorrelationId(req);

    // Malformed JSON body — return 400 rather than propagating as 500
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({
        error: 'Invalid JSON in request body',
        status: 400,
        reason: 'MALFORMED_JSON',
        correlationId,
      });
    }

    if (err instanceof AppError) {
      req.logger.warn(`${err.name}: ${err.message}`, {
        status: err.status,
        reason: err.reason,
        correlationId,
      });
      return res.status(err.status).json({
        ...err.toResponse(),
        correlationId,
      });
    }

    req.logger.error('Unhandled error', {
      error: err.message,
      stack: process.env.NODE_ENV !== 'production' ? err.stack : undefined,
      correlationId,
    });

    res.status(500).json({
      error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message,
      status: 500,
      correlationId,
    });
  });

  return {
    app,
    db,
    modules: {
      authentication: authenticationModule.getPublicAPI(),
      accessControl: accessControlModule.getPublicAPI(),
      audit: auditModule.getPublicAPI(),
      serviceTrust: serviceTrustModule.getPublicAPI(),
      outbox: outboxModule.getPublicAPI(),
      userManagement: userManagementModule.getPublicAPI(),
      expense: expenseModule.getPublicAPI(),
      invoice: invoiceModule.getPublicAPI(),
      payroll: payrollModule.getPublicAPI(),
      reporting: reportingModule.getPublicAPI(),
      workflow: workflowModule.getPublicAPI(),
      notification: notificationModule.getPublicAPI(),
    },
    close: () => {
      if (!providedDb) {
        db.close();
      }
    },
  };
};

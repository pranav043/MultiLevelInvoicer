/**
 * Configuration management with validation
 * Centralizes environment config and provides safe defaults
 */

const getConfig = () => {
  const env = process.env.NODE_ENV || 'development';

  const config = {
    env,
    server: {
      port: parseInt(process.env.PORT || '5001', 10),
      host: process.env.HOST || 'localhost',
    },
    database: {
      path: process.env.DATABASE_URL || 'data/app.db',
    },
    session: {
      secret: process.env.SESSION_SECRET,
      ttlMs: parseInt(process.env.SESSION_TTL_MS || `${24 * 60 * 60 * 1000}`, 10),
    },
    bcrypt: {
      rounds: parseInt(process.env.BCRYPT_ROUNDS || '12', 10),
    },
    cors: {
      origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    },
    logging: {
      level: process.env.LOG_LEVEL || 'debug',
    },
    platform: {
      bootstrapOperatorKey: process.env.PLATFORM_BOOTSTRAP_KEY || 'platform-dev-key',
    },
  };

  // Validate production requirements
  if (env === 'production') {
    if (!config.session.secret) {
      throw new Error('SESSION_SECRET is required in production');
    }
    if (config.session.secret === 'dev-secret-change-in-production') {
      throw new Error('SESSION_SECRET must be changed from default in production');
    }
  }

  return config;
};

export default getConfig();

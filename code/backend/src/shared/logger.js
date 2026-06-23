/**
 * Structured logging with redaction
 * Provides consistent JSON logging and sensitive data masking
 */

const LOG_LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

class Logger {
  constructor(module, levelConfig = 'info') {
    this.module = module;
    this.level = LOG_LEVELS[levelConfig] ?? LOG_LEVELS.info;
  }

  log(level, message, data = {}) {
    const levelNum = LOG_LEVELS[level] ?? LOG_LEVELS.info;
    if (levelNum > this.level) return;

    const logEntry = {
      timestamp: new Date().toISOString(),
      level,
      module: this.module,
      message,
      ...this.redact(data),
    };

    // In production, output JSON; in dev, pretty print
    const output =
      process.env.NODE_ENV === 'production'
        ? JSON.stringify(logEntry)
        : JSON.stringify(logEntry, null, 2);

    console.log(output);
  }

  redact(obj) {
    if (!obj || typeof obj !== 'object') return obj;

    const sensitive = [
      'password',
      'hash',
      'secret',
      'token',
      'authorization',
      'cookie',
      'credential',
    ];

    const redactedObj = Array.isArray(obj) ? [...obj] : { ...obj };

    const walk = (o) => {
      for (const key in o) {
        if (typeof key === 'string' && sensitive.some((s) => key.toLowerCase().includes(s))) {
          o[key] = '[REDACTED]';
        } else if (o[key] && typeof o[key] === 'object') {
          walk(o[key]);
        }
      }
    };

    walk(redactedObj);
    return redactedObj;
  }

  error(message, data) {
    this.log('error', message, data);
  }

  warn(message, data) {
    this.log('warn', message, data);
  }

  info(message, data) {
    this.log('info', message, data);
  }

  debug(message, data) {
    this.log('debug', message, data);
  }
}

export const createLogger = (module, level) => new Logger(module, level);
export default Logger;

import { describe, expect, it } from 'vitest';
import Logger from '../src/shared/logger.js';

describe('Logger redaction', () => {
  it('redacts secret-bearing keys recursively', () => {
    const logger = new Logger('test', 'debug');
    const payload = {
      password: 'plain',
      passwordHash: 'abc123',
      sessionToken: 'token-value',
      cookie: 'sid=abc',
      nested: {
        credential_hash: 'hash-value',
      },
    };

    const redacted = logger.redact(payload);

    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.passwordHash).toBe('[REDACTED]');
    expect(redacted.sessionToken).toBe('[REDACTED]');
    expect(redacted.cookie).toBe('[REDACTED]');
    expect(redacted.nested.credential_hash).toBe('[REDACTED]');
  });
});

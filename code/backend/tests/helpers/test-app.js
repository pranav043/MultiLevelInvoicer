import fs from 'fs';
import os from 'os';
import path from 'path';
import { createApp } from '../../src/create-app.js';

const tempDirs = [];

export const cleanupTempDirs = () => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

export const createIsolatedTestApp = async (overrides = {}) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'payoneer-auth-test-'));
  tempDirs.push(tempDir);

  const config = {
    env: 'test',
    server: {
      port: 0,
      host: '127.0.0.1',
    },
    database: {
      path: path.join(tempDir, 'app.db'),
    },
    session: {
      secret: 'test-secret',
    },
    bcrypt: {
      rounds: 8,
    },
    cors: {
      origin: 'http://localhost:5173',
    },
    logging: {
      level: 'error',
    },
    platform: {
      bootstrapOperatorKey: 'platform-dev-key',
    },
    ...overrides,
  };

  return createApp({ config });
};

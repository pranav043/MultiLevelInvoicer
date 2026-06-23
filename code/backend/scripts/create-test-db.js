import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase } from '../src/shared/database/engine.js';
import { runMigrations } from '../src/shared/database/migrator.js';

const run = async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'payoneer-test-db-'));
  const dbPath = path.join(baseDir, 'test.db');

  const db = await openDatabase({ dbPath });
  try {
    runMigrations({
      db,
      migrationsDir: path.resolve(process.cwd(), 'migrations'),
    });
    db.save();
    console.log(dbPath);
  } finally {
    db.close();
  }
};

run().catch((error) => {
  console.error('Failed to create test database:', error.message);
  process.exit(1);
});

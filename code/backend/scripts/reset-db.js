import fs from 'fs';
import path from 'path';
import config from '../src/shared/config.js';
import { openDatabase } from '../src/shared/database/engine.js';
import { runMigrations } from '../src/shared/database/migrator.js';

const resetAllowed = () => process.env.NODE_ENV !== 'production';

const requireOptIn = () => {
  if (!process.argv.includes('--yes')) {
    throw new Error('Destructive reset requires --yes');
  }
};

const removeIfExists = (targetPath) => {
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
};

const run = async () => {
  if (!resetAllowed()) {
    throw new Error('Database reset is disabled in production');
  }

  requireOptIn();

  const dbPath = path.resolve(config.database.path);
  removeIfExists(dbPath);
  removeIfExists(`${dbPath}-wal`);
  removeIfExists(`${dbPath}-shm`);

  const db = await openDatabase({ dbPath });
  try {
    const result = runMigrations({
      db,
      migrationsDir: path.resolve(process.cwd(), 'migrations'),
    });
    db.save();
    console.log(
      `Database reset complete. Applied ${result.appliedCount} migration(s). Latest version: ${result.latestVersion}`
    );
  } finally {
    db.close();
  }
};

run().catch((error) => {
  console.error('Reset failed:', error.message);
  process.exit(1);
});

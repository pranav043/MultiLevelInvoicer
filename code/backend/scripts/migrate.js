import path from 'path';
import config from '../src/shared/config.js';
import { openDatabase } from '../src/shared/database/engine.js';
import { runMigrations } from '../src/shared/database/migrator.js';

const run = async () => {
  const db = await openDatabase({ dbPath: config.database.path });

  try {
    const result = runMigrations({
      db,
      migrationsDir: path.resolve(process.cwd(), 'migrations'),
    });

    db.save();
    console.log(
      `Migrations complete. Applied ${result.appliedCount} migration(s). Latest version: ${result.latestVersion}`
    );
  } finally {
    db.close();
  }
};

run().catch((error) => {
  console.error('Migration failed:', error.message);
  process.exit(1);
});

import fs from 'fs';
import path from 'path';

const MIGRATION_PATTERN = /^(\d+)_([a-z0-9_\-]+)\.sql$/i;

const ensureMigrationTable = (db) => {
  db.run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
};

const parseMigrationFile = (fileName) => {
  const match = fileName.match(MIGRATION_PATTERN);
  if (!match) {
    return null;
  }

  return {
    version: Number.parseInt(match[1], 10),
    name: match[2],
    fileName,
  };
};

const readMigrationFiles = (migrationsDir) => {
  const files = fs.existsSync(migrationsDir) ? fs.readdirSync(migrationsDir) : [];

  return files
    .map(parseMigrationFile)
    .filter(Boolean)
    .sort((a, b) => a.version - b.version)
    .map((meta) => ({
      ...meta,
      sql: fs.readFileSync(path.join(migrationsDir, meta.fileName), 'utf8'),
    }));
};

export const runMigrations = ({ db, migrationsDir }) => {
  ensureMigrationTable(db);

  const appliedRows = db.all('SELECT version FROM schema_migrations;');
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  const migrations = readMigrationFiles(migrationsDir);
  const pending = migrations.filter((migration) => !appliedVersions.has(migration.version));

  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.sql);
      db.run(
        `
          INSERT INTO schema_migrations (version, name, applied_at)
          VALUES ($version, $name, $appliedAt);
        `,
        {
          $version: migration.version,
          $name: migration.name,
          $appliedAt: new Date().toISOString(),
        }
      );
    });
  }

  return {
    appliedCount: pending.length,
    appliedVersions: pending.map((migration) => migration.version),
    latestVersion: migrations.length > 0 ? migrations[migrations.length - 1].version : 0,
  };
};

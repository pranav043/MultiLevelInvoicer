import path from 'path';
import { openDatabase } from './engine.js';
import { runMigrations } from './migrator.js';

export const createBootstrappedDatabase = async ({ dbPath, migrationsDir }) => {
  const db = await openDatabase({ dbPath });
  runMigrations({ db, migrationsDir });
  db.save();
  return db;
};

export const defaultMigrationsDir = () => path.resolve(process.cwd(), 'migrations');

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/shared/database/engine.js';
import { runMigrations } from '../src/shared/database/migrator.js';

const createdDirs = [];

const createTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'payoneer-db-test-'));
  createdDirs.push(dir);
  return dir;
};

const getDefaultMigrationsDir = () => path.resolve(process.cwd(), 'migrations');

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Database Lifecycle (P1-T01)', () => {
  it('migrates an empty database to current version', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'empty.db');

    const db = await openDatabase({ dbPath });
    try {
      const result = runMigrations({ db, migrationsDir: getDefaultMigrationsDir() });
      db.save();

      const row = db.getOne('SELECT COUNT(*) AS count FROM schema_migrations;');
      expect(result.latestVersion).toBeGreaterThan(0);
      expect(Number(row.count)).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });

  it('is idempotent when migrations run repeatedly', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'repeat.db');

    const db = await openDatabase({ dbPath });
    try {
      const first = runMigrations({ db, migrationsDir: getDefaultMigrationsDir() });
      const second = runMigrations({ db, migrationsDir: getDefaultMigrationsDir() });

      expect(first.appliedCount).toBeGreaterThan(0);
      expect(second.appliedCount).toBe(0);
    } finally {
      db.close();
    }
  });

  it('applies migrations in version order', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'order.db');
    const migrationsDir = path.join(dir, 'migrations');
    fs.mkdirSync(migrationsDir, { recursive: true });

    fs.writeFileSync(
      path.join(migrationsDir, '002_second.sql'),
      `
      INSERT INTO order_probe (step) VALUES ('second');
    `
    );
    fs.writeFileSync(
      path.join(migrationsDir, '001_first.sql'),
      `
      CREATE TABLE order_probe (step TEXT NOT NULL);
      INSERT INTO order_probe (step) VALUES ('first');
    `
    );

    const db = await openDatabase({ dbPath });
    try {
      runMigrations({ db, migrationsDir });
      const rows = db.all('SELECT step FROM order_probe ORDER BY rowid;');
      expect(rows.map((row) => row.step)).toEqual(['first', 'second']);
    } finally {
      db.close();
    }
  });

  it('enforces foreign key constraints', async () => {
    const db = await openDatabase({ inMemory: true });
    try {
      db.run('CREATE TABLE parent (id INTEGER PRIMARY KEY);');
      db.run(
        'CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id));'
      );

      expect(() => {
        db.run('INSERT INTO child (id, parent_id) VALUES (1, 999);');
      }).toThrow();
    } finally {
      db.close();
    }
  });

  it('rolls back failed migrations transactionally', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'rollback.db');
    const migrationsDir = path.join(dir, 'migrations');
    fs.mkdirSync(migrationsDir, { recursive: true });

    fs.writeFileSync(
      path.join(migrationsDir, '001_ok.sql'),
      'CREATE TABLE committed_table (id INTEGER);'
    );
    fs.writeFileSync(
      path.join(migrationsDir, '002_fail.sql'),
      `
      CREATE TABLE should_rollback (id INTEGER);
      INSERT INTO missing_table (id) VALUES (1);
    `
    );

    const db = await openDatabase({ dbPath });
    try {
      expect(() => runMigrations({ db, migrationsDir })).toThrow();

      const migrationRows = db.all('SELECT version FROM schema_migrations ORDER BY version;');
      expect(migrationRows.map((row) => row.version)).toEqual([1]);

      const rollbackTable = db.getOne(
        `
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name = 'should_rollback';
      `
      );
      expect(rollbackTable).toBeNull();
    } finally {
      db.close();
    }
  });

  it('creates isolated test databases that do not reuse developer DB path', async () => {
    const dirA = createTempDir();
    const dirB = createTempDir();
    const dbPathA = path.join(dirA, 'test-a.db');
    const dbPathB = path.join(dirB, 'test-b.db');

    const dbA = await openDatabase({ dbPath: dbPathA });
    const dbB = await openDatabase({ dbPath: dbPathB });
    try {
      runMigrations({ db: dbA, migrationsDir: getDefaultMigrationsDir() });
      runMigrations({ db: dbB, migrationsDir: getDefaultMigrationsDir() });
      dbA.save();
      dbB.save();

      expect(dbPathA).not.toBe(path.resolve('data/app.db'));
      expect(dbPathB).not.toBe(path.resolve('data/app.db'));
      expect(fs.existsSync(dbPathA)).toBe(true);
      expect(fs.existsSync(dbPathB)).toBe(true);
    } finally {
      dbA.close();
      dbB.close();
    }
  });
});

import fs from 'fs';
import path from 'path';
import initSqlJs from 'sql.js';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

let sqlPromise;

const getSql = async () => {
  if (!sqlPromise) {
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    sqlPromise = initSqlJs({
      locateFile: () => wasmPath,
    });
  }
  return sqlPromise;
};

const ensureDirectory = (targetPath) => {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
};

const applyPragmas = (db) => {
  db.run('PRAGMA foreign_keys = ON;');
  db.run('PRAGMA journal_mode = WAL;');
  db.run('PRAGMA synchronous = NORMAL;');
  db.run('PRAGMA busy_timeout = 5000;');
};

const createConnection = ({ db, dbPath, inMemory }) => {
  const connection = {
    dbPath,
    inMemory,
    run(sql, params = {}) {
      db.run(sql, params);
    },
    exec(sql) {
      return db.exec(sql);
    },
    getOne(sql, params = {}) {
      const statement = db.prepare(sql);
      try {
        statement.bind(params);
        if (!statement.step()) {
          return null;
        }
        return statement.getAsObject();
      } finally {
        statement.free();
      }
    },
    all(sql, params = {}) {
      const statement = db.prepare(sql);
      const rows = [];
      try {
        statement.bind(params);
        while (statement.step()) {
          rows.push(statement.getAsObject());
        }
      } finally {
        statement.free();
      }
      return rows;
    },
    transaction(work) {
      this.run('BEGIN IMMEDIATE;');
      try {
        const result = work(this);
        this.run('COMMIT;');
        return result;
      } catch (error) {
        try {
          this.run('ROLLBACK;');
        } catch {
          // Ignore rollback failures from broken transaction states.
        }
        throw error;
      }
    },
    save() {
      if (inMemory) {
        return;
      }
      ensureDirectory(dbPath);
      const data = db.export();
      fs.writeFileSync(dbPath, Buffer.from(data));
    },
    close() {
      this.save();
      db.close();
    },
  };

  return connection;
};

export const openDatabase = async ({ dbPath, inMemory = false } = {}) => {
  const SQL = await getSql();

  let db;
  if (inMemory) {
    db = new SQL.Database();
  } else {
    const resolvedPath = path.resolve(dbPath);
    if (fs.existsSync(resolvedPath)) {
      const fileBuffer = fs.readFileSync(resolvedPath);
      db = new SQL.Database(fileBuffer);
    } else {
      ensureDirectory(resolvedPath);
      db = new SQL.Database();
    }
    dbPath = resolvedPath;
  }

  applyPragmas(db);
  return createConnection({ db, dbPath, inMemory });
};

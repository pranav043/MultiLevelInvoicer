CREATE TABLE IF NOT EXISTS app_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO app_metadata (key, value, updated_at)
VALUES ('schema', 'foundation', CURRENT_TIMESTAMP);

// Database schema (Turso / libSQL, i.e. SQLite). Plain .mjs so the app, the seed script and
// the tests share one copy. Every statement is idempotent; applySchema runs on first use and also
// upgrades databases created by earlier versions.
//
// Several datasets can live side by side ("sample", "binus"); the app serves the one named by
// BEEPATH_DATASET. Certificates and matches are fixed data, replaced on every seed. Reviews come
// from students, belong to a certificate (never to a stage), and are never touched by a re-seed,
// so changing the skill trees cannot detach them as long as certificate ids stay the same.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS datasets (
     name        TEXT PRIMARY KEY,
     meta        TEXT NOT NULL,          -- data/<name>/meta.json as JSON
     seeded_at   TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS certificates (
     dataset         TEXT NOT NULL,
     id              TEXT NOT NULL,
     title           TEXT NOT NULL,
     code            TEXT,
     issuer          TEXT,
     institution     TEXT,
     category        TEXT,
     description     TEXT,
     outcomes        TEXT,
     credit_earning  TEXT,
     credit_options  TEXT,                  -- JSON list from the archive's detail page
     provider_type   TEXT NOT NULL DEFAULT 'third_party',
     url             TEXT,
     price_amount    REAL,
     price_currency  TEXT,
     hours           REAL,
     duration_text   TEXT,
     level           TEXT,
     sample          INTEGER NOT NULL DEFAULT 0,
     career_relevant INTEGER,               -- 1/0 from the LLM pass, NULL = not tagged
     PRIMARY KEY (dataset, id)
   )`,
  `CREATE TABLE IF NOT EXISTS mappings (
     dataset        TEXT NOT NULL,
     certificate_id TEXT NOT NULL,
     skill_id       TEXT NOT NULL,
     relevance      REAL NOT NULL CHECK (relevance >= 0 AND relevance <= 1),
     method         TEXT NOT NULL,
     reason         TEXT,                   -- one-line "why", from the AI pass or the team
     PRIMARY KEY (dataset, certificate_id, skill_id)
   )`,
  `CREATE INDEX IF NOT EXISTS mappings_by_skill ON mappings (dataset, skill_id)`,
  `CREATE TABLE IF NOT EXISTS reviews (
     dataset        TEXT NOT NULL,
     id             TEXT NOT NULL,          -- public id shown to moderators; never the browser id
     certificate_id TEXT NOT NULL,
     client_id      TEXT NOT NULL,          -- random id from the reviewer's browser, or "seed:<n>"; private
     stars          INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
     comment        TEXT,                   -- plain text, up to 500 characters
     created_at     TEXT NOT NULL,
     updated_at     TEXT NOT NULL,
     PRIMARY KEY (dataset, id),
     UNIQUE (dataset, certificate_id, client_id)
   )`,
  `CREATE INDEX IF NOT EXISTS reviews_by_certificate ON reviews (dataset, certificate_id, updated_at)`,
  // Recent review writes, for a simple posting limit (keys are a browser id or a hashed address).
  `CREATE TABLE IF NOT EXISTS write_log (
     key  TEXT NOT NULL,
     at   INTEGER NOT NULL                  -- epoch milliseconds
   )`,
  `CREATE INDEX IF NOT EXISTS write_log_by_key ON write_log (key, at)`,
];

// Columns added after the first release, for databases created before them.
const ADDED_COLUMNS = [
  ['certificates', 'credit_options', 'TEXT'],
  ['mappings', 'reason', 'TEXT'],
];

/** @param {import('@libsql/client').Client} client */
export async function applySchema(client) {
  await client.batch(SCHEMA, 'write');
  for (const [table, column, type] of ADDED_COLUMNS) {
    const cols = await client.execute(`PRAGMA table_info(${table})`);
    if (!cols.rows.some((r) => r.name === column)) await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  await migrateOldRatings(client);
}

/**
 * Version 1 stored one rating per certificate AND stage, with a relevance vote. Reviews are now
 * per certificate. Carry old stars over once (averaged per browser), without comments.
 */
async function migrateOldRatings(client) {
  const old = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ratings'");
  if (!old.rows.length) return;
  await client.batch([
    `INSERT OR IGNORE INTO reviews (dataset, id, certificate_id, client_id, stars, comment, created_at, updated_at)
       SELECT dataset, lower(hex(randomblob(6))), certificate_id, client_id,
              CAST(ROUND(AVG(stars)) AS INTEGER), NULL, MIN(created_at), MAX(updated_at)
       FROM ratings WHERE client_id NOT LIKE 'seed:%'
       GROUP BY dataset, certificate_id, client_id`,
    'DROP TABLE ratings',
  ], 'write');
}

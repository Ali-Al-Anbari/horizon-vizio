// Playback checkpoint rows in a Durable Object's SQLite storage. They are a 7-day copy of progress the
// player also keeps itself, so a full table drops the row written longest ago: refusing new rows let
// anyone who filled it block saving for a week.
export const CHECKPOINT_ROWS = 4096;
// Writes are unauthenticated, so one network gets only a share of the table: past it, its own oldest row goes.
export const NETWORK_ROWS = 512;
const WEEK = 7 * 86400000;

const hasTable = (sql, name = "playback_checkpoints") =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray().length > 0;
function expire(sql, now) {
  if (hasTable(sql, "checkpoint_sources"))
    sql.exec("DELETE FROM checkpoint_sources WHERE key IN (SELECT key FROM playback_checkpoints WHERE expires <= ?)", now);
  sql.exec("DELETE FROM playback_checkpoints WHERE expires <= ?", now);
}
function drop(sql, key) {
  sql.exec("DELETE FROM playback_checkpoints WHERE key = ?", key);
  sql.exec("DELETE FROM checkpoint_sources WHERE key = ?", key);
}
const count = sql => sql.exec("SELECT COUNT(*) AS count FROM playback_checkpoints").one().count;
const oldest = sql => sql.exec("SELECT MIN(expires) AS expires FROM playback_checkpoints").one().expires;

// Returns when the oldest row expires, for the object's alarm.
export function writeCheckpoints(storage, key, items, now, merge, limit = CHECKPOINT_ROWS, source, share = NETWORK_ROWS) {
  const sql = storage.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS playback_checkpoints (key TEXT PRIMARY KEY, expires INTEGER, items TEXT)");
  sql.exec("CREATE INDEX IF NOT EXISTS playback_checkpoints_expires ON playback_checkpoints(expires)");
  // A second table rather than a column, so a rolled-back Worker can still insert rows.
  sql.exec("CREATE TABLE IF NOT EXISTS checkpoint_sources (key TEXT PRIMARY KEY, source TEXT)");
  sql.exec("CREATE INDEX IF NOT EXISTS checkpoint_sources_source ON checkpoint_sources(source)");
  storage.transactionSync(() => {
    expire(sql, now);
    const row = sql.exec("SELECT items FROM playback_checkpoints WHERE key = ?", key).toArray()[0];
    if (!row) {
      const own = source ? sql.exec("SELECT p.key AS key FROM checkpoint_sources s JOIN playback_checkpoints p"
        + " ON p.key = s.key WHERE s.source = ? ORDER BY p.expires", source).toArray() : [];
      if (own.length >= share) drop(sql, own[0].key);
      else if (count(sql) >= limit)
        drop(sql, sql.exec("SELECT key FROM playback_checkpoints ORDER BY expires LIMIT 1").one().key);
      if (source) sql.exec("INSERT OR REPLACE INTO checkpoint_sources VALUES (?, ?)", key, source);
    }
    const encoded = JSON.stringify(merge(row ? JSON.parse(row.items) : [], items));
    if (!row || row.items !== encoded)
      sql.exec("INSERT OR REPLACE INTO playback_checkpoints VALUES (?, ?, ?)", key, now + WEEK, encoded);
  });
  return oldest(sql);
}

// A read never creates storage: asking about unknown playback leaves the object empty.
export function readCheckpoints(storage, keys, now) {
  const sql = storage.sql;
  if (!hasTable(sql)) return keys.map(() => []);
  return keys.map(key => {
    const row = sql.exec("SELECT items FROM playback_checkpoints WHERE key = ? AND expires > ?", key, now).toArray()[0];
    return row ? JSON.parse(row.items) : [];
  });
}

// undefined: not a checkpoint object. null: nothing left. Otherwise the next expiry.
export function sweepCheckpoints(storage, now) {
  if (!hasTable(storage.sql)) return undefined;
  expire(storage.sql, now);
  return oldest(storage.sql);
}

// Playback checkpoint rows in a Durable Object's SQLite storage. They are a 7-day copy of progress the
// player also keeps itself, so a full table drops the row written longest ago: refusing new rows let
// anyone who filled it block saving for a week.
export const CHECKPOINT_ROWS = 4096;
const WEEK = 7 * 86400000;

const hasTable = sql => sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'playback_checkpoints'").toArray().length > 0;
const count = sql => sql.exec("SELECT COUNT(*) AS count FROM playback_checkpoints").one().count;
const oldest = sql => sql.exec("SELECT MIN(expires) AS expires FROM playback_checkpoints").one().expires;

// Returns when the oldest row expires, for the object's alarm.
export function writeCheckpoints(storage, key, items, now, merge, limit = CHECKPOINT_ROWS) {
  const sql = storage.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS playback_checkpoints (key TEXT PRIMARY KEY, expires INTEGER, items TEXT)");
  sql.exec("CREATE INDEX IF NOT EXISTS playback_checkpoints_expires ON playback_checkpoints(expires)");
  storage.transactionSync(() => {
    sql.exec("DELETE FROM playback_checkpoints WHERE expires <= ?", now);
    const row = sql.exec("SELECT items FROM playback_checkpoints WHERE key = ?", key).toArray()[0];
    if (!row && count(sql) >= limit)
      sql.exec("DELETE FROM playback_checkpoints WHERE key = (SELECT key FROM playback_checkpoints ORDER BY expires LIMIT 1)");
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
  storage.sql.exec("DELETE FROM playback_checkpoints WHERE expires <= ?", now);
  return oldest(storage.sql);
}

import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { newerCheckpoints, watchCheckpointApi } from "../cloud/watch-checkpoint-api.js";
import { readCheckpoints, sweepCheckpoints, writeCheckpoints } from "../cloud/watch-checkpoint-store.js";

const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const now = 1_000_000_000;
const sample = (position, updatedAt = now, identity = "tv:5:1:1") =>
  ({ identity, position, duration: 1000, updatedAt, provider: "vidbolt", completed: false });

// The part of Durable Object storage the store uses, on real SQLite.
function storage() {
  const db = new DatabaseSync(":memory:");
  return { db, transactionSync: run => run(), sql: { exec(query, ...values) {
    const statement = db.prepare(query);
    const rows = /^\s*SELECT/i.test(query) ? statement.all(...values) : (statement.run(...values), []);
    return { toArray: () => rows, one: () => rows[0] };
  } } };
}

test("reading unknown playback leaves a Durable Object empty", () => {
  const empty = storage();
  assert.deepEqual(readCheckpoints(empty, ["a", "b"], now), [[], []]);
  assert.equal(sweepCheckpoints(empty, now), undefined, "no table: the object is not a checkpoint store");
  assert.deepEqual(empty.db.prepare("SELECT name FROM sqlite_master").all(), []);
});

test("a full store drops the row written longest ago instead of refusing new playback", () => {
  const store = storage();
  writeCheckpoints(store, "old", [sample(1)], now, newerCheckpoints, 3);
  writeCheckpoints(store, "kept", [sample(2)], now + 1, newerCheckpoints, 3);
  writeCheckpoints(store, "other", [sample(3)], now + 2, newerCheckpoints, 3);
  writeCheckpoints(store, "old", [sample(4, now + 10)], now + 3, newerCheckpoints, 3);
  writeCheckpoints(store, "new", [sample(5)], now + 4, newerCheckpoints, 3);
  assert.deepEqual(readCheckpoints(store, ["old", "kept", "other", "new"], now + 5).map(batch => batch.length), [1, 0, 1, 1]);
  const week = 7 * 86400000;
  assert.equal(sweepCheckpoints(store, now + 2 + week), now + 3 + week, "the next alarm is the oldest survivor");
  assert.equal(sweepCheckpoints(store, now + 5 + week), null);
});

function namespace() {
  const objects = new Map(), calls = [];
  return { calls, objects, env: { LAUNCH_QUEUE: {
    idFromName: name => name,
    get: name => {
      if (!objects.has(name)) objects.set(name, storage());
      return {
        writePlaybackCheckpoints: async (key, items, at) => { calls.push("write " + name); writeCheckpoints(objects.get(name), key, items, at, newerCheckpoints); return true; },
        readCheckpointBatches: async (keys, at) => { calls.push("read " + name); return readCheckpoints(objects.get(name), keys, at); },
      };
    },
  } } };
}
const call = (action, body, env) => watchCheckpointApi(new Request(watch + "/api/playback-checkpoints/" + action, {
  method: "POST", headers: { Origin: watch, "Content-Type": "application/json", "X-Horizon-Action": "playback-checkpoint" },
  body: JSON.stringify(body) }), env, now);
const access = id => ({ token: "ab".repeat(16), asset: "tv:" + id });

test("sixteen saved titles are read from one Durable Object", async () => {
  const { env, calls } = namespace();
  for (const id of [1, 2]) {
    const response = await call("write", { ...access(id), items: [sample(100 * id, now, "tv:" + id + ":1:1")] }, env);
    assert.equal(response.status, 200);
  }
  calls.length = 0;
  const list = Array.from({ length: 16 }, (_, i) => ({ ...access(i + 1), v: 2 }));
  const { batches } = await (await call("read", list, env)).json();
  assert.equal(calls.length, 1, calls.join(", "));
  assert.deepEqual(batches.slice(0, 3).map(batch => batch.map(item => item.position)), [[100], [200], []]);
});

test("progress saved in the old per-key shards is still returned and merged, newest first", async () => {
  const { env, calls, objects } = namespace();
  await call("write", { ...access(5), items: [sample(300, now - 5, "tv:5:1:2")] }, env);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(access(5).token + ":tv:5"));
  const key = Buffer.from(digest).toString("hex");
  const shard = "playback-checkpoints:" + key.slice(0, 2);
  env.LAUNCH_QUEUE.get(shard);
  writeCheckpoints(objects.get(shard), key, [sample(100, now - 10, "tv:5:1:1"), sample(200, now - 20, "tv:5:1:2")], now, newerCheckpoints);
  calls.length = 0;
  const { batches } = await (await call("read", [access(5)], env)).json();
  assert.deepEqual(batches[0].map(item => [item.identity, item.position]), [["tv:5:1:2", 300], ["tv:5:1:1", 100]]);
  assert.equal(calls.length, 2);
});

test("one network over its share replaces its own oldest row and nobody else's", () => {
  const store = storage();
  const write = (key, at, source) => writeCheckpoints(store, key, [sample(1, at)], at, newerCheckpoints, 100, source, 2);
  const kept = keys => readCheckpoints(store, keys, now + 10).map(batch => batch.length);
  write("home", now, "aaaa");
  write("flood1", now + 1, "bbbb");
  write("flood2", now + 2, "bbbb");
  write("flood2", now + 3, "bbbb"); // updating a row costs no share
  assert.deepEqual(kept(["home", "flood1", "flood2"]), [1, 1, 1]);
  write("flood3", now + 4, "bbbb");
  assert.deepEqual(kept(["home", "flood1", "flood2", "flood3"]), [1, 0, 1, 1]);
  const mapped = () => store.db.prepare("SELECT key FROM checkpoint_sources ORDER BY key").all().map(row => row.key);
  assert.deepEqual(mapped(), ["flood2", "flood3", "home"], "an evicted row leaves no attribution behind");
  sweepCheckpoints(store, now + 10 + 7 * 86400000);
  assert.deepEqual(mapped(), []);
});

test("a write is attributed to a coarse network bucket, never to the address", async () => {
  const seen = [];
  const env = { LAUNCH_QUEUE: { idFromName: name => name,
    get: () => ({ writePlaybackCheckpoints: async (_key, _items, _at, source) => { seen.push(source); } }) } };
  for (const ip of ["203.0.113.9", "2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:3::1"]) {
    const response = await watchCheckpointApi(new Request(watch + "/api/playback-checkpoints/write", { method: "POST",
      headers: { Origin: watch, "Content-Type": "application/json", "X-Horizon-Action": "playback-checkpoint", "CF-Connecting-IP": ip },
      body: JSON.stringify({ ...access(5), items: [sample(100)] }) }), env, now);
    assert.equal(response.status, 200);
  }
  for (const source of seen) assert.match(source, /^[a-f0-9]{4}$/);
  assert.equal(seen[1], seen[2], "one IPv6 /64 is one network");
  assert.notEqual(seen[1], seen[3]);
  assert.notEqual(seen[0], seen[1]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };

test("the player frame is dark before the provider paints, in every layout", () => {
  const css = read("video-lab/player-overlay.css");
  // Chrome paints an opaque white backdrop behind a frame whose color-scheme differs from the page's dark scheme.
  assert.match(css, /#player-frame \{[^}]*color-scheme: light;[^}]*background: #000;/);
});

test("the LG webOS Back keyCode is a Back key in the player", async () => {
  const window = {};
  runInNewContext(read("video-lab/player-overlay.js"), { window, document: undefined, location: {}, globalThis: window,
    Promise, Map, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error, JSON, isFinite, WeakMap });
  const keyName = window.HorizonPlayerOverlay.keyName;
  assert.equal(keyName({ key: "Unidentified", keyCode: 461 }), "Back");
  assert.equal(keyName({ keyCode: 461 }), "Back");
  assert.equal(keyName({ keyCode: 13 }), "OK");
});

function checkpointHarness(responses) {
  const window = {};
  runInNewContext(read("video-lab/checkpoint-sync.js"), { window, Date, Map, Array, Promise, Error, JSON });
  const timers = [], calls = [];
  const clock = { AbortController, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    fetch: (_url, init) => { calls.push(init); const next = responses.shift(); return next ? Promise.resolve(next) : new Promise(() => {}); } };
  const sync = window.HorizonCheckpointSync.create(clock, { hash: "#checkpoint=" + "a".repeat(32) }, "tv:1", true);
  const record = (episode, updatedAt) => ({ identity: "tv:1:1:" + episode, position: 100, duration: 1500, updatedAt, provider: "vidbolt", completed: false });
  return { sync, calls, timers, record };
}

test("a refused checkpoint batch is dropped without ending sync; an auth failure does end it", async () => {
  const app = checkpointHarness([{ ok: false, status: 400 }, { ok: true, status: 200 }, { ok: false, status: 401 }, { ok: true, status: 200 }]);
  app.sync.remember(app.record(1, 1));
  app.sync.flush(true);
  await flush();
  app.sync.remember(app.record(2, 2));
  app.sync.flush(true);
  await flush();
  assert.equal(app.calls.length, 2, "a later record still syncs after a 400");
  assert.equal(JSON.parse(app.calls[1].body).items.length, 1, "the refused record is not resent with it");
  app.sync.remember(app.record(3, 3));
  app.sync.flush(true);
  await flush();
  app.sync.remember(app.record(4, 4));
  app.sync.flush(true);
  await flush();
  assert.equal(app.calls.length, 3, "a 401 stops further sending");
});

test("a checkpoint request that exceeds its deadline is aborted rather than left to arrive late", async () => {
  const app = checkpointHarness([]);
  app.sync.remember(app.record(1, 1));
  app.sync.flush(true);
  assert.equal(app.calls[0].signal.aborted, false);
  app.timers.find(timer => timer.ms === 10000).fn();
  assert.equal(app.calls[0].signal.aborted, true);
});

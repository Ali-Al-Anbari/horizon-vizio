import test from "node:test";
import assert from "node:assert/strict";
import { newerCheckpoints, watchCheckpointApi } from "../cloud/watch-checkpoint-api.js";
import "../universal-search/history-sections.js";
import "../universal-search/core.js";

const core = globalThis.HorizonSearchCore;
const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const lab = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const token = "ab".repeat(16);
const now = 200000;
const access = { token, asset: "tv:2190" };
const sample = (position, updatedAt = now, identity = "tv:2190:13:2") =>
  ({ identity, position, duration: 1000, updatedAt, provider: "vidbolt", completed: false });
const request = (action, body, origin = action === "write" ? lab : watch) =>
  new Request(watch + "/api/playback-checkpoints/" + action, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Horizon-Action": "playback-checkpoint" },
    body: JSON.stringify(body)
  });

test("removed series and movies require a later playback session with proven activity", () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) || null, setItem: (key, value) => entries.set(key, value) };
  const original = Date.now;
  try {
    Date.now = () => now;
    const row = core.item("tv", 2190, "Show", 13, 2, "off", now - 100, { progress: sample(200, now - 100) });
    core.writeHistory(storage, row, "english");
    core.setContinueHidden(storage, row, true, "english");
    const movie = core.item("movie", 550, "Movie", null, null, "off", now - 100, {
      progress: { ...sample(30, now - 100, "movie:550"), duration: 6000 }
    });
    core.writeHistory(storage, movie, "english");
    core.setContinueHidden(storage, movie, true, "english");
    Date.now = () => now + 10000;
    const episode = (position, stamp, activityAt) => ({
      ...sample(position, now + stamp, "tv:2190:13:3"), activityAt,
    });
    const oldLaunch = { ...access, at: now - 50 }, newLaunch = { ...access, at: now + 500 };
    assert.equal(core.mergeEnglishCheckpoint(storage, oldLaunch, episode(30, 600, now + 550)), true);
    assert.equal(core.mergeEnglishCheckpoint(storage, newLaunch, episode(50, 900)), true);
    assert.equal(core.isContinueHidden(storage, row, "english"), true);
    assert.equal(core.isContinueHidden(storage, row, "arabic"), false);
    assert.equal(core.mergeEnglishCheckpoint(storage, newLaunch, episode(55, 1200, now + 1100)), true);
    assert.equal(core.isContinueHidden(storage, row, "english"), false);
    assert.equal(core.isContinueHidden(storage, movie, "english"), true);
    assert.equal(core.readHistory(storage, "english").find(item => item.episode === 2).progress.position, 200);
    assert.equal(core.homepageContinueCandidates(core.readHistory(storage, "english"), storage)
      .find(item => item.type === "tv").episode, 3);
    assert.equal(core.restoreContinueAfterPlayback(storage, movie, now + 500, now + 1100,
      { ...movie.progress, updatedAt: now + 1200 }, "english"), true);
  } finally { Date.now = original; }
});

test("checkpoint API isolates origin, capability, title and episode, with idempotent recency", async () => {
  const entries = new Map();
  let writes = 0;
  const env = { LAUNCH_QUEUE: {
    idFromName: value => value,
    get: () => ({
      writePlaybackCheckpoints(key, items) {
        writes++;
        assert.match(key, /^[a-f0-9]{64}$/);
        entries.set(key, newerCheckpoints(entries.get(key) || [], items));
        return true;
      },
      readCheckpointBatches: keys => keys.map(key => entries.get(key) || [])
    })
  } };
  const send = (items, props = access, origin) => watchCheckpointApi(request("write", { ...props, items }, origin), env, now);
  // Phones play same-origin through /lab/, so Watch itself may write; any other origin may not.
  assert.equal((await send([sample(400)], access, "https://evil.example")).status, 403);
  assert.equal(writes, 0);
  assert.equal((await send([sample(400)], access, watch)).status, 200);
  assert.equal(writes, 1);
  writes = 0; entries.clear();
  assert.equal((await send([sample(400)], { ...access, token: "invalid" })).status, 400);
  assert.equal((await send([sample(400, now, "tv:550:13:2")])).status, 400);
  assert.equal((await send([{ ...sample(90), duration: 100 }])).status, 400);
  assert.equal((await send([sample(400, now + 60001)])).status, 400);
  assert.equal(writes, 0);
  // One record outside the accepted window must not take the good ones in its batch down with it.
  assert.equal((await send([sample(500, now - 90000000, "tv:2190:13:4"), sample(600)])).status, 200);
  assert.deepEqual([...entries.values()][0], [sample(600)]);
  entries.clear();
  assert.equal((await send([sample(400, now - 1)])).status, 200);
  assert.equal((await send([sample(300), sample(90, now, "tv:2190:13:3")])).status, 200);
  assert.equal((await send([sample(700, now - 2), sample(800)])).status, 200);
  const reply = await watchCheckpointApi(request("read", [access, { ...access, token: "cd".repeat(16) },
    { ...access, asset: "tv:550" }]), env, now);
  assert.deepEqual(await reply.json(), { batches: [[sample(300), sample(90, now, "tv:2190:13:3")], [], []] });
  assert.equal(reply.headers.get("access-control-allow-origin"), null);
  assert.equal((await watchCheckpointApi(request("read", [access], lab), env, now)).status, 403);
});

test("Watch preserves manual and Arabic state while reconciling a backward seek and stale active pointer", () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) || null, setItem: (key, value) => entries.set(key, value) };
  core.writeHistory(storage, core.item("tv", 2190, "Example", 13, 2, "off", 50, {
    progress: sample(900, now - 10), episodeTitle: "Episode two"
  }), "english");
  core.writeHistory(storage, core.item("tv", 2190, "Arabic example", 13, 2, "off", 50, {
    progress: { ...sample(90), provider: "akwam_relay" }
  }), "arabic");
  core.writeActiveEpisode(storage, 2190, { season: 13, episode: 2, at: 50 }, "english");
  const launch = { ...access, at: 100 };
  assert.equal(core.mergeEnglishCheckpoint(storage, launch, sample(250)), true);
  assert.equal(core.mergeEnglishCheckpoint(storage, launch, sample(700, now - 1)), false);
  assert.equal(core.mergeEnglishCheckpoint(storage, launch, sample(320, now + 1, "tv:2190:13:3")), true);
  const history = core.readHistory(storage, "english");
  const display = core.homepageContinueCandidates(history, storage)[0];
  const details = core.canonicalEpisodeTarget(history, 2190, storage);
  assert.equal(display.episode, 3);
  assert.deepEqual(display.progress, details.progress);
  assert.equal(core.episodeProgressFraction(display), 0.32);
  assert.equal(history.find(row => row.episode === 2).progress.position, 250);
  assert.equal(core.readHistory(storage, "arabic")[0].progress.position, 90);
});

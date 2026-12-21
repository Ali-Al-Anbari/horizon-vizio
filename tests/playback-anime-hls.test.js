import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };

// Drives the real anime-player with a fake hls.js, <video> element and timer clock.
function animeHarness({ playRejects = false } = {}) {
  const window = {};
  const globals = { window, URLSearchParams, Map, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error,
    Promise, AbortController, isFinite, WeakMap };
  for (const file of ["anime-index.js", "anime-mapping.js", "anime-player.js"]) runInNewContext(read("video-lab/" + file), globals);
  const hls = { instances: [] };
  class FakeHls {
    constructor(config) { this.config = config; this.handlers = {}; this.calls = []; this.destroyed = false; hls.instances.push(this); }
    static isSupported() { return true; }
    on(event, fn) { (this.handlers[event] = this.handlers[event] || []).push(fn); }
    emit(event, detail) { (this.handlers[event] || []).forEach(fn => fn(event, detail)); }
    loadSource() {} attachMedia() {}
    startLoad() { this.calls.push("startLoad"); }
    recoverMediaError() { this.calls.push("recoverMediaError"); }
    swapAudioCodec() { this.calls.push("swapAudioCodec"); }
    destroy() { this.destroyed = true; }
  }
  FakeHls.Events = { ERROR: "hlsError", MANIFEST_PARSED: "manifest", FRAG_BUFFERED: "fragBuffered" };
  FakeHls.ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
  window.Hls = FakeHls;

  const listeners = {};
  const video = { addEventListener: (type, fn) => { listeners[type] = fn; }, removeAttribute() {}, load() {}, remove() {},
    pause() {}, play: () => playRejects ? Promise.reject(Object.assign(Error("blocked"), { name: "NotAllowedError" })) : Promise.resolve() };
  const timers = [];
  let nextTimer = 1;
  const log = { skipFetches: 0, providers: [], updates: [], failed: 0 };
  const shard = { "tmdb_show:1429:s1": { "mal:16498": { "1-25": "1-25" }, "anilist:16498": { "1-25": "1-25" } } };
  const clock = {
    AbortController,
    setTimeout: (fn, ms) => { timers.push({ id: nextTimer, fn, ms }); return nextTimer++; },
    clearTimeout: id => { const at = timers.findIndex(timer => timer.id === id); if (at >= 0) timers.splice(at, 1); },
    fetch: url => {
      url = String(url);
      if (url.startsWith("anime-map/")) return Promise.resolve({ ok: true, json: () => Promise.resolve(shard) });
      if (url.startsWith("api/anime-source")) return Promise.resolve({ ok: true, json: () => Promise.resolve({ url: "https://cdn.example/stream.m3u8" }) });
      if (url.includes("aniskip")) {
        log.skipFetches += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      }
      return new Promise(() => {});
    },
  };
  const player = window.HorizonAnime.create({
    clock, doc: { hidden: false, head: null, createElement: () => video }, surface: { appendChild() {} },
    target: { type: "tv", tmdbId: 1429, season: 1, episode: 1 }, title: "Attack on Titan",
    update: kind => log.updates.push(kind), provider: id => log.providers.push(id), notice() {}, subtitles() {},
    unmapped() {}, fail: () => { log.failed += 1; },
  });
  const runTimers = ms => timers.filter(timer => timer.ms === ms).forEach(timer => { clock.clearTimeout(timer.id); timer.fn(); });
  return { player, hls, video, listeners, log, timers, runTimers };
}

test("KoToTV bounds the HLS back buffer instead of keeping every played second", async () => {
  const app = animeHarness();
  app.player.open("kototv", "sub", 0);
  await flush();
  const config = app.hls.instances[0].config;
  assert.equal(config.backBufferLength, 60, "a TV's MSE quota cannot hold the whole episode");
  assert.ok(config.maxBufferSize <= 60 * 1000 * 1000);
  assert.ok(config.maxMaxBufferLength <= 60);
});

test("a fatal HLS network error restarts loading a bounded number of times, then fails over", async () => {
  const app = animeHarness();
  app.player.open("kototv", "sub", 0);
  await flush();
  const hls = app.hls.instances[0];
  const fatalNetwork = () => hls.emit("hlsError", { fatal: true, type: "networkError" });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    fatalNetwork();
    assert.equal(app.log.providers.length, 0, "retry " + attempt + " must not leave the provider");
    app.runTimers(1000 * attempt);
    assert.equal(hls.calls.filter(call => call === "startLoad").length, attempt);
  }
  fatalNetwork();
  await flush();
  assert.equal(app.log.providers[0], "strm", "the fourth failure moves to the next provider");
});

test("a fatal HLS media error recovers, then swaps the audio codec, then fails over", async () => {
  const app = animeHarness();
  app.player.open("kototv", "sub", 0);
  await flush();
  const hls = app.hls.instances[0];
  const fatalMedia = () => hls.emit("hlsError", { fatal: true, type: "mediaError" });
  fatalMedia();
  assert.deepEqual(hls.calls, ["recoverMediaError"]);
  fatalMedia();
  assert.deepEqual(hls.calls, ["recoverMediaError", "swapAudioCodec", "recoverMediaError"]);
  fatalMedia();
  await flush();
  assert.equal(app.log.providers[0], "strm");
  assert.equal(hls.destroyed, true);
});

test("non-fatal HLS errors are ignored", async () => {
  const app = animeHarness();
  app.player.open("kototv", "sub", 0);
  await flush();
  app.hls.instances[0].emit("hlsError", { fatal: false, type: "networkError" });
  assert.deepEqual(app.hls.instances[0].calls, []);
  assert.deepEqual(app.log.providers, []);
});

test("an autoplay-blocked start still runs the stall watch and loads skip timings once playback begins", async () => {
  const app = animeHarness({ playRejects: true });
  app.player.open("kototv", "sub", 0);
  await flush();
  app.hls.instances[0].emit("manifest", {});
  await flush();
  const state = app.player.state();
  assert.equal(state.started, true);
  assert.equal(state.paused, true, "Press Play is offered");
  assert.ok(app.timers.some(timer => timer.ms === 5000), "the stall watch is armed");
  assert.equal(app.log.skipFetches, 0, "no duration is known before the viewer presses Play");
  app.player.toggle();
  app.listeners.timeupdate && (app.video.currentTime = 1, app.video.duration = 1440, app.listeners.timeupdate());
  await flush();
  assert.equal(app.log.skipFetches, 1, "skip timings load as soon as the duration is reported");
  app.video.currentTime = 2;
  app.listeners.timeupdate();
  await flush();
  assert.equal(app.log.skipFetches, 1, "and only once");
});

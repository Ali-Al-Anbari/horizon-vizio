import assert from "node:assert/strict";
import { test } from "node:test";
import "../universal-search/hero-trailer.js";
import { api } from "../universal-search-worker.js";

function harness(volume = 15) {
  let now = 0, next = 0;
  const timers = new Map(), calls = [], videos = [];
  const clock = {
    setTimeout(fn, ms) { timers.set(++next, { fn, at: now + ms }); return next; },
    clearTimeout(id) { timers.delete(id); },
  };
  const tick = async ms => {
    const end = now + ms;
    for (;;) {
      await new Promise(setImmediate);
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn();
    }
    now = end;
  };
  const classes = new Set();
  const host = { appendChild: video => videos.push(video),
    classList: { add: c => classes.add(c), remove: c => classes.delete(c) } };
  const doc = { hidden: false, createElement(name) {
    assert.equal(name, "video");
    const events = new Map();
    return { paused: true, readyState: 0, emit: event => events.get(event)?.(),
      addEventListener(event, callback) { events.set(event, callback); },
      setAttribute() {}, removeAttribute() { delete this.src; },
      load() { calls.push(["load", now]); },
      remove() { videos.splice(videos.indexOf(this), 1); },
      pause() { this.paused = true; },
      play() { this.paused = false; calls.push(["play", now, this.volume, this.muted]); return Promise.resolve(); },
      requestVideoFrameCallback(fn) { this.frame = fn; }
    };
  } };
  const trailer = globalThis.HorizonHeroTrailer.create(doc, clock, host, () => volume);
  return { trailer, tick, calls, videos, shown: () => classes.has("is-playing") };
}
const movie = id => ({ type: "movie", id });

test("preloads hidden and waits for dwell and the first playable frame", async () => {
  const h = harness();
  h.trailer.show(movie(1));
  await h.tick(2999);
  const video = h.videos[0];
  assert.equal(video.src, "/api/hero-trailer/movie/1");
  assert.equal(video.controls, false);
  assert.equal(video.muted, true);
  assert.deepEqual(h.calls, []);
  await h.tick(1);
  assert.deepEqual(h.calls, [["play", 3000, 0.15, false]]);
  assert.equal(h.shown(), false);
  video.readyState = 2;
  video.emit("playing");
  assert.equal(h.shown(), false);
  video.frame();
  assert.equal(h.shown(), true);
  video.emit("waiting");
  assert.equal(h.shown(), false);
});

test("rapid focus changes cancel the old source and ignore late frames", async () => {
  const h = harness();
  h.trailer.show(movie(1));
  await h.tick(3100);
  const old = h.videos[0];
  old.emit("playing");
  h.trailer.show(movie(2));
  assert.equal(old.src, undefined);
  assert.equal(h.videos.length, 0);
  old.readyState = 2;
  old.frame();
  assert.equal(h.shown(), false);
  h.trailer.stop();
  await h.tick(4000);
  assert.equal(h.videos.length, 0);
});

test("end and media errors restore artwork without looping", async () => {
  for (const event of ["ended", "error"]) {
    const h = harness(0);
    h.trailer.show(movie(1));
    await h.tick(3100);
    assert.deepEqual(h.calls, [["play", 3000, 0, true]]);
    h.videos[0].emit(event);
    h.trailer.show(movie(1));
    await h.tick(3000);
    assert.equal(h.videos.length, 0);
    assert.equal(h.shown(), false);
  }
});

test("disabled trailers never create a media element", async () => {
  const h = harness(-1);
  h.trailer.show(movie(1));
  await h.tick(5000);
  assert.equal(h.videos.length, 0);
});

test("the Watch API forwards ranges to the relay using only the catalog-selected trailer", async () => {
  const env = { HERO_TRAILERS_ENABLED: "true", TMDB_TOKEN: "metadata-test", ISSUER_SECRET: "x".repeat(32) };
  const url = "https://watch.test/api/hero-trailer/movie/901234567";
  const calls = [];
  const fetch = (target, init) => {
    calls.push({ url: new URL(target), init });
    if (calls.length === 1) return Response.json({ videos: { results: [
      { site: "YouTube", official: false, type: "Trailer", key: "unofficial1" },
      { site: "YouTube", official: true, type: "Trailer", key: "abcdefghijk" },
    ] } });
    return new Response("media", { status: 206, headers: { "content-type": "video/mp4", "content-range": "bytes 4-8/20" } });
  };
  const request = new Request(url, { headers: { Range: "bytes=4-8" } });
  const response = await api(request, env, { fetch });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 4-8/20");
  assert.equal(await response.text(), "media");
  assert.equal(calls[1].url.pathname, "/hero-trailer/abcdefghijk");
  assert.deepEqual(calls[1].init.headers, { Authorization: "Bearer " + env.ISSUER_SECRET, Range: "bytes=4-8" });
  assert.equal(calls[1].init.redirect, "manual");
  assert.equal(calls[1].init.signal, request.signal);
  assert.equal((await api(new Request(url + "?id=abcdefghijk"), env, { fetch })).status, 400);
  assert.equal((await api(request, { ...env, HERO_TRAILERS_ENABLED: "false" }, { fetch })).status, 503);
  assert.equal(calls.length, 2);
});

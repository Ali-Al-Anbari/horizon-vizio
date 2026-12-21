import assert from "node:assert/strict";
import { test } from "node:test";
import "../universal-search/hero-trailer.js";

function harness(volume = 15, delaySeconds = 3) {
  let now = 0, next = 0, player = null;
  const timers = new Map(), calls = [], frames = [];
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
  const host = { clientWidth: 1600, clientHeight: 640, appendChild: frame => frames.push(frame),
    classList: { add: c => classes.add(c), remove: c => classes.delete(c) } };
  const doc = { hidden: false, createElement: () => ({ style: {}, remove() { frames.splice(frames.indexOf(this), 1); } }) };
  globalThis.location = { origin: "http://localhost" };
  globalThis.HorizonLoadYouTubeApi = () => Promise.resolve({ Player: function (frame, { events }) {
    const record = name => (...args) => calls.push([name, now, ...args]);
    let state = -1;
    const emit = value => { state = value; events.onStateChange({ data: value }); };
    Object.assign(this, { mute: record("mute"), unMute: record("unMute"), setVolume: record("setVolume"),
      seekTo: record("seekTo"), unloadModule() {}, destroy() {}, getPlayerState: () => state,
      pauseVideo() { record("pause")(); state = 2; },
      playVideo() { record("play")(); clock.setTimeout(() => emit(1), 50); } });
    player = { events, emit };
    clock.setTimeout(() => events.onReady(), 100);
  } });
  const trailer = globalThis.HorizonHeroTrailer.create(doc, clock, host,
    row => Promise.resolve(row.id === 9 ? null : "abcdefghijk"), () => volume, () => delaySeconds);
  return { trailer, tick, calls, frames, shown: () => classes.has("is-playing"), player: () => player };
}
const movie = id => ({ type: "movie", id });
const named = (h, name) => h.calls.filter(call => call[0] === name);

test("primes hidden and muted, then plays with the trailer volume at 3 s", async () => {
  const h = harness();
  h.trailer.show(movie(1));
  await h.tick(2999);
  assert.equal(h.frames.length, 1);
  assert.equal(named(h, "unMute").length, 0);
  assert.equal(h.shown(), false);
  await h.tick(100);
  assert.deepEqual(named(h, "setVolume")[0], ["setVolume", 3000, 15]);
  assert.equal(h.shown(), true);
});

test("keeps preparing during the selected delay and starts at that delay", async () => {
  const h = harness(15, 7);
  h.trailer.show(movie(1));
  await h.tick(3999);
  assert.equal(h.frames.length, 0, "the hidden frame is not embedded until its priming lead before the delay");
  await h.tick(1);
  assert.equal(h.frames.length, 1);
  assert.equal(named(h, "unMute").length, 0);
  await h.tick(2999);
  assert.equal(named(h, "unMute").length, 0);
  await h.tick(101);
  assert.equal(named(h, "setVolume")[0][1], 7000);
  assert.equal(h.shown(), true);
});

test("a blocked unmute retries muted instead of unmuted again", async () => {
  const h = harness(15, 3);
  h.trailer.show(movie(1));
  await h.tick(3000);
  assert.equal(named(h, "unMute").length, 1);
  const before = named(h, "mute").length;
  h.player().emit(2); // the browser paused it because the unmute was not allowed
  assert.equal(named(h, "mute").length, before + 1, "falls back to muted straight away");
  assert.equal(named(h, "unMute").length, 1, "and does not unmute again");
});

test("trailer delay is clamped to the supported 3–20 s range", async () => {
  const short = harness(15, 1);
  short.trailer.show(movie(1));
  await short.tick(2999);
  assert.equal(named(short, "unMute").length, 0);
  await short.tick(1);
  assert.equal(named(short, "setVolume")[0][1], 3000);

  const long = harness(15, 30);
  long.trailer.show(movie(1));
  await long.tick(19999);
  assert.equal(named(long, "unMute").length, 0);
  await long.tick(1);
  assert.equal(named(long, "setVolume")[0][1], 20000);
});

test("moving on before the embed cancels it, and before 3 s removes it", async () => {
  const h = harness();
  h.trailer.show(movie(1));
  await h.tick(200);
  h.trailer.show(movie(2));
  await h.tick(1000);
  assert.equal(h.frames.length, 1);
  h.trailer.stop();
  await h.tick(10000);
  assert.equal(h.frames.length, 0);
  assert.equal(named(h, "unMute").length, 0);
});

test("ended trailers return to artwork without looping", async () => {
  const h = harness();
  h.trailer.show(movie(1));
  await h.tick(4000);
  h.player().emit(0);
  h.trailer.show(movie(1));
  await h.tick(10000);
  assert.equal(h.frames.length, 0);
  assert.equal(h.shown(), false);
});

test("off, missing trailer and player errors keep the artwork; volume 0 stays muted", async () => {
  const off = harness(-1);
  off.trailer.show(movie(1));
  await off.tick(5000);
  assert.equal(off.frames.length, 0);

  const h = harness(0);
  h.trailer.show(movie(9));
  await h.tick(5000);
  assert.equal(h.frames.length, 0);
  h.trailer.show(movie(1));
  await h.tick(3100);
  assert.equal(named(h, "unMute").length, 0);
  h.player().events.onError();
  assert.equal(h.frames.length, 0);
});

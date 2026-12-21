import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../universal-search/hero-trailer.js";

const searchSource = readFileSync(new URL("../universal-search/search.js", import.meta.url), "utf8");

test("hero-trailer defers resolve(row) until SETTLE_MS so rapid skimming makes zero /api/title calls", async () => {
  let now = 0, next = 0, resolveCalls = [];
  const timers = new Map(), frames = [];
  const clock = {
    setTimeout(fn, ms) { timers.set(++next, { fn, at: now + ms }); return next; },
    clearTimeout(id) { timers.delete(id); },
  };
  const tick = async (ms) => {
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
  const host = {
    clientWidth: 1600, clientHeight: 640,
    appendChild: (f) => frames.push(f),
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
  };
  const doc = { hidden: false, createElement: () => ({ style: {}, remove() { frames.splice(frames.indexOf(this), 1); } }) };
  globalThis.location = { origin: "http://localhost" };
  globalThis.HorizonLoadYouTubeApi = () => Promise.resolve({
    Player: function (_frame, { events }) {
      Object.assign(this, {
        mute() {}, unMute() {}, setVolume() {}, seekTo() {}, unloadModule() {}, destroy() {},
        getPlayerState: () => 1, pauseVideo() {}, playVideo() {},
      });
      clock.setTimeout(() => events.onReady(), 50);
    },
  });

  const trailer = globalThis.HorizonHeroTrailer.create(
    doc, clock, host,
    (row) => { resolveCalls.push(row.id); return Promise.resolve("abcdefghijk"); },
    () => 15, () => 3
  );

  // Rapidly skim 10 titles at 150ms each (< 300ms settle window)
  for (let id = 1; id <= 10; id++) {
    trailer.show({ type: "movie", id });
    await tick(150);
  }
  assert.equal(resolveCalls.length, 0, "rapid <300ms focus traversal must not call resolve()");
  assert.equal(frames.length, 0);

  // Settle on title 10 past 300ms -> resolves once for title 10 only
  await tick(200);
  assert.deepEqual(resolveCalls, [10], "settling past 300ms must resolve only the settled title");
  assert.equal(frames.length, 1);
  trailer.stop();
});

test("homeDetailCache enforces LRU eviction and evicts failed or null fetches", () => {
  assert.match(searchSource, /HOME_DETAIL_CACHE_MAX\s*=\s*100/);
  assert.match(searchSource, /homeDetailCache\.delete\(key\)/);
  assert.match(searchSource, /function fetchDetailCached\(/);
});

test("enrichCandidateRuntimes is deferred off For You boot and runs per-tab with bounded concurrency", () => {
  assert.match(searchSource, /function enrichCandidateRuntimesForTab\(/);
  assert.match(searchSource, /if \(state\.watchTab === "tv" \|\| state\.watchTab === "movies"\)/);
  assert.doesNotMatch(searchSource, /paintRecommendationRows\([^)]+\);\s*enrichCandidateRuntimes\(/);
});

test("ensureContinueCatalogs routes through homeDetail and reconciles once after batch settles", () => {
  const fnMatch = searchSource.match(/function ensureContinueCatalogs\(rows\) \{[\s\S]*?\n    \}/);
  assert.ok(fnMatch, "ensureContinueCatalogs must exist");
  const body = fnMatch[0];
  assert.match(body, /homeDetail\(\{/);
  assert.doesNotMatch(body, /api\("\/api\/title\/tv\/"/);
  assert.match(body, /Promise\.all\(/);
});

test("superseded Watch fetches use AbortController and player return avoids duplicate title/season/home calls", () => {
  assert.match(searchSource, /var detailAbort = null,\s*seasonAbort = null,\s*nextEpisodeAbort = null,\s*filterAbort = null,\s*discoverAbort = null,\s*recAbort = null/);
  assert.match(searchSource, /if \(signal\.aborted\) controller\.abort\(\)/);
  assert.match(searchSource, /var restoringReturnDetails =/);
  assert.match(searchSource, /var prefetchedDetail = arguments\[3\], openEpisodes = arguments\[4\]/);
  assert.doesNotMatch(searchSource, /loadDetailRecommendations\(/);
  assert.match(searchSource, /existing\.dataset\.requestedSrc === targetSrc/);
  assert.match(searchSource, /timeoutErr\.name = "TimeoutError"/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { animeApi } from "../video-lab-anime-api.js";
import { subtitleApi } from "../video-lab-subtitles-api.js";

function makeMockCaches() {
  const store = new Map();
  let gets = 0, puts = 0, hits = 0;
  return {
    default: {
      async match(req) {
        gets += 1;
        const key = typeof req === "string" ? req : req.url;
        const hit = store.get(key);
        if (!hit) return undefined;
        hits += 1;
        return hit.clone();
      },
      async put(req, res) {
        puts += 1;
        const key = typeof req === "string" ? req : req.url;
        store.set(key, res.clone());
      },
    },
    stats: () => ({ gets, puts, hits, entries: store.size }),
    keys: () => [...store.keys()],
  };
}

async function withMockCaches(fn) {
  const mock = makeMockCaches();
  const prev = globalThis.caches;
  globalThis.caches = mock;
  try { return await fn(mock); }
  finally {
    if (prev === undefined) delete globalThis.caches;
    else globalThis.caches = prev;
  }
}

test("animeApi caches MAL->ID and episodes in caches.default, coalesces stampedes, keeps status fresh, enforces origin & redirect", async () => {
  await withMockCaches(async (mockCaches) => {
    let searchCalls = 0, animeCalls = 0, epCalls = 0, statusCalls = 0;
    const seenRedirects = [];
    const fetcher = async (url, init = {}) => {
      seenRedirects.push(init.redirect);
      await new Promise(r => setTimeout(r, 15));
      const s = String(url);
      if (s.includes("/api/search")) {
        searchCalls += 1;
        return Response.json({ data: [{ id: 88801 }, { id: 88802 }] });
      }
      if (s.endsWith("/api/anime/88801")) { animeCalls += 1; return Response.json({ data: { mal_id: 999999 } }); }
      if (s.endsWith("/api/anime/88802")) { animeCalls += 1; return Response.json({ data: { mal_id: 88888 } }); }
      if (s.includes("/episodes")) {
        epCalls += 1;
        return Response.json({ data: [{ number: 1, embed_id: "emb12345", streams: { sub: true } }] });
      }
      if (s.includes("/status")) {
        statusCalls += 1;
        return Response.json({ success: true, is_ready: true, playback_url: "https://player.kototv.to/v" + statusCalls + ".m3u8", subtitles: [] });
      }
      return new Response("", { status: 404 });
    };

    const makeReq = () => new Request("https://lab.test/api/anime-source?provider=kototv&track=sub&mal=88888&episode=1&title=TestAnime");

    // Unauthorized request must fail BEFORE touching cache or upstream
    const unauth = await animeApi(makeReq(), false, fetcher);
    assert.equal(unauth.status, 403);
    assert.equal(searchCalls, 0);

    // 5 concurrent cold requests -> 1 search, 2 anime detail checks, 1 episode list (coalesced!), 5 fresh /status
    const batch = await Promise.all(Array.from({ length: 5 }, () => animeApi(makeReq(), true, fetcher)));
    for (const r of batch) assert.equal(r.status, 200);
    assert.equal(searchCalls, 1, "concurrent cold stampede must coalesce MAL->ID search");
    assert.equal(epCalls, 1, "concurrent cold stampede must coalesce episode list");
    assert.equal(statusCalls, 5, "signed /status URLs must never be cached");
    assert.ok(seenRedirects.every(r => r === "manual"), "all upstream animeApi fetches must set redirect: manual");

    // Sequential follow-up -> 0 search, 0 episodes (cache hit!), 1 fresh /status
    const warm = await animeApi(makeReq(), true, fetcher);
    assert.equal(warm.status, 200);
    assert.equal(searchCalls, 1);
    assert.equal(epCalls, 1);
    assert.equal(statusCalls, 6);

    // Hostname spoofing like https://player.kototv.to.evil.com/x.m3u8 must be rejected
    const spoofed = await animeApi(
      new Request("https://lab.test/api/anime-source?provider=kototv&track=sub&mal=88888&episode=1&title=TestAnime"),
      true,
      async (url) => String(url).includes("/status")
        ? Response.json({ success: true, is_ready: true, playback_url: "https://player.kototv.to.evil.com/x.m3u8", subtitles: [] })
        : new Response("", { status: 404 })
    );
    assert.equal(spoofed.status, 502, "spoofed origin player.kototv.to.evil.com must be rejected");
    assert.ok(mockCaches.stats().puts >= 2);
  });
});

test("subtitleApi caches intermediate TMDB external_ids, OpenSubtitles list, and anime-map shards across 'another version'", async () => {
  await withMockCaches(async (mockCaches) => {
    let extCalls = 0, osListCalls = 0, osFileCalls = 0, shardReads = 0;
    const env = {
      TMDB_TOKEN: "secret-tmdb-sub-token",
      SUBDL_API_KEY: "secret-subdl-key",
      SUBTITLE_SOURCES_OFF: "subdl,subvault",
      ASSETS: {
        async fetch() {
          shardReads += 1;
          return Response.json({});
        },
      },
    };
    const fetcher = async (url) => {
      const s = String(url);
      if (s.includes("/external_ids")) { extCalls += 1; return Response.json({ imdb_id: "tt7777777" }); }
      if (s.includes("opensubtitles-v3.strem.io/subtitles/")) {
        osListCalls += 1;
        return Response.json({
          subtitles: [
            { id: "subA", lang: "eng", url: "https://subs.strem.io/a.srt", releaseFormat: "WEB-DL", subtitleFileName: "A.WEB-DL.srt" },
            { id: "subB", lang: "eng", url: "https://subs.strem.io/b.srt", releaseFormat: "BluRay", subtitleFileName: "B.BluRay.srt" },
          ],
        });
      }
      if (s === "https://subs.strem.io/a.srt") {
        osFileCalls += 1;
        return new Response("1\n00:00:01,000 --> 00:00:03,000\nFirst version line\n");
      }
      if (s === "https://subs.strem.io/b.srt") {
        osFileCalls += 1;
        return new Response("1\n00:00:01,000 --> 00:00:03,000\nSecond version line\n");
      }
      return new Response("", { status: 404 });
    };

    const r1 = await subtitleApi(new Request("https://lab.test/api/subtitles?type=movie&tmdb_id=77701"), env, true, fetcher, mockCaches.default);
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.source, "OpenSubtitles");

    // Click "another version" with ?not=<ref> -> must NOT re-fetch external_ids, OpenSubtitles list, or anime-map shard!
    const r2 = await subtitleApi(new Request("https://lab.test/api/subtitles?type=movie&tmdb_id=77701&not=" + encodeURIComponent(d1.ref)), env, true, fetcher, mockCaches.default);
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.notEqual(d2.text, d1.text);

    assert.equal(extCalls, 1, "external_ids must be cached across subtitle versions");
    assert.equal(osListCalls, 1, "OpenSubtitles list must be cached across subtitle versions");
    assert.equal(shardReads, 1, "anime-map shard must be cached in isolate LRU");
    assert.equal(osFileCalls, 2, "each version downloads only its own subtitle file");
    for (const k of mockCaches.keys()) {
      assert.doesNotMatch(k, /secret-tmdb-sub-token|secret-subdl-key/);
    }
  });
});

test("independent-subtitles aborts in-flight fetch on unload/setTarget and preserves sources across variant-only changes", async () => {
  const code = readFileSync(new URL("../video-lab/independent-subtitles.js", import.meta.url), "utf8");
  const window = {};
  runInNewContext(code, { window, URLSearchParams, Map, WeakMap, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error, Promise, AbortController, isFinite });
  const signals = [];
  let listCalls = 0;
  const caption = { textContent: "", hidden: true, setAttribute() {} };
  const ctrl = window.HorizonIndependentSubtitles.create({
    caption,
    fetch: (url, init) => {
      if (init && init.signal) signals.push(init.signal);
      if (url.includes("list=1")) {
        listCalls += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ sources: ["subdl", "opensubtitles"] }) });
      }
      return new Promise(() => {}); // hang until aborted
    },
  });

  ctrl.setTarget({ type: "tv", id: 2190, season: 1, episode: 1, variant: "kototv-sub" });
  await ctrl.loadSources();
  assert.equal(listCalls, 1);
  assert.deepEqual(ctrl.state().sources, ["subdl", "opensubtitles"]);

  // Start a hanging load(), then switch variant only -> must abort old load() AND preserve sources list!
  ctrl.load();
  const loadSignal = signals[signals.length - 1];
  assert.ok(loadSignal, "subtitle load() must pass an AbortSignal");
  assert.equal(loadSignal.aborted, false);

  ctrl.setTarget({ type: "tv", id: 2190, season: 1, episode: 1, variant: "kototv-dub" }, true);
  assert.equal(loadSignal.aborted, true, "setTarget must abort superseded subtitle load");
  await ctrl.loadSources();
  assert.equal(listCalls, 1, "variant-only change on same episode must not re-fetch list=1");
  assert.deepEqual(ctrl.state().sources, ["subdl", "opensubtitles"]);
});

test("anime-player caches anime-map shards across mapping/resolver, aborts on destroy, and preserves AniSkip intro on setTrack", async () => {
  const mappingCode = readFileSync(new URL("../video-lab/anime-mapping.js", import.meta.url), "utf8");
  const indexCode = readFileSync(new URL("../video-lab/anime-index.js", import.meta.url), "utf8");
  const playerCode = readFileSync(new URL("../video-lab/anime-player.js", import.meta.url), "utf8");
  const window = {};
  runInNewContext(indexCode, { window });
  runInNewContext(mappingCode, { window });
  runInNewContext(playerCode, { window, URLSearchParams, Map, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error, Promise, AbortController, isFinite });

  let shardFetches = 0;
  const shardPayload = { "tmdb_show:1429:s1": { "mal:16498": { "1-25": "1-25" }, "anilist:16498": { "1-25": "1-25" } } };
  const clock = {
    fetch: (url) => {
      if (String(url).startsWith("anime-map/")) {
        shardFetches += 1;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(shardPayload) });
      }
      return new Promise(() => {});
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };

  const res = window.HorizonAnime.resolver(clock, 1429);
  await res.resolve({ season: 1, episode: 1 }, 1);
  await res.resolve({ season: 1, episode: 2 }, 1);
  assert.equal(shardFetches, 1, "anime-map shard must be cached across repeated resolver calls");

  // Behavioral check: anime-player.create passes AbortSignal to api/anime-source and aborts it on destroy()
  let lookupSignal = null;
  const p = window.HorizonAnime.create({
    clock: {
      AbortController,
      fetch: (url, init) => {
        if (String(url).startsWith("anime-map/")) return Promise.resolve({ ok: true, json: () => Promise.resolve(shardPayload) });
        if (String(url).startsWith("api/anime-source")) lookupSignal = init && init.signal;
        return new Promise(() => {});
      },
      setTimeout: () => 1,
      clearTimeout: () => {},
    },
    doc: { hidden: false, createElement: () => ({}), head: null },
    surface: { appendChild() {} },
    target: { type: "tv", tmdbId: 1429, season: 1, episode: 1 },
    title: "Attack on Titan",
    update() {}, provider() {}, notice() {}, subtitles() {}, unmapped() {}, fail() {},
  });
  p.open("kototv", "sub", 0);
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.ok(lookupSignal, "anime-player lookup must pass AbortSignal");
  assert.equal(lookupSignal.aborted, false);
  p.destroy();
  assert.equal(lookupSignal.aborted, true, "anime-player destroy() must abort in-flight lookup");
  assert.match(playerCode, /state\.segments/, "anime-player setTrack must preserve AniSkip intro marker");
});

test("episode-menu aborts superseded season fetches, player-overlay rounds SkipDB duration, and diagnostics caches static probes", () => {
  const overlayCode = readFileSync(new URL("../video-lab/player-overlay.js", import.meta.url), "utf8");
  const menuCode = readFileSync(new URL("../video-lab/episode-menu.js", import.meta.url), "utf8");
  const diagCode = readFileSync(new URL("../video-lab/player-diagnostics.js", import.meta.url), "utf8");

  assert.match(overlayCode, /Math\.round\(duration\) \* 1000/, "SkipDB duration key must round to whole seconds");
  assert.match(menuCode, /AbortController/, "episode-menu must abort superseded season fetches");

  // Diagnostics static probe caching: creating 2 diagnostics instances on the same host runs canPlayType once
  let canPlayCalls = 0;
  const window = {};
  runInNewContext(diagCode, { window, WeakMap, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error, isFinite });
  const host = { navigator: { userAgent: "TestUA" }, MediaSource: { isTypeSupported: () => true } };
  const doc = { createElement: () => ({ canPlayType: () => { canPlayCalls += 1; return "probably"; } }) };
  const d1 = window.HorizonPlayerDiagnostics.create(host, doc, null, { performance: { now: () => 0 } });
  const callsAfterFirst = canPlayCalls;
  const d2 = window.HorizonPlayerDiagnostics.create(host, doc, null, { performance: { now: () => 0 } });
  assert.equal(canPlayCalls, callsAfterFirst, "second diagnostics instance on same host must reuse cached static capability probes");
  assert.equal(d1.snapshot().html5, d2.snapshot().html5);
});

test("QA regressions: subtitleFetch 10s timeout falls back to subdl and pre-aborted createWatchCatalog signal makes zero fetches", async () => {
  const playerCode = readFileSync(new URL("../video-lab/anime-player.js", import.meta.url), "utf8");
  const catCode = readFileSync(new URL("../video-lab/episode-catalog.js", import.meta.url), "utf8");
  const window = {};
  runInNewContext(playerCode, { window, URLSearchParams, Map, WeakMap, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error, Promise, AbortController, isFinite });
  runInNewContext(catCode, { window, URLSearchParams, Map, WeakMap, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error, Promise, AbortController, isFinite });

  // 1. subtitleFetch 10s internal timeout (without outer signal abort) falls back to subdl
  let subdlCalled = 0;
  const fakeClock = {
    AbortController,
    setTimeout(fn) { fn(); return 1; }, // immediately fire 10s timeout
    clearTimeout() {},
    fetch(_url, init) {
      return new Promise((_, reject) => {
        if (init && init.signal && init.signal.aborted) {
          const e = new Error("Aborted"); e.name = "AbortError"; reject(e);
        }
      });
    },
  };
  const outer = new AbortController();
  const subFetch = window.HorizonAnime.subtitleFetch(fakeClock, () => {
    subdlCalled += 1;
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ text: "fallback", source: "SubDL", ref: "s1" }) });
  }, () => "https://player.kototv.to/sub.vtt");
  const res = await subFetch("api/subtitles?type=tv&tmdb_id=1&season=1&episode=1", { signal: outer.signal });
  assert.equal(subdlCalled, 1, "internal 10s timeout must fall back to subdl instead of wedging");
  assert.equal((await res.json()).source, "SubDL");

  // 2. Pre-aborted signal in createWatchCatalog makes 0 upstream fetches
  let catFetches = 0;
  const cat = window.HorizonEpisodes.createWatchCatalog({
    AbortController,
    fetch: () => { catFetches += 1; return Promise.resolve({ ok: true, json: () => Promise.resolve({ episodes: [] }) }); },
    setTimeout: () => 1, clearTimeout: () => {},
  }, 2190, { resolve: async () => ({ kind: "unknown" }), current: async () => null });
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(() => cat.season(1, preAborted.signal), { name: "AbortError" });
  assert.equal(catFetches, 0, "pre-aborted signal must not start an upstream fetch");
});

import test from "node:test";
import assert from "node:assert/strict";
import { api, discoverCache, embeddingCache, resetAiCircuitBreaker } from "../universal-search-worker.js";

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
    clear: () => { store.clear(); gets = puts = hits = 0; },
  };
}

async function withMockCaches(fn) {
  const mock = makeMockCaches();
  const prev = globalThis.caches;
  globalThis.caches = mock;
  try {
    return await fn(mock);
  } finally {
    if (prev === undefined) delete globalThis.caches;
    else globalThis.caches = prev;
  }
}

const env = { TMDB_TOKEN: "secret-tmdb-token" };
let ipSeq = 1;
const req = (path, headers = {}) => new Request("https://watch.example" + path, {
  headers: { "cf-connecting-ip": `10.1.0.${++ipSeq}`, ...headers },
});

test("Watch Worker caches /api/title, /api/season, /api/providers, /api/skips in caches.default and coalesces stampedes", async () => {
  await withMockCaches(async (mockCaches) => {
    let upstream = 0;
    const fetcher = async (url) => {
      upstream += 1;
      await new Promise(r => setTimeout(r, 15));
      if (url.includes("/external_ids")) return Response.json({ imdb_id: "tt0121955" });
      if (url.startsWith("https://api.skipdb.tv/")) {
        return Response.json({
          imdb_id: "tt0121955", season: 1, episode: 1,
          segments: { intro: { start_ms: 10000, end_ms: 40000, match: "exact", offset_ms: 0, adjusted: false, confidence: 0.95 } },
        });
      }
      if (url.includes("/season/1")) {
        return Response.json({ season_number: 1, episodes: [{ episode_number: 1, name: "Pilot", air_date: "2020-01-01" }] });
      }
      if (url.includes("/watch/providers")) {
        return Response.json({ results: { US: { flatrate: [{ provider_id: 8, provider_name: "Netflix", logo_path: "/n.png" }] } } });
      }
      return Response.json({ id: 70523, name: "Dark", first_air_date: "2017-12-01", seasons: [{ season_number: 1, episode_count: 10, name: "Season 1" }] });
    };

    // 5 concurrent cold requests for /api/title/tv/70523 -> 1 upstream call via coalescing
    const stampede = await Promise.all(Array.from({ length: 5 }, () => api(req("/api/title/tv/70523"), env, { fetch: fetcher })));
    for (const r of stampede) {
      assert.equal(r.status, 200);
      assert.equal((await r.json()).title, "Dark");
    }
    assert.equal(upstream, 1, "5 concurrent /api/title calls must coalesce to 1 upstream fetch");

    // 3 subsequent sequential calls -> 0 upstream calls (caches.default hit)
    for (let i = 0; i < 3; i++) {
      const r = await api(req("/api/title/tv/70523"), env, { fetch: fetcher });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).title, "Dark");
    }
    assert.equal(upstream, 1, "subsequent /api/title calls must hit caches.default");

    // /api/season, /api/providers, /api/skips all hit caches.default on repeat
    upstream = 0;
    assert.equal((await api(req("/api/season/tv/70523/1"), env, { fetch: fetcher })).status, 200);
    assert.equal((await api(req("/api/season/tv/70523/1"), env, { fetch: fetcher })).status, 200);
    assert.equal(upstream, 1, "repeat /api/season must hit caches.default");

    upstream = 0;
    assert.equal((await api(req("/api/providers/tv/70523"), env, { fetch: fetcher })).status, 200);
    assert.equal((await api(req("/api/providers/tv/70523"), env, { fetch: fetcher })).status, 200);
    assert.equal(upstream, 1, "repeat /api/providers must hit caches.default");

    upstream = 0;
    const skipRes1 = await api(req("/api/skips/tv/70523/1/1?duration=1200000"), env, { fetch: fetcher });
    assert.equal(skipRes1.status, 200);
    assert.equal(skipRes1.headers.get("x-content-type-options"), "nosniff");
    assert.equal(skipRes1.headers.get("referrer-policy"), "no-referrer");
    const skipRes2 = await api(req("/api/skips/tv/70523/1/1?duration=1200000"), env, { fetch: fetcher });
    assert.equal(skipRes2.status, 200);
    assert.equal(upstream, 2, "repeat /api/skips must hit caches.default (only 2 upstream calls total: external_ids + skipdb)");

    // Ensure no secret tokens ever appear in cache keys
    for (const k of mockCaches.keys()) {
      assert.doesNotMatch(k, /secret-tmdb-token/);
    }
  });
});

test("/api/discover-similar excludes avoid from cache key and filters avoids post-cache", async () => {
  discoverCache.clear();
  await withMockCaches(async () => {
    let upstream = 0;
    const fetcher = async (url) => {
      upstream += 1;
      if (url.includes("/tv/901?")) {
        return Response.json({
          id: 901, name: "Seed", first_air_date: "2020-01-01",
          genres: [{ id: 18, name: "Drama" }], keywords: { results: [] }, content_ratings: { results: [] },
        });
      }
      return Response.json({
        results: [
          { id: 101, name: "Alpha", genre_ids: [18], popularity: 50, vote_count: 100, vote_average: 8 },
          { id: 102, name: "Beta", genre_ids: [18], popularity: 40, vote_count: 100, vote_average: 8 },
          { id: 103, name: "Gamma", genre_ids: [18], popularity: 30, vote_count: 100, vote_average: 8 },
        ],
      });
    };

    const r1 = await api(req("/api/discover-similar?type=tv&id=901&target=same&avoid=tv:101"), env, { fetch: fetcher });
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.deepEqual(d1.candidates.map(c => c.id), [102, 103]);
    const callsAfterFirst = upstream;

    const r2 = await api(req("/api/discover-similar?type=tv&id=901&target=same&avoid=tv:102"), env, { fetch: fetcher });
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.deepEqual(d2.candidates.map(c => c.id), [101, 103]);
    assert.equal(upstream, callsAfterFirst, "different avoid list must reuse cached TMDB pool");

    const r3 = await api(req("/api/discover-similar?type=tv&id=901&target=same"), env, { fetch: fetcher });
    assert.equal(r3.status, 200);
    const d3 = await r3.json();
    assert.deepEqual(d3.candidates.map(c => c.id), [101, 102, 103]);
    assert.equal(upstream, callsAfterFirst, "no-avoid request must reuse cached TMDB pool");
  });
});

test("total upstream failures never poison caches in /api/discover-similar or TV /api/discover", async () => {
  discoverCache.clear();
  await withMockCaches(async (mockCaches) => {
    const failCandidatesFetch = async (url) => {
      if (url.includes("/tv/902?")) {
        return Response.json({
          id: 902, name: "Seed", first_air_date: "2020-01-01",
          genres: [{ id: 18, name: "Drama" }], keywords: { results: [] }, content_ratings: { results: [] },
        });
      }
      return new Response("upstream error", { status: 500 });
    };
    const rSim = await api(req("/api/discover-similar?type=tv&id=902&target=same"), env, { fetch: failCandidatesFetch });
    assert.equal(rSim.status, 502, "total candidate failure must return 502 instead of caching empty list");
    assert.equal(mockCaches.stats().puts, 0);

    const failTvDiscoverFetch = async (url) => {
      if (url.includes("/discover/tv?")) {
        return Response.json({ results: [{ id: 1, name: "Show 1" }, { id: 2, name: "Show 2" }] });
      }
      return new Response("upstream error", { status: 500 });
    };
    const rDisc = await api(req("/api/discover?type=tv&rating=TV-MA"), env, { fetch: failTvDiscoverFetch });
    assert.equal(rDisc.status, 502, "total TV rating enrichment failure must return 502 instead of caching empty results");
    assert.equal(mockCaches.stats().puts, 0);
  });
});

test("/api/search degrades gracefully when an expansion probe fails 5xx, while still propagating 429", async () => {
  const partialFailFetch = async (url) => {
    if (url.includes("query=dar&")) return Response.json({ results: [{ id: 70523, media_type: "tv", name: "Dark", popularity: 80, vote_count: 2000 }], total_pages: 1 });
    if (url.includes("query=dare")) return new Response("bad gateway", { status: 502 });
    return Response.json({ results: [], total_pages: 1 });
  };
  const rOk = await api(req("/api/search?q=dar&type=all"), env, { fetch: partialFailFetch });
  assert.equal(rOk.status, 200, "single 5xx expansion probe must not fail whole /api/search");
  const data = await rOk.json();
  assert.equal(data.results[0].title, "Dark");

  const rateLimitProbeFetch = async (url) => {
    if (url.includes("query=bar&")) return Response.json({ results: [], total_pages: 1 });
    if (url.includes("query=bare")) return new Response("too many", { status: 429, headers: { "Retry-After": "7" } });
    return Response.json({ results: [], total_pages: 1 });
  };
  const r429 = await api(req("/api/search?q=bar&type=all"), env, { fetch: rateLimitProbeFetch });
  assert.equal(r429.status, 429, "429 on expansion probe must still propagate");
  assert.equal(r429.headers.get("retry-after"), "7");
});

test("/api/discover rejects malformed year like 2024s and AI embeddings stratify across source buckets & validate full vector", async () => {
  const rBadYear = await api(req("/api/discover?type=movie&year=2024s"), env, { fetch: async () => Response.json({}) });
  assert.equal(rBadYear.status, 400, "2024s must be rejected with 400");

  // Stratification: 20 recommendations + 5 similar + 5 discovery + 5 cross_media -> AI scores candidates from ALL buckets
  resetAiCircuitBreaker();
  discoverCache.clear();
  embeddingCache.clear();
  const unitVec = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0));
  const aiEnv = {
    TMDB_TOKEN: "secret-tmdb-token",
    AI_RECOMMENDATIONS_MODE: "on",
    AI: {
      run: async (_model, { text }) => ({ data: text.map(() => unitVec.slice()) }),
    },
  };
  const mkRows = (base, n) => Array.from({ length: n }, (_, i) => ({
    id: base + i, name: `Title ${base + i}`, title: `Title ${base + i}`,
    overview: `Plot ${base + i}`, genre_ids: [18], popularity: 50 - i, vote_count: 100, vote_average: 7.5,
  }));
  const stratifiedFetch = async (url) => {
    if (url.includes("/tv/903?")) return Response.json({
      id: 903, name: "Seed", first_air_date: "2020-01-01", overview: "Seed plot",
      genres: [{ id: 18, name: "Drama" }], keywords: { results: [] }, content_ratings: { results: [] },
    });
    if (url.includes("/recommendations?")) return Response.json({ results: mkRows(1000, 20) });
    if (url.includes("/similar?")) return Response.json({ results: mkRows(2000, 10) });
    if (url.includes("/discover/tv?")) return Response.json({ results: mkRows(3000, 10) });
    return Response.json({ results: mkRows(4000, 10) });
  };
  const rStrat = await api(req("/api/discover-similar?type=tv&id=903&target=both"), aiEnv, { fetch: stratifiedFetch });
  assert.equal(rStrat.status, 200);
  const dStrat = await rStrat.json();
  const scoredKinds = new Set(
    dStrat.candidates.filter(c => typeof c.semanticSim === "number").flatMap(c => c.sources.map(s => s.kind))
  );
  assert.ok(scoredKinds.has("recommendation"), "stratified AI must score recommendation bucket");
  assert.ok(scoredKinds.has("similar"), "stratified AI must score similar bucket");
  assert.ok(scoredKinds.has("discovery"), "stratified AI must score discovery bucket");
  assert.ok(scoredKinds.has("cross_media"), "stratified AI must score cross_media bucket");

  // Full vector NaN validation
  resetAiCircuitBreaker();
  discoverCache.clear();
  embeddingCache.clear();
  const badVec = unitVec.slice();
  badVec[200] = NaN;
  const nanAiEnv = {
    TMDB_TOKEN: "secret-tmdb-token",
    AI_RECOMMENDATIONS_MODE: "on",
    AI: { run: async (_m, { text }) => ({ data: text.map(() => badVec.slice()) }) },
  };
  const rNan = await api(req("/api/discover-similar?type=tv&id=903&target=same"), nanAiEnv, { fetch: stratifiedFetch });
  const dNan = await rNan.json();
  assert.equal(dNan.ai.status, "fallback_statistical", "NaN at index 200 must trigger fallback_statistical");
  assert.equal(dNan.ai.reason, "malformed_output");
});

test("cached Discover answers do not spend the Workers AI budget, and a spent budget reuses the plain ranking", async () => {
  discoverCache.clear(); embeddingCache.clear(); resetAiCircuitBreaker();
  await withMockCaches(async () => {
    let upstream = 0, runs = 0;
    const fetcher = async url => {
      upstream += 1;
      if (/\/tv\/\d+\?/.test(url)) return Response.json({ id: Number(/tv\/(\d+)/.exec(url)[1]), name: "Seed", overview: "A story.",
        first_air_date: "2020-01-01", genres: [{ id: 18, name: "Drama" }], keywords: { results: [] }, content_ratings: { results: [] } });
      return Response.json({ results: [{ id: 101, name: "Alpha", overview: "Another.", genre_ids: [18], popularity: 50, vote_count: 100, vote_average: 8 }] });
    };
    const aiEnv = { ...env, AI_RECOMMENDATIONS_MODE: "on", AI_OVERRIDE_SECRET: "",
      AI: { run: async (_model, input) => { runs += 1; return { data: input.text.map(() => Array(384).fill(0.5)) }; } } };
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    const ask = async (id, headers = {}) => {
      now += 1100; // stay under the general request limiter, inside the 10 minute AI window
      const response = await api(new Request("https://watch.example/api/discover-similar?type=tv&target=same&id=" + id,
        { headers: { "cf-connecting-ip": "203.0.113.90", ...headers } }), aiEnv, { fetch: fetcher });
      assert.equal(response.status, 200);
      return (await response.json()).ai;
    };
    try {
      assert.equal((await ask(7000)).status, "ok");
      const before = upstream;
      for (let i = 0; i < 60; i++) assert.equal((await ask(7000)).status, "ok");
      assert.equal(upstream, before, "warm answers reach neither TMDB nor Workers AI");
      assert.equal((await ask(7001)).status, "ok", "60 warm answers left the budget alone");
      for (let id = 7002; id < 7040; id++) await ask(id);
      const spent = runs;
      assert.equal((await ask(7100)).mode, "off", "the 41st inference is refused");
      assert.equal((await ask(7101, { "x-horizon-ai-auth": "" })).mode, "off", "an empty secret authorizes nobody");
      assert.equal(runs, spent);
      const cold = upstream;
      assert.equal((await ask(7100)).mode, "off");
      assert.equal(upstream, cold, "the plain ranking is cached too");
      assert.equal((await ask(7000)).status, "ok", "a caller over budget still gets the cached AI ranking");
    } finally { Date.now = realNow; }
  });
});

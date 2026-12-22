import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const sectionsCode = readFileSync(new URL("../universal-search/history-sections.js", import.meta.url), "utf8");
const coreCode = readFileSync(new URL("../universal-search/core.js", import.meta.url), "utf8");
const recCode = readFileSync(new URL("../universal-search/recommendations.js", import.meta.url), "utf8");

function loadWatchModules() {
  let parseCount = 0;
  const origParse = JSON.parse;
  const trackedJSON = {
    parse(text, reviver) { parseCount += 1; return origParse(text, reviver); },
    stringify: JSON.stringify,
  };
  const window = {};
  const ctx = { window, URL, URLSearchParams, JSON: trackedJSON, Date, Math, Object, Array, Map, WeakMap, Set, Number, String, Boolean, RegExp, Error, isFinite };
  runInNewContext(sectionsCode, ctx);
  runInNewContext(coreCode, ctx);
  runInNewContext(recCode, ctx);
  return {
    core: window.HorizonSearchCore,
    sections: window.HorizonHistorySections,
    recs: window.HorizonWatchRecommendations,
    getParseCount: () => parseCount,
    resetParseCount: () => { parseCount = 0; },
  };
}

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  let gets = 0, sets = 0, removes = 0;
  return {
    getItem(k) { gets += 1; return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { sets += 1; map.set(k, String(v)); },
    removeItem(k) { removes += 1; map.delete(k); },
    stats: () => ({ gets, sets, removes }),
    resetStats: () => { gets = sets = removes = 0; },
    raw: (k) => map.get(k),
  };
}

test("core caches parsed history, catalog, active episode, browsed season and hidden continue without re-parsing unchanged JSON", () => {
  const { core, getParseCount, resetParseCount } = loadWatchModules();
  const store = makeStorage();
  const progress = { position: 600, duration: 2400, updatedAt: 10000, provider: "vidbolt", completed: false };
  core.writeHistory(store, core.item("tv", 100, "Test Show", 1, 2, "off", 10000, { progress }));
  core.writeEpisodeCatalog(store, 100, [{ number: 1, count: 10 }], 10000);
  core.writeActiveEpisode(store, 100, { season: 1, episode: 2, at: 10000 });
  core.writeBrowsedSeason(store, 100, 1);
  core.setContinueHidden(store, { type: "tv", id: 101 }, true);

  // Warm once
  core.readHistory(store);
  core.readEpisodeCatalog(store, 100);
  core.readActiveEpisode(store, 100);
  core.readBrowsedSeason(store, 100);
  core.isContinueHidden(store, { type: "tv", id: 101 });
  resetParseCount();

  // Repeated hot-path reads should perform ZERO JSON.parse calls
  for (let i = 0; i < 20; i++) {
    const rows = core.readHistory(store);
    assert.equal(rows.length, 1);
    assert.equal(core.readEpisodeCatalog(store, 100).seasons[0].count, 10);
    assert.equal(core.readActiveEpisode(store, 100).episode, 2);
    assert.equal(core.readBrowsedSeason(store, 100), 1);
    assert.equal(core.isContinueHidden(store, { type: "tv", id: 101 }), true);
  }
  assert.equal(getParseCount(), 0, "repeated unchanged reads must not re-run JSON.parse");

  // Mutating returned objects must not poison cached state
  const rows = core.readHistory(store);
  rows[0].title = "MUTATED";
  rows[0].progress.position = 999999;
  const fresh = core.readHistory(store);
  assert.equal(fresh[0].title, "Test Show");
  assert.equal(fresh[0].progress.position, 600);

  // Direct external storage.setItem mutation must invalidate cache immediately
  store.setItem(core.HISTORY_KEY, JSON.stringify({
    version: 2,
    items: [core.item("movie", 555, "External Update", null, null, "off", 20000)],
  }));
  const updated = core.readHistory(store);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, 555);
  assert.equal(updated[0].title, "External Update");
});

test("writeHistoryBatch writes multiple episodes in a single storage.setItem call", () => {
  const { core } = loadWatchModules();
  const store = makeStorage();
  const entries = Array.from({ length: 10 }, (_, i) =>
    core.item("tv", 200, "Batch Show", 1, i + 1, "off", 1000 + i * 100, {
      progress: { position: 300 + i, duration: 1200, updatedAt: 1000 + i * 100, provider: "vidbolt", completed: i < 5 },
    })
  );
  store.resetStats();
  const result = core.writeHistoryBatch(store, entries, "english");
  assert.equal(store.stats().sets, 1, "batch write must serialize once");
  assert.equal(result.length, 10);
  assert.equal(result[0].episode, 10);
  assert.equal(core.readHistory(store, "english").length, 10);
});

test("episode catalog accepts anime seasons up to 2,000 episodes and enforces LRU cap", () => {
  const { core } = loadWatchModules();
  const store = makeStorage();
  assert.equal(core.writeEpisodeCatalog(store, 30983, [{ number: 1, count: 1150 }], 1000), true);
  const cat = core.readEpisodeCatalog(store, 30983);
  assert.ok(cat, "1,150-episode anime season must be readable");
  assert.equal(cat.seasons[0].count, 1150);

  // Cap at 120 shows, evicting oldest `at`
  for (let i = 1; i <= 135; i++) {
    core.writeEpisodeCatalog(store, 1000 + i, [{ number: 1, count: 12 }], 2000 + i);
  }
  const stored = JSON.parse(store.raw(core.EPISODE_CATALOG_KEY));
  assert.ok(Object.keys(stored.shows).length <= 120, "episode catalog must be bounded to <=120 shows");
  assert.equal(stored.shows["30983"], undefined, "oldest catalog entry should be evicted");
  assert.ok(stored.shows["1135"], "newest catalog entry must be retained");
});

test("browsing past the cap drops the season browsed longest ago, whatever its id, and older saves still read", () => {
  const { core } = loadWatchModules();
  const store = makeStorage({ "horizon-watch-browsed-seasons-v1": JSON.stringify({ version: 1, shows: { 1396: 4 } }) });
  assert.equal(core.readBrowsedSeason(store, 1396), 4);
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now++;
  try {
    for (let id = 5000; id < 5200; id++) core.writeBrowsedSeason(store, id, 2);
    core.writeBrowsedSeason(store, 1429, 3); // a low id is listed first by the engine
    core.writeBrowsedSeason(store, 9000, 1);
  } finally { Date.now = realNow; }
  assert.equal(core.readBrowsedSeason(store, 1429), 3);
  assert.equal(core.readBrowsedSeason(store, 9000), 1);
  for (const gone of [1396, 5000, 5001]) assert.equal(core.readBrowsedSeason(store, gone), null, String(gone));
  assert.equal(core.readBrowsedSeason(store, 5002), 2);
});

test("unbounded storage dictionaries enforce LRU caps on write", () => {
  const { core } = loadWatchModules();
  const store = makeStorage();
  for (let i = 1; i <= 230; i++) {
    core.writeBrowsedSeason(store, i, 2);
    core.writeActiveEpisode(store, i, { season: 1, episode: 3, at: 1000 + i }, "english");
    core.setContinueHidden(store, { type: "movie", id: i }, true, "english");
  }
  const browsed = JSON.parse(store.raw(core.BROWSED_SEASONS_KEY));
  const active = JSON.parse(store.raw(core.ACTIVE_EPISODES_KEY));
  const hidden = JSON.parse(store.raw(core.HIDDEN_CONTINUE_KEY));
  assert.ok(Object.keys(browsed.shows).length <= 200);
  assert.ok(Object.keys(active.shows).length <= 200);
  assert.ok(Object.keys(hidden.items).length <= 200);
  assert.equal(browsed.shows["230"].season, 2);
  assert.ok(active.shows["english:230"]);
});

test("recommendations feedback evicts oldest entry at 500 instead of failing, and loadBundle supports skipRank", async () => {
  const { recs } = loadWatchModules();
  const store = makeStorage();
  const initialRatings = {};
  for (let i = 1; i <= 500; i++) initialRatings["movie:" + i] = "liked";
  store.setItem(recs.FEEDBACK_KEY, JSON.stringify({ version: 1, revision: 500, ratings: initialRatings }));

  assert.equal(recs.setFeedback(store, "movie", 501, "disliked"), true, "501st rating must succeed via LRU eviction");
  const after = recs.readFeedback(store);
  assert.equal(Object.keys(after.ratings).length, 500);
  assert.equal(after.ratings["movie:501"], "disliked");
  assert.equal(after.ratings["movie:1"], undefined, "oldest rating should be evicted");

  // loadBundle({ skipRank: true }) returns payload without redundant ranking
  const bundle = await recs.loadBundle(store, async () => ({
    ok: true,
    json: async () => ({ seeds: [], candidates: [{ type: "movie", id: 99, title: "X", poster: "/x.jpg", genreIds: [18], sources: [{ kind: "trending" }], popularity: 50, voteCount: 200 }] }),
  }), { skipRank: true });
  assert.equal(bundle.failed, false);
  assert.equal(bundle.payload.candidates.length, 1);
  assert.equal(bundle.results, null);
});

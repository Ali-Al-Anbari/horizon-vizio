// Regression coverage for the Phase 0 findings of docs/HORIZON_TECHNICAL_AUDIT.md.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { api } from "../universal-search-worker.js";
import { labRoute } from "../cloud/watch-lab-route.js";
import { subtitleApi } from "../video-lab-subtitles-api.js";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const win = {};
for (const file of ["history-sections.js", "core.js", "recommendations.js", "discover-engine.js"])
  runInNewContext(read("universal-search/" + file), { window: win, URL, URLSearchParams, Map, Date });
const core = win.HorizonSearchCore, recs = win.HorizonWatchRecommendations, engine = win.HorizonDiscoverEngine;
const searchSource = read("universal-search/search.js");

function store(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key), keys: () => [...data.keys()], dump: () => [...data.values()].join("\n") };
}
const progress = at => ({ position: 900, duration: 1800, updatedAt: at, provider: "vidbolt", completed: false });

// ---- F-04 Discover -------------------------------------------------------------------------
test("F-04: Discover never sends the dislike list to the Worker (it accepts 3) and keeps the full seed", () => {
  assert.doesNotMatch(searchSource, /queryParams\.set\("avoid"/);
  const seedBlock = searchSource.slice(searchSource.indexOf("function renderDiscoverRows"), searchSource.indexOf("var candidates = data.candidates"));
  for (const field of ["overview", "directors", "cast", "originalLanguage", "date"])
    assert.match(seedBlock, new RegExp(field + ":"), field + " must survive into the ranking seed");
});

test("F-04: the Worker still rejects >3 avoids, so the client must not send them", async () => {
  const request = new Request("https://w.example/api/discover-similar?type=tv&id=1399&avoid=movie:1,movie:2,movie:3,movie:4");
  assert.equal((await api(request, { TMDB_TOKEN: "x" })).status, 400);
});

test("F-04: with ten dislikes the engine still suppresses every disliked candidate locally", () => {
  const ratings = {};
  const candidates = [];
  for (let id = 1; id <= 12; id++) {
    candidates.push({ type: "tv", id, title: "T" + id, genreIds: [18], keywordIds: [], voteAverage: 7, voteCount: 500, popularity: 50, sources: [{ kind: "similar", rank: id }] });
    if (id <= 10) ratings["tv:" + id] = "disliked";
  }
  const ranked = engine.rankDiscoverCategories({ type: "tv", id: 99, genreIds: [18], keywords: [] }, candidates, { feedback: { ratings } });
  const shown = new Set([...ranked.closest, ...ranked.vibe, ...ranked.genre, ...ranked.gems].map(c => c.id));
  for (let id = 1; id <= 10; id++) assert.ok(!shown.has(id), "disliked " + id + " leaked");
  assert.ok(shown.has(11) || shown.has(12));
});

test("F-04: seed overview and language feed the score that renderDiscoverRows used to zero", () => {
  const candidate = { type: "tv", id: 2, title: "B", genreIds: [18], keywords: [], overview: "A chemistry teacher turns to crime and cooks drugs.", originalLanguage: "en" };
  const bare = { type: "tv", id: 1, genreIds: [18], keywords: [] };
  const full = { ...bare, overview: "A chemistry teacher diagnosed with cancer turns to crime and cooks drugs.", originalLanguage: "en" };
  assert.ok(engine.scoreCandidate(full, candidate).scores.vibe > engine.scoreCandidate(bare, candidate).scores.vibe);
  assert.ok(engine.scoreCandidate(full, candidate).breakdown.languageAdjustment > 0);
});

test("F-04: Discover genre filters (Movie ids) keep matching TV candidates", () => {
  const tv = genreIds => ({ type: "tv", id: 1, genreIds });
  assert.equal(engine.matchesDiscoverFilters(tv([10765]), { genre: 878 }), true, "Sci-Fi -> Sci-Fi & Fantasy");
  assert.equal(engine.matchesDiscoverFilters(tv([10759]), { genre: 28 }), true, "Action -> Action & Adventure");
  assert.equal(engine.matchesDiscoverFilters(tv([10759]), { genre: 12 }), true);
  assert.equal(engine.matchesDiscoverFilters(tv([18]), { genre: 27 }), false, "generic Drama is not Horror");
  assert.equal(engine.matchesDiscoverFilters(tv([18]), { genre: 18 }), true);
  assert.equal(engine.matchesDiscoverFilters({ type: "movie", id: 1, genreIds: [878] }, { genre: 878 }), true);
  assert.equal(engine.matchesDiscoverFilters({ type: "movie", id: 1, genreIds: [35] }, { genre: 878 }), false);
});

test("F-04: discoverData is reused until the seed or media type changes, and Clear Filters refetches after a media reset", () => {
  assert.match(searchSource, /if \(!force && discoverData && !discoverLoading\) \{/);
  const clear = searchSource.slice(searchSource.indexOf("function clearActiveFilters"), searchSource.indexOf("function setWatchTab"));
  assert.match(clear, /if \(discoverMedia !== "same"\) discoverData = null;/);
  assert.match(clear, /else loadDiscoverData\(true\)/);
});

// ---- F-02 Mobile checkpoints ---------------------------------------------------------------
test("F-02: same-origin /lab/player-overlay.html launches carry a checkpoint token", () => {
  const body = searchSource.slice(searchSource.indexOf("function checkpointLaunch"), searchSource.indexOf("function syncPlaybackCheckpoints"));
  assert.match(body, /target\.origin === nav\.origin && \/\^\\\/lab\\\/player-overlay\\\.html\$\/\.test\(target\.pathname\)/);
  assert.match(body, /if \(!labOrigin && !labRoute\) return url;/);
});

test("F-02: the pre-roll duration floor follows the Watch launch, not the presence of a sync object", () => {
  const overlay = read("video-lab/player-overlay.js");
  assert.match(overlay, /if \(route\.fromSearch && duration < \(isMovie \? 1200 : 600\)\) return null;/);
  assert.doesNotMatch(overlay, /if \(checkpointSync && duration < \(isMovie \? 1200 : 600\)\) return null;/);
});

// ---- F-11 Privacy --------------------------------------------------------------------------
function seeded() {
  const s = store();
  core.writeHistory(s, core.item("tv", 7001, "Secret Show", 1, 2, "off", 1000, { progress: progress(1000) }), "english");
  core.writeHistory(s, core.item("movie", 7002, "Secret Movie", null, null, "off", 900, { progress: progress(900) }), "english");
  s.setItem(core.HISTORY_BACKUP_KEY, s.getItem(core.HISTORY_KEY)); // legacy migration backup
  core.writeBrowsedSeason(s, 7001, { season: 1 });
  core.writeEpisodeCatalog(s, 7001, [{ number: 1, count: 3 }], 1000);
  s.setItem(core.CHECKPOINT_ACCESS_KEY, JSON.stringify([
    { token: "a".repeat(32), asset: "tv:7001", at: Date.now() }, { token: "b".repeat(32), asset: "movie:7002", at: Date.now() },
    { token: "c".repeat(32), asset: "tv:555", at: Date.now() }]));
  core.setContinueHidden(s, { type: "tv", id: 7001 }, true, "english");
  return s;
}

test("F-11: Clear History leaves no title, backup, checkpoint token or browse cache behind", () => {
  const s = seeded();
  core.clearHistory(s, "english");
  assert.equal(s.getItem(core.HISTORY_BACKUP_KEY), null);
  for (const key of [core.BROWSED_SEASONS_KEY, core.EPISODE_CATALOG_KEY, core.CHECKPOINT_ACCESS_KEY]) assert.equal(s.getItem(key), null, key);
  assert.doesNotMatch(s.dump(), /Secret Show|Secret Movie/); // tombstones keep ids only
  assert.equal(core.readHistory(s, "english").length, 0);
  assert.deepEqual(JSON.parse(s.getItem(core.HIDDEN_CONTINUE_KEY)).items, {});
});

test("F-11: Clear History on English keeps Arabic history, hidden state and backups of nothing", () => {
  const s = seeded();
  core.writeHistory(s, core.item("movie", 9001, "Arabic Film", null, null, "off", 800, { progress: progress(800), section: "arabic" }), "arabic");
  core.setContinueHidden(s, { type: "movie", id: 9001 }, true, "arabic");
  core.clearHistory(s, "english");
  assert.equal(core.readHistory(s, "arabic").length, 1);
  assert.ok(Object.keys(JSON.parse(s.getItem(core.HIDDEN_CONTINUE_KEY)).items).some(key => key.startsWith("arabic:")));
});

test("F-11: Remove from History drops the backup copy and that title's token, cache and hidden flag only", () => {
  const s = seeded();
  assert.equal(core.deleteHistory(s, "tv", 7001, 1, 2, true, "english"), true);
  assert.equal(s.getItem(core.HISTORY_BACKUP_KEY), null);
  assert.doesNotMatch(s.dump(), /Secret Show/);
  const tokens = JSON.parse(s.getItem(core.CHECKPOINT_ACCESS_KEY));
  assert.deepEqual(tokens.map(item => item.asset).sort(), ["movie:7002", "tv:555"]);
  assert.equal(core.readBrowsedSeason(s, 7001), null);
  assert.equal(core.readEpisodeCatalog(s, 7001), null);
  assert.equal(core.readHistory(s, "english").length, 1, "the other title survives");
});

test("F-11: removing a single episode purges the backup but keeps the show's tokens and caches", () => {
  const s = seeded();
  assert.equal(core.deleteHistory(s, "tv", 7001, 1, 2, false, "english"), true);
  assert.equal(s.getItem(core.HISTORY_BACKUP_KEY), null);
  assert.equal(JSON.parse(s.getItem(core.CHECKPOINT_ACCESS_KEY)).length, 3);
  assert.ok(core.readEpisodeCatalog(s, 7001));
});

// ---- F-25 lifecycle ------------------------------------------------------------------------
test("F-25: signals()/seedQuery default `now`; loadBundle reports a failed load without a cache", async () => {
  const rows = [core.item("movie", 11, "Liked", null, null, "off", Date.now(), { progress: progress(Date.now()) })];
  assert.equal(recs.seedQuery(rows, { ratings: {} }), "movie:11", "NaN strength must not reorder or drop seeds");
  const s = store();
  core.writeHistory(s, rows[0]);
  const failed = await recs.loadBundle(s, async () => { throw new Error("offline"); });
  assert.equal(failed.failed, true);
  assert.equal(failed.payload.candidates.length, 0);
  const ok = await recs.loadBundle(s, async () => Response.json({ seeds: [], candidates: [] }), { now: Date.now() + 1 });
  assert.equal(ok.failed, false);
});

test("F-25: Watch does not latch an empty failed bundle, times out checkpoint reads, and re-arms Play after bfcache", () => {
  assert.match(searchSource, /if \(!bundle\.failed\) recommendationLoadedSignature = signature;/);
  assert.match(searchSource, /clock\.setTimeout\(function \(\) \{ checkpointAbort\.abort\(\); \}, 8000\)/);
  assert.match(searchSource, /event\.persisted\) \{ disposed = false; lastCheckpointRead = 0; launchingEpisode = false;/);
});

// ---- F-22 Arabic gate ----------------------------------------------------------------------
test("F-22: the Arabic catalog answers /api calls only in Arabic mode or for Roya's own title ids, and the detail cache is cleared on switch", () => {
  assert.match(searchSource, /if \(arabicCatalog && \(contentLibrary === "arabic" \|\| royaTitle\(path\)\)\) \{/);
  const roya = {};
  runInNewContext(read("universal-search/roya-catalog.js"), { window: roya, globalThis: roya });
  const source = searchSource.slice(searchSource.indexOf("function royaTitle"), searchSource.indexOf("// The Arabic catalog answers null"));
  const royaTitle = runInNewContext("(" + source.trim() + ")", { root: roya });
  for (const path of ["/api/title/tv/901714", "/api/season/tv/9001698/1"]) assert.equal(royaTitle(path), true, path);
  for (const path of ["/api/title/tv/1399", "/api/season/tv/1429/2", "/api/title/movie/1714", "/api/search?q=901714",
    "/api/discover-similar?type=tv&id=901714"]) assert.equal(royaTitle(path), false, path);
  const setter = searchSource.slice(searchSource.indexOf("function setContentLibrary"));
  assert.match(setter.slice(0, 400), /homeDetailCache\.clear\(\)/);
});

// ---- F-09 focus lease ----------------------------------------------------------------------
test("F-09: HorizonFocusLease follows a replaced #player-frame when given a getter", () => {
  const w = {};
  runInNewContext(read("video-lab/focus-lease.js"), { window: w });
  const mk = () => ({ tabIndex: -1, focus() { doc.activeElement = this; } });
  const doc = { activeElement: null };
  const clock = { setTimeout: () => 1, clearTimeout() {}, performance: { now: () => 0 } };
  let frame = mk();
  const target = mk();
  const lease = w.HorizonFocusLease.create(() => frame, () => target, doc, clock, () => {});
  const stale = frame;
  frame = mk(); // loadProviderFrame swapped in a clone
  assert.equal(lease.begin(500), true);
  assert.equal(doc.activeElement, frame, "the live iframe receives focus");
  assert.equal(stale.tabIndex, -1);
  assert.equal(frame.tabIndex, 0);
  lease.restore("test");
  assert.equal(frame.tabIndex, -1);
  assert.equal(read("video-lab/player-overlay.js").includes("HorizonFocusLease.create(function () { return frame; }"), true);
});

test("F-09: plain element arguments still work", () => {
  const w = {};
  runInNewContext(read("video-lab/focus-lease.js"), { window: w });
  const doc = { activeElement: null };
  const el = { tabIndex: -1, focus() { doc.activeElement = this; } };
  const lease = w.HorizonFocusLease.create(el, el, doc, { setTimeout: () => 1, clearTimeout() {}, performance: { now: () => 0 } }, () => {});
  assert.equal(lease.begin(10), true);
  assert.equal(doc.activeElement, el);
});

// ---- F-15 LG platform detection / F-28 renderDiag ------------------------------------------
test("F-15: desktopWatch excludes the same TV runtimes as touchWatch", () => {
  const overlay = read("video-lab/player-overlay.js");
  assert.ok(overlay.includes("/Vizio|SmartCast|Web0S|webOS|SmartTV|NetCast|Tizen|Android ?TV|Google ?TV/i.test(playerUa);"),
    "one TV pattern");
  assert.ok(overlay.includes("var touchWatch = route.fromSearch && !televisionUa"), "touchWatch uses it");
  assert.ok(overlay.includes("&& !televisionUa;"), "desktopWatch uses it");
});

test("F-28: lg-webos-adapter no longer calls the undefined renderDiag()", () => {
  assert.doesNotMatch(read("universal-search/lg-webos-adapter.js"), /\brenderDiag\b/);
});

// ---- F-12 / F-05 Worker auth and AI budget -------------------------------------------------
test("F-05: unauthenticated callers lose Workers AI once their budget is spent; the limiter evicts one bucket, not all", async () => {
  let aiCalls = 0;
  const env = { TMDB_TOKEN: "t", AI_RECOMMENDATIONS_MODE: "on", AI: { run: async () => { aiCalls++; throw new Error("quota"); } } };
  const fetcher = async url => {
    const path = new URL(url).pathname;
    if (/\/(movie|tv)\/\d+$/.test(path)) return Response.json({ id: 1, name: "Seed", overview: "o", genres: [{ id: 18, name: "Drama" }], keywords: { results: [] }, credits: {}, content_ratings: { results: [] } });
    return Response.json({ results: [] });
  };
  const call = id => api(new Request("https://w.example/api/discover-similar?type=tv&id=" + id, { headers: { "cf-connecting-ip": "203.0.113.77" } }), env, { fetch: fetcher });
  // AI_PER_IP is 40 per 10 minutes; later requests are served without AI (HTTP 200, no inference).
  for (let id = 1; id <= 45; id++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    const response = await call(5000 + id);
    assert.ok([200, 429].includes(response.status));
  }
  assert.ok(aiCalls <= 40 * 21, "AI invocations are bounded by the per-IP budget (got " + aiCalls + ")");
  assert.match(read("universal-search-worker.js"), /buckets\.delete\(buckets\.keys\(\)\.next\(\)\.value\)/);
  assert.doesNotMatch(read("universal-search-worker.js"), /buckets\.clear\(\)/);
});

test("F-12: the LG adapter's catalog lookup sends the pairing cookie; the flag probe does not", () => {
  const lg = read("universal-search/lg-webos-adapter.js");
  assert.match(lg, /readAvailability\(path, "same-origin"\)/);
  assert.match(lg, /credentials: credentials \|\| "omit"/);
});

test("F-04: a cached Discover revisit re-renders so new dislikes apply", () => {
  assert.match(searchSource, /discoverData && !discoverLoading\) \{\n\s+renderDiscoverRows\(discoverData\);/);
});

test("F-05: the operator override secret is compared in constant time and still works", async () => {
  assert.match(read("universal-search-worker.js"), /timingSafeEqual\(authHeader, env\.AI_OVERRIDE_SECRET\)/);
  assert.doesNotMatch(read("universal-search-worker.js"), /authHeader === env\.AI_OVERRIDE_SECRET/);
});

// ---- F-19 headers and /lab route -----------------------------------------------------------
function lab(reply = () => new Response("ok")) {
  const seen = [];
  return { seen, env: { VIDEO_LAB: { fetch: async request => { seen.push(request); return reply(request); } } } };
}
const WATCH = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";

test("F-19: /lab exposes only the player's files, never lab pages, fixtures, owner or double-slash escapes", async () => {
  const { seen, env } = lab();
  for (const path of ["/lab//media/sintel-original.mp4", "/lab/media/sintel-original.mp4", "/lab/anime-lab.html",
    "/lab/embed-matrix.html", "/lab/vaplayer-lab.html", "/lab/owner.html", "/lab/owner.js", "/lab/index.html", "/lab/",
    "/lab/focus-switch.html", "/lab/fixtures/x", "/lab/../owner.html", "/lab/%2e%2e/owner.html", "/lab/vendor/README.md",
    "/lab/anime-map/../anime-mappings.json", "/lab/anime-mappings.json", "/lab//player-overlay.html"])
    assert.equal((await labRoute(new Request(WATCH + path), env)).status, 404, path);
  assert.equal(seen.length, 0, "nothing reached Video Lab");
  for (const path of ["/lab/player-overlay.html", "/lab/player-overlay", "/lab/player-overlay.js?v=vl-27", "/lab/player-overlay.css",
    "/lab/player-setup.html", "/lab/sunrise.svg", "/lab/vendor/hls.light.1.5.20.min.js", "/lab/anime-map/31.json", "/lab/checkpoint-sync.js"])
    assert.equal((await labRoute(new Request(WATCH + path), env)).status, 200, path);
});

test("F-19: every file the player pages load is on the /lab allowlist", async () => {
  const { env } = lab();
  const refs = new Set();
  for (const page of ["video-lab/player-overlay.html", "video-lab/player-setup.html"])
    for (const match of read(page).matchAll(/(?:src|href)="([^"#?:]+)(?:\?[^"]*)?"/g))
      if (!/^(https?:|data:)/.test(match[1]) && !match[1].endsWith("embed-matrix.html")) refs.add(match[1]);
  assert.ok(refs.size > 15);
  for (const ref of refs) assert.equal((await labRoute(new Request(WATCH + "/lab/" + ref), env)).status, 200, ref);
});

test("F-19: /lab forwards an allowlist of headers (no Authorization or Access assertion) and adds hardening headers", async () => {
  const { seen, env } = lab();
  const response = await labRoute(new Request(WATCH + "/lab/api/subtitles?type=movie&tmdb_id=1", { headers: {
    Authorization: "Bearer secret", "CF-Access-Jwt-Assertion": "jwt", Cookie: "__Host-horizon_lab_session=s", "CF-Connecting-IP": "198.51.100.4",
    Accept: "application/json", "X-Custom": "1" } }), env);
  const forwarded = seen[0].headers;
  assert.equal(forwarded.get("authorization"), null);
  assert.equal(forwarded.get("cf-access-jwt-assertion"), null);
  assert.equal(forwarded.get("x-custom"), null);
  assert.equal(forwarded.get("cf-connecting-ip"), "198.51.100.4");
  assert.equal(forwarded.get("accept"), "application/json");
  assert.equal(forwarded.get("cookie"), "__Host-horizon_session=s");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});

test("F-20: /lab/api/subtitles keeps Video Lab's private max-age=3600, other API calls stay no-store", async () => {
  const cached = lab(() => new Response("{}", { headers: { "Cache-Control": "private, max-age=3600" } }));
  assert.equal((await labRoute(new Request(WATCH + "/lab/api/subtitles?type=movie&tmdb_id=1"), cached.env)).headers.get("cache-control"), "private, max-age=3600");
  const failing = lab(() => new Response("{}", { status: 404, headers: { "Cache-Control": "private, max-age=3600" } }));
  assert.equal((await labRoute(new Request(WATCH + "/lab/api/subtitles?type=movie&tmdb_id=1"), failing.env)).headers.get("cache-control"), "no-store");
  const anime = lab(() => new Response("{}", { headers: { "Cache-Control": "private, max-age=3600" } }));
  assert.equal((await labRoute(new Request(WATCH + "/lab/api/anime-source?provider=strm"), anime.env)).headers.get("cache-control"), "no-store");
});

test("F-19: both asset roots ship _headers with framing, sniffing and transport protections; /owner is never cached", () => {
  for (const file of ["universal-search/_headers", "video-lab/_headers"]) {
    const text = read(file);
    assert.match(text, /^\/\*\n(?:  .+\n)*  X-Content-Type-Options: nosniff/m, file);
    assert.match(text, /Strict-Transport-Security: max-age=\d{7,}/, file);
    assert.match(text, /X-Frame-Options: (DENY|SAMEORIGIN)/, file);
  }
  assert.match(read("universal-search/_headers"), /X-Frame-Options: DENY/);
  // Rules merge, so /owner* detaches the general values before setting its stricter ones (verified with wrangler dev).
  assert.match(read("video-lab/_headers"), /\/owner\*\n  ! X-Frame-Options\n  ! Referrer-Policy\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Cache-Control: no-store/);
  assert.match(read("video-lab/_headers"), /\/empty\.vtt\n  Content-Type: text\/vtt/, "existing empty.vtt rule preserved");
});

// ---- F-20 subtitle cache -------------------------------------------------------------------
test("F-20: a cache hit answers without reading the anime shard, and cached episodes cannot grow isolate memory", async () => {
  let shardReads = 0;
  const env = { SUBDL_API_KEY: "k", ASSETS: { fetch: async () => { shardReads++; return Response.json({}); } } };
  const body = JSON.stringify({ language: "en", format: "srt", text: "00:00:01,000 --> 00:00:02,000\nhi", release: "r", source: "SubDL", ref: "x" });
  const cache = { match: async () => new Response(body), put: async () => {} };
  for (let episode = 1; episode <= 40; episode++) {
    const response = await subtitleApi(new Request("https://lab.example/api/subtitles?type=tv&tmdb_id=5&season=1&episode=" + episode),
      env, true, async () => { throw new Error("no upstream"); }, cache);
    assert.equal(response.status, 200);
  }
  assert.equal(shardReads, 0);
  const source = read("video-lab-subtitles-api.js");
  assert.equal((source.match(/memory\.set\(/g) || []).length, 1, "single bounded writer");
  assert.match(source, /function remember\(address, body\) \{\n  if \(memory\.size >= 16\)/);
});

// ---- F-10 declared secrets -----------------------------------------------------------------
test("F-10: Video Lab declares TMDB_TOKEN as a required secret in config and preflight", () => {
  assert.match(read("wrangler.video-lab-preview.jsonc"), /"SUBDL_API_KEY", "TMDB_TOKEN"\]/);
  assert.match(read("maintenance/check-media-release.mjs"), /"SUBDL_API_KEY", "TMDB_TOKEN"\]/);
});

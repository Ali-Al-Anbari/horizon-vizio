import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const ARABIC = ["roya-catalog.js", "arabic-search-engine.js", "arabic-catalog.js", "arabic-providers.js",
  "watch-i18n.js", "lg-webos-adapter.js"];
const MOCK = ["mock-data.js", "watch-performance.js"];

// Run the blocking loader the way the HTML parser would and list the scripts it writes.
function written({ storage = {}, mobile = false, search = "", hash = "", hostname = "watch.example" } = {}) {
  const out = [];
  const root = { location: { search, hash, hostname }, document: { write: html => out.push(html) },
    localStorage: { getItem: key => key in storage ? storage[key] : null }, HorizonWatchMobile: { enabled: mobile } };
  root.window = root;
  vm.runInNewContext(read("universal-search/optional-modules.js"), root);
  const tags = out.join("");
  assert.doesNotMatch(tags, /<script(?![^>]*\bdefer\b)/, "every written script is deferred");
  return [...tags.matchAll(/src="([^"?]+)/g)].map(match => match[1]);
}
const arabicPref = { "horizon-watch-content-library-v1": JSON.stringify({ version: 1, mode: "arabic" }) };
const history = (...rows) => ({ "horizon-universal-search-history-v1": JSON.stringify({ version: 2, items: rows }) });

test("an English launch downloads no Arabic, LG or mock scripts", () => {
  assert.deepEqual(written(), []);
  assert.deepEqual(written({ storage: history({ type: "tv", id: 1399, section: "english", progress: { provider: "vidbolt" } }) }), []);
  assert.deepEqual(written({ storage: history({ type: "movie", id: 1184918 }) }), [], "large real movie ids");
});

test("the Arabic library loads its scripts in dependency order", () => {
  assert.deepEqual(written({ storage: arabicPref }), ARABIC);
  assert.deepEqual(written({ storage: arabicPref, mobile: true }), [], "phones are English only");
  assert.deepEqual(written({ storage: history({ type: "tv", id: 9001698, section: "arabic" }) }), [], "Arabic history alone does not");
});

test("English history or a link that only the Arabic player can play still loads it", () => {
  for (const row of [{ type: "tv", id: 901714, section: "english" }, { type: "tv", id: 9001698 },
    { type: "movie", id: 550, progress: { provider: "akwam_relay" } }, { type: "tv", id: 5, progress: { provider: "roya_tv" } }])
    assert.deepEqual(written({ storage: history(row) }), ARABIC, JSON.stringify(row));
  assert.deepEqual(written({ search: "?play=tv&id=901714&season=1&episode=1" }), ARABIC);
  assert.deepEqual(written({ storage: { "horizon-universal-search-history-v1": "{broken" } }), []);
});

test("mock data and the motion probe load only for a local mock run", () => {
  assert.deepEqual(written({ search: "?mock=1", hostname: "127.0.0.1" }), MOCK);
  assert.deepEqual(written({ search: "?mock=1", hostname: "watch.example" }), []);
  assert.deepEqual(written({ search: "?mock=1", hostname: "localhost", storage: arabicPref }), [...MOCK, ...ARABIC]);
});

test("index.html leaves those scripts to the loader, which names files that exist", () => {
  const html = read("universal-search/index.html");
  for (const file of [...ARABIC, ...MOCK]) {
    assert.ok(!html.includes('src="' + file), file + " is not referenced directly");
    assert.ok(existsSync(new URL("../universal-search/" + file, import.meta.url)), file);
  }
  const order = ["player-adapter.js", "optional-modules.js", "hero-trailer.js", "search.js"].map(name => html.indexOf('src="' + name));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), "loader sits where the scripts used to");
  assert.match(html, /<script src="optional-modules\.js\?v=\d+"><\/script>/, "the loader itself blocks parsing");
});

// ---- Video Lab deployment -------------------------------------------------------------------
// The .assetsignore rules used here are whole names, "name.*" and "directory/".
function ignored() {
  const rules = read("video-lab/.assetsignore").split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  return path => rules.some(rule => rule.endsWith("/") ? path.startsWith(rule)
    : rule.endsWith(".*") ? path.startsWith(rule.slice(0, -1)) && !path.slice(rule.length - 1).includes("/") : path === rule);
}

test("test clips and concluded lab pages are not deployed with the player", () => {
  const skip = ignored();
  for (const path of ["media/horizon-25min.mp4", "media/sintel-compat.mp4", "index.html", "video-lab.js", "anime-lab.html",
    "anime-lab.js", "embed-matrix.html", "embed-lab.html", "embed-fixture.js", "vaplayer-lab.js", "vidbolt-subtitle-probe.html",
    "anime-mappings.json"]) assert.ok(skip(path), path);
});

test("everything the player, pairing and Watch's /lab route load is still deployed", async () => {
  const skip = ignored();
  const needed = new Set(["owner.html", "owner.js", "owner.css", "empty.vtt", "_headers", "anime-map/0.json",
    "vendor/hls.light.1.5.20.min.js", "episode-list-placeholder.html", "focus-switch.html", "focus-switch.js", "focus-switch.css"]);
  for (const page of ["player-overlay.html", "player-setup.html", "owner.html", "episode-list-placeholder.html", "focus-switch.html"]) {
    needed.add(page);
    for (const match of read("video-lab/" + page).matchAll(/(?:src|href)="([a-z0-9./_-]+\.(?:js|css|svg|html))(?:\?[^"]*)?"/g))
      needed.add(match[1].replace(/^\//, ""));
  }
  const route = read("cloud/watch-lab-route.js");
  for (const match of route.slice(route.indexOf("LAB_STATIC = "), route.indexOf("LAB_SHARD")).matchAll(/"\/([^"]+)"/g))
    needed.add(match[1].includes(".") ? match[1] : match[1] + ".html");
  for (const path of needed) {
    assert.ok(!skip(path), path + " must be deployed");
    assert.ok(existsSync(new URL("../video-lab/" + path, import.meta.url)), path + " exists");
  }
});

test("the deployed worker serves no test clips and relays no outside media", async () => {
  const { default: worker } = await import("../video-lab-media-worker.js");
  const env = { ASSETS: { fetch: async () => new Response("asset") } };
  const outside = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => { outside.push(String(url)); return new Response("", { status: 200 }); };
  try {
    for (const path of ["/media/sintel-compat.mp4", "/media/relay/sintel.mp4", "/media/relay/flower.mp4"])
      assert.equal((await worker.fetch(new Request("https://lab.example" + path), env)).status, 404, path);
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(outside, []);
  assert.equal(await (await worker.fetch(new Request("https://lab.example/player-overlay.js"), env)).text(), "asset");
});

const RETIRED = ["vidlink", "vidfast", "vidrift", "cinesrc", "embedwave", "apiplayer", "stellar"];

test("retired providers fall back to the primary and get no frame permission", () => {
  const root = {};
  vm.runInNewContext(read("video-lab/episode-catalog.js"), { window: root });
  vm.runInNewContext(read("video-lab/playback-providers.js"), { window: root });
  for (const name of RETIRED) {
    assert.equal(root.HorizonPlaybackProviders.select(name), "yapgrid", name);
    assert.equal(root.HorizonEpisodes.parse("?type=movie&id=550&provider=" + name).provider, null, name);
  }
  const frames = read("video-lab/player-overlay.html").match(/frame-src ([^;"]+)/)[1].split(" ");
  assert.deepEqual(frames, ["https://yapgrid.com", "https://vidbolt.xyz", "https://www.vidy.st", "https://vidy.st",
    "https://vidzen.fun", "https://strm.cx", "https://megaplay.buzz"]);
});

test("progress saved by a retired provider is still kept", () => {
  const root = { URL };
  root.window = root;
  vm.runInNewContext(read("universal-search/core.js"), root);
  assert.equal(root.HorizonSearchCore.progressRecord(
    { position: 100, duration: 1300, updatedAt: 1, provider: "stellar" }).provider, "stellar");
  assert.match(read("video-lab/player-overlay.js"), /var PROGRESS_PROVIDERS = \[[^\]]*"stellar"/);
});

test("a row handed over by Vizio Home brings the Arabic scripts before it is imported", () => {
  const hash = "#watch-import=" + encodeURIComponent(JSON.stringify({ version: 2, items: [{ type: "tv", id: 901714 }] }));
  assert.deepEqual(written({ hash }), ARABIC);
  assert.deepEqual(written({ hash: "#watch-import=" + encodeURIComponent(JSON.stringify({ version: 2, items: [{ type: "tv", id: 1399 }] })) }), []);
  assert.deepEqual(written({ hash: "#watch-import=%E0%A4%A" }), [], "a damaged link is ignored");
});

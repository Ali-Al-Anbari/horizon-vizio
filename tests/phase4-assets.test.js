import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const ARABIC = ["roya-catalog.js", "arabic-search-engine.js", "arabic-catalog.js", "arabic-providers.js",
  "watch-i18n.js", "lg-webos-adapter.js"];
const MOCK = ["mock-data.js", "watch-performance.js"];

// Run the blocking loader the way the HTML parser would and list the scripts it writes.
function written({ storage = {}, mobile = false, search = "", hostname = "watch.example" } = {}) {
  const out = [];
  const root = { location: { search, hostname }, document: { write: html => out.push(html) },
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
  assert.match(html, /<script src="optional-modules\.js\?v=1"><\/script>/, "the loader itself blocks parsing");
});

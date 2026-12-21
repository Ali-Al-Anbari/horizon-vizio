// Reproducible benchmark: Watch Details/Episodes with a very long season on a TV profile.
//   node maintenance/benchmarks/watch-long-season.mjs [episodes=500] [cpuRate=6]
// Needs playwright-core and Google Chrome. Everything is served from the repository; no network is used.
// Reports the cost of opening the season and of remote-key navigation inside it. Emulated Chrome, not a TV.
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const count = Number(process.argv[2]) || 500;
const cpuRate = Number(process.argv[3]) || 6;
// WATCH_ROOT points at another copy of universal-search/ (for example a `git archive` of an older commit) to compare against.
const assets = process.env.WATCH_ROOT ? new URL("file://" + process.env.WATCH_ROOT.replace(/\/?$/, "/")) : new URL("../../universal-search/", import.meta.url);
const origin = "http://watch.test";
const show = { type: "tv", id: 7, title: "Fixture Show", date: "2020-01-01", overview: "A fixture. ".repeat(30), genres: ["Drama"],
  seasons: [{ number: 1, count, name: "Season 1" }], cast: ["One", "Two"], creators: ["Three"], networks: ["Four"], status: "Returning", rating: "TV-14" };
const episodes = Array.from({ length: count }, (_, i) => ({ number: i + 1, title: "Episode " + (i + 1), overview: "Plot.",
  date: "2020-01-01", still: "/still" + (i + 1) + ".jpg" }));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
  userAgent: "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast" });
const images = [];
await page.addInitScript(() => {
  window.__c = { getItem: 0, parse: 0, rects: 0 };
  window.__keys = {};
  const getItem = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) { window.__c.getItem += 1; window.__keys[key] = (window.__keys[key] || 0) + 1; return getItem.call(this, key); };
  const parse = JSON.parse;
  JSON.parse = function () { window.__c.parse += 1; return parse.apply(this, arguments); };
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { window.__c.rects += 1; return rect.call(this); };
});
await page.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.origin === "https://image.tmdb.org") { images.push(url.pathname.split("/")[3]); return route.fulfill({ contentType: "image/png", body: png }); }
  if (url.origin !== origin) return route.abort();
  if (url.pathname === "/api/search") return route.fulfill({ json: { results: [show] } });
  if (url.pathname === "/api/title/tv/7") return route.fulfill({ json: show });
  if (url.pathname.startsWith("/api/season/")) return route.fulfill({ json: { episodes } });
  if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
  const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), assets));
  return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
const counters = () => page.evaluate(() => ({ ...window.__c }));
const reset = () => page.evaluate(() => { window.__c = { getItem: 0, parse: 0, rects: 0 }; window.__keys = {}; });

await page.goto(origin);
await page.locator("#search-toggle").click();
await page.locator("#query").fill("fixture");
const card = page.locator("#results button").first();
await card.waitFor();
await page.waitForTimeout(500);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });

await reset();
const before = await metrics();
const nodesBefore = await page.evaluate(() => document.getElementsByTagName("*").length);
const t0 = Date.now();
await card.click();
await page.waitForFunction(() => document.querySelectorAll("#episode-list .episode-play").length > 0, null, { timeout: 60000 });
const opened = Date.now() - t0;
await page.waitForTimeout(300);
const afterOpen = await metrics();
const open = await counters();
const openKeys = await page.evaluate(() => window.__keys);
const nodes = await page.evaluate(() => ({ total: document.getElementsByTagName("*").length,
  cards: document.querySelectorAll("#episode-list .episode-play").length,
  images: document.querySelectorAll("#episode-list img").length }));
const imageKinds = [...new Set(images)];

// Remote navigation inside the list.
await page.locator("#episode-list .episode-play").first().focus();
await reset();
const navBefore = await metrics();
const presses = 10;
const pressStart = Date.now();
for (let i = 0; i < presses; i += 1) await page.keyboard.press("ArrowRight");
const right = { ms: Date.now() - pressStart, ...(await counters()) };
const navAfter = await metrics();
await reset();
const focusAfterRight = await page.evaluate(() => document.activeElement.dataset.episode);
const columnsInView = await page.evaluate(() => {
  const cards = [...document.querySelectorAll("#episode-list .episode-play")];
  const top = cards[0].getBoundingClientRect().top;
  return cards.filter(card => Math.abs(card.getBoundingClientRect().top - top) < 2).length;
});
await reset();
for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowDown");
const down = await counters();
const focusedEpisode = await page.evaluate(() => document.activeElement.dataset.episode);

const ms = key => (((navAfter[key] - navBefore[key]) * 1000)).toFixed(1);
console.log(JSON.stringify({
  episodes: count, cpuThrottle: cpuRate + "x",
  openSeason: { wallMs: opened, layoutMs: ((afterOpen.LayoutDuration - before.LayoutDuration) * 1000).toFixed(0),
    scriptMs: ((afterOpen.ScriptDuration - before.ScriptDuration) * 1000).toFixed(0),
    localStorageGetItem: open.getItem, localStorageKeys: openKeys, jsonParse: open.parse, domNodesAdded: nodes.total - nodesBefore, domNodes: nodes.total,
    episodeCards: nodes.cards, episodeImages: nodes.images, stillRequests: images.length, tmdbImageSizes: imageKinds },
  tenArrowRight: { wallMs: right.ms, getBoundingClientRect: right.rects, perKey: (right.rects / presses).toFixed(1),
    forcedLayouts: navAfter.LayoutCount - navBefore.LayoutCount, layoutMs: ms("LayoutDuration"), scriptMs: ms("ScriptDuration") },
  threeArrowDown: { getBoundingClientRect: down.rects, columnsInView, focusAfterRight, focusedEpisode },
}, null, 2));
await browser.close();

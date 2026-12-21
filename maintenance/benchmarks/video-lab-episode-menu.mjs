// Reproducible benchmark: the in-player episode drawer with a very long season on a TV profile.
//   node maintenance/benchmarks/video-lab-episode-menu.mjs [episodes=500] [cpuRate=6]
// Needs playwright-core and Google Chrome. Served from the repository with a stand-in provider and catalog.
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const count = Number(process.argv[2]) || 500;
const cpuRate = Number(process.argv[3]) || 6;
const lab = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
// VIDEO_LAB_ROOT points at another copy of video-lab/ (for example a `git archive` of an older commit) to compare against.
const root = process.env.VIDEO_LAB_ROOT ? new URL("file://" + process.env.VIDEO_LAB_ROOT.replace(/\/?$/, "/")) : new URL("../../video-lab/", import.meta.url);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const episodes = Array.from({ length: count }, (_, i) => ({ number: i + 1, title: "Episode title " + (i + 1), date: "2009-03-18",
  runtime: 22, still: "/still" + (i + 1) + ".jpg", overview: "A description long enough to wrap onto a second line in the drawer. ".repeat(2) }));

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" });
await page.addInitScript(() => {
  window.__c = { getItem: 0, parse: 0, rects: 0 };
  const getItem = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) { window.__c.getItem += 1; return getItem.call(this, key); };
  const parse = JSON.parse;
  JSON.parse = function () { window.__c.parse += 1; return parse.apply(this, arguments); };
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { window.__c.rects += 1; return rect.call(this); };
  if (location.origin.includes("video-lab") && !localStorage.getItem("seeded")) {
    localStorage.setItem("seeded", "1");
    const items = [];
    for (let e = 1; e < 40; e += 1) items.push({ identity: "tv:2190:2:" + e, position: 600, duration: 1320, updatedAt: 1, provider: "vidbolt", completed: e % 2 === 0 });
    localStorage.setItem("horizon-video-lab-progress-v1", JSON.stringify({ version: 1, items }));
  }
});
await page.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.origin === "https://vidbolt.xyz") return route.fulfill({ contentType: "text/html", body: "<body style='background:#234'></body>" });
  if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/png", body: png });
  if (url.origin === watch && /^\/api\/(title|season)\//.test(url.pathname)) {
    const season = /season\/tv\/2190\/(\d+)$/.exec(url.pathname);
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: season
      ? { number: Number(season[1]), episodes } : { seasons: [{ number: 1 }, { number: 2 }, { number: 3 }] } });
  }
  if (url.origin !== lab || url.pathname.startsWith("/api/")) return route.abort();
  return route.fulfill({ path: fileURLToPath(new URL("." + url.pathname, root)) }).catch(() => route.fulfill({ status: 404, body: "" }));
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
const counters = () => page.evaluate(() => ({ ...window.__c }));
const reset = () => page.evaluate(() => { window.__c = { getItem: 0, parse: 0, rects: 0 }; });
await page.goto(lab + "/player-overlay.html?showId=2190&season=2&episode=9&provider=vidbolt&from=search&name=South%20Park");
await page.waitForFunction(() => document.getElementById("episode-caption").textContent.includes("Episode title"));
await page.keyboard.press("ArrowUp");
await page.locator("#episodes").focus();
await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
await reset();
const nodesBefore = await page.evaluate(() => document.getElementsByTagName("*").length);
const before = await metrics();
const t0 = Date.now();
await page.keyboard.press("Enter");
await page.waitForFunction(n => document.querySelectorAll(".episode-row").length >= n || document.querySelectorAll(".episode-row").length > 0 && document.activeElement.classList.contains("episode-row"), count, { timeout: 60000 });
const wall = Date.now() - t0;
const after = await metrics();
const open = await counters();
const rows = await page.evaluate(() => ({ rows: document.querySelectorAll(".episode-row").length, nodes: document.getElementsByTagName("*").length }));
const imageRequests = await page.evaluate(() => performance.getEntriesByType("resource").filter(e => e.name.includes("image.tmdb.org")).length);
await reset();
const navBefore = await metrics();
const start = Date.now();
for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowDown");
const down = { ms: Date.now() - start, ...(await counters()) };
const navAfter = await metrics();
const focused = await page.evaluate(() => document.activeElement.querySelector("strong") && document.activeElement.querySelector("strong").textContent);
console.log(JSON.stringify({
  episodes: count, cpuThrottle: cpuRate + "x",
  openDrawer: { wallMs: wall, layoutMs: ((after.LayoutDuration - before.LayoutDuration) * 1000).toFixed(0),
    scriptMs: ((after.ScriptDuration - before.ScriptDuration) * 1000).toFixed(0),
    localStorageGetItem: open.getItem, jsonParse: open.parse, domNodesAdded: rows.nodes - nodesBefore, rows: rows.rows, imageRequests },
  tenArrowDown: { wallMs: down.ms, getBoundingClientRect: down.rects, forcedLayouts: navAfter.LayoutCount - navBefore.LayoutCount,
    layoutMs: ((navAfter.LayoutDuration - navBefore.LayoutDuration) * 1000).toFixed(1),
    scriptMs: ((navAfter.ScriptDuration - navBefore.ScriptDuration) * 1000).toFixed(1), focused },
}, null, 2));
await browser.close();

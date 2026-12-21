// Reproducible benchmark: do listeners, DOM nodes or heap grow as a viewer keeps going Home → title → Home,
// or keeps switching provider and opening menus in the player?
//   node maintenance/benchmarks/watch-lifecycle.mjs [cycles=30]
// Emulated Chrome with a mocked API, not a phone or TV. Counts are read after a forced garbage collection.
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const cycles = Number(process.argv[2]) || 30;
const assets = new URL("../../universal-search/", import.meta.url);
const origin = "http://watch.test";
const shows = [1, 2, 3].map(id => ({ type: "tv", id, title: "Show " + id, date: "2020-01-01", overview: "A fixture.",
  genres: ["Drama"], seasons: [{ number: 1, count: 80, name: "Season 1" }], cast: ["One"], creators: ["Two"], networks: ["Three"],
  status: "Returning", rating: "TV-14" }));
const episodes = Array.from({ length: 80 }, (_, i) => ({ number: i + 1, title: "Episode " + (i + 1), overview: "Plot.",
  date: "2020-01-01", still: "/still" + (i + 1) + ".jpg" }));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, serviceWorkers: "block",
  userAgent: "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/png", body: png });
  if (url.origin !== origin) return route.abort();
  const title = url.pathname.match(/^\/api\/title\/tv\/(\d+)$/);
  if (url.pathname === "/api/search") return route.fulfill({ json: { results: shows } });
  if (title) return route.fulfill({ json: shows[title[1] - 1] });
  if (url.pathname.startsWith("/api/season/")) return route.fulfill({ json: { episodes } });
  if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
  const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), assets));
  return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
});
await page.goto(origin);
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const sample = async (cycle, page, cdp) => {
  await page.waitForTimeout(500);
  await cdp.send("HeapProfiler.collectGarbage");
  const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
  return { cycle, listeners: metrics.JSEventListeners, nodes: metrics.Nodes, heapKB: Math.round(metrics.JSHeapUsedSize / 1024) };
};
const samples = [];
for (let cycle = 1; cycle <= cycles; cycle += 1) {
  await page.locator("#search-toggle").click();
  // Not fill(): Chrome's undo stack keeps one detached text node per edit, which reads as a leak.
  await page.locator("#query").evaluate(q => { q.value = "show"; q.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.locator("#results button").nth(cycle % 3).click();
  await page.locator("#episode-list .episode-play").first().waitFor();
  await page.locator("#episode-list .episode-play").first().focus();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < 5 && await page.locator("#details-view:visible, #search-view:visible").count(); i += 1) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(60);
  }
  if (await page.locator("#details-view:visible, #search-view:visible").count()) throw new Error("did not get back Home");
  if (cycle === 3 || cycle % 10 === 0) samples.push(await sample(cycle, page, cdp));
}

const lab = new URL("../../video-lab/", import.meta.url);
const player = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
player.on("pageerror", error => errors.push(error.message));
await player.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
  const file = fileURLToPath(new URL("." + url.pathname, lab));
  return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ json: {} });
});
await player.goto(origin + "/player-overlay.html?showId=1396&season=1&episode=2&provider=vidbolt&from=search");
const playerCdp = await player.context().newCDPSession(player);
await playerCdp.send("Performance.enable");
const click = id => player.evaluate(id => document.getElementById(id).click(), id);
const playerSamples = [];
let switches = 0;
for (let cycle = 1; cycle <= cycles; cycle += 1) {
  for (const name of ["Vidy", "VidZen", "YapGrid", "VidBolt"]) {
    await player.keyboard.press("ArrowDown");
    await click("provider-choice");
    await player.locator("#provider-options button", { hasText: name }).evaluate(button => button.click());
    // A flat count means nothing if the clicks do nothing.
    await player.waitForFunction(name => document.getElementById("provider-indicator").textContent === name, name, { timeout: 2000 });
    switches += 1;
  }
  for (const id of ["subtitles", "diagnostics-open", "episodes"]) {
    await player.keyboard.press("ArrowDown");
    await click(id);
    const panel = { subtitles: "independent-subtitle-menu", "diagnostics-open": "diagnostics-panel", episodes: "episode-menu" }[id];
    await player.waitForFunction(panel => !document.getElementById(panel).hidden, panel, { timeout: 2000 });
    await player.keyboard.press("Escape");
  }
  if (cycle === 3 || cycle % 10 === 0) playerSamples.push(await sample(cycle, player, playerCdp));
}
await browser.close();
console.log(JSON.stringify({ cycles, watch: samples, player: playerSamples, providerSwitches: switches, errors }, null, 2));

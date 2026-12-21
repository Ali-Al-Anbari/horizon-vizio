// Reproducible benchmark: remote navigation on the Watch home (mock catalog) on a TV profile.
//   node maintenance/benchmarks/watch-home-focus.mjs [cpuRate=6]
// Counts layout reads and layouts per key press and per scroll of the rows area. Emulated Chrome, not a TV.
// WATCH_ROOT points at another copy of universal-search/ to compare against an older commit.
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const cpuRate = Number(process.argv[2]) || 6;
const assets = process.env.WATCH_ROOT ? new URL("file://" + process.env.WATCH_ROOT.replace(/\/?$/, "/")) : new URL("../../universal-search/", import.meta.url);
const origin = "http://127.0.0.1:4173";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
  userAgent: "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.addInitScript(() => {
  window.__rects = 0;
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { window.__rects += 1; return rect.call(this); };
});
await page.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/png", body: png });
  if (url.origin !== origin) return route.abort();
  if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
  const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), assets));
  return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
await page.goto(origin + "/index.html?mock=1&preview-history=multi-ratings");
await page.waitForFunction(() => !!window.HorizonUniversalSearch && document.querySelectorAll("#watch-continue-row .home-card").length > 0);
await page.waitForTimeout(800);
await page.locator("#watch-continue-row .home-card").first().focus();
await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });

async function measure(label, action) {
  await page.evaluate(() => { window.__rects = 0; });
  const before = await metrics();
  const start = Date.now();
  await action();
  await page.waitForTimeout(250);
  const after = await metrics();
  return { [label]: { rects: await page.evaluate(() => window.__rects), layouts: after.LayoutCount - before.LayoutCount,
    styleRecalcs: after.RecalcStyleCount - before.RecalcStyleCount,
    layoutMs: ((after.LayoutDuration - before.LayoutDuration) * 1000).toFixed(1), wallMs: Date.now() - start - 250 } };
}
const out = {};
Object.assign(out, await measure("tenArrowRight", async () => { for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight"); }));
Object.assign(out, await measure("fiveArrowDownThenUp", async () => {
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowDown");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowUp");
}));
Object.assign(out, await measure("twentyScrollEvents", async () => {
  for (let i = 0; i < 20; i += 1) {
    await page.evaluate(() => { const rows = document.getElementById("watch-rows-scroll"); rows.scrollTop += rows.scrollTop > 40 ? -9 : 9; });
    await page.waitForTimeout(20);
  }
}));
console.log(JSON.stringify({ cpuThrottle: cpuRate + "x", ...out, pageErrors: errors }, null, 2));
await browser.close();

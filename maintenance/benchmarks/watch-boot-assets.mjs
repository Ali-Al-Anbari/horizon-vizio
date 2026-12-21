// Reproducible benchmark: what a cold Watch launch downloads and runs, per kind of client.
//   node maintenance/benchmarks/watch-boot-assets.mjs [cpuRate=6] [runs=7]
// Emulated Chrome with a mocked API, not a phone or TV. gzip sizes are computed locally (level 9).
// WATCH_ROOT points at another copy of universal-search/ to compare against an older commit.
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const cpuRate = Number(process.argv[2]) || 6;
const runs = Number(process.argv[3]) || 7;
const assets = process.env.WATCH_ROOT ? new URL("file://" + process.env.WATCH_ROOT.replace(/\/?$/, "/")) : new URL("../../universal-search/", import.meta.url);
const origin = "http://127.0.0.1:4173";
const tv = "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast";
const profiles = {
  tvEnglish: { userAgent: tv, viewport: { width: 1920, height: 1080 } },
  lgEnglish: { userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/79.0 Safari/537.36", viewport: { width: 1920, height: 1080 } },
  phoneEnglish: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  tvArabic: { userAgent: tv, viewport: { width: 1920, height: 1080 }, arabic: true },
};

const browser = await chromium.launch({ channel: "chrome" });
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const out = {};
for (const [name, { arabic, ...options }] of Object.entries(profiles)) {
  const times = [], seen = new Map(), api = new Set();
  for (let run = 0; run < runs; run += 1) {
    const context = await browser.newContext({ ...options, serviceWorkers: "block" });
    const page = await context.newPage();
    if (arabic) await page.addInitScript(() => localStorage.setItem("horizon-watch-content-library-v1",
      JSON.stringify({ version: 1, mode: "arabic" })));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/")) { api.add(url.pathname); return route.fulfill({ json: {} }); }
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const file = fileURLToPath(new URL("." + path, assets));
      if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
      if (/\.(js|css)$/.test(path)) seen.set(path, readFileSync(file));
      return route.fulfill({ path: file });
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
    await page.goto(origin + "/index.html");
    await page.waitForFunction(() => !!(window.HorizonUniversalSearch && window.HorizonUniversalSearch.app));
    await page.waitForTimeout(600);
    await cdp.send("HeapProfiler.collectGarbage");
    const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
    times.push({ script: metrics.ScriptDuration * 1000, ready: await page.evaluate(() => performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd),
      heap: metrics.JSHeapUsedSize / 1024, listeners: metrics.JSEventListeners });
    await context.close();
  }
  const files = [...seen.values()];
  out[name] = { jsCssRequests: files.length,
    rawKB: +(files.reduce((sum, body) => sum + body.length, 0) / 1024).toFixed(1),
    gzipKB: +(files.reduce((sum, body) => sum + gzipSync(body, { level: 9 }).length, 0) / 1024).toFixed(1),
    arabicApiRequests: [...api].filter(path => path.startsWith("/api/arabic/")).length,
    scriptMs: +median(times.map(t => t.script)).toFixed(1), domReadyMs: +median(times.map(t => t.ready)).toFixed(0),
    heapKB: +median(times.map(t => t.heap)).toFixed(0), listeners: median(times.map(t => t.listeners)) };
}
await browser.close();
console.log(JSON.stringify({ cpuRate, runs, assets: assets.pathname, ...out }, null, 2));

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { chromium } from "playwright-core";

const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const lab = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const bolt = "https://vidbolt.xyz";
const vidy = "https://www.vidy.st";
const yapgrid = "https://yapgrid.com";
const assets = new URL("../", import.meta.url);
const watchUrl = watch + "/?mock=1";

// F-02: phones play same-origin through /lab/. Their checkpoints must reach the Worker (Origin = Watch),
// carry a #checkpoint token, and short pre-roll clocks must not overwrite local progress.
test("mobile same-origin /lab/ player writes accepted checkpoints and ignores pre-roll clocks", async () => {
  const folder = await mkdtemp(join(tmpdir(), "horizon-mobile-checkpoints-"));
  let browser, worker;
  try {
    execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run",
      "--outdir", folder, "--config", "wrangler.universal-search-preview.jsonc"], {
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(folder, "wrangler.log") }
    });
    const owner = (await readdir(folder)).filter(name => /-owner\.(html|css|js)$/.test(name));
    worker = new Miniflare(convertV4MiniflareOptions({
      modulesRoot: folder, modules: [{ type: "ESModule", path: join(folder, "watch-worker-entry.js") }]
        .concat(owner.map(name => ({ type: "Text", path: join(folder, name) }))),
      compatibilityDate: "2026-10-19", durableObjects: { LAUNCH_QUEUE: { className: "LaunchQueue", useSQLite: true } },
    }));
    await worker.ready;
    browser = await chromium.launch({ channel: "chrome" });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1" });
    const writes = [], statuses = [];
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if ([bolt, vidy, yapgrid].includes(url.origin) && req.isNavigationRequest())
        return route.fulfill({ html: "<!doctype html><title>Mock player</title>" });
      if (url.origin === "https://api.tvmaze.com") return route.fulfill({ json: [
        { id: 1, season: 13, number: 1, name: "The Ring", type: "regular", airdate: "2009-03-11" },
        { id: 2, season: 13, number: 2, name: "The Coon", type: "regular", airdate: "2009-03-18" } ] });
      if (url.origin === watch && url.pathname.startsWith("/api/playback-checkpoints/")) {
        const headers = await req.allHeaders();
        const res = await worker.dispatchFetch(req.url(), { method: req.method(), headers, body: req.postDataBuffer() });
        if (url.pathname.endsWith("/write")) { statuses.push(res.status); if (res.ok) writes.push(req.postDataJSON().items); }
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
      }
      if (url.origin !== watch) return route.abort();
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/lab/api/")) return route.fulfill({ status: 404, json: {} });
      const lab = url.pathname.startsWith("/lab/");
      const file = lab ? url.pathname.slice(4) : url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({ path: fileURLToPath(new URL((lab ? "video-lab" : "universal-search") + file, assets)) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    await page.clock.install({ time: Date.now() - 600000 });
    await page.goto(watchUrl);
    assert.equal(await page.evaluate(() => window.HorizonWatchMobile.enabled), true);
    await page.evaluate(() => window.HorizonUniversalSearch.app.openDetails({ type: "tv", id: 2190, title: "South Park", date: "1997-08-13" }));
    await page.clock.fastForward(1000);
    await page.evaluate(() => window.HorizonUniversalSearch.app.launchEpisode(13, 2));
    await page.waitForURL(url => url.origin === watch && url.pathname === "/lab/player-overlay.html");
    assert.match(new URL(page.url()).hash, /^#checkpoint=[a-f0-9]{32}$/);
    const frame = () => page.frames().find(item => item.url().startsWith(bolt + "/"));
    const send = async data => {
      const source = frame() || await page.waitForEvent("framenavigated", { predicate: item => item.url().startsWith(bolt + "/") });
      await source.waitForLoadState("domcontentloaded");
      await source.evaluate(({ data, origin }) => parent.postMessage(data, origin), { data, origin: watch });
    };
    const report = (time, duration = 1000) => send({ type: "timeupdate", time, duration });
    await page.locator("#touch-start").click(); // a phone loads VidBolt on the viewer's tap
    await send({ type: "play" });
    await report(30, 30); // pre-roll ad clock
    await report(99); await report(100);
    for (const time of [115, 130, 145]) { await page.clock.fastForward(15000); await report(time); }
    await page.clock.fastForward(16000);
    await report(410);
    for (let i = 0; i < 80 && !writes.flat().some(item => item.position === 410); i++) await new Promise(r => setTimeout(r, 50));
    assert.ok(writes.flat().some(item => item.identity === "tv:2190:13:2" && item.position === 410), "statuses " + statuses);
    assert.ok(statuses.every(status => status === 200), "every same-origin write accepted: " + statuses);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("horizon-video-lab-progress-v1") || "null"));
    assert.ok(stored.items.every(row => row.duration >= 600), "pre-roll clock never stored");
  } finally {
    await browser?.close();
    await worker?.dispose();
    await rm(folder, { recursive: true, force: true });
  }
});

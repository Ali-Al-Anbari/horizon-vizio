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

test("English checkpoints survive cross-origin page termination and rebuild Watch Resume", async () => {
  const folder = await mkdtemp(join(tmpdir(), "horizon-checkpoints-"));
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
      // The bundled local workerd supports 2026-10-19. The release dry run
      // still builds against the configured production date.
      compatibilityDate: "2026-10-19", durableObjects: { LAUNCH_QUEUE: { className: "LaunchQueue", useSQLite: true } },
    }));
    await worker.ready;
    browser = await chromium.launch({ channel: "chrome" });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 },
      userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" });
    const writes = [];
    let offline = false;
    await context.addInitScript(() => {
      window.seeks = [];
      window.addEventListener("message", event => {
        if (event.source === window.parent && event.data && event.data.type === "seek") window.seeks.push(event.data.time);
      });
    });
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if ([bolt, vidy, yapgrid].includes(url.origin) && req.isNavigationRequest())
        return route.fulfill({ html: "<!doctype html><title>Mock player</title>" });
      if (url.origin === "https://api.tvmaze.com") return route.fulfill({ json: [
        { id: 1, season: 13, number: 1, name: "The Ring", type: "regular", airdate: "2009-03-11" },
        { id: 2, season: 13, number: 2, name: "The Coon", type: "regular", airdate: "2009-03-18" },
        { id: 3, season: 13, number: 3, name: "Margaritaville", type: "regular", airdate: "2009-03-25" },
      ] });
      if (url.origin === watch && url.pathname.startsWith("/api/playback-checkpoints/")) {
        const headers = await req.allHeaders();
        const isWrite = req.method() === "POST" && url.pathname.endsWith("/write");
        if (isWrite && offline) return route.fulfill({ status: 503,
          headers: { "access-control-allow-origin": lab }, json: {} });
        const res = await worker.dispatchFetch(req.url(), { method: req.method(), headers, body: req.postDataBuffer() });
        if (isWrite) {
          assert.equal(res.status, 200);
          assert.equal(headers.cookie, undefined);
          writes.push(req.postDataJSON().items);
        }
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers),
          body: Buffer.from(await res.arrayBuffer()) });
      }
      if (![watch, lab].includes(url.origin)) return route.abort();
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: {} });
      const base = url.origin === watch ? "universal-search" : "video-lab";
      return route.fulfill({ path: fileURLToPath(new URL(base + (url.pathname === "/" ? "/index.html" : url.pathname), assets)) });
    });

    let page = await context.newPage();
    page.setDefaultTimeout(6500);
    await page.clock.install({ time: Date.now() - 600000 });
    await page.goto(watchUrl);
    await page.evaluate(() => {
      const app = window.HorizonUniversalSearch.app;
      const core = window.HorizonSearchCore;
      core.writeHistory(localStorage, core.item("tv", 2190, "South Park", 13, 2, "off", Date.now() - 1000,
        { section: "arabic", episodeTitle: "Arabic fixture",
          progress: { position: 34, duration: 600, updatedAt: Date.now() - 1000, provider: "akwam_relay" } }), "arabic");
      core.setContinueHidden(localStorage, { type: "tv", id: 2190 }, true, "english");
      app.openDetails({ type: "tv", id: 2190, title: "South Park", date: "1997-08-13" });
    });
    await page.clock.fastForward(1000);
    await page.evaluate(() => window.HorizonUniversalSearch.app.launchEpisode(13, 2));
    await page.waitForURL(url => url.origin === lab);
    assert.match(new URL(page.url()).hash, /^#checkpoint=[a-f0-9]{32}$/);
    function frame(provider = bolt) {
      return page.frames().find(frame => frame.url().startsWith(provider + "/"));
    }
    async function send(data, provider = bolt) {
      const source = frame(provider) || await page.waitForEvent("framenavigated", {
        predicate: frame => frame.url().startsWith(provider + "/")
      });
      await source.waitForLoadState("domcontentloaded");
      await source.evaluate(({ data, lab }) => parent.postMessage(data, lab), { data, lab });
    }
    const report = time => send({ type: "timeupdate", time, duration: 1000 });
    const local = seconds => page.waitForFunction(seconds => {
      const store = JSON.parse(localStorage.getItem("horizon-video-lab-progress-v1") || "null");
      return store && store.items.some(row => row.identity === "tv:2190:13:2" && row.position === seconds);
    }, seconds);
    const confirmed = async (position, id = "tv:2190:13:2", since = 0) => {
      for (let i = 0; i < 80; i++) {
        if (writes.slice(since).flat().some(item => item.identity === id && item.position === position)) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.fail("missing accepted checkpoint for " + id + " at " + position);
    };
    await send({ type: "play" });
    await report(99);
    await report(100);
    await local(100);
    await page.clock.fastForward(15000);
    await report(115);
    await local(115);
    assert.equal(writes.length, 0);
    for (const time of [130, 145]) {
      await page.clock.fastForward(15000);
      await report(time);
      await local(time);
    }
    await page.clock.fastForward(16000);
    await report(410);
    await confirmed(410);
    assert.ok(writes.flat().some(item => item.position === 410 && Number.isSafeInteger(item.activityAt)));

    async function seek(button, position) {
      const since = writes.length;
      await page.keyboard.press("ArrowUp");
      await page.locator("#" + button).focus();
      await page.keyboard.press("Enter");
      await frame().waitForFunction(position => window.seeks.includes(position), position);
      await report(position);
      await confirmed(position, "tv:2190:13:2", since);
    }
    await seek("forward", 420);
    await seek("rewind", 410);
    await page.clock.fastForward(5500);
    offline = true;
    await report(250);
    await report(251);
    await send({ type: "pause" });
    await local(251);
    await page.clock.fastForward(1000);
    offline = false;
    await page.clock.fastForward(6000);
    await confirmed(251);

    await page.keyboard.press("ArrowUp");
    await page.locator("#next-episode").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("command-status").textContent.includes("press OK again"));
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.searchParams.get("episode") === "3");
    await send({ type: "play" });
    await report(399);
    await report(400);
    for (const time of [415, 430, 445]) {
      await page.clock.fastForward(15000);
      await report(time);
    }
    await page.clock.fastForward(16000);
    await report(540);
    await confirmed(540, "tv:2190:13:3");

    async function chooseProvider(name) {
      await page.keyboard.press("ArrowUp");
      await page.locator("#provider-choice").click();
      await page.getByRole("button", { name }).click();
    }
    await chooseProvider(/^Vidy\b/);
    const vidyFrame = frame(vidy) || await page.waitForEvent("framenavigated", { predicate: frame => frame.url().startsWith(vidy) });
    assert.equal(new URL(vidyFrame.url()).searchParams.get("progress"), "540");
    const vidyMessage = (event, currentTime) => send(JSON.stringify({
      type: "PLAYER_EVENT", data: { event, currentTime, duration: 1000, id: "2190",
        mediaType: "tv", season: 13, episode: 3 },
    }), vidy);
    await vidyMessage("timeupdate", 559);
    await vidyMessage("pause", 560);
    await confirmed(560, "tv:2190:13:3");
    assert.equal(writes.at(-1).find(item => item.identity === "tv:2190:13:3").provider, "vidy");
    await chooseProvider(/^YapGrid\b/);
    const beforeUntrusted = writes.length;
    await send({ type: "timeupdate", time: 800, duration: 1000 }, yapgrid);
    await page.clock.fastForward(61000);
    assert.equal(writes.length, beforeUntrusted);

    // Lose every final network flush to simulate process termination. There is
    // no Back click, return URL, or shared browser storage between origins.
    offline = true;
    await page.close({ runBeforeUnload: false });
    page = await context.newPage();
    page.setDefaultTimeout(6500);
    await page.goto(watchUrl);
    const card = page.locator('#watch-continue-row .home-card[data-home-key="tv:2190"]').first();
    await card.filter({ hasText: "S13 E3" }).waitFor();
    assert.equal(await page.evaluate(() => window.HorizonSearchCore.isContinueHidden(localStorage,
      { type: "tv", id: 2190 }, "english")), false);
    assert.equal(await card.locator(".home-progress-fill").evaluate(fill => fill.style.width), "56%");
    assert.equal(await page.evaluate(() => localStorage.getItem("horizon-video-lab-progress-v1")), null);
    await card.focus();
    await page.keyboard.press("Enter");
    const primary = page.locator("#detail-actions .detail-primary");
    await primary.filter({ hasText: "Resume" }).waitFor();
    const sections = await page.evaluate(() => {
      const core = window.HorizonSearchCore;
      return [core.readHistory(localStorage, "english").find(row => row.episode === 3)?.progress.position,
        core.readHistory(localStorage, "arabic").find(row => row.episode === 2)?.progress.position];
    });
    assert.deepEqual(sections, [560, 34]);
    await primary.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.origin === lab && url.searchParams.get("resume") === "560"
      && url.searchParams.get("episode") === "3");
    assert.equal(new URL(page.url()).searchParams.get("duration"), "1000");

    offline = false;
    await page.reload();
    await send({ type: "ready" });
    await frame().waitForFunction(() => window.seeks.includes(550));
    await report(550);
    await page.clock.install({ time: Date.now() });
    await page.clock.fastForward(5500);
    await report(570);
    await report(571);
    await send({ type: "pause" });
    // Immediate normal Back before the periodic checkpoint.
    await page.keyboard.press("Escape");
    if (new URL(page.url()).origin === lab) await page.keyboard.press("Escape");
    await page.waitForURL(url => url.origin === watch);
    await page.waitForFunction(() => window.HorizonSearchCore.readHistory(localStorage, "english")
      .some(row => row.episode === 3 && row.progress?.position === 571));
  } finally {
    if (browser) await browser.close();
    if (worker) await worker.dispose();
    await rm(folder, { recursive: true, force: true });
  }
});

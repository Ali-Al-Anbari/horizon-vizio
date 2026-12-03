import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const watch = "http://127.0.0.1:4173";
const lab = "http://127.0.0.1:4174";
const watchWorker = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const bolt = "https://vidbolt.xyz";
const youtube = "https://www.youtube.com";
const assets = new URL("../", import.meta.url);
const screenshotDir = process.env.HORIZON_CINEMATIC_SCREENSHOTS;

async function screenshot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: screenshotDir + "/" + name + ".png" });
}
const youtubeFixture = `
  window.fixtureYoutube = { muted: 0, played: 0, destroyed: 0 };
  window.YT = { Player: function (frame, options) {
    const log = window.fixtureYoutube;
    const driver = { mute: () => log.muted++, playVideo() {
      log.played++;
      options.events.onStateChange({ data: 1 });
    }, destroy: () => log.destroyed++ };
    log.end = () => options.events.onStateChange({ data: 0 });
    log.fail = () => options.events.onError({ data: 150 });
    log.block = () => options.events.onAutoplayBlocked();
    setTimeout(() => options.events.onReady({ target: driver }), 5);
    return driver;
  }};
  window.onYouTubeIframeAPIReady();
`;

test("Watch browsing hero autoplays muted trailers after 5s, Details stays static, and preferences migrate cleanly", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    const calls = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let trailer = { youtubeId: "ABCDE_12345" };
    let pendingTrailer;
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === youtube && url.pathname === "/iframe_api")
        return route.fulfill({ contentType: "application/javascript", body: youtubeFixture });
      if (url.origin === youtube && url.pathname.startsWith("/embed/"))
        return route.fulfill({ html: "<!doctype html><html><body style='margin:0;width:100vw;height:100vh;background:radial-gradient(circle at 70% 42%,#3a7ca5 0%,#1a3a52 45%,#0b1520 100%)'></body></html>" });
      if (url.origin !== watch) return route.abort();
      if (url.pathname.startsWith("/api/trailer/")) {
        calls.push(url.pathname);
        if (pendingTrailer) await pendingTrailer;
        return route.fulfill({ json: trailer }).catch(() => {});
      }
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404 });
      return route.fulfill({ path: fileURLToPath(new URL("universal-search" +
        (url.pathname === "/" ? "/index.html" : url.pathname), assets)) });
    });

    await page.clock.install();
    await page.goto(watch + "/?mock=1");

    // Seed Continue Watching (TV + Movie) plus legacy implicit-Off preferences to test migration -> On
    await page.evaluate(() => {
      const core = window.HorizonSearchCore;
      localStorage.setItem("horizon-watch-hero-preferences", JSON.stringify({
        version: 2, delay: 0, fade: false, glide: true, hold: true,
        scrollAnimations: true, artworkFade: false, carouselMovement: "instant",
        trailerAutoplay: false
      }));
      for (const [type, id, title] of [["tv", 2190, "South Park"], ["movie", 550, "Fight Club"]]) {
        core.writeHistory(localStorage, core.item(type, id, title, type === "tv" ? 13 : null, type === "tv" ? 2 : null,
          "off", Date.now(), { progress: { position: 80, duration: 1800, updatedAt: Date.now(), provider: "vidbolt" } }));
      }
    });
    await page.reload();

    // 1. Verify migrated default is ON in Settings, and Watch hero waits full 5s before starting
    const preview = page.locator("#watch-hero-trailer iframe.is-playing");
    const heroCopyBox = await page.locator("#watch-hero-copy").boundingBox();
    const firstContinueCard = page.locator("#watch-continue-row .home-card").first();
    await firstContinueCard.focus();

    await page.clock.runFor(4800);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, "must not start before 5s");
    assert.equal(calls.length, 0);

    // Unrelated activity (mouse move outside cards) while same title stays selected must NOT restart timer
    await page.mouse.move(10, 10);
    await page.clock.runFor(350);
    await preview.waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 1);
    assert.match(await preview.getAttribute("src"), /autoplay=1/);
    assert.match(await preview.getAttribute("src"), /mute=1/);
    assert.match(await preview.getAttribute("src"), /controls=0/);
    assert.deepEqual(await page.locator("#watch-hero-copy").boundingBox(), heroCopyBox, "zero hero layout shift");
    assert.deepEqual(await page.evaluate(() => [fixtureYoutube.muted, fixtureYoutube.played]), [1, 1]);
    // Verify stacking: trailer (0) < shade (1) < copy (2)
    const layers = await page.evaluate(() => [
      Number(getComputedStyle(document.getElementById("watch-hero-trailer")).zIndex),
      Number(getComputedStyle(document.querySelector(".watch-hero-shade")).zIndex),
      Number(getComputedStyle(document.getElementById("watch-hero-copy")).zIndex),
    ]);
    assert.deepEqual(layers, [0, 1, 2]);
    await screenshot(page, "watch-hero-trailer-playing");

    // 2. D-pad focus switch immediately stops & unloads previous trailer and restores static artwork
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, "switching title unloads trailer immediately");
    assert.equal(await page.evaluate(() => fixtureYoutube.destroyed), 1);

    // 3. Rapid D-pad navigation across Trending / Top Picks never starts obsolete trailers
    const callsBeforeRapid = calls.length;
    await page.keyboard.press("ArrowDown");
    await page.clock.runFor(500);
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(500);
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(500);
    assert.equal(calls.length, callsBeforeRapid, "rapid navigation never fires trailer requests");
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    // Settling for 5s on the final focused card starts ONLY its trailer
    await page.clock.runFor(5150);
    await preview.waitFor();
    assert.equal(calls.length, callsBeforeRapid + 1);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 1);

    // 4. Mouse hover triggers trailer after 5s and unloads previous title immediately
    const hoverTarget = page.locator("#watch-top-row .home-card").nth(3);
    const box = await hoverTarget.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.clock.runFor(250);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(5100);
    await preview.waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 1);

    // 5. Entering Details stops hero trailer immediately AND Details NEVER autoplays trailers
    const callsBeforeDetails = calls.length;
    await hoverTarget.click();
    await page.locator("#detail-title").waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    assert.equal(await page.locator("#detail-trailer").count(), 0, "Details has no trailer container");
    await page.clock.runFor(10000);
    assert.equal(calls.length, callsBeforeDetails, "Details never requests trailers");
    assert.equal(await page.locator("iframe").count(), 0, "Details never mounts trailer iframes");
    await screenshot(page, "details-static-backdrop");

    // 6. Returning from Details starts with static artwork and a fresh 5s focus timer
    await page.locator("#details-back").click();
    await page.locator("#watch-view").waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(4800);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(400);
    await preview.waitFor();

    // 7. Ended, failed, autoplay-blocked, and missing trailers cleanly restore static artwork
    for (const event of ["end", "fail", "block"]) {
      await page.evaluate(ev => fixtureYoutube[ev](), event);
      await page.clock.runFor(400);
      assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, `${event} cleans up iframe`);
      await page.keyboard.press("ArrowRight");
      await page.clock.runFor(5150);
      await preview.waitFor();
    }
    trailer = { youtubeId: null };
    await page.keyboard.press("ArrowLeft");
    await page.clock.runFor(5200);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, "missing trailer retains static artwork");

    // 8. Stale in-flight request cancelled when leaving Watch (TV / Movies / Settings)
    let release;
    pendingTrailer = new Promise(resolve => { release = resolve; });
    trailer = { youtubeId: "ABCDE_12345" };
    await page.locator("#movies-toggle").click();
    await page.clock.runFor(5150);
    await page.locator("#tv-toggle").click();
    await page.clock.runFor(50);
    await page.locator("#settings-toggle").click();
    release();
    pendingTrailer = null;
    await page.clock.runFor(500);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, "stale async trailer never starts after leaving Watch");

    // 9. Settings toggle: default ON, explicit OFF disables autoplay and persists across reload
    await page.locator("#settings-cat-browsing").click();
    const toggle = page.getByRole("button", { name: "Trailer Autoplay" });
    assert.equal(await toggle.getAttribute("aria-pressed"), "true", "migrated default is On");
    await screenshot(page, "settings-trailer-on");
    await toggle.focus();
    await page.keyboard.press("Enter");
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");

    // Preserve Continue Watching removal check (existing Settings/Library test)
    await page.keyboard.press("Escape");
    await page.locator("#settings-cat-library").click();
    const manage = page.locator("#settings-continue");
    assert.equal(await manage.getByRole("button").count(), 2);
    await manage.locator(".settings-entry").filter({ hasText: "South Park" }).getByRole("button").click();
    assert.equal(await manage.getByRole("button").count(), 1);

    // Reload -> explicit OFF must persist and prevent Watch hero autoplay even after 10s
    await page.reload();
    const callsWhenOff = calls.length;
    await page.clock.runFor(10000);
    assert.equal(calls.length, callsWhenOff, "explicit Off preference disables hero autoplay");
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    assert.equal(await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem("horizon-watch-hero-preferences"));
      return prefs.trailerAutoplay === false && prefs.trailerAutoplayExplicit === true;
    }), true);

    // Also verify Movies & TV tabs autoplay when enabled
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-cat-browsing").click();
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    await page.locator("#tv-toggle").click();
    await page.locator("#watch-tv-recommended-row .home-card, #watch-tv-trending-row .home-card").first().focus();
    await page.clock.runFor(5150);
    await preview.waitFor();
    await page.locator("#movies-toggle").click();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, "switching to Movies tab immediately unloads TV trailer");
    await page.locator("#watch-movies-recommended-row .home-card, #watch-movies-trending-row .home-card").first().focus();
    await page.clock.runFor(5150);
    await preview.waitFor();

    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("confirmed provider time drives contextual skips and Enter sends the verified destination", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
      userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" });
    page.setDefaultTimeout(6500);
    await page.addInitScript(() => {
      window.skippedTo = null;
      window.addEventListener("message", event => {
        if (event.source === window.parent && event.data?.type === "seek") window.skippedTo = event.data.time;
      });
    });
    let match = true;
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === bolt || url.origin === "https://yapgrid.com")
        return route.fulfill({ html: "<html style='background:#213a4a'><title>Provider fixture</title></html>" });
      if (url.origin === watchWorker && url.pathname.startsWith("/api/skips/")) {
        assert.equal(url.pathname, "/api/skips/tv/2190/13/2");
        assert.equal(url.searchParams.get("duration"), "1800000");
        return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: {
          segments: match ? [{ kind: "recap", start: 30, end: 40 }, { kind: "intro", start: 38, end: 53 }] : [],
        } });
      }
      if (url.origin !== lab || url.pathname.startsWith("/api/")) return route.abort();
      return route.fulfill({ path: fileURLToPath(new URL("video-lab" + url.pathname, assets)) });
    });
    const entry = lab + "/player-overlay.html?showId=2190&season=13&episode=2&provider=vidbolt&from=search";
    const initialize = async (url = entry) => {
      await page.goto(url);
      await page.keyboard.press("ArrowUp");
      const origin = f => f.url().startsWith(bolt + "/");
      const frame = page.frames().find(origin) || await page.waitForEvent("framenavigated", { predicate: origin });
      await frame.waitForLoadState("load");
      return frame;
    };
    const frame = await initialize();
    const notify = (frame, data) => frame.evaluate(({ data, lab }) => window.parent.postMessage(data, lab), { data, lab });
    const message = data => notify(frame, data);
    const time = seconds => message({ type: "timeupdate", time: seconds, duration: 1800 });
    await message({ type: "play" });
    await time(29);
    await time(29.8);
    const button = page.locator("#skip-segment");
    assert.equal(await button.isVisible(), false);
    await time(30);
    await button.waitFor();
    assert.equal(await button.textContent(), "Skip Recap");
    await time(38);
    await message({ type: "pause" });
    await page.locator("#forward").focus();
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.evaluate(() => document.activeElement.id), "skip-segment");
    await screenshot(page, "skip-recap-fixture");
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => window.skippedTo === 40);
    await time(40);
    await button.waitFor();
    assert.equal(await button.textContent(), "Skip Intro");
    await button.click();
    await frame.waitForFunction(() => window.skippedTo === 53);
    await time(53);
    await button.waitFor({ state: "hidden" });
    await time(37);
    await button.waitFor();
    assert.equal(await button.textContent(), "Skip Recap");
    match = false;
    const empty = await initialize(entry + "&startOver=1");
    const missing = page.waitForResponse(response => response.url().startsWith(watchWorker + "/api/skips/"));
    await notify(empty, { type: "play" });
    await notify(empty, { type: "timeupdate", time: 30, duration: 1800 });
    await notify(empty, { type: "timeupdate", time: 31, duration: 1800 });
    await missing;
    assert.equal(await button.isVisible(), false, "a provider reload drops prior segments");
    await page.goto(entry.replace("provider=vidbolt", "provider=yapgrid"));
    assert.equal(await button.isVisible(), false);
  } finally { await browser.close(); }
});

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
  window.fixtureYoutube = { muted: 0, unmuted: 0, played: 0, stopped: 0, destroyed: 0, isMuted: false, blockAudibleOnce: false };
  window.YT = { Player: function (frame, options) {
    const log = window.fixtureYoutube;
    let muted = /mute=1/.test(frame.src);
    const driver = {
      mute: () => { muted = true; log.isMuted = true; log.muted++; },
      unMute: () => { muted = false; log.isMuted = false; log.unmuted++; },
      stopVideo: () => { log.stopped++; },
      playVideo() {
        log.played++;
        if (!muted && log.blockAudibleOnce) {
          log.blockAudibleOnce = false;
          options.events.onAutoplayBlocked({ target: driver });
          return;
        }
        options.events.onStateChange({ data: 1 });
      },
      destroy: () => { log.destroyed++; }
    };
    log.end = () => options.events.onStateChange({ data: 0 });
    log.fail = () => options.events.onError({ data: 150 });
    log.block = () => options.events.onAutoplayBlocked({ target: driver });
    setTimeout(() => options.events.onReady({ target: driver }), 5);
    return driver;
  }};
  window.onYouTubeIframeAPIReady();
`;

test("Watch browsing hero autoplays trailers after 2s with audio controls, muted fallback, Details static, and preferences persisted", async () => {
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

    // 1. Default Autoplay ON & Audio ON -> waits 2s before starting audible trailer
    const preview = page.locator("#watch-hero-trailer iframe.is-playing");
    const heroCopyBox = await page.locator("#watch-hero-copy").boundingBox();
    const firstContinueCard = page.locator("#watch-continue-row .home-card").first();
    await firstContinueCard.focus();

    await page.clock.runFor(1800);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, "must not start before 2s");
    assert.equal(calls.length, 0);

    await page.mouse.move(10, 10);
    await page.clock.runFor(350);
    await preview.waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 1);
    assert.match(await preview.getAttribute("src"), /autoplay=1/);
    assert.match(await preview.getAttribute("src"), /mute=0/);
    assert.match(await preview.getAttribute("src"), /controls=0/);
    assert.deepEqual(await page.locator("#watch-hero-copy").boundingBox(), heroCopyBox, "zero hero layout shift");
    assert.equal(await page.evaluate(() => fixtureYoutube.unmuted >= 1 && fixtureYoutube.isMuted === false && fixtureYoutube.played === 1), true,
      "audible playback starts when Trailer Audio is On");
    await screenshot(page, "watch-hero-trailer-2s-audible");

    // 2. Switching title immediately mutes, stops, and destroys previous trailer (zero overlapping audio)
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    assert.equal(await page.evaluate(() => fixtureYoutube.destroyed === 1 && fixtureYoutube.stopped === 1 && fixtureYoutube.isMuted === true), true,
      "previous trailer audio stopped immediately on title switch");

    // 3. Muted fallback when audible autoplay is blocked, then unmutes on eligible user interaction
    await page.evaluate(() => { fixtureYoutube.blockAudibleOnce = true; });
    await page.clock.runFor(2150);
    await preview.waitFor();
    assert.equal(await page.evaluate(() => fixtureYoutube.isMuted === true), true,
      "gracefully falls back to muted playback when audible autoplay is blocked");
    // Eligible user interaction unlocks audio on the active trailer
    await page.keyboard.press("Shift");
    assert.equal(await page.evaluate(() => fixtureYoutube.isMuted === false), true,
      "eligible user interaction enables audio after muted fallback");

    // 4. Rapid D-pad navigation across Trending / Top Picks never starts obsolete trailers
    const callsBeforeRapid = calls.length;
    await page.keyboard.press("ArrowDown");
    await page.clock.runFor(400);
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(400);
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(400);
    assert.equal(calls.length, callsBeforeRapid, "rapid navigation never fires trailer requests");
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(2150);
    await preview.waitFor();
    assert.equal(calls.length, callsBeforeRapid + 1);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 1);

    // 5. Mouse hover triggers trailer after 2s and unloads previous title immediately
    const hoverTarget = page.locator("#watch-top-row .home-card").nth(3);
    const box = await hoverTarget.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.clock.runFor(250);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(2100);
    await preview.waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 1);

    // 6. Entering Details stops hero trailer & audio immediately AND Details NEVER autoplays trailers
    const callsBeforeDetails = calls.length;
    await hoverTarget.click();
    await page.locator("#detail-title").waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    assert.equal(await page.locator("#detail-trailer").count(), 0);
    await page.clock.runFor(5000);
    assert.equal(calls.length, callsBeforeDetails);
    assert.equal(await page.locator("iframe").count(), 0);

    // 7. Returning from Details begins with static artwork and fresh 2s timer
    await page.locator("#details-back").click();
    await page.locator("#watch-view").waitFor();
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(1800);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);
    await page.clock.runFor(350);
    await preview.waitFor();

    // 8. Ended, failed, and missing trailers cleanly restore static artwork
    for (const event of ["end", "fail"]) {
      await page.evaluate(ev => fixtureYoutube[ev](), event);
      await page.clock.runFor(400);
      assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0, `${event} cleans up iframe`);
      await page.keyboard.press("ArrowRight");
      await page.clock.runFor(2150);
      await preview.waitFor();
    }
    trailer = { youtubeId: null };
    await page.keyboard.press("ArrowLeft");
    await page.clock.runFor(2200);
    assert.equal(await page.locator("#watch-hero-trailer iframe").count(), 0);

    // 9. Settings -> Browsing & Display: Trailer Audio directly below Trailer Autoplay,
    // disabled/dimmed when Autoplay is Off, persisted across reload, and mutes trailers when Off!
    trailer = { youtubeId: "ABCDE_12345" };
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-cat-browsing").click();
    const autoplayToggle = page.getByRole("button", { name: "Trailer Autoplay" });
    const audioToggle = page.getByRole("button", { name: "Trailer Audio" });
    assert.equal(await autoplayToggle.getAttribute("aria-pressed"), "true");
    assert.equal(await audioToggle.getAttribute("aria-pressed"), "true");
    assert.equal(await audioToggle.isDisabled(), false);
    await screenshot(page, "settings-trailer-audio-on");

    // Disable Trailer Autoplay -> Audio toggle becomes disabled/dimmed
    await autoplayToggle.click();
    assert.equal(await autoplayToggle.getAttribute("aria-pressed"), "false");
    assert.equal(await audioToggle.isDisabled(), true, "Trailer Audio disabled when Trailer Autoplay is Off");
    assert.equal(await page.locator("#settings-trailer-audio-row.is-disabled").count(), 1);
    await screenshot(page, "settings-trailer-audio-disabled");

    // Re-enable Trailer Autoplay -> Audio toggle re-enabled; turn Trailer Audio Off and verify persistence
    await autoplayToggle.click();
    assert.equal(await audioToggle.isDisabled(), false);
    await audioToggle.click();
    assert.equal(await audioToggle.getAttribute("aria-pressed"), "false");

    // Reload -> Trailer Autoplay On, Trailer Audio Off persists, and trailer starts muted
    await page.reload();
    assert.equal(await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem("horizon-watch-hero-preferences"));
      return prefs.trailerAutoplay === true && prefs.trailerAudio === false;
    }), true);
    await page.locator("#watch-continue-row .home-card").first().focus();
    await page.clock.runFor(2150);
    await preview.waitFor();
    assert.match(await preview.getAttribute("src"), /mute=1/, "Trailer Audio Off starts trailer muted");
    assert.equal(await page.evaluate(() => fixtureYoutube.isMuted === true), true);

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

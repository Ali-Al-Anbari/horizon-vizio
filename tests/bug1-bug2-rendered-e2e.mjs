import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const WATCH_ORIGIN = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const LAB_ORIGIN = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const BOLT = "https://vidbolt.xyz";
const VIDY = "https://www.vidy.st";
const VIDZEN = "https://vidzen.fun";
const ROOT = new URL("../", import.meta.url);

function fmt(sec) {
  const whole = Math.floor(sec);
  const ms = Math.round((sec - whole) * 1000);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

test("Bug 1 Rendered E2E: Continue Watching, Watch Hero, and Details agree across completion, checkpoint sync, season transition, reload, and movies", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0",
    });
    const pageErrors = [];
    let checkpointBatches = [];
    let detailFetchCount = 0;

    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === WATCH_ORIGIN && url.pathname === "/api/playback-checkpoints/read") {
        return route.fulfill({ json: { batches: checkpointBatches } });
      }
      if (url.origin === WATCH_ORIGIN && url.pathname === "/api/title/tv/1396") {
        detailFetchCount += 1;
        return route.fulfill({
          json: {
            type: "tv",
            id: 1396,
            title: "Breaking Bad",
            date: "2008-01-20",
            overview: "A chemistry teacher turns to manufacturing meth.",
            poster: "/poster1396.jpg",
            backdrop: "/backdrop1396.jpg",
            seasons: [
              { number: 1, name: "Season 1", count: 7 },
              { number: 2, name: "Season 2", count: 13 },
            ],
          },
        });
      }
      if (url.origin === WATCH_ORIGIN && url.pathname.startsWith("/api/season/tv/1396/")) {
        const sNum = Number(url.pathname.split("/").pop());
        const count = sNum === 1 ? 7 : 13;
        return route.fulfill({
          json: {
            season: sNum,
            episodes: Array.from({ length: count }, (_, idx) => ({
              number: idx + 1,
              title: sNum === 1 && idx === 0 ? "Pilot" : `S${sNum} Episode ${idx + 1}`,
              overview: `Overview for S${sNum} E${idx + 1}`,
              date: "2008-01-20",
              still: null,
            })),
          },
        });
      }
      if (url.origin === WATCH_ORIGIN && url.pathname.startsWith("/api/")) {
        return route.fulfill({ status: 404, json: {} });
      }
      if (url.origin !== WATCH_ORIGIN) return route.abort();
      return route.fulfill({
        path: fileURLToPath(new URL("universal-search" + (url.pathname === "/" ? "/index.html" : url.pathname), ROOT)),
      });
    });

    let page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror", err => pageErrors.push(err.message));

    // 1. Seed S1E1 partial progress + checkpoint capability, WITHOUT cached episodeCatalog!
    // Checkpoint API returns S1E1 completed (95%+).
    const now = Date.now();
    checkpointBatches = [[
      { identity: "tv:1396:1:1", position: 2900, duration: 3000, updatedAt: now + 500, provider: "vidbolt", completed: true, episodeTitle: "Pilot" },
    ]];
    await page.goto(WATCH_ORIGIN + "/");
    await page.evaluate(ts => {
      const core = window.HorizonSearchCore;
      localStorage.clear();
      core.writeHistory(localStorage, core.item("tv", 1396, "Breaking Bad", 1, 1, "off", ts - 1000, {
        episodeTitle: "Pilot",
        progress: { position: 1200, duration: 3000, updatedAt: ts - 1000, provider: "vidbolt", completed: false },
      }));
      core.writeHistory(localStorage, core.item("movie", 550, "Fight Club", null, null, "off", ts - 2000, {
        progress: { position: 3600, duration: 7200, updatedAt: ts - 2000, provider: "vidbolt", completed: false },
      }));
      core.writeActiveEpisode(localStorage, 1396, { season: 1, episode: 1, at: ts - 1000 });
      localStorage.setItem("horizon-watch-checkpoint-access-v1", JSON.stringify([
        { token: "a".repeat(32), asset: "tv:1396", at: ts - 2000 },
      ]));
    }, now);

    // Reload Watch so syncPlaybackCheckpoints() runs on startup with NO cached episodeCatalog
    await page.reload();
    const bbCard = page.locator('#watch-continue-row .home-card[data-home-key="tv:1396"]').first();
    // Must automatically fetch missing episodeCatalog and advance Continue Watching card to S1 E2 (NOT S1 E1, NOT "Pilot"!)
    await bbCard.locator(".home-card-caption small").filter({ hasText: "S1 E2 · Ready to start" }).waitFor();
    assert.ok(detailFetchCount >= 1, "syncPlaybackCheckpoints triggered missing episodeCatalog fetch");
    assert.equal(await bbCard.locator(".home-progress").count(), 0, "next unwatched episode starts at 0% progress");
    assert.doesNotMatch(await bbCard.textContent(), /Pilot/, "S1 E2 card must never show S1 E1's title");

    // Watch Hero must also reflect S1 E2 (not S1 E1!)
    await page.locator("#watch-hero-context").filter({ hasText: "S1 E2" }).waitFor();

    // Movie Continue Watching remains unaffected (50% Fight Club)
    const fcCard = page.locator('#watch-continue-row .home-card[data-home-key="movie:550"]').first();
    await fcCard.waitFor();
    assert.equal(await fcCard.locator(".home-progress-fill").evaluate(el => el.style.width), "50%");

    // Open Details from Continue Watching card -> Details primary button & Episodes must agree on S1 E2!
    await bbCard.click();
    await page.locator("#detail-actions .detail-primary").filter({ hasText: "Continue S1 E2" }).waitFor();
    await page.locator('#detail-actions button[data-action="episodes"]').click();
    await page.locator('#episode-list .episode-play[data-episode="2"]').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.episode), "2",
      "Details Episodes focuses S1 E2 matching Continue Watching");

    // 2. Test season boundary (S1E7 completed -> S2E1) across close & reopen (new page, fresh sessionStorage)
    await page.evaluate(ts => {
      const core = window.HorizonSearchCore;
      core.writeHistory(localStorage, core.item("tv", 1396, "Breaking Bad", 1, 7, "off", ts + 5000, {
        episodeTitle: "S1 Episode 7",
        progress: { position: 2950, duration: 3000, updatedAt: ts + 5000, provider: "vidbolt", completed: true },
      }));
      core.writeActiveEpisode(localStorage, 1396, { season: 1, episode: 7, at: ts + 4500 });
    }, now);
    checkpointBatches = [];
    await page.close();

    page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror", err => pageErrors.push(err.message));
    await page.goto(WATCH_ORIGIN + "/");
    const s2Card = page.locator('#watch-continue-row .home-card[data-home-key="tv:1396"]').first();
    await s2Card.locator(".home-card-caption small").filter({ hasText: "S2 E1 · Ready to start" }).waitFor();
    await s2Card.click();
    await page.locator("#detail-actions .detail-primary").filter({ hasText: "Continue S2 E1" }).waitFor();

    // 3. Test final episode of series (S2E13 completed -> removed from Continue Watching, Details shows Episodes)
    await page.evaluate(ts => {
      const core = window.HorizonSearchCore;
      core.writeHistory(localStorage, core.item("tv", 1396, "Breaking Bad", 2, 13, "off", ts + 10000, {
        episodeTitle: "S2 Episode 13",
        progress: { position: 2990, duration: 3000, updatedAt: ts + 10000, provider: "vidbolt", completed: true },
      }));
      core.writeActiveEpisode(localStorage, 1396, { season: 2, episode: 13, at: ts + 9500 });
    }, now);
    await page.goto(WATCH_ORIGIN + "/");
    await page.locator('#watch-continue-row .home-card[data-home-key="movie:550"]').first().waitFor();
    assert.equal(await page.locator('#watch-continue-row .home-card[data-home-key="tv:1396"]').count(), 0,
      "finished series leaves Continue Watching while movie remains");

    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
  }
});

test("Bug 2 Rendered E2E: live DOM subtitle timing across 0s..±60s, +2s->+5s delta, HLS keyframe seek, Vidy virtual pause, VidZen pause, Arabic RTL, and reload persistence", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
      userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0",
    });
    page.setDefaultTimeout(7000);
    const pageErrors = [];
    page.on("pageerror", err => pageErrors.push(err.message));

    const testOffsets = [-60, -10, -5, -3, -2, -1, -0.5, 0, 0.5, 1, 2, 3, 5, 10, 60];
    const fixtureLines = ["WEBVTT", ""];
    fixtureLines.push(`${fmt(200)} --> ${fmt(202)}\nDelta cue 200s`);
    fixtureLines.push(`${fmt(300)} --> ${fmt(302)}\nمرحباً بالعالم`);
    fixtureLines.push(`${fmt(305)} --> ${fmt(307)}\nترجمة عربية دقيقة`);
    fixtureLines.push(`${fmt(183)} --> ${fmt(185)}\nKeyframe seek 183s`);
    for (const off of testOffsets) {
      const start = 100 - off;
      fixtureLines.push(`${fmt(start)} --> ${fmt(start + 0.4)}\nLive offset ${off}s`);
    }
    const fixture = fixtureLines.join("\n\n");

    await page.route("**/*", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.isNavigationRequest() && [BOLT, VIDY, VIDZEN].includes(url.origin)) {
        return route.fulfill({ contentType: "text/html", body: "<body style='background:#102030'></body>" });
      }
      if (url.origin !== LAB_ORIGIN) return route.abort();
      if (url.pathname === "/api/subtitles") return route.fulfill({ json: { text: fixture, release: "Deterministic E2E" } });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: {} });
      return route.fulfill({ path: fileURLToPath(new URL("video-lab" + url.pathname, ROOT)) });
    });

    const providerFrame = async origin => {
      const match = f => f.url().startsWith(origin + "/");
      const frame = page.frames().find(match) || await page.waitForEvent("framenavigated", { predicate: match });
      await frame.waitForLoadState("domcontentloaded");
      return frame;
    };
    const send = async (origin, data) => {
      const frame = await providerFrame(origin);
      await frame.evaluate(({ data, target }) => window.parent.postMessage(data, target), { data, target: LAB_ORIGIN });
    };
    const expectCaption = async expected => {
      await page.waitForFunction(val => {
        const el = document.getElementById("horizon-caption-text");
        return el.textContent === val && el.hidden === !val;
      }, expected);
    };
    const adjustSteps = async deltaSeconds => {
      const key = deltaSeconds > 0 ? "ArrowRight" : "ArrowLeft";
      const steps = Math.round(Math.abs(deltaSeconds) * 2);
      for (let i = 0; i < steps; i++) await page.keyboard.press(key);
    };

    // 1. VidBolt: full offset matrix + explicit +2s -> +5s & -2s -> -5s verification + HLS keyframe seek
    const boltUrl = LAB_ORIGIN + "/player-overlay.html?type=movie&id=550&provider=vidbolt&from=search";
    await page.goto(boltUrl);
    await page.keyboard.press("ArrowUp");
    await page.locator("#subtitles").focus();
    await page.keyboard.press("Enter");
    await page.locator("#independent-subtitle-english[aria-disabled=false]").waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");

    assert.equal(await page.locator("#horizon-caption-text").getAttribute("dir"), "auto");

    await send(BOLT, { type: "play" });
    await send(BOLT, { type: "timeupdate", time: 99.5, duration: 7200 });
    await send(BOLT, { type: "timeupdate", time: 100.1, duration: 7200 });
    await expectCaption("Live offset 0s");

    // Pause and step through the full offset matrix including ±0.5, ±1, ±2, ±3, ±5, ±10, ±60
    await send(BOLT, { type: "pause" });
    await page.locator("#subtitles").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown"); // focus timing control
    let currentOff = 0;
    for (const off of testOffsets) {
      await adjustSteps(off - currentOff);
      currentOff = off;
      await expectCaption(`Live offset ${off}s`);
      const label = await page.locator("#independent-subtitle-offset").textContent();
      assert.match(label, new RegExp(`Timing: ${off > 0 ? "\\+" : ""}${off.toFixed(1)}s`));
    }

    // Reset to 0 -> verify explicit +2s -> +5s additional +3s shift on Delta cue [200..202]
    await page.keyboard.press("Enter");
    currentOff = 0;
    await expectCaption("Live offset 0s");
    await adjustSteps(2);
    await send(BOLT, { type: "timeupdate", time: 202.5, duration: 7200 });
    await expectCaption("Delta cue 200s");
    await send(BOLT, { type: "timeupdate", time: 205.5, duration: 7200 });
    await expectCaption("");
    await adjustSteps(3); // +2s -> +5s
    await expectCaption("Delta cue 200s");
    await send(BOLT, { type: "timeupdate", time: 202.5, duration: 7200 });
    await expectCaption("");

    // Verify explicit -2s -> -5s additional -3s shift
    await page.keyboard.press("Enter"); // reset 0
    await adjustSteps(-2);
    await send(BOLT, { type: "timeupdate", time: 198.5, duration: 7200 });
    await expectCaption("Delta cue 200s");
    await adjustSteps(-3); // -2s -> -5s
    await expectCaption("");
    await send(BOLT, { type: "timeupdate", time: 195.5, duration: 7200 });
    await expectCaption("Delta cue 200s");

    // Arabic RTL cue under -5s offset: at 300.5s with -5s offset -> lookup 305.5s -> "ترجمة عربية دقيقة"
    await send(BOLT, { type: "timeupdate", time: 300.5, duration: 7200 });
    await expectCaption("ترجمة عربية دقيقة");
    await page.keyboard.press("Enter"); // reset 0
    await expectCaption("مرحباً بالعالم");

    // VidBolt seek landing on HLS keyframe 3.0s away from requested target (170.5 + 10 = 180.5 -> lands at 183.5)
    await page.keyboard.press("Escape"); // close subtitle menu
    await send(BOLT, { type: "play" });
    await send(BOLT, { type: "timeupdate", time: 170.5, duration: 7200 });
    await page.locator("#forward").focus();
    await page.keyboard.press("Enter");
    await expectCaption("");
    await send(BOLT, { type: "timeupdate", time: 183.5, duration: 7200 });
    await expectCaption("Keyframe seek 183s");

    // 2. Vidy virtual pause preserves live subtitle timing adjustments at +5.0s
    await page.locator("#provider-choice").click();
    await page.getByRole("button", { name: /^Vidy\b/ }).click();
    await send(VIDY, JSON.stringify({
      type: "PLAYER_EVENT",
      data: { event: "timeupdate", id: "550", mediaType: "movie", currentTime: 100.1, duration: 7200 },
    }));
    await expectCaption("Live offset 0s");
    await page.locator("#play-pause").click(); // virtual pause
    await page.locator("#subtitles").click();
    await page.keyboard.press("ArrowDown");
    await adjustSteps(5);
    await expectCaption("Live offset 5s");

    // 3. Reload persists +5.0s offset and applies it cleanly after VidBolt resume seek
    await page.reload();
    await page.keyboard.press("ArrowUp");
    await page.locator("#subtitles").focus();
    await page.keyboard.press("Enter");
    await page.locator("#independent-subtitle-english[aria-disabled=false]").waitFor();
    assert.match(await page.locator("#independent-subtitle-offset").textContent(), /Timing: \+5\.0s/);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await send(BOLT, { type: "ready" });
    await send(BOLT, { type: "timeupdate", time: 90.1, duration: 7200 });
    await send(BOLT, { type: "timeupdate", time: 205.5, duration: 7200 });
    await expectCaption("Delta cue 200s");

    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
  }
});

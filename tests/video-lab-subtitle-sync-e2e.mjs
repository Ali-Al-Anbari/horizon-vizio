import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const origin = "http://localhost:8797";
const assets = new URL("../video-lab/", import.meta.url);
const bolt = "https://vidbolt.xyz";
const vidy = "https://www.vidy.st";
const offsets = [-120, -60, -30, -15, -10, -5, 0, 5, 10, 15, 30, 60, 120];
const times = seconds => "00:" + [Math.floor(seconds / 60), seconds % 60]
  .map(value => String(value).padStart(2, "0")).join(":") + ".000";
const cue = (start, text) => times(start) + " --> " + times(start + 1) + "\n" + text;
const fixture = "WEBVTT\n\n" + [
  ...offsets.map(offset => cue(180 - offset, "Offset " + offset)),
  cue(130, "Forward seek"), cue(25, "Backward seek"),
].join("\n\n");

test("English player renders real DOM cues for the full offset matrix, seeks, switches and resumes", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
      userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      window.receivedSeeks = [];
      window.addEventListener("message", event => {
        if (event.source === window.parent && event.data && event.data.type === "seek") {
          window.receivedSeeks.push(event.data.time);
        }
      });
    });
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.isNavigationRequest() && [bolt, vidy].includes(url.origin)) {
        return route.fulfill({ contentType: "text/html", body: "<body style='background:#203449'></body>" });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/subtitles") return route.fulfill({ json: { text: fixture, release: "Synthetic timing cues" } });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404 });
      return route.fulfill({ path: fileURLToPath(new URL("." + url.pathname, assets)) });
    });
    const url = origin + "/player-overlay.html?type=movie&id=109424&provider=vidbolt&from=search";
    const timing = page.locator("#independent-subtitle-offset");
    const key = name => page.keyboard.press(name);
    const caption = async expected => {
      await page.waitForFunction(value => {
        const node = document.getElementById("horizon-caption-text");
        return node.textContent === value && node.hidden === !value;
      }, expected);
    };
    const providerFrame = async provider => {
      const matchesProvider = frame => frame.url().startsWith(provider + "/");
      const frame = page.frames().find(matchesProvider)
        || await page.waitForEvent("framenavigated", { predicate: matchesProvider });
      await frame.waitForLoadState("domcontentloaded");
      return frame;
    };
    const message = async (provider, data) => {
      const frame = await providerFrame(provider);
      await frame.evaluate(({ data, origin }) => window.parent.postMessage(data, origin), { data, origin });
    };
    const boltTime = (time, duration = 8000) => message(bolt, { type: "timeupdate", time, duration });
    const expectSeek = async seconds => {
      await (await providerFrame(bolt)).waitForFunction(value => window.receivedSeeks
        .some(time => Math.abs(time - value) < 0.05), seconds);
    };
    const openSubtitles = async () => {
      await key("ArrowUp");
      await page.locator("#subtitles").focus();
      await key("Enter");
      await page.locator("#independent-subtitle-menu").waitFor();
    };
    const enable = async () => {
      await openSubtitles();
      await page.locator("#independent-subtitle-english[aria-disabled=false]").waitFor();
      await key("ArrowDown");
      await key("Enter");
    };
    const adjust = async delta => {
      const direction = delta > 0 ? "ArrowRight" : "ArrowLeft";
      for (let count = 0; count < Math.abs(delta) * 2; count++) await page.keyboard.down(direction);
      if (delta) await page.keyboard.up(direction);
    };

    await page.goto(url);
    await enable();
    await message(bolt, { type: "play" });
    await boltTime(179.5);
    await boltTime(180.2);
    await caption("Offset 0");
    await openSubtitles();
    await key("ArrowDown");
    await adjust(-120);
    await caption("Offset -120");
    await message(bolt, { type: "pause" });
    for (const [index, offset] of offsets.entries()) {
      if (index) await adjust(offset - offsets[index - 1]);
      await caption("Offset " + offset);
      assert.match(await timing.textContent(), new RegExp((offset > 0 ? "\\+" : "") + offset + "\\.0s"));
    }
    if (process.env.HORIZON_SUBTITLE_SCREENSHOT) {
      await page.screenshot({ path: process.env.HORIZON_SUBTITLE_SCREENSHOT });
    }
    await key("Enter");
    await caption("Offset 0");
    await adjust(60);
    await caption("Offset 60");
    await key("Escape");
    await page.locator("#forward").focus();
    await key("Enter");
    await expectSeek(190.2);
    await caption("");
    await boltTime(190.2);
    await caption("Forward seek");
    await page.locator("#rewind").focus();
    await key("Enter");
    await expectSeek(180.2);
    await boltTime(180.2);
    await caption("Offset 60");
    await boltTime(85.2);
    await caption("Backward seek");

    await openSubtitles();
    await key("ArrowUp");
    await key("Enter");
    await caption("");
    await enable();
    await caption("Backward seek");

    await page.locator("#provider-choice").click();
    await page.getByRole("button", { name: /^Vidy\b/ }).click();
    await caption("");
    await message(vidy, JSON.stringify({
      type: "PLAYER_EVENT",
      data: { event: "timeupdate", id: "109424", mediaType: "movie", currentTime: 180.2, duration: 8000 },
    }));
    await caption("Offset 60");

    // Exercise the Watch-supplied checkpoint even if the old iframe flushes
    // its earlier position during navigation.
    await page.goto(url + "&resume=190&duration=8000&resumeUpdated=" + (Date.now() + 1000));
    assert.equal(await page.locator("#subtitle-mode").textContent(), "OFF");
    await enable();
    await message(bolt, { type: "ready" });
    await expectSeek(180);
    await boltTime(180.2);
    await caption("Offset 60");
    await page.goto(url.replace("id=109424", "id=550"));
    assert.match(await timing.textContent(), /Timing: 0\.0s/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const watch = "http://127.0.0.1:4173";
const lab = "http://127.0.0.1:4174";
const watchWorker = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const bolt = "https://vidbolt.xyz";
const assets = new URL("../", import.meta.url);
const screenshotDir = process.env.HORIZON_CINEMATIC_SCREENSHOTS;

async function screenshot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: screenshotDir + "/" + name + ".png" });
}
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

test("an empty cross-origin provider frame leaves the Watch canvas black", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === bolt) return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
      if (url.origin !== lab || url.pathname.startsWith("/api/")) return route.abort();
      return route.fulfill({ path: fileURLToPath(new URL("video-lab" + url.pathname, assets)) });
    });
    await page.goto(lab + "/player-overlay.html?type=movie&id=550&provider=vidbolt&from=search");
    assert.ok(page.frames().some(frame => frame.url().startsWith(bolt + "/")));
    const pixel = await page.screenshot({ clip: { x: 200, y: 350, width: 1, height: 1 } });
    await page.goto("about:blank");
    const rgb = await page.evaluate(async png => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
    }, pixel.toString("base64"));
    assert.deepEqual(rgb, [0, 0, 0]);
  } finally { await browser.close(); }
});

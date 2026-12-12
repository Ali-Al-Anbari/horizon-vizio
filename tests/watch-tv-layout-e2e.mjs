// TV layouts for Search and Details, driven by remote keys with stand-in catalog data.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const assets = new URL("../universal-search/", import.meta.url);
const origin = "http://watch.test";
const show = { type: "tv", id: 7, title: "Fixture Show", date: "2020-01-01", overview: "A fixture. ".repeat(30), genres: ["Drama"],
  seasons: [{ number: 1, count: 8, name: "Season 1" }], cast: ["One", "Two"], creators: ["Three"], networks: ["Four"], status: "Returning", rating: "TV-14" };
const episodes = Array.from({ length: 8 }, (_, i) => ({ number: i + 1, title: "Episode " + (i + 1), overview: "Plot.", date: "2020-01-01" }));

episodes[0].still = "/missing.jpg";
episodes[1].still = "invalid path";

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [width, height] of [[1920, 1080], [1280, 720]]) {
    const page = await browser.newPage({ viewport: { width, height },
      userAgent: "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/96.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/search") return route.fulfill({ json: { results: [show] } });
      if (url.pathname === "/api/title/tv/7") return route.fulfill({ json: show });
      if (url.pathname.startsWith("/api/season/")) return route.fulfill({ json: { episodes } });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
      const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), assets));
      return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto(origin);
    await page.locator("#search-toggle").click();
    await page.locator("#query").fill("fixture");
    const card = page.locator("#results button").first();
    await card.waitFor();

    const widths = () => page.evaluate(() => [document.body.classList.contains("keyboard-open"),
      document.querySelector(".results-panel").getBoundingClientRect().width]);
    const [open, narrow] = await widths();
    assert.equal(open, true, "TV shows the keyboard by default");
    const focused = () => page.evaluate(() => document.activeElement.closest(".filters") ? "filters"
      : document.activeElement.closest("#results") ? "results" : document.activeElement.closest("#keyboard-keys") ? "keys" : document.activeElement.id);
    const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); return focused(); };
    await page.locator(".filters button").first().focus();
    assert.equal(await press("ArrowDown"), "results");
    assert.equal(await press("ArrowUp"), "filters");
    assert.equal(await press("ArrowDown", "ArrowLeft"), "keys", "Left from the results returns to the keyboard");
    assert.equal(await press("ArrowRight"), "results");
    await page.locator("#keyboard-toggle").click();
    const [closed, wide] = await widths();
    assert.equal(closed, false);
    assert.ok(wide > narrow * 1.3, "results take the full width without the keyboard");
    await page.locator("#query").focus();
    assert.equal(await press("ArrowDown"), "filters");
    assert.equal(await press("ArrowDown"), "results");
    assert.match(await press("ArrowLeft"), /-toggle$/, "Left from the first result reaches the side menu");

    await card.click();
    await page.locator("#episode-list .episode-play").first().waitFor();
    await page.locator("#detail-information:not([hidden])").waitFor();
    const box = id => page.evaluate(id => document.getElementById(id).getBoundingClientRect().toJSON(), id);
    assert.ok((await box("detail-information")).top >= (await box("detail-actions")).bottom - 1, "facts sit under the actions");
    assert.ok((await box("season-selector-btn")).bottom <= height, "the season picker peeks into the first screen");

    await page.locator("#detail-actions button").first().focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(1200);
    assert.ok(await page.evaluate(() => document.activeElement.classList.contains("episode-play")));
    assert.ok((await box("detail-information")).bottom <= 10, "the details leave the screen while browsing episodes");
    assert.ok((await box("season-selector-btn")).top > (await box("details-back")).bottom, "Back does not cover the season picker");
    const tiles = page.locator("#episode-list .episode-art");
    await tiles.first().locator("img").waitFor({ state: "detached" });
    assert.equal(await tiles.count(), episodes.length);
    assert.equal(await tiles.first().locator(".episode-badge-overlay").textContent(), "S1 E1");
    assert.match(await tiles.nth(1).textContent(), /^02/);
    assert.ok((await box("episode-list")).bottom <= height, "the episode row is fully visible");
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("watch TV layout: ok");
} finally {
  await browser.close();
}

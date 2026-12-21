// A season of hundreds of episodes attaches a window of cards, follows the remote in both directions and stays cheap per key.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const assets = new URL("../universal-search/", import.meta.url);
const origin = "http://watch.test";
const count = 500;
const show = { type: "tv", id: 7, title: "Fixture Show", date: "2020-01-01", overview: "A fixture. ".repeat(30), genres: ["Drama"],
  seasons: [{ number: 1, count, name: "Season 1" }], cast: ["One"], creators: ["Two"], networks: ["Three"], status: "Returning", rating: "TV-14" };
const episodes = Array.from({ length: count }, (_, i) => ({ number: i + 1, title: "Episode " + (i + 1), overview: "Plot.",
  date: "2020-01-01", still: "/still" + (i + 1) + ".jpg" }));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const tvAgent = "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast";

async function open({ resume = 0, recommendations = false } = {}) {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, userAgent: tvAgent });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({ resume }) => {
    window.__rects = 0;
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () { window.__rects += 1; return rect.call(this); };
    if (resume && !localStorage.getItem("horizon-universal-search-history-v1")) {
      localStorage.setItem("horizon-universal-search-history-v1", JSON.stringify({ version: 2, items: [{ type: "tv", id: 7,
        title: "Fixture Show", season: 1, episode: resume, subtitle: "off", at: Date.now(), episodeTitle: "Episode " + resume,
        progress: { position: 600, duration: 1320, updatedAt: Date.now(), completed: false } }] }));
    }
  }, { resume });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/png", body: png });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/search") return route.fulfill({ json: { results: [show] } });
    if (url.pathname === "/api/title/tv/7") return route.fulfill({ json: show });
    if (url.pathname.startsWith("/api/season/")) return route.fulfill({ json: { episodes } });
    if (url.pathname === "/api/recommendations/tv/7" && recommendations) return route.fulfill({ json: { results: [] } });
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), assets));
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin);
  await page.locator("#search-toggle").click();
  await page.locator("#query").fill("fixture");
  await page.locator("#results button").first().click();
  await page.locator("#episode-list .episode-play").first().waitFor();
  return { browser, page, errors };
}
const attached = page => page.evaluate(() => {
  const numbers = [...document.querySelectorAll("#episode-list .episode-play")].map(card => Number(card.dataset.episode));
  return { total: numbers.length, first: numbers[0], last: numbers[numbers.length - 1],
    contiguous: numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1) };
});
const focused = page => page.evaluate(() => Number(document.activeElement.dataset.episode));
const press = async (page, key, times) => { for (let i = 0; i < times; i += 1) await page.keyboard.press(key); };

test("a 500-episode season attaches a window, not every card", async () => {
  const { browser, page, errors } = await open();
  try {
    const win = await attached(page);
    assert.ok(win.total <= 60, "attached " + win.total);
    assert.equal(win.first, 1);
    assert.ok(win.contiguous);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("the window is anchored on the episode being resumed", async () => {
  const { browser, page } = await open({ resume: 250 });
  try {
    const win = await attached(page);
    assert.ok(win.total <= 60 && win.first <= 250 && win.last >= 250 && win.contiguous, JSON.stringify(win));
    assert.equal(await page.locator('#episode-list .episode-play[data-episode="250"]').count(), 1);
  } finally { await browser.close(); }
});

test("the remote walks the whole season forward and back without gaps", async () => {
  const { browser, page, errors } = await open();
  try {
    await page.locator("#episode-list .episode-play").first().focus();
    await press(page, "ArrowRight", 150);
    assert.equal(await focused(page), 151);
    const win = await attached(page);
    assert.ok(win.contiguous && win.last >= 151 && win.total < 300, JSON.stringify(win));
    await press(page, "ArrowLeft", 150);
    assert.equal(await focused(page), 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("walking back from a resumed episode attaches the earlier ones", async () => {
  const { browser, page } = await open({ resume: 250 });
  try {
    await page.locator('#episode-list .episode-play[data-episode="250"]').focus();
    await press(page, "ArrowLeft", 60);
    assert.equal(await focused(page), 190);
    const win = await attached(page);
    assert.ok(win.contiguous && win.first <= 190, JSON.stringify(win));
  } finally { await browser.close(); }
});

test("a key press in the episode row measures layout a handful of times, and Down stays in the row", async () => {
  const { browser, page } = await open();
  try {
    await page.locator("#episode-list .episode-play").first().focus();
    await page.evaluate(() => { window.__rects = 0; });
    await press(page, "ArrowRight", 10);
    const rects = await page.evaluate(() => window.__rects);
    assert.ok(rects <= 30, "10 presses measured layout " + rects + " times");
    await press(page, "ArrowDown", 2);
    assert.equal(await focused(page), 11, "Down in a single row does not jump to the end of the season");
  } finally { await browser.close(); }
});

test("the attached window stays bounded however far the remote travels", async () => {
  const { browser, page, errors } = await open();
  try {
    await page.locator("#episode-list .episode-play").first().focus();
    const left = () => page.evaluate(() => Math.round(document.activeElement.getBoundingClientRect().left));
    let most = 0, jumps = 0;
    for (const [key, times] of [["ArrowRight", 260], ["ArrowLeft", 259]]) {
      let before = null;
      for (let i = 0; i < times; i += 1) {
        await page.keyboard.press(key);
        most = Math.max(most, (await attached(page)).total);
        const x = await left();
        // Past the first screen the focused card holds one of a few on-screen positions.
        if (before !== null && i > 8 && Math.abs(x - before) > 600) jumps += 1;
        before = x;
      }
    }
    assert.ok(most <= 100, "attached up to " + most + " cards");
    assert.equal(jumps, 0, "the row jumped under the focused card");
    assert.equal(await focused(page), 2);
    assert.ok((await attached(page)).contiguous);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("scrolling the row far from the focused card never removes it", async () => {
  const { browser, page } = await open();
  try {
    await page.locator("#episode-list .episode-play").first().focus();
    for (let i = 0; i < 20; i += 1) {
      await page.locator("#episode-list").evaluate(list => { list.scrollLeft = list.scrollWidth; });
      await page.waitForTimeout(60);
    }
    assert.equal(await focused(page), 1);
    assert.ok((await attached(page)).contiguous);
  } finally { await browser.close(); }
});

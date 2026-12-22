// Remote and keyboard navigation regressions from audit finding F-29, driven in a real browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const assets = new URL("../universal-search/", import.meta.url);
const origin = "http://watch.test";
const tvAgent = "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast";
const shows = Array.from({ length: 12 }, (_, i) => ({ type: "tv", id: i + 1, title: "Show " + (i + 1), date: "2020-01-01",
  overview: "A fixture.", genres: ["Drama"], seasons: [{ number: 1, count: 6, name: "Season 1" }], cast: ["One"], creators: ["Two"],
  networks: ["Three"], status: "Returning", rating: "TV-14", poster: "/p.jpg", backdrop: "/b.jpg" }));
const episodes = Array.from({ length: 6 }, (_, i) => ({ number: i + 1, title: "Episode " + (i + 1), overview: "Plot.",
  date: "2020-01-01", still: "/s.jpg" }));
const watched = () => shows.map((show, i) => ({ type: "tv", id: show.id, title: show.title, season: 1, episode: 1, subtitle: "off",
  poster: "/p.jpg", at: Date.now() - i * 1000, progress: { position: 600, duration: 1320, updatedAt: Date.now() - i * 1000,
    completed: false, provider: "vidbolt" } }));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function open({ rows = watched(), desktop = false, url = "/", state = null, init, catalog = [] } = {}) {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, serviceWorkers: "block",
    ...(desktop ? {} : { userAgent: tvAgent }) });
  if (init) await page.addInitScript(init);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({ rows, state }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("horizon-universal-search-history-v1", JSON.stringify({ version: 2, items: rows }));
    if (state) sessionStorage.setItem("horizon-universal-search-view-v1", JSON.stringify(state));
  }, { rows, state });
  await page.route("**/*", route => {
    const address = new URL(route.request().url());
    if (address.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/png", body: png });
    if (address.origin !== origin) return route.abort();
    const title = address.pathname.match(/^\/api\/title\/tv\/(\d+)$/);
    if (title) return route.fulfill({ json: shows[title[1] - 1] });
    if (address.pathname.startsWith("/api/season/")) return route.fulfill({ json: { episodes } });
    if (address.pathname.startsWith("/api/")) return route.fulfill({ json: { results: catalog, candidates: catalog } });
    const file = fileURLToPath(new URL("." + (address.pathname === "/" ? "/index.html" : address.pathname), assets));
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + url);
  await page.waitForFunction(() => !!(window.HorizonUniversalSearch && window.HorizonUniversalSearch.app));
  return { browser, page, errors };
}
const visible = (page, id) => page.evaluate(id => !document.getElementById(id).hidden, id);
const active = page => page.evaluate(() => document.activeElement.id);

test("Back returns Home after playing a title that was opened from Home", async () => {
  const { browser, page, errors } = await open({ url: "/?return=1&showId=2&season=1&episode=1&sub=off",
    state: { version: 1, view: "details", filter: "all", query: "", type: "tv", id: 2, season: 1, subtitle: "off", source: "watch" } });
  try {
    await page.locator("#episode-list .episode-play").first().waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("details-view").hidden);
    assert.equal(await visible(page, "watch-view"), true);
    assert.equal(await visible(page, "search-view"), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("arrow keys edit the history filter on a desktop instead of leaving it", async () => {
  const { browser, page } = await open({ desktop: true });
  try {
    await page.locator("#history-toggle").click();
    await page.locator("#history-view-all").click();
    await page.locator("#history-search-input").click();
    await page.keyboard.type("Show");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Backspace");
    assert.equal(await active(page), "history-search-input");
    assert.equal(await page.locator("#history-search-input").inputValue(), "Shw");
  } finally { await browser.close(); }
});

test("Right from the rail reaches an empty tab's controls, and Left returns to Home on the rail", async () => {
  const { browser, page } = await open({ rows: [] });
  try {
    await page.locator("#tv-toggle").focus();
    await page.keyboard.press("Enter");
    await page.locator("#filter-btn-genre").waitFor();
    await page.locator("#tv-toggle").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => !!document.activeElement.closest("#watch-filter-strip, #watch-filter-empty")), true,
      "focus left the rail for the content: " + await active(page));
    await page.locator("#filter-btn-genre").focus();
    await page.keyboard.press("ArrowLeft");
    assert.equal(await active(page), "watch-toggle");
  } finally { await browser.close(); }
});

test("edge hover scrolls a row without drawing an empty outline", async () => {
  const { browser, page } = await open({ desktop: true });
  try {
    const row = await page.locator("#watch-continue-row").boundingBox();
    for (const x of [1600, 1750, 1880, 1912]) await page.mouse.move(x, row.y + row.height / 2, { steps: 4 });
    await page.waitForFunction(() => document.querySelector(".watch-home-row.is-hold-scrolling"));
    assert.equal(await page.evaluate(() =>
      getComputedStyle(document.querySelector(".watch-home-row.is-hold-scrolling"), "::after").content), "none");
  } finally { await browser.close(); }
});

test("a tap that interrupts a settling hold is not undone by it", async () => {
  const { browser, page } = await open();
  try {
    await page.locator("#watch-continue-row button").first().focus();
    for (let i = 0; i < 10; i += 1) { await page.keyboard.down("ArrowRight"); await page.waitForTimeout(40); }
    await page.keyboard.up("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    const ordinal = () => page.evaluate(() => Number(document.activeElement.dataset.homeOrdinal));
    const tapped = await ordinal();
    await page.waitForTimeout(700);
    assert.equal(await ordinal(), tapped);
  } finally { await browser.close(); }
});

test("Down still leaves the desktop History filter for the results", async () => {
  const { browser, page } = await open({ desktop: true });
  try {
    await page.locator("#history-toggle").click();
    await page.locator("#history-view-all").click();
    await page.locator("#history-search-input").click();
    await page.keyboard.press("ArrowDown");
    assert.notEqual(await active(page), "history-search-input");
  } finally { await browser.close(); }
});

// A desktop or phone launch mirrors views into browser history; a TV does not.
test("Back draws Home once when the browser keeps history", async () => {
  const { browser, page } = await open({ desktop: true });
  try {
    await page.locator("#watch-continue-row button").first().click();
    await page.locator("#episode-list .episode-play").first().waitFor();
    await page.evaluate(() => { document.getElementById("details-back").click(); window.__card = document.activeElement; });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.__card.isConnected && window.__card === document.activeElement), true);
  } finally { await browser.close(); }
});

test("Back from the episode list reaches where the title was opened from, and stays", async () => {
  const { browser, page, errors } = await open({ desktop: true, url: "/?return=1&episodes=1&showId=2&season=1&episode=1&sub=off",
    state: { version: 1, view: "episodes", filter: "all", query: "", type: "tv", id: 2, season: 1, subtitle: "off", source: "watch" } });
  try {
    await page.waitForFunction(() => window.HorizonUniversalSearch.app.state.view === "episodes");
    await page.locator("#episode-list .episode-play").first().waitFor();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(700);
    assert.equal(await visible(page, "watch-view"), true);
    assert.equal(await visible(page, "details-view"), false);
    assert.ok(await page.locator("#watch-continue-row button").count() > 0, "Home is drawn");
    assert.equal(await page.evaluate(() => history.state.horizonWatchView), "watch");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("Back from Search to Home returns through history instead of adding to it", async () => {
  const { browser, page } = await open({ desktop: true });
  try {
    await page.locator("#search-toggle").click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    assert.equal(await visible(page, "watch-view"), true);
    assert.equal(await page.evaluate(() => history.state.depth), 0);
  } finally { await browser.close(); }
});

test("the hero trailer stops behind a filter menu, on a tab switch and in a blurred window, and resumes after", async () => {
  const { browser, page, errors } = await open({ catalog: shows.map((show, i) => ({ ...show, id: 100 + i, genreIds: [18], keywordIds: [], popularity: 50 - i,
    voteCount: 900, voteAverage: 8, sources: [{ kind: "trending" }] })), init: () => {
    window.__trailer = "";
    const kit = { create: () => ({ show(row) { window.__trailer = row ? row.title : ""; }, stop() { window.__trailer = ""; } }), beep() {} };
    Object.defineProperty(window, "HorizonHeroTrailer", { get: () => kit, set() {} });
  } });
  const playing = () => page.evaluate(() => window.__trailer);
  try {
    const hero = await playing();
    assert.match(hero, /^Show /);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    assert.equal(await playing(), "");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal(await playing(), hero);
    await page.evaluate(() => document.getElementById("tv-toggle").click());
    await page.locator("#filter-btn-genre").waitFor();
    await page.evaluate(() => document.getElementById("filter-btn-genre").click());
    assert.equal(await playing(), "");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal(await playing(), "", "still behind the menu");
    await page.keyboard.press("Escape");
    assert.equal(await visible(page, "watch-filter-menu"), false);
    assert.match(await playing(), /^Show /);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

// The in-player episode drawer with a season of hundreds of episodes: one storage read, a window of rows, no gaps on the remote.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const lab = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const root = new URL("../video-lab/", import.meta.url);
const count = 500;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const episodes = Array.from({ length: count }, (_, i) => ({ number: i + 1, title: "Episode title " + (i + 1), date: "2009-03-18",
  runtime: 22, still: "/still" + (i + 1) + ".jpg", overview: "Plot. ".repeat(10) }));

async function open(episode) {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    window.__reads = 0;
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) { if (key === "horizon-video-lab-progress-v1") window.__reads += 1; return getItem.call(this, key); };
    if (location.origin.includes("video-lab") && !localStorage.getItem("seeded")) {
      localStorage.setItem("seeded", "1");
      const row = (e, position, completed) => ({ identity: "tv:2190:2:" + e, position, duration: 1320, updatedAt: 1, provider: "vidbolt", completed });
      localStorage.setItem("horizon-video-lab-progress-v1", JSON.stringify({ version: 1,
        items: [row(2, 1320, true), row(3, 600, false), row(250, 1320, true)] }));
    }
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "https://vidbolt.xyz") return route.fulfill({ contentType: "text/html", body: "<body style='background:#234'></body>" });
    if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/png", body: png });
    if (url.origin === watch && /^\/api\/(title|season)\//.test(url.pathname)) {
      const season = /season\/tv\/2190\/(\d+)$/.exec(url.pathname);
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: season
        ? { number: Number(season[1]), episodes } : { seasons: [{ number: 1 }, { number: 2 }, { number: 3 }] } });
    }
    if (url.origin !== lab || url.pathname.startsWith("/api/")) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL("." + url.pathname, root)) }).catch(() => route.fulfill({ status: 404, body: "" }));
  });
  await page.goto(lab + "/player-overlay.html?showId=2190&season=2&episode=" + episode + "&provider=vidbolt&from=search&name=South%20Park");
  await page.waitForFunction(() => document.getElementById("episode-caption").textContent.includes("Episode title"));
  await page.keyboard.press("ArrowUp");
  await page.locator("#episodes").focus();
  await page.evaluate(() => { window.__reads = 0; });
  await page.keyboard.press("Enter");
  await page.locator(".episode-row").first().waitFor();
  return { browser, page, errors };
}
const rows = page => page.evaluate(() => {
  const numbers = [...document.querySelectorAll(".episode-row")].map(row => Number(row.querySelector("strong").textContent.split(".")[0]));
  return { total: numbers.length, first: numbers[0], last: numbers[numbers.length - 1],
    contiguous: numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1) };
});
const focused = page => page.evaluate(() => Number(document.activeElement.querySelector("strong").textContent.split(".")[0]));
const press = async (page, key, times) => { for (let i = 0; i < times; i += 1) await page.keyboard.press(key); };

test("500 episodes: one storage read, a window of rows, progress on the rows that have it", async () => {
  const { browser, page, errors } = await open(9);
  try {
    const win = await rows(page);
    assert.ok(win.total <= 60 && win.first === 1 && win.contiguous, JSON.stringify(win));
    assert.equal(await page.evaluate(() => window.__reads), 1, "opening reads the saved progress once");
    assert.equal(await focused(page), 9);
    const marks = await page.evaluate(() => [...document.querySelectorAll(".episode-row")].slice(0, 3).map(row =>
      row.querySelector("small").textContent.split(" · ")[0] + "|" + Boolean(row.querySelector(".episode-bar"))));
    assert.deepEqual(marks, ["22 min|false", "Watched|true", "12 min left|true"]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("the remote walks down 150 episodes and back without gaps", async () => {
  const { browser, page } = await open(9);
  try {
    await press(page, "ArrowDown", 150);
    assert.equal(await focused(page), 159);
    const win = await rows(page);
    assert.ok(win.contiguous && win.last >= 159 && win.total < 300, JSON.stringify(win));
    await press(page, "ArrowUp", 150);
    assert.equal(await focused(page), 9);
  } finally { await browser.close(); }
});

test("a window opened at episode 250 reaches the earlier episodes upward and keeps the focused row in view", async () => {
  const { browser, page } = await open(250);
  try {
    const win = await rows(page);
    assert.ok(win.total <= 60 && win.first <= 250 && win.last >= 250 && win.contiguous, JSON.stringify(win));
    assert.equal(await focused(page), 250);
    await press(page, "ArrowUp", 60);
    assert.equal(await focused(page), 190);
    const inView = await page.evaluate(() => {
      const box = document.getElementById("episode-menu-list").getBoundingClientRect(), row = document.activeElement.getBoundingClientRect();
      return row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
    });
    assert.ok(inView, "the focused row stays inside the list after rows are added above it");
  } finally { await browser.close(); }
});

test("the drawer keeps a bounded number of rows over the whole season", async () => {
  const { browser, page, errors } = await open(9);
  try {
    let most = 0;
    for (const key of ["ArrowDown", "ArrowUp"]) {
      for (let i = 0; i < 260; i += 1) {
        await page.keyboard.press(key);
        if (i % 10 === 0) most = Math.max(most, (await rows(page)).total);
      }
    }
    assert.ok(most > 0 && most <= 100, "attached up to " + most + " rows");
    assert.equal(await focused(page), 9);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

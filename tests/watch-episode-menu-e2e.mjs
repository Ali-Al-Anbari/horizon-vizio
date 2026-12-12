// In-player episode drawer, one-press episode changes and transport geometry, driven by remote keys.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const lab = "http://127.0.0.1:4174";
const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const bolt = "https://vidbolt.xyz";
const assets = new URL("../", import.meta.url);
const screenshotDir = process.env.HORIZON_EPISODE_SCREENSHOTS;
const tvAgent = "Mozilla/5.0 Vizio SmartCast Chrome/79.0";
const titles = { 1: 8, 2: 14, 3: 6 };
const episodes = season => Array.from({ length: titles[season] }, (_, i) => ({ number: i + 1,
  title: "Episode title " + (i + 1), date: "2009-03-18", runtime: 22, still: "/still" + (i + 1) + ".jpg",
  overview: "A description long enough to wrap onto a second line in the drawer, so the clamp is exercised. ".repeat(2) }));
const still = "<svg xmlns='http://www.w3.org/2000/svg' width='320' height='180'><rect width='320' height='180' fill='#365b6d'/></svg>";

async function shot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: screenshotDir + "/" + name + ".png" });
}
async function player(browser, { width = 1920, height = 1080, agent = tvAgent, episode = 9, api = () => true } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, userAgent: agent });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    if (location.hostname !== "127.0.0.1" || localStorage.getItem("horizon-video-lab-progress-v1")) return;
    const row = (episode, position, completed) => ({ identity: "tv:2190:2:" + episode, position, duration: 1320,
      updatedAt: 1, provider: "vidbolt", completed });
    localStorage.setItem("horizon-video-lab-progress-v1", JSON.stringify({ version: 1,
      items: [row(8, 1320, true), row(10, 600, false)] }));
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === bolt) return route.fulfill({ contentType: "text/html",
      body: "<body style='margin:0;height:100vh;background:linear-gradient(135deg,#2c4f63,#8a6a4a)'></body>" });
    if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/svg+xml", body: still });
    if (url.origin === watch && /^\/api\/(title|season)\//.test(url.pathname)) {
      if (!api()) return route.fulfill({ status: 502, headers: { "access-control-allow-origin": "*" }, json: {} });
      const season = /season\/tv\/2190\/(\d+)$/.exec(url.pathname);
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: season
        ? { number: Number(season[1]), episodes: episodes(Number(season[1])) }
        : { seasons: [1, 2, 3].map(number => ({ number })) } });
    }
    if (url.origin === watch && url.pathname === "/") return route.fulfill({ contentType: "text/html", body: "Watch" });
    if (url.origin !== lab || url.pathname.startsWith("/api/")) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL("video-lab" + url.pathname, assets)) });
  });
  await page.goto(lab + "/player-overlay.html?showId=2190&season=2&episode=" + episode
    + "&provider=vidbolt&from=search&name=South%20Park");
  await page.waitForFunction(() => document.getElementById("episode-caption").textContent.includes("Episode title"))
    .catch(() => {});
  return { page, errors };
}
const active = page => page.evaluate(() => {
  const node = document.activeElement;
  return node.id || (node.querySelector("strong") || node).textContent;
});
const rect = (page, selector) => page.evaluate(selector => document.querySelector(selector)
  .getBoundingClientRect().toJSON(), selector);
async function openDrawer(page) {
  await page.keyboard.press("ArrowUp");
  await page.locator("#episodes").focus();
  await page.keyboard.press("Enter");
  await page.locator(".episode-row").first().waitFor();
}

for (const [width, height] of [[1920, 1080], [1280, 720]]) {
  test(`drawer keeps playback, follows the remote and restores focus at ${width}x${height}`, async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const { page, errors } = await player(browser, { width, height });
      await page.keyboard.press("ArrowUp");
      const [rewind, play, forward] = await Promise.all(["#rewind", "#play-pause", "#forward"].map(id => rect(page, id)));
      for (const seek of [rewind, forward]) assert.ok(Math.abs(seek.width - seek.height) < 1, "seek buttons are circles");
      assert.ok(Math.abs((rewind.x + rewind.width / 2 + forward.x + forward.width / 2) / 2 - width / 2) < 2);
      assert.ok(Math.abs(play.x + play.width / 2 - width / 2) < 2);
      const gap = play.left - rewind.right;
      assert.ok(gap >= width * .034 && gap <= width * .038, "seek to play gap: " + gap);
      await page.waitForTimeout(500); // past the reveal fade
      await shot(page, "controls-" + height);

      const frame = await page.locator("#player-frame").getAttribute("src");
      const url = page.url();
      await openDrawer(page);
      assert.equal(page.url(), url);
      assert.equal(await page.locator("#player-frame").getAttribute("src"), frame, "playback was not reloaded");
      assert.match(await active(page), /^9\. /);
      const list = await rect(page, "#episode-menu-list"), current = await rect(page, ".episode-row:focus");
      assert.ok(Math.abs((current.top + current.height / 2) - (list.top + list.height / 2)) < list.height * .2,
        "current episode is mid-list");
      const panel = await rect(page, "#episode-menu");
      assert.ok(panel.right <= width && panel.left >= width * .55 && panel.bottom <= height);
      for (const id of ["#rewind", "#play-pause", "#episodes", "#timeline-track"])
        assert.equal(await page.locator(id).isVisible(), false, id + " is hidden behind the drawer");
      assert.match(await page.locator(".episode-row.is-playing").textContent(), /Now playing/);
      assert.match(await page.locator(".episode-row").nth(7).textContent(), /Watched/);
      assert.match(await page.locator(".episode-row").nth(9).textContent(), /12 min left/);
      assert.equal(await page.locator(".episode-bar").count(), 2);
      await shot(page, "episodes-" + height);
      // The controls' idle timer must not close the drawer.
      await page.waitForTimeout(5300);
      assert.equal(await page.locator("#episode-menu").isVisible(), true);

      await page.keyboard.press("ArrowDown");
      assert.match(await active(page), /^10\. /);
      await shot(page, "episodes-focused-" + height);
      for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowDown");
      assert.match(await active(page), /^14\. /);
      const last = await rect(page, ".episode-row:focus"), box = await rect(page, "#episode-menu-list");
      assert.ok(last.bottom <= box.bottom + 1 && last.top >= box.top - 1, "last row is fully visible");

      await page.keyboard.press("ArrowRight");
      await page.locator("#episode-menu-title", { hasText: "Season 3" }).waitFor();
      await page.locator(".episode-row").first().waitFor();
      assert.match(await active(page), /^1\. /);
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.locator("#episode-menu-title").textContent(), "Season 3");
      await page.keyboard.press("ArrowLeft");
      await page.locator("#episode-menu-title", { hasText: "Season 2" }).waitFor();
      await page.locator(".episode-row.is-playing").waitFor();

      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#episode-menu").isVisible(), false);
      assert.equal(await active(page), "episodes");
      assert.equal(page.url(), url);
      await page.keyboard.press("Enter");
      await page.locator(".episode-row.is-playing").waitFor();
      await page.keyboard.press("Enter"); // the current episode just closes the drawer
      assert.equal(await active(page), "episodes");
      assert.equal(page.url(), url);

      await page.keyboard.press("Enter");
      await page.locator(".episode-row.is-playing").waitFor();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await page.waitForURL(/season=2&episode=10&.*episodeTrail=2%3A9/);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

test("Next and Previous change episode on one press, across seasons, and stop at the ends", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const { page, errors } = await player(browser, { episode: 14 });
    const press = async id => {
      await page.keyboard.press("ArrowUp");
      await page.locator(id).focus();
      await page.keyboard.press("Enter");
    };
    await press("#next-episode");
    await page.waitForURL(/season=3&episode=1&/);
    await page.waitForLoadState("load");
    await press("#previous-episode");
    await page.waitForURL(/season=2&episode=14&/);
    await page.goto(lab + "/player-overlay.html?showId=2190&season=3&episode=6&provider=vidbolt&from=search");
    const url = page.url();
    await press("#next-episode");
    await page.locator("#command-status", { hasText: "No later episode has aired yet." }).waitFor();
    assert.equal(page.url(), url);
    await page.goto(lab + "/player-overlay.html?showId=2190&season=1&episode=1&provider=vidbolt&from=search");
    await press("#previous-episode");
    await page.locator("#command-status", { hasText: "This is the first episode." }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("a failed list offers retry and Watch, and Back still works", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    let up = false;
    const { page, errors } = await player(browser, { api: () => up });
    await page.keyboard.press("ArrowUp");
    await page.locator("#episodes").focus();
    await page.keyboard.press("Enter");
    await page.getByText("Episodes could not be loaded.").waitFor();
    assert.equal(await active(page), "Try again");
    await page.keyboard.press("Escape");
    assert.equal(await active(page), "episodes");
    await page.keyboard.press("Enter");
    await page.getByText("Try again").waitFor();
    up = true;
    await page.keyboard.press("Enter");
    await page.locator(".episode-row.is-playing").waitFor();
    await page.keyboard.press("Escape");
    up = false;
    await page.reload();
    await page.keyboard.press("ArrowUp");
    await page.locator("#episodes").focus();
    await page.keyboard.press("Enter");
    await page.getByText("Open the list in Watch").waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.waitForURL(/return=1&episodes=1&showId=2190&season=2&episode=9/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("desktop pointer opens, browses seasons and closes on an outside click", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const { page, errors } = await player(browser, { width: 1440, height: 900,
      agent: "Mozilla/5.0 (Macintosh) Chrome/130" });
    await page.locator("#episodes").click();
    await page.locator(".episode-row.is-playing").waitFor();
    await page.locator("#episode-season-next").click();
    await page.locator("#episode-menu-title", { hasText: "Season 3" }).waitFor();
    assert.equal(await page.locator("#episode-menu").isVisible(), true);
    await page.mouse.click(200, 450);
    assert.equal(await page.locator("#episode-menu").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

// The empty-state button on Discover is Select Seed, Retry, Choose Another Seed or Clear Filters depending on why it
// is empty. OK on the remote must do what a click does, not always wipe the filters.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const root = new URL("../universal-search/", import.meta.url);
const origin = "http://127.0.0.1:4173";

const seed = { type: "tv", id: 1, title: "Seed Show", date: "2020-01-01" };

async function openDiscover(script) {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
    userAgent: "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), root));
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/index.html?mock=1");
  await page.waitForFunction(() => !!window.HorizonUniversalSearch && !!window.HorizonSearchMock);
  await page.evaluate(script, seed);
  await page.locator("#discover-toggle").click();
  const button = page.locator("#watch-filter-empty-clear");
  await button.waitFor({ state: "visible" });
  await button.focus();
  return { browser, page, button, errors };
}

test("OK on Choose Another Seed opens the seed menu, as a click does", { timeout: 40000 }, async () => {
  const { browser, page, button, errors } = await openDiscover(seed => {
    window.HorizonSearchMock.discoverSimilar = () => ({ seed, candidates: [] });
  });
  try {
    assert.equal(await button.textContent(), "Choose Another Seed");
    await page.keyboard.press("Enter");
    await page.locator(".filter-menu-option").first().waitFor({ state: "visible" });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("OK on Retry retries the request instead of clearing the filters", { timeout: 40000 }, async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
      userAgent: "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast" });
    let requests = 0;
    await page.addInitScript(() => {
      if (!localStorage.getItem("horizon-universal-search-history-v1")) {
        localStorage.setItem("horizon-universal-search-history-v1", JSON.stringify({ version: 2, items: [{ type: "tv", id: 7,
          title: "Fixture Show", season: 1, episode: 1, subtitle: "off", at: Date.now() }] }));
      }
    });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://watch.test") return route.abort();
      if (url.pathname === "/api/discover-similar") {
        requests += 1;
        return requests === 1 ? route.fulfill({ status: 502, json: {} }) : route.fulfill({ json: { seed, candidates: [] } });
      }
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
      const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), root));
      return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://watch.test/");
    await page.waitForFunction(() => !!window.HorizonUniversalSearch);
    await page.locator("#discover-toggle").click();
    const button = page.locator("#watch-filter-empty-clear");
    await button.waitFor({ state: "visible" });
    assert.equal(await button.textContent(), "Retry");
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("watch-filter-empty-clear").textContent === "Choose Another Seed");
    assert.equal(requests, 2, "the request was repeated");
  } finally { await browser.close(); }
});

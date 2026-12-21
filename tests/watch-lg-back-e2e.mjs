// LG webOS: the Back key (keyCode 461) walks back through Watch and, from the first screen, hands over to the system.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const root = new URL("../universal-search/", import.meta.url);
const origin = "http://127.0.0.1:4173";

async function open(browser, { webos }) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 },
    userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 WebAppManager" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(webos => {
    window.__platformBack = 0;
    if (webos) window.PalmSystem = { platformBack() { window.__platformBack += 1; }, stageReady() {} };
  }, webos);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), root));
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/index.html?mock=1&preview-history=multi-ratings");
  await page.waitForFunction(() => document.querySelectorAll("#watch-continue-row .home-card").length > 0);
  await page.waitForTimeout(500);
  return { page, errors };
}
// The LG remote's Back key reports keyCode 461 and no usable key name.
const back = page => page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown",
  { key: "Unidentified", keyCode: 461, which: 461, bubbles: true, cancelable: true })));

test("Back from a card returns to the menu, and Back from the menu leaves to webOS", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const { page, errors } = await open(browser, { webos: true });
    await page.locator("#watch-continue-row .home-card").first().focus();
    await back(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), "watch-toggle");
    assert.equal(await page.evaluate(() => window.__platformBack), 0, "not yet: there was somewhere to go back to");
    await back(page);
    assert.equal(await page.evaluate(() => window.__platformBack), 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("without webOS Back at the menu stays put and nothing throws", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const { page, errors } = await open(browser, { webos: false });
    await page.locator("#watch-toggle").focus();
    await back(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), "watch-toggle");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

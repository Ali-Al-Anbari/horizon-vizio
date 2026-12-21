// The packaged LG app opens lg-webos/index.html, which hands over to the hosted Watch. If the server cannot be reached
// the TV must stay on this page with a Retry, not be left on a browser error page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const boot = fileURLToPath(new URL("../lg-webos/index.html", import.meta.url));
const host = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";

async function open(browser, { reachable }) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.addInitScript(() => {
    window.PalmSystem = { stageReady() {}, platformBack() { window.__platformBack = (window.__platformBack || 0) + 1; } };
  });
  const state = { reachable, hits: 0 };
  await page.route(host + "/**", route => {
    state.hits += 1;
    return state.reachable ? route.fulfill({ contentType: "text/html", body: "<title>Watch</title>Watch" }) : route.abort("internetdisconnected");
  });
  await page.goto("file://" + boot);
  return { page, state };
}

test("an unreachable server leaves the boot page with a Retry, and Retry loads Watch once it is back", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const { page, state } = await open(browser, { reachable: false });
    await page.locator("#retry-btn").waitFor({ state: "visible" });
    assert.match(await page.locator("#boot-status").textContent(), /could not be reached/);
    assert.ok(page.url().startsWith("file://"), "still on the boot page");
    state.reachable = true;
    await page.keyboard.press("Enter");
    await page.waitForURL(host + "/?lg=1");
  } finally { await browser.close(); }
});

test("a reachable server is opened straight away, and Back on the boot page leaves to webOS", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const { page } = await open(browser, { reachable: true });
    await page.waitForURL(host + "/?lg=1");
    const second = await open(browser, { reachable: false });
    await second.page.locator("#retry-btn").waitFor({ state: "visible" });
    await second.page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { keyCode: 461, which: 461, key: "Unidentified" })));
    assert.equal(await second.page.evaluate(() => window.__platformBack), 1);
  } finally { await browser.close(); }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const origin = "http://localhost";
const assets = new URL("../universal-search", import.meta.url);

// Rotating a phone, or a browser toolbar changing height, fires resize. Shelves must not restart from the first card.
test("mobile shelves keep their horizontal position across rotation and toolbar resizes", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
      serviceWorkers: "block" });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ path: fileURLToPath(assets) + (url.pathname === "/" ? "/index.html" : url.pathname) });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/?mock=1&preview-history=1");
    const row = page.locator(".watch-home-row").first();
    await row.locator(".home-card").first().waitFor();
    await row.evaluate(node => { node.scrollLeft = 420; });
    await page.waitForTimeout(500);
    const before = await row.evaluate(node => node.scrollLeft);
    assert.ok(before > 200, "row did not scroll: " + before);
    for (const size of [{ width: 390, height: 763 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(400);
      assert.ok(await row.evaluate(node => node.scrollLeft) > 200, "row restarted at " + JSON.stringify(size));
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

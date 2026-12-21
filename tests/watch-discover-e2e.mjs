// F-04 in a real browser: ten dislikes must not break /api/discover-similar, and returning to Discover must not refetch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const watch = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const assets = new URL("../universal-search/", import.meta.url);
const candidate = (id, type = "tv") => ({ type, id, title: "Candidate " + id, date: "2020-01-01", overview: "A story about " + id,
  poster: "/p" + id + ".jpg", backdrop: "/b" + id + ".jpg", genreIds: [18], genres: [{ id: 18, name: "Drama" }], keywordIds: [],
  keywords: [], popularity: 50, voteAverage: 7.5, voteCount: 800, sources: [{ kind: "similar", rank: id }] });

test("Discover loads with ten dislikes, sends no avoid list, hides disliked titles, and reuses its data on return", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 },
      userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" });
    const ratings = {};
    for (let id = 101; id <= 110; id++) ratings["tv:" + id] = "disliked";
    await context.addInitScript(ratings => {
      localStorage.setItem("horizon-watch-feedback-v1", JSON.stringify({ version: 1, revision: 10, ratings }));
    }, ratings);
    const similar = [];
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== watch) return route.abort();
      if (url.pathname === "/api/discover-similar") {
        similar.push(url.search);
        if (url.searchParams.has("avoid")) return route.fulfill({ status: 400, json: { error: "invalid_query" } });
        const candidates = [];
        for (let id = 101; id <= 125; id++) candidates.push(candidate(id));
        return route.fulfill({ json: { seed: { type: "tv", id: 1399, title: "Seed Show", date: "2011-04-17", overview: "A long running saga",
          poster: "/seed.jpg", backdrop: "/seedb.jpg", genreIds: [18], keywordIds: [], keywords: [], originalLanguage: "en",
          creators: ["Someone"], cast: ["An Actor"], directors: [] }, candidates } });
      }
      if (url.pathname === "/api/recommendations") return route.fulfill({ json: { seeds: [], avoids: [], candidates: [] } });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: {} });
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname === "/" ? "index.html" : url.pathname.slice(1), assets)) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(watch + "/");
    await page.evaluate(() => {
      const core = window.HorizonSearchCore;
      core.writeHistory(localStorage, core.item("tv", 1399, "Seed Show", 1, 1, "off", Date.now() - 1000,
        { progress: { position: 900, duration: 3000, updatedAt: Date.now() - 1000, provider: "vidbolt", completed: false } }));
    });
    await page.reload();
    await page.locator("#discover-toggle").click();
    const cards = () => page.evaluate(() => Array.from(document.querySelectorAll('[id^="watch-discover-"][id$="-row"] .watch-home-track > *'))
      .map(card => card.getAttribute("aria-label") || card.textContent));
    await page.waitForFunction(() => document.querySelectorAll('[id^="watch-discover-"][id$="-row"] .watch-home-track > *').length > 0);
    assert.equal(similar.length, 1, similar.join(" | "));
    assert.ok(!similar[0].includes("avoid"), "no avoid list on the wire: " + similar[0]);
    const titles = await cards();
    assert.ok(titles.length > 0);
    for (let id = 101; id <= 110; id++) assert.ok(!titles.some(text => new RegExp("Candidate " + id + "(\\D|$)").test(text)), "disliked " + id + " hidden");
    assert.ok(titles.some(text => /Candidate 11[1-9]|Candidate 12/.test(text)), "other candidates shown: " + titles.slice(0, 3));
    await page.locator("#watch-toggle").click();
    await page.locator("#discover-toggle").click();
    await page.waitForTimeout(400);
    assert.equal(similar.length, 1, "returning to Discover reuses the loaded data");
  } finally { await browser.close(); }
});

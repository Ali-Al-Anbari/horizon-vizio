// What a Watch launch downloads, and that the Arabic player still comes up when it is needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, webkit } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const assets = new URL("../universal-search/", import.meta.url);
const origin = "http://watch.test";
const tvAgent = "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast";
const optional = /\/(roya-catalog|arabic-search-engine|arabic-catalog|arabic-providers|watch-i18n|lg-webos-adapter|mock-data|watch-performance)\.js$/;
const engines = { chrome: () => chromium.launch({ channel: "chrome" }), webkit: () => webkit.launch() };

async function open({ engine = "chrome", library, userAgent = tvAgent, init, query = "", outside } = {}) {
  const browser = await engines[engine]();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, userAgent });
  const errors = [], files = [], api = [];
  page.on("pageerror", error => errors.push(error.message));
  if (library) await page.addInitScript(library => {
    if (!sessionStorage.getItem("seeded")) localStorage.setItem("horizon-watch-content-library-v1",
      JSON.stringify({ version: 1, mode: library }));
    sessionStorage.setItem("seeded", "1");
  }, library);
  if (init) await page.addInitScript(init);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return outside ? outside(route, url) : route.abort();
    if (url.pathname.startsWith("/api/")) { api.push(url.pathname); return route.fulfill({ json: {} }); }
    const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), assets));
    if (optional.test(url.pathname)) files.push(url.pathname.slice(1));
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/" + query);
  await page.waitForFunction(() => !!(window.HorizonUniversalSearch && window.HorizonUniversalSearch.app));
  await page.waitForTimeout(300);
  return { browser, page, errors, files, api };
}
const state = page => page.evaluate(() => ({
  lang: document.documentElement.lang,
  adapter: !!(window.HorizonLGWebOS && window.HorizonLGWebOS.enabled),
  launch: typeof window.__HORIZON_LG_LAUNCH__,
  overlay: !!document.getElementById("lg-player-overlay"),
  styles: [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => link.getAttribute("href").split("?")[0]),
}));

for (const engine of Object.keys(engines)) {
  test(engine + ": an English launch downloads no Arabic or LG code", async () => {
    const { browser, page, errors, files, api } = await open({ engine });
    try {
      assert.deepEqual(files, []);
      assert.deepEqual(api.filter(path => path.startsWith("/api/arabic/")), []);
      const now = await state(page);
      assert.equal(now.lang, "en");
      assert.ok(!now.overlay && !now.styles.includes("horizon-video-lab-controls.css"));
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  test(engine + ": an Arabic launch brings up the Arabic interface and player in order", async () => {
    const { browser, page, errors, files } = await open({ engine, library: "arabic" });
    try {
      assert.equal(files.length, 6, files.join());
      const now = await state(page);
      assert.equal(now.lang, "ar");
      assert.ok(now.adapter && now.overlay && now.launch === "function", JSON.stringify(now));
      assert.ok(now.styles.indexOf("horizon-video-lab-controls.css") >= 0
        && now.styles.indexOf("horizon-video-lab-controls.css") < now.styles.indexOf("identity.css"), now.styles.join());
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  test(engine + ": switching the library from an English launch arrives in Arabic, and back", async () => {
    const { browser, page, errors, files } = await open({ engine, library: "standard" });
    try {
      assert.deepEqual(files, []);
      const toggle = () => page.evaluate(() => document.getElementById("settings-content-library").click());
      await Promise.all([page.waitForEvent("load"), toggle()]);
      await page.waitForFunction(() => document.documentElement.lang === "ar" && !!window.__HORIZON_LG_LAUNCH__);
      await toggle();
      await page.waitForFunction(() => document.documentElement.lang === "en");
      assert.equal((await page.locator("#watch-toggle").getAttribute("aria-label")).match(/[\u0600-\u06FF]/), null);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

test("switching to Arabic starts at Home, not on the title or search being left", async () => {
  const { browser, page } = await open({ query: "?lg=1&open=movie&id=550" });
  try {
    await page.locator("#search-toggle").click();
    await page.evaluate(() => { const input = document.getElementById("query"); input.value = "batman";
      input.dispatchEvent(new Event("input", { bubbles: true })); });
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-cat-library").click();
    await page.locator("#settings-content-library").click();
    await page.locator('html[lang="ar"]').waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(() => [location.search, document.getElementById("query").value,
      window.HorizonUniversalSearch.app.state.view]), ["?lg=1&id=550", "", "watch"]);
  } finally { await browser.close(); }
});

test("an English webOS launch still reports the app ready", async () => {
  const { browser, page, errors, files } = await open({
    userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/79.0 Safari/537.36",
    init: () => { window.__ready = 0; window.PalmSystem = { stageReady: () => { window.__ready += 1; }, platformBack() {} }; },
  });
  try {
    assert.deepEqual(files, []);
    assert.equal(await page.evaluate(() => window.__ready), 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

const royaRow = { type: "tv", id: 9001700, title: "Roya Show", season: 1, episode: 2, subtitle: "off", at: Date.now(),
  progress: { position: 300, duration: 2400, updatedAt: Date.now(), provider: "roya_tv", completed: false } };
const seedRoya = "if (!localStorage.length) localStorage.setItem('horizon-universal-search-history-v1', "
  + JSON.stringify(JSON.stringify({ version: 2, items: [royaRow] })) + ")";
const openRoya = page => page.evaluate(row => window.HorizonUniversalSearch.app.openDetails(row), royaRow);

test("an English launch reads a Roya title from Roya, and never asks TMDB for its id", async () => {
  const { browser, page, errors, api } = await open({ init: seedRoya, outside: (route, url) => {
    if (url.hostname !== "backend.roya.tv") return route.abort();
    return url.pathname.endsWith("/details") ? route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: {
      main: { title: "Roya Show", description_str: "From Roya.", episodesCount: 3, program_type: "2" }, casts: {}, ChildsIds: [] } })
      : route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, body: "" });
  } });
  try {
    await openRoya(page);
    await page.waitForFunction(() => document.getElementById("detail-summary").textContent === "From Roya.");
    assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
    assert.deepEqual(api.filter(path => path.includes("9001700") && !path.includes("providers")), []);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("a Roya title says its details are unavailable when Roya cannot be reached", async () => {
  const { browser, page, errors } = await open({ init: seedRoya });
  try {
    await openRoya(page);
    await page.waitForFunction(() => /More details unavailable/.test(document.getElementById("detail-status").textContent));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

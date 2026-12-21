// Chromium 79 (LG webOS 6) has no flexbox `gap:`, `aspect-ratio:` or `inset:`. Modern Chrome can stand in for it:
// strip every flex gap and set html.lg-no-flex-gap, or serve the stylesheets without aspect-ratio and with the
// `@supports not (aspect-ratio)` block switched on. The layout must match the reference. Emulated, not a TV.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../universal-search/", import.meta.url);
const tvAgent = "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 Chrome/79.0 Safari/537.36 DeviceType/SmartTV VIZIO SmartCast";
const show = { type: "tv", id: 7, title: "Fixture Show", date: "2020-01-01", poster: "/p.jpg", overview: "A fixture. ".repeat(20), genres: ["Drama"],
  seasons: [{ number: 1, count: 8, name: "Season 1" }], cast: ["One"], creators: ["Two"], networks: ["Three"], status: "Returning", rating: "TV-14" };
const episodes = Array.from({ length: 8 }, (_, i) => ({ number: i + 1, title: "Episode " + (i + 1), overview: "Plot.", date: "2020-01-01", still: "/s" + i + ".jpg" }));
const art = (w, h) => `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><rect width='${w}' height='${h}' fill='#456'/></svg>`;

async function open(browser, { origin, mock, noAspectRatio = false, width = 1920, height = 1080 }) {
  const page = await browser.newPage({ viewport: { width, height }, userAgent: tvAgent });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "https://image.tmdb.org") return route.fulfill({ contentType: "image/svg+xml", body: art(500, 750) });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/search") return route.fulfill({ json: { results: [show, { ...show, id: 8, title: "Another" }, { ...show, id: 9, poster: null, title: "No art" }] } });
    if (url.pathname.startsWith("/api/title/")) return route.fulfill({ json: show });
    if (url.pathname.startsWith("/api/season/")) return route.fulfill({ json: { episodes } });
    if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    const file = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), root));
    if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
    if (noAspectRatio && file.endsWith(".css")) {
      const css = readFileSync(file, "utf8").replace(/@supports not \(aspect-ratio: 1 \/ 1\)/g, "@media all")
        .replace(/(^|[;{\s])aspect-ratio:\s*[^;}]+;?/g, "$1");
      return route.fulfill({ contentType: "text/css", body: css });
    }
    return route.fulfill({ path: file });
  });
  await page.goto(origin + (mock ? "/index.html?mock=1&preview-history=multi-ratings" : "/"));
  return page;
}
async function openHome(browser, options) {
  const page = await open(browser, { origin: "http://127.0.0.1:4173", mock: true, ...options });
  await page.waitForFunction(() => document.querySelectorAll("#watch-continue-row .home-card").length > 0);
  await page.waitForTimeout(700);
  return page;
}
async function openSearch(browser, options) {
  const page = await open(browser, { origin: "http://watch.test", mock: false, ...options });
  await page.locator("#search-toggle").click();
  await page.locator("#query").fill("fixture");
  await page.locator("#results button").first().waitFor();
  await page.waitForTimeout(700);
  return page;
}
const openDetails = async page => {
  await page.locator("#watch-continue-row .home-card").first().focus();
  await page.keyboard.press("Enter");
  await page.locator("#episode-list .episode-play").first().waitFor();
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(600);
};

// Spacing between consecutive in-flow children of every flex container, with the gaps on and then stripped.
const gapParity = page => page.evaluate(() => {
  const flex = [...document.querySelectorAll("body *")].filter(el => /flex/.test(getComputedStyle(el).display) && (el.offsetParent || getComputedStyle(el).position === "fixed"));
  const spacing = el => {
    const column = /column/.test(getComputedStyle(el).flexDirection);
    const rects = [...el.children].filter(k => { const c = getComputedStyle(k); return c.display !== "none" && c.position !== "absolute" && c.position !== "fixed"; })
      .map(k => k.getBoundingClientRect());
    return rects.slice(1).map((r, i) => Math.round((column ? r.top - rects[i].bottom : r.left - rects[i].right) * 10) / 10);
  };
  const name = el => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).join(".") : "");
  const reference = flex.map(el => ({ el, gaps: spacing(el) }));
  flex.forEach(el => el.style.setProperty("gap", "0", "important"));
  document.documentElement.classList.add("lg-no-flex-gap");
  const bad = reference.filter(({ el, gaps }) => { const now = spacing(el); return gaps.some((g, i) => Math.abs(g - now[i]) > 1.5); })
    .map(({ el, gaps }) => ({ el: name(el), reference: gaps.slice(0, 6), withoutGap: spacing(el).slice(0, 6) }));
  return { containers: flex.length, bad };
});
const cardLefts = page => page.evaluate(() => [...document.querySelectorAll(".watch-home-row.is-virtualized")].slice(0, 2)
  .map(row => [...row.querySelectorAll(".home-card")].slice(0, 5).map(card => Math.round(card.getBoundingClientRect().left * 10) / 10)));
const shapes = (page, selector) => page.evaluate(selector => [...document.querySelectorAll(selector)].filter(el => el.offsetParent).slice(0, 3)
  .map(el => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }), selector);

test("without flexbox gap, English Watch keeps the spacing of every flex container", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const home = await openHome(browser, {});
    const before = await cardLefts(home);
    assert.ok(before[0].length >= 3, "the home rows are virtualized carousels");
    const parity = [await gapParity(home)];
    assert.deepEqual(await cardLefts(home), before, "absolutely positioned carousel cards do not take a fallback margin");
    await home.evaluate(() => document.documentElement.classList.remove("lg-no-flex-gap"));
    await openDetails(home);
    parity.push(await gapParity(home));
    const search = await openSearch(browser, {});
    parity.push(await gapParity(search));
    for (const view of parity) assert.deepEqual(view.bad, []);
    assert.ok(parity.every(view => view.containers > 10));
  } finally { await browser.close(); }
});

for (const [width, height] of [[1920, 1080], [1280, 720]]) {
  test(`without aspect-ratio, cards and stills keep their shape at ${width}x${height}`, async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const measure = async noAspectRatio => {
        const home = await openHome(browser, { noAspectRatio, width, height });
        const out = { homeCard: await shapes(home, ".home-card:not(.home-card-poster) .poster-art"),
          homePoster: await shapes(home, ".home-card-poster .poster-art") };
        await openDetails(home);
        out.episodeArt = await shapes(home, ".episode-art");
        const search = await openSearch(browser, { noAspectRatio, width, height });
        out.searchCard = await shapes(search, ".search-card .poster-art");
        return out;
      };
      const reference = await measure(false), fallback = await measure(true);
      for (const key of Object.keys(reference)) {
        assert.ok(reference[key].length > 0, key + " is on screen");
        reference[key].forEach(([w, h], i) => {
          assert.equal(fallback[key][i][0], w, key + " width");
          assert.ok(Math.abs(fallback[key][i][1] - h) <= 1, `${key} height ${fallback[key][i][1]} should be ${h}`);
        });
      }
    } finally { await browser.close(); }
  });
}

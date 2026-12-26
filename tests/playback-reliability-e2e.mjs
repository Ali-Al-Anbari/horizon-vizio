// Real-Chrome regression checks for the playback reliability pass. Emulated phone and desktop only:
// physical Vizio, LG and handset behaviour still needs the checklist in docs/HORIZON_TECHNICAL_AUDIT.md.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, devices, webkit } from "playwright-core";
import sharp from "sharp";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const LAB = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const PROVIDERS = ["https://vidbolt.xyz"];
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// A VidBolt stand-in: posts ready/play/timeupdate like the real embed and records what Horizon sends it.
const provider = (o = {}) => `<!doctype html><meta charset=utf-8><title>VidBolt mock</title>
<style>html,body{margin:0;height:100%}button{position:absolute;inset:30%;font-size:28px}</style><button id=play>Play</button>
<script>
var t=Number(new URLSearchParams(location.search).get("startAt")||0),playing=false,dur=1500;
window.__rx=[];window.__clicks=0;
function post(m){parent.postMessage(m,"*")}
function start(){if(playing)return;playing=true;post({type:"play"})}
addEventListener("message",function(e){var d=e.data;window.__rx.push(d);
 if(d.type==="play")start();if(d.type==="pause"){playing=false;post({type:"pause"})}
 if(d.type==="seek"){${o.ignoreSeekBeforePlay ? "if(!playing)return;" : ""}t=d.time;post({type:"timeupdate",time:t,duration:dur})}});
document.getElementById("play").onclick=function(){window.__clicks++;
 ${o.redirect ? "try{window.open('https://ads.example/pop','_blank')}catch(e){}try{top.location='https://ads.example/top'}catch(e){}" : ""}start();this.hidden=true};
addEventListener("touchstart",function(){window.__touches=(window.__touches||0)+1},true);
var ready=false;setTimeout(function(){ready=true;post({type:"ready"});post({type:"durationchange",duration:dur})},400);
setInterval(function(){if(playing&&ready){t+=.25;post({type:"timeupdate",time:t,duration:dur})}},250);
</script>`;

async function open({ mobile = false, html, seed = false, iphone = false } = {}) {
  const browser = await (iphone ? webkit.launch() : chromium.launch({ channel: "chrome" }));
  const context = await browser.newContext(iphone ? devices["iPhone 15"] : mobile
    ? { viewport: { width: 390, height: 844 }, userAgent: ANDROID, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 720 } });
  if (seed) await context.addInitScript(() => {
    if (!localStorage.getItem("seeded")) {
      localStorage.setItem("seeded", "1");
      localStorage.setItem("horizon-video-lab-progress-v1", JSON.stringify({ version: 1, items: [
        { identity: "tv:2190:13:2", position: 600, duration: 1500, updatedAt: Date.now(), provider: "vidbolt", completed: false }] }));
    }
  });
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (PROVIDERS.includes(url.origin)) {
      if (!request.isNavigationRequest()) return route.fulfill({ status: 200, body: "" });
      const page = typeof html === "function" ? html() : html;
      if (page.delay) await sleep(page.delay);
      return route.fulfill({ status: 200, contentType: "text/html", body: page.body });
    }
    if (url.origin === "https://api.tvmaze.com") return route.fulfill({ json: [] });
    if (url.origin !== LAB) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: {} });
    try { return await route.fulfill({ path: REPO + "video-lab" + url.pathname }); } catch { return route.fulfill({ status: 404 }); }
  });
  const page = await context.newPage();
  await page.goto(`${LAB}/player-overlay.html?season=13&episode=2&sub=off&from=search&name=South+Park&provider=vidbolt`, { waitUntil: "commit" });
  return { browser, context, page };
}
const tapToStart = page => page.waitForFunction(() => document.getElementById("player-shell").classList.contains("tap-to-start"), null, { timeout: 20000 });
const start = async page => { await tapToStart(page); await page.locator("#touch-start").tap(); };
const providerFrame = page => page.frames().find(frame => frame.url().startsWith("https://vidbolt.xyz"));
async function brightness(page) {
  const { data } = await sharp(await page.screenshot({ type: "png" })).resize(8, 8).greyscale().raw().toBuffer({ resolveWithObject: true });
  return Array.from(data).reduce((a, b) => a + b, 0) / data.length;
}

test("phone: the frame stays dark while a slow provider loads (no white screen)", async () => {
  const { browser, page } = await open({ mobile: true, html: () => ({ delay: 1500, body: "<!doctype html><title>slow</title><body>provider</body>" }) });
  try {
    await start(page);
    const seen = [];
    const end = Date.now() + 4500;
    while (Date.now() < end) { seen.push(await brightness(page)); }
    assert.ok(Math.max(...seen) < 40, "brightest sample was " + Math.max(...seen));
  } finally { await browser.close(); }
});

test("phone: tap-to-start hands over to Horizon controls promptly even if the provider ignores the pre-play restore seek", async () => {
  const { browser, page } = await open({ mobile: true, seed: true, html: () => ({ body: provider({ ignoreSeekBeforePlay: true }) }) });
  try {
    const started = Date.now();
    await start(page);
    await page.waitForFunction(() => /^9:5/.test(document.getElementById("timeline-current").textContent)
      && document.getElementById("play-pause").getAttribute("data-playback") === "playing", null, { timeout: 5000 });
    assert.ok(Date.now() - started < 5000, "took " + (Date.now() - started) + " ms (was ~24 s before the fix)");
    // It began there: no seconds of the opening followed by a seek.
    assert.equal(await providerFrame(page).evaluate(() => window.__rx.filter(message => message.type === "seek").length), 0);
  } finally { await browser.close(); }
});

test("hidden controls do not mutate the DOM or lay out while playback reports position", async () => {
  const { browser, page } = await open({ html: () => ({ body: provider() }) });
  try {
    await providerFrame(page);
    await sleep(500);
    await providerFrame(page).evaluate(() => document.getElementById("play").click());
    await page.waitForFunction(() => document.getElementById("overlay").getAttribute("aria-hidden") === "true", null, { timeout: 30000 });
    await sleep(800);
    await page.evaluate(() => {
      window.__mutations = 0;
      new MutationObserver(records => { window.__mutations += records.length; })
        .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Performance.enable");
    const layouts = async () => (await session.send("Performance.getMetrics")).metrics.find(metric => metric.name === "LayoutCount").value;
    const before = await layouts();
    await sleep(3000);
    assert.equal(await page.evaluate(() => window.__mutations), 0);
    assert.ok(await layouts() - before <= 1);
    // The state is current as soon as the controls are shown again.
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(() => document.getElementById("overlay").getAttribute("aria-hidden") === "false");
    assert.match(await page.locator("#timeline-current").textContent(), /^\d+:\d\d$/);
    assert.equal(await page.locator("#play-pause").getAttribute("data-playback"), "playing");
  } finally { await browser.close(); }
});

for (const iphone of [false, true]) test(`phone (${iphone ? "WebKit" : "Chrome"}): Horizon takes every touch; none reaches VidBolt's ads or controls`, async () => {
  const { browser, context, page } = await open({ mobile: true, iphone, html: () => ({ body: provider({ redirect: true }) }) });
  try {
    let popups = 0;
    context.on("page", opened => { if (opened !== page) popups += 1; });
    await start(page);
    await page.waitForFunction(() => document.getElementById("play-pause").getAttribute("data-playback") === "playing");
    const { width, height } = page.viewportSize();
    for (const x of [0.2, 0.5, 0.8]) for (const y of [0.25, 0.5, 0.75]) {
      await page.touchscreen.tap(width * x, height * y);
      await sleep(60);
    }
    // WebKit hands touches (not clicks) to a cross-site frame with pointer-events: none unless something covers it.
    assert.equal(await providerFrame(page).evaluate(() => (window.__touches || 0) + window.__clicks), 0);
    assert.equal(popups, 0);
    assert.equal(new URL(page.url()).origin, LAB);
  } finally { await browser.close(); }
});

test("phone: Rewind and Forward still seek after a long pause", async () => {
  const { browser, page } = await open({ mobile: true, html: () => ({ body: provider() }) });
  try {
    await start(page);
    await page.waitForFunction(() => document.getElementById("play-pause").getAttribute("data-playback") === "playing"
      && document.getElementById("timeline-current").textContent !== "0:00");
    await page.locator("#play-pause").tap();
    await page.waitForFunction(() => document.getElementById("play-pause").getAttribute("data-playback") === "paused");
    await sleep(16500);
    await page.locator("#rewind").tap();
    await sleep(500);
    const sent = await providerFrame(page).evaluate(() => window.__rx.map(message => message.type));
    assert.equal(sent.filter(type => type === "seek").length, 1);
  } finally { await browser.close(); }
});

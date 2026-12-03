import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startVAplayerLab } from "../experiments/run-vaplayer-lab.mjs";

const lab = "http://localhost:8797";
const provider = "https://vaplayer.ru";
const assets = new URL("../video-lab/", import.meta.url);
const entry = lab + "/vaplayer-lab.html";
const key = "horizon-video-lab-vaplayer-progress-v1";
const html = await readFile(new URL("vaplayer-lab.html", assets), "utf8");

test("VAplayer stays gated and processes only validated fixture telemetry in an isolated lab", async () => {
  const browser = await chromium.launch({ channel: "chrome", ignoreDefaultArgs: ["--disable-popup-blocking"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    const visits = [];
    let enabled = false;
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
    });
    await page.clock.install();
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === provider) {
        visits.push(url);
        return route.fulfill({ contentType: "text/html", body: `<!doctype html>
          <title>VAplayer contract fixture</title>
          <body style="background:#1b2637;color:white;display:grid;place-content:center;height:90vh;font:24px Arial">
            <p>VAplayer contract fixture</p><button>Fixture player control</button>` });
      }
      if (url.origin !== lab) return route.abort();
      if (url.pathname === "/vaplayer-lab.html") return route.fulfill({
        contentType: "text/html",
        body: enabled ? html.replace("<main>", '<main data-embed-mode="sandboxed">') : html
      });
      if (url.pathname === "/api/subtitles") return route.fulfill({ json: {
        text: "WEBVTT\n\n00:01:35.000 --> 00:01:42.000\nFixture caption"
      } });
      if (url.pathname === "/index.html") return route.fulfill({
        contentType: "text/html",
        body: "<title>Video Lab return fixture</title><p>Returned to Video Lab</p>"
      });
      return route.fulfill({ path: fileURLToPath(new URL("." + url.pathname, assets)) });
    });
    const status = page.locator("#status");
    const time = page.locator("#timing");
    const frame = () => page.frames().find(child => child.url().startsWith(provider + "/"));
    const checkpoint = () => page.evaluate(k => JSON.parse(localStorage.getItem(k) || "[]"), key);
    const movie = { tmdb: "550", mediaType: "movie" };
    const tv = { tmdb: 1396, mediaType: "tv", season: 1, episode: 1 };
    const payload = (position, duration, action, info) => ({
      type: "PLAYER_EVENT", data: {
        player_info: info, player_status: action,
        player_progress: position, player_duration: duration, quality: { label: "720p" }
      }
    });
    const send = async (position, duration = 8400, action = "playing", info = movie) => {
      await frame().evaluate(({ data, origin }) => parent.postMessage(data, origin),
        { data: payload(position, duration, action, info), origin: lab });
    };

    await page.goto(entry + "?type=movie&id=550&startAt=90&enabled=1");
    assert.match(await page.title(), /Horizon Video Lab.*VAplayer/);
    assert.equal(await status.textContent(), "Experimental playback is disabled.");
    assert.equal(await page.locator("#start").isDisabled(), true);
    assert.equal(visits.length, 0);
    if (process.env.HORIZON_VAPLAYER_SCREENSHOTS) {
      await page.screenshot({ path: process.env.HORIZON_VAPLAYER_SCREENSHOTS + "/disabled.png" });
    }

    enabled = true;
    await page.reload();
    await page.locator("#start").click();
    await page.frameLocator("iframe").getByRole("button").waitFor();
    assert.equal(visits.at(-1).pathname, "/embed/movie/550");
    assert.equal(visits.at(-1).searchParams.get("startAt"), "90");
    assert.equal(visits.at(-1).searchParams.get("autoplay"), "0");
    assert.equal(visits.at(-1).searchParams.get("controls"), "true");
    assert.equal(await page.locator("#start").isVisible(), false);
    assert.equal(await page.locator("iframe").getAttribute("sandbox"), "allow-scripts allow-same-origin");
    await page.clock.fastForward(18100);
    assert.match(await status.textContent(), /No advancing playback/);

    await page.evaluate(({ data, origin }) => {
      const source = document.querySelector("iframe").contentWindow;
      window.dispatchEvent(new MessageEvent("message", { data, origin: "https://invalid.example", source }));
      window.dispatchEvent(new MessageEvent("message", { data, origin, source: window }));
    }, { data: payload(90, 8400, "playing", movie), origin: provider });
    await send(90, 8400, "playing", { ...movie, tmdb: 551 });
    await send(90, null);
    await send(90, 120);
    await send(-1);
    await send(Infinity);
    await send(9000);
    await send(95);
    assert.equal(await time.textContent(), "— / —");
    assert.deepEqual(await checkpoint(), []);
    await send(100);
    await page.getByText("Playback advancing", { exact: true }).waitFor();
    assert.equal(await time.textContent(), "1:40 / 140:00");
    assert.equal((await checkpoint())[0].position, 100);
    assert.equal(await page.getByRole("progressbar").getAttribute("aria-valuenow"), "100");
    assert.equal(await page.getByRole("progressbar").getAttribute("aria-valuemax"), "8400");
    assert.equal(await page.getByRole("slider").count(), 0);
    assert.equal(await page.locator("#quality").textContent(), "720p");
    await page.locator("#focus-player").click();
    assert.equal(await page.locator("iframe").evaluate(iframe => iframe === document.activeElement), true);
    const stageBox = await page.locator("#stage").boundingBox();
    await page.mouse.move(stageBox.x + 20, stageBox.y + 30);
    await page.clock.fastForward(5001);
    assert.match(await page.locator("#dock").getAttribute("class"), /is-idle/);
    assert.deepEqual(await page.locator("#stage").boundingBox(), stageBox);
    const dockBox = await page.locator("#dock").boundingBox();
    await page.mouse.move(dockBox.x + 40, dockBox.y + 65);
    assert.doesNotMatch(await page.locator("#dock").getAttribute("class"), /is-idle/);
    await page.locator("#captions").click();
    await page.getByText("Fixture caption", { exact: true }).waitFor();
    if (process.env.HORIZON_VAPLAYER_SCREENSHOTS) {
      await page.screenshot({ path: process.env.HORIZON_VAPLAYER_SCREENSHOTS + "/fixture-playback.png" });
    }

    await send(105);
    assert.equal((await checkpoint())[0].position, 100);
    await page.clock.fastForward(15000);
    await send(110);
    await page.getByText("1:50 / 140:00", { exact: true }).waitFor();
    assert.equal((await checkpoint())[0].position, 110);
    await send(34, 8400, "seeked");
    await page.getByText("Seek reported", { exact: true }).waitFor();
    assert.equal((await checkpoint())[0].position, 34);
    await send(35, 8400, "paused");
    await page.getByText("Paused", { exact: true }).waitFor();
    assert.equal((await checkpoint())[0].position, 35);
    await page.locator("#reload").click();
    await page.frameLocator("iframe").getByRole("button").waitFor();
    assert.equal(visits.at(-1).searchParams.get("resumeAt"), "35");
    assert.equal(await time.textContent(), "— / —");
    await page.reload();
    await page.getByRole("button", { name: "Resume" }).click();
    await page.frameLocator("iframe").getByRole("button").waitFor();
    assert.equal(visits.at(-1).searchParams.get("resumeAt"), "35");

    await page.goto(entry + "?type=tv&id=1396&season=1");
    assert.equal(await page.locator("#start").isDisabled(), true);
    await page.goto(entry + "?type=tv&id=1396&season=1&episode=1&startAt=25");
    await page.locator("#start").click();
    await page.frameLocator("iframe").getByRole("button").waitFor();
    assert.equal(visits.at(-1).pathname, "/embed/tv/1396/1/1");
    assert.equal(visits.at(-1).searchParams.get("startAt"), "25");
    await send(25, 2800, "playing", { ...tv, episode: 2 });
    await send(30, 2800, "playing", tv);
    assert.equal(await time.textContent(), "— / —");
    await send(35, 2800, "playing", tv);
    await page.getByText("0:35 / 46:40", { exact: true }).waitFor();
    await send(40, 2800, "playing", tv);
    await page.getByText("0:40 / 46:40", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForURL(lab + "/index.html");
    assert.deepEqual((await checkpoint()).map(({ identity, position }) => [identity, position]),
      [["tv:1396:1:1", 40], ["movie:550", 35]]);
    assert.equal(await page.evaluate(() => localStorage.getItem("horizon-video-lab-progress-v1")), null);
    assert.equal(page.frames().length, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("unsandboxed VAplayer requires the isolated launcher and validates the approved short-film timeline", async t => {
  const disabled = await startVAplayerLab({ port: 0 });
  const enabled = await startVAplayerLab({ enabled: true, port: 0 });
  t.after(() => Promise.all([disabled.close(), enabled.close()]));
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const path = "/vaplayer-lab.html?type=movie&id=45745";
  const visits = [];
  await page.route(provider + "/**", route => {
    visits.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "text/html", body: "<button>Provider fixture</button>" });
  });
  await page.goto(disabled.origin + path + "&enabled=1");
  assert.equal(await page.locator("#start").isDisabled(), true);
  assert.equal(visits.length, 0);
  await page.goto(enabled.origin + "/vaplayer-lab.html?type=movie&id=550");
  assert.equal(await page.locator("#start").isDisabled(), true);
  const response = await page.goto(enabled.origin + path + "&startAt=10");
  assert.match(response.headers()["content-security-policy"], /frame-ancestors 'none'/);
  assert.match(response.headers()["permissions-policy"], /camera=\(\)/);
  assert.equal(response.headers()["cross-origin-opener-policy"], "same-origin");
  assert.equal(response.headers()["set-cookie"], undefined);
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("#start").evaluate(button => document.activeElement === button), true);
  await page.locator("#start").dispatchEvent("keydown", { key: "Select", bubbles: true });
  await page.frameLocator("iframe").getByRole("button").waitFor();
  assert.equal(await page.locator("iframe").getAttribute("sandbox"), null);
  assert.match(await page.locator("iframe").getAttribute("allow"), /fullscreen https:\/\/vaplayer\.ru/);
  assert.equal(visits.at(-1).searchParams.get("startAt"), "10");
  async function send(position, duration, id = 45745) {
    const frame = page.frames().find(child => child.parentFrame());
    await frame.evaluate(({ position, duration, id, origin }) => parent.postMessage({
      type: "PLAYER_EVENT", data: { player_status: "playing", player_info: { mediaType: "movie", tmdb: id },
        player_progress: position, player_duration: duration }
    }, origin), { position, duration, id, origin: enabled.origin });
  }
  await send(5, 889, 10378);
  await send(10, 60);
  await send(10, 889);
  assert.equal(await page.locator("#timing").textContent(), "— / —");
  await send(15, 889);
  await page.getByText("0:15 / 14:49", { exact: true }).waitFor();
  await page.locator("#reload").click();
  await page.frameLocator("iframe").getByRole("button").waitFor();
  assert.equal(visits.at(-1).searchParams.get("resumeAt"), "15");
  await page.locator("#fullscreen").click();
  await page.waitForFunction(() => document.fullscreenElement === document.querySelector("main")
    && document.querySelector("#fullscreen").getAttribute("aria-pressed") === "true");
  if (process.env.HORIZON_VAPLAYER_SCREENSHOTS) {
    await page.screenshot({ path: process.env.HORIZON_VAPLAYER_SCREENSHOTS + "/fixture-fullscreen.png" });
  }
  await page.locator("#back").click();
  await page.waitForFunction(() => !document.fullscreenElement
    && document.querySelector("#fullscreen").getAttribute("aria-pressed") === "false");
  assert.equal(await page.locator("iframe").count(), 1);
  await page.keyboard.press("Backspace");
  await page.waitForURL(enabled.origin + "/index.html");
  assert.equal(page.frames().length, 1);
});

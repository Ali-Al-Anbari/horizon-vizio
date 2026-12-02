import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createReadStream, statSync } from "node:fs";
import https from "node:https";
import { Readable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { publicLookup } from "../oracle-relay/catalog.mjs";
import { startVidRiftLab } from "../oracle-relay/run-vidrift-lab.mjs";

const file = fileURLToPath(new URL("../video-lab/media/sintel-compat.mp4", import.meta.url));
const size = statSync(file).size;
const host = "vidrift-fixture.example";
const screenshots = process.env.HORIZON_VIDRIFT_SCREENSHOTS;

test("native lab reports missing delivery permission and plays and renews a signed local fixture", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const blocked = await startVidRiftLab({ port: 0 });
  const request = https.request;
  let selected = blocked, denial = false;
  const ranges = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(blocked.page);
    await page.getByText(/No approved VidRift delivery descriptor/).waitFor();
    assert.equal(await page.locator("video").getAttribute("src"), null);
    const nonlocal = await fetch(blocked.origin + "/api/vidrift-native/ticket", {
      method: "POST", headers: { Origin: "http://example.org", "X-Horizon-Lab": "vidrift-native" }
    });
    assert.equal(nonlocal.status, 403);
    if (screenshots) await page.screenshot({ path: screenshots + "/blocked.png" });

    https.request = (url, options, callback) => {
      assert.equal(url.hostname, host);
      assert.equal(options.lookup, publicLookup);
      assert.equal(options.agent.options.rejectUnauthorized, true);
      const upstream = new EventEmitter();
      let stream;
      upstream.destroy = () => stream?.destroy();
      upstream.end = () => {
        const range = options.headers.Range;
        const [, lo, hi] = /^bytes=(\d*)-(\d*)$/.exec(range || "bytes=0-");
        const from = lo ? Number(lo) : Math.max(0, size - Number(hi));
        const to = lo && hi ? Number(hi) : size - 1;
        ranges.push(range);
        stream = denial ? Readable.from([]) : createReadStream(file, { start: from, end: to, highWaterMark: 32768 });
        stream.statusCode = denial ? 403 : range ? 206 : 200;
        stream.headers = denial ? {} : { "content-type": "video/mp4", "content-length": String(to - from + 1),
          etag: '"sintel-fixture"', ...(range ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) };
        queueMicrotask(() => callback(stream));
      };
      return upstream;
    };
    denial = true;
    selected = await startVidRiftLab({ port: 0, fixture: { hosts: [host], duration: 52.209,
      subtitle: "WEBVTT\n\n00:00:00.000 --> 00:00:30.000\nSintel fixture caption",
      loadDescriptor(id) {
        return { assetId: id, format: "mp4", url: "https://" + host + "/sintel.mp4" };
      }
    } });
    await page.goto(selected.page);
    await page.getByText("Media host returned HTTP 403.", { exact: true }).waitFor();
    assert.equal(ranges.length, 1);
    denial = false;
    await page.locator("#reload").click();
    await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
    const video = page.locator("video");
    assert.equal(await page.locator("iframe").count(), 0);
    assert.match(await page.title(), /Horizon Video Lab.*VidRift/);
    assert.match(await page.locator("#source-label").textContent(), /local fixture/);
    await page.locator("#play").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("video").currentTime > 1, null, { timeout: 6500 })
      .catch(async () => assert.fail(JSON.stringify(await video.evaluate(v => ({
        status: document.getElementById("status").textContent, paused: v.paused, time: v.currentTime,
        ready: v.readyState, focus: document.activeElement.id, error: v.error?.code || null
      })))));
    assert.ok((await video.evaluate(v => v.webkitAudioDecodedByteCount)) > 0);
    assert.ok((await video.evaluate(v => v.getVideoPlaybackQuality().totalVideoFrames)) > 0);
    await page.locator("#seek-forward").click();
    await page.waitForFunction(() => !document.querySelector("video").seeking && document.querySelector("video").currentTime > 11.3);
    await page.locator("#seek-back").click();
    await page.waitForFunction(() => !document.querySelector("video").seeking && document.querySelector("video").currentTime < 5);
    await page.locator("#volume").click();
    await page.locator("#speed").click();
    assert.equal(await video.evaluate(v => v.volume), 0.75);
    assert.equal(await video.evaluate(v => v.playbackRate), 1.25);
    await page.locator("#subtitles").click();
    await page.getByText("Sintel fixture caption", { exact: true }).waitFor();
    if (screenshots) await page.screenshot({ path: screenshots + "/fixture.png" });
    await page.locator("#play").click();
    assert.equal(await video.evaluate(v => v.paused), true);
    const pausedAt = await video.evaluate(v => v.currentTime);
    const sourceBefore = await video.getAttribute("src");
    const renewal = page.waitForResponse(r => r.url().endsWith("/api/vidrift-native/ticket"));
    await page.locator("#reload").click();
    assert.ok((await renewal).ok());
    await page.waitForFunction(t => {
      const v = document.querySelector("video");
      return v.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - t) < 0.2;
    }, pausedAt);
    assert.notEqual(await video.getAttribute("src"), sourceBefore);
    await page.reload();
    await page.waitForFunction(t => {
      const v = document.querySelector("video");
      return v.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - t) < 0.2;
    }, pausedAt);
    // The relay's normal renewal path coalesces an immediate refresh with its recent validated source.
    assert.ok(selected.stats.ticketsIssued >= 3);
    const midpoint = Math.floor(size / 2);
    assert.ok(ranges.includes(`bytes=${midpoint}-${midpoint + 63}`));
    assert.ok(ranges.includes(`bytes=${size - 64}-${size - 1}`));
    assert.ok(ranges.includes("bytes=0-786431"));
    await page.route(selected.origin + "/index.html", route => route.fulfill({ body: "<title>Video Lab</title>" }));
    await page.keyboard.press("Escape");
    await page.waitForURL(selected.origin + "/index.html");
    assert.equal(selected.stats.activeStreams, 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    https.request = request;
    for (const { server } of new Set([blocked, selected])) {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
  }
});

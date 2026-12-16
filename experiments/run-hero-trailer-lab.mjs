// Run with yt-dlp and Chrome installed. Set YT_DLP to use a specific executable.
// Pass "chrome ytdlp" or "chrome youtubejs" for one uncached request per title.
// For YouTube.js, set TRAILER_LAB_DEPS to the npm prefix with youtubei.js and undici installed.
// Set TRAILER_DIAGNOSE_HTTP=1 for redacted media status and range diagnostics.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";
import { createTrailerResolver } from "./hero-trailer-resolver.mjs";

const titles = new Map([
  ["Way9Dexny3w", "Dune: Part Two"], ["mqqft2x_Aa4", "The Batman"],
  ["uLtkt8BonwM", "The Last of Us"], ["_UXKlYvLGJY", "Severance"]
]);
const engine = process.argv[2] || "chrome";
assert.ok(["chrome", "webkit"].includes(engine), "Choose chrome or webkit");
const benchmark = process.argv[3];
const diagnoseHttp = process.env.TRAILER_DIAGNOSE_HTTP === "1";
assert.ok([undefined, "youtubejs", "ytdlp", "persistent", "hybrid", "raw", "hls"].includes(benchmark), "Unknown resolver mode");
let resolver = { resolveTrailer: createTrailerResolver(process.env.YT_DLP) };
if (["youtubejs", "raw", "hls"].includes(benchmark)) {
  const { createYouTubeJsResolver } = await import("./youtubejs-trailer-resolver.mjs");
  resolver = await createYouTubeJsResolver(process.env.TRAILER_LAB_DEPS, benchmark);
} else if (benchmark === "persistent" || benchmark === "hybrid") {
  const { createPersistentResolver } = await import("./persistent-trailer-resolver.mjs");
  resolver = await createPersistentResolver();
  if (benchmark === "hybrid") {
    const fallback = resolver.resolveTrailer;
    const { createYouTubeJsResolver } = await import("./youtubejs-trailer-resolver.mjs");
    const primary = await createYouTubeJsResolver(process.env.TRAILER_LAB_DEPS).catch(async error => {
      await resolver.close();
      throw error;
    });
    const closeFallback = resolver.close;
    resolver = {
      async close() { await Promise.all([primary.close(), closeFallback()]); },
      async resolveTrailer(id, signal) {
        if (process.env.TRAILER_FORCE_FORMAT_MISS !== "1") {
          try { return await primary.resolveTrailer(id, signal); }
          catch (error) { if (error.code !== "NO_COMPATIBLE_FORMAT") throw error; }
        }
        return fallback(id, signal);
      }
    };
  }
}
const hlsScript = benchmark === "hls" || process.env.TRAILER_YTDLP_HLS === "1"
  ? await readFile(new URL("../universal-search/vendor/hls.light.1.5.20.min.js", import.meta.url)) : null;
let lastMediaUrl;

async function inspectMediaHttp(source, range = "bytes=0-1023") {
  let url = new URL(source);
  const hops = [];
  const signal = AbortSignal.timeout(4000);
  while (url.protocol === "https:" && url.hostname.endsWith(".googlevideo.com") && !url.username && !url.password && !url.port && hops.length < 4) {
    const response = await fetch(url, { headers: { Range: range }, redirect: "manual", signal });
    hops.push({ status: response.status, type: response.headers.get("content-type"), range: response.headers.get("content-range") });
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) break;
    url = new URL(location, url);
  }
  const query = new URL(source).searchParams;
  return { client: query.get("c"), itag: query.get("itag"), mime: query.get("mime"), proofPresent: query.has("pot"), hops };
}

// The loopback-only experiment never serves arbitrary URLs or proxies video bytes.
const server = createServer(async (request, response) => {
  if (request.method !== "GET" || request.headers.host !== `127.0.0.1:${server.address().port}`) {
    response.writeHead(403).end();
    return;
  }
  if (request.url === "/") {
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; media-src https://*.googlevideo.com blob:; connect-src 'self' https://*.googlevideo.com; style-src 'unsafe-inline'"
    }).end('<button>Focus trailer</button><style>video{width:100%;opacity:0}</style>' + (hlsScript ? '<script src="/hls.js"></script>' : ""));
    return;
  }
  if (request.url === "/hls.js" && hlsScript) {
    response.writeHead(200, { "Content-Type": "text/javascript" }).end(hlsScript);
    return;
  }
  const id = request.url.match(/^\/trailers\/([A-Za-z0-9_-]{11})$/)?.[1];
  if (!titles.has(id)) {
    response.writeHead(404).end();
    return;
  }

  const abort = new AbortController();
  response.once("close", () => abort.abort());
  try {
    const media = await resolver.resolveTrailer(id, abort.signal);
    if (diagnoseHttp) lastMediaUrl = media.url;
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(media));
  } catch {
    if (!abort.signal.aborted) response.writeHead(502).end();
  }
});

server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" }));
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  let mediaRequests = [];
  const wire = new Map();
  if (diagnoseHttp && engine === "chrome") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    const entry = id => {
      if (!wire.has(id)) wire.set(id, { ranges: [], responses: [] });
      return wire.get(id);
    };
    const header = (headers, name) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    cdp.on("Network.requestWillBeSent", event => {
      if (new URL(event.request.url).hostname.endsWith(".googlevideo.com")) entry(event.requestId).media = true;
    });
    cdp.on("Network.requestWillBeSentExtraInfo", event => {
      const range = header(event.headers, "range");
      if (range) entry(event.requestId).ranges.push(range);
    });
    cdp.on("Network.responseReceivedExtraInfo", event => {
      entry(event.requestId).responses.push({ status: event.statusCode, type: header(event.headers, "content-type"),
        range: header(event.headers, "content-range") });
    });
  }
  page.on("response", response => {
    if (new URL(response.url()).hostname.endsWith(".googlevideo.com")) mediaRequests.push(response.status());
  });
  page.on("requestfailed", request => {
    if (new URL(request.url()).hostname.endsWith(".googlevideo.com")) mediaRequests.push(request.failure().errorText);
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => {
    let active;
    window.stopTrailer = () => active?.abort();
    document.querySelector("button").onclick = () => {
      window.stopTrailer();
      const abort = new AbortController();
      active = abort;
      const { signal } = abort;
      const start = performance.now();
      const elapsed = () => Math.round(performance.now() - start);
      const video = document.createElement("video");
      video.preload = "auto";
      video.playsInline = true;
      video.muted = true;
      video.controls = false;
      video.tabIndex = -1;
      document.body.append(video);

      window.trailerResult = new Promise(resolve => {
        let playAt;
        let mediaReady;
        let sample;
        let hls;
        const dwell = setTimeout(() => { void play(); }, 3000);
        const deadline = setTimeout(() => finish({ failure: "timed out" }), 14_000);
        const stop = () => {
          clearTimeout(dwell);
          clearTimeout(deadline);
          clearTimeout(sample);
          hls?.destroy();
          video.pause();
          video.removeAttribute("src");
          video.load();
          video.remove();
        };
        signal.addEventListener("abort", () => { stop(); resolve({ failure: "cancelled" }); }, { once: true });
        const finish = result => { resolve(result); abort.abort(); };
        video.addEventListener("error", () => finish({ failure: `media error ${video.error?.code}`, candidateMs: mediaReady }), { once: true });
        async function play() {
          if (signal.aborted || mediaReady === undefined || playAt !== undefined) return;
          playAt = elapsed();
          video.volume = 0.15;
          video.muted = false;
          try { await video.play(); }
          catch {
            if (signal.aborted) return;
            video.muted = true;
            try { await video.play(); }
            catch { finish({ failure: "playback refused" }); }
          }
        }
        fetch(`/trailers/${window.trailerId}`, { signal }).then(async response => {
          if (!response.ok) throw new Error("resolution failed");
          const media = await response.json();
          if (signal.aborted) return;
          if (media.expiresAt <= Date.now()) throw new Error("expired");
          if (media.hls) {
            if (!window.Hls?.isSupported()) throw new Error("HLS playback unavailable");
            hls = new window.Hls({ enableWorker: false });
            await new Promise((ready, reject) => {
              hls.on(window.Hls.Events.ERROR, (_event, data) => { if (data.fatal) reject(new Error(data.details)); });
              hls.once(window.Hls.Events.MANIFEST_PARSED, (_event, data) => {
                const level = data.levels.findIndex(level => /^avc1/i.test(level.videoCodec || "") && /^mp4a/i.test(level.audioCodec || ""));
                if (level < 0) { reject(new Error("No H.264/AAC HLS rendition")); return; }
                hls.currentLevel = level;
                ready();
              });
              signal.addEventListener("abort", reject, { once: true });
              hls.attachMedia(video);
              hls.loadSource(media.url);
            });
          } else video.src = media.url;
          mediaReady = elapsed();
          function frame() {
            if (signal.aborted) return;
            if (playAt === undefined || video.paused || video.currentTime === 0) {
              video.requestVideoFrameCallback(frame);
              return;
            }
            const firstFrame = elapsed();
            video.style.opacity = "1";
            sample = setTimeout(() => finish({
              resolveMs: mediaReady, firstFrame, playToFrame: firstFrame - playAt,
              width: video.videoWidth, height: video.videoHeight, seconds: video.currentTime,
              controls: video.controls, muted: video.muted, volume: video.volume,
              audioDecodedBytes: video.webkitAudioDecodedByteCount, audioTracks: video.audioTracks?.length
            }), 500);
          }
          video.requestVideoFrameCallback(frame);
          if (mediaReady >= 3000) void play();
        }).catch(error => { if (!signal.aborted) finish({ failure: error.message }); });
      });
    };
  });

  const focus = async id => {
    await page.evaluate(id => { window.trailerId = id; }, id);
    await page.getByRole("button").click();
  };
  if (!benchmark) {
    const firstId = titles.keys().next().value;
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === `/trailers/${firstId}`),
      focus(firstId)
    ]);
    assert.deepEqual(await page.evaluate(() => { window.stopTrailer(); return window.trailerResult; }), { failure: "cancelled" });
    assert.equal(await page.locator("video").count(), 0);
  }

  for (const [id, title] of titles) {
    for (const cache of benchmark ? ["cold"] : ["cold", "warm"]) {
      mediaRequests = [];
      lastMediaUrl = undefined;
      wire.clear();
      await focus(id);
      const result = await page.evaluate(() => window.trailerResult);
      const browserHttp = [...wire.values()].filter(request => request.media);
      const mediaHttp = lastMediaUrl && await inspectMediaHttp(lastMediaUrl).catch(error => ({ error: error.name }));
      const browserRange = browserHttp.flatMap(request => request.ranges)[0];
      const directBrowserRange = lastMediaUrl && browserRange && browserRange !== "bytes=0-1023"
        ? await inspectMediaHttp(lastMediaUrl, browserRange).catch(error => ({ error: error.name })) : undefined;
      console.log(JSON.stringify({ engine, title, cache, ...result, mediaRequests, mediaHttp, directBrowserRange,
        browserHttp: diagnoseHttp ? browserHttp : undefined }));
      assert.equal(await page.locator("video").count(), 0);
      if (result.failure) { process.exitCode = 1; break; }
      assert.ok(result.width > 0 && result.seconds > 0 && !result.controls);
    }
  }
} finally {
  await browser?.close();
  server.close();
  await resolver.close?.();
}

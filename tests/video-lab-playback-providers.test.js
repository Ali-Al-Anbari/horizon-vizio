import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const catalogScript = readFileSync(new URL("../video-lab/episode-catalog.js", import.meta.url), "utf8");
const providerScript = readFileSync(new URL("../video-lab/playback-providers.js", import.meta.url), "utf8");
const window = {};
runInNewContext(catalogScript, { window });
runInNewContext(providerScript, { window });
const catalog = window.HorizonEpisodes;
const providers = window.HorizonPlaybackProviders;

test("YapGrid remains fallback and the visible selector cycles through every live provider", () => {
  const movie = { movieId: 550 };
  const episode = { showId: 1396, season: 1, episode: 2 };
  assert.equal(providers.PRIMARY, "yapgrid");
  assert.equal(providers.FALLBACK, "yapgrid");
  assert.equal(providers.next("yapgrid"), "vidbolt");
  assert.equal(providers.next("vidbolt"), "vidy");
  assert.equal(providers.next("vidy"), "vidzen");
  assert.equal(providers.next("vidzen"), "yapgrid");
  assert.equal(providers.select("unknown"), "yapgrid");

  assert.equal(catalog.parse("?type=movie&id=550").provider, null);
  assert.equal(catalog.parse("?type=movie&id=550&provider=yapgrid").provider, "yapgrid");
  assert.equal(providers.embedUrl(movie, "yapgrid", "off", "https://example.test", catalog),
    "https://yapgrid.com/embed/movie/550");
  assert.equal(providers.embedUrl(episode, "yapgrid", "on", "https://example.test", catalog),
    "https://yapgrid.com/embed/tv/1396/1/2?lang=en");
  assert.equal(providers.embedUrl(episode, "yapgrid", "off", "https://example.test", catalog),
    "https://yapgrid.com/embed/tv/1396/1/2?sub_url=https%3A%2F%2Fexample.test%2Fempty.vtt&sub_lang=en&sub_label=Off");
  assert.equal(catalog.pageUrl(episode, "off", false, null, false, null, null, "yapgrid"),
    "player-overlay.html?season=1&episode=2&sub=off&showId=1396");
  assert.equal(catalog.pageUrl(episode, "off", false, null, false, null, null, "vidzen"),
    "player-overlay.html?season=1&episode=2&sub=off&showId=1396&provider=vidzen");
});

test("invalid TMDB identifiers do not produce provider URLs", () => {
  for (const target of [null, { movieId: 0 }, { movieId: "550" },
    { movieId: Number.MAX_SAFE_INTEGER + 1 }, { showId: 1396, season: 0, episode: 2 },
    { showId: 1396, season: 1, episode: 1.5 }]) {
    for (const provider of ["vidbolt", "vidy", "vidzen"])
      assert.equal(providers.embedUrl(target, provider, "off", "https://example.test", catalog), null, provider);
  }
  assert.equal(catalog.parse("?type=movie&id=0&provider=vidbolt").invalid, true);
  assert.equal(catalog.parse("?showId=1396&season=0&episode=2&provider=vidbolt").invalid, true);
});

test("lab providers use documented routes and preserve exact TV identity", () => {
  const movie = { movieId: 155 };
  const episode = { showId: 2190, season: 16, episode: 10 };
  const url = (target, provider) => providers.embedUrl(target, provider, "off", "https://example.test", catalog);
  assert.equal(url(movie, "vidy"), "https://www.vidy.st/movie/155?autoplay=true&nextEpisode=false&episodeSelector=false&autoplayNextEpisode=false");
  assert.equal(url(episode, "vidy"), "https://www.vidy.st/tv/2190/16/10?autoplay=true&nextEpisode=false&episodeSelector=false&autoplayNextEpisode=false");
  assert.equal(url(movie, "vidzen"), "https://vidzen.fun/movie/155?autoPlay=true");
  assert.equal(url(episode, "vidzen"), "https://vidzen.fun/tv/2190/16/10?autoPlay=true");
  for (const value of ["vidy", "vidzen"]) {
    assert.equal(providers.isPlaybackOnly(value), true);
    assert.equal(providers.sendCommand({ contentWindow: { postMessage() {} } }, "play", [], value), value === "vidzen");
    assert.equal(catalog.parse("?type=movie&id=155&provider=" + value).provider, value);
  }
});

test("VidZen events require the exact iframe route, origin and source", () => {
  const source = { postMessage() {} };
  const frame = { src: "https://vidzen.fun/movie/155?autoPlay=true", contentWindow: source };
  const movie = { movieId: 155 };
  const event = { origin: "https://vidzen.fun", source,
    data: { type: "vidzen", event: "timeupdate", currentTime: 25, duration: 7200 } };
  assert.equal(providers.acceptEvent(event, frame, "vidzen", movie).currentTime, 25);
  assert.equal(providers.acceptEvent({ ...event, origin: "https://other.test" }, frame, "vidzen", movie), null);
  assert.equal(providers.acceptEvent({ ...event, source: {} }, frame, "vidzen", movie), null);
  assert.equal(providers.acceptEvent(event, frame, "vidzen", { movieId: 550 }), null);
  assert.equal(providers.acceptEvent(event, frame, "vidy", movie), null);
  assert.equal(providers.acceptEvent({ ...event, data: { ...event.data, currentTime: -1 } }, frame, "vidzen", movie), null);
});

test("Vidy nested playback events require exact iframe, origin, and media identity", () => {
  const source = { postMessage() {} };
  const frame = { src: "https://www.vidy.st/movie/155?autoplay=true", contentWindow: source };
  const event = data => ({ origin: "https://www.vidy.st", source,
    data: JSON.stringify({ type: "PLAYER_EVENT", data }) });
  const target = { movieId: 155 };
  const current = event({ event: "timeupdate", currentTime: 123.4, duration: 7200,
    id: "155", mediaType: "movie" });
  assert.equal(providers.acceptEvent(current, frame, "vidy", target).currentTime, 123.4);
  const alternate = event({ event: "timeupdate", timestamp: 124.2, duration: 7200,
    progress: 1.7, id: "155", type: "movie" });
  assert.equal(providers.acceptEvent(alternate, frame, "vidy", target).currentTime, 124.2);
  assert.equal(providers.acceptEvent(event({ event: "timeupdate", currentTime: 9,
    duration: 7200, id: "550", mediaType: "movie" }), frame, "vidy", target), null);
  assert.equal(providers.acceptEvent(event({ event: "timeupdate", currentTime: 9,
    duration: 7200, mediaType: "movie" }), frame, "vidy", target), null);
  assert.equal(providers.acceptEvent({ ...current, source: {} }, frame, "vidy", target), null);
  assert.equal(providers.acceptEvent({ ...current, origin: "https://evil.test" }, frame, "vidy", target), null);
  assert.equal(providers.acceptEvent({ ...current, data: JSON.stringify({ type: "MEDIA_DATA", data: "{}" }) },
    frame, "vidy", target), null);
  const tvFrame = { src: "https://www.vidy.st/tv/1399/1/1?autoplay=true", contentWindow: source };
  const tv = event({ event: "timeupdate", currentTime: 300, duration: 3600,
    id: "1399", mediaType: "tv", season: 1, episode: 1 });
  assert.equal(providers.acceptEvent(tv, tvFrame, "vidy", { showId: 1399, season: 1, episode: 1 }).currentTime, 300);
  assert.equal(providers.acceptEvent(tv, tvFrame, "vidy", { showId: 1399, season: 1, episode: 2 }), null);
  assert.equal(providers.diagnosticRejection(event({ event: "timeupdate", currentTime: 9,
    duration: 7200, id: "550", mediaType: "movie" }), frame, "vidy", target), "identity:mismatch-tmdbId");
  assert.equal(providers.diagnosticRejection({ ...current, data: JSON.stringify({ type: "MEDIA_DATA", data: "{}" }) },
    frame, "vidy", target), "media-data");
  assert.equal(providers.diagnosticRejection({ ...current, origin: "https://evil.test" },
    frame, "vidy", target), "origin");
});

test("VidZen server URLs use only verified choices and preserve exact episode routes", () => {
  assert.deepEqual(Array.from(providers.compatible({ showId: 1399 })),
    ["vidbolt", "vidy", "vidzen", "yapgrid"]);
  assert.deepEqual(Array.from(providers.vidzenServers()),
    ["auto", "hyperion", "proxima", "mars", "jupiter"]);
  const url = (target, server) => providers.embedUrl(target, "vidzen", "off",
    "https://example.test", catalog, "baseline", 120, "auto", server);
  assert.equal(url({ movieId: 155 }, "hyperion"),
    "https://vidzen.fun/movie/155?autoPlay=true&server=hyperion&startAt=120");
  assert.equal(url({ showId: 1399, season: 1, episode: 1 }, "jupiter"),
    "https://vidzen.fun/tv/1399/1/1?autoPlay=true&server=jupiter&startAt=120");
  assert.equal(url({ movieId: 155 }, "titan"),
    "https://vidzen.fun/movie/155?autoPlay=true&startAt=120");
});

test("VidBolt URLs use documented shapes with autoplay default", () => {
  const url = (target, mode) => providers.embedUrl(target, "vidbolt", "off", "https://example.test", catalog, mode);
  const with_ = (target, startAt, audio) => providers.embedUrl(target, "vidbolt", "off", "https://example.test",
    catalog, null, startAt, audio);
  const movie = { movieId: 550 }, episode = { showId: 1396, season: 2, episode: 3 };
  assert.equal(url(movie), "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.equal(url(movie, "autoPlayOff"), "https://vidbolt.xyz/movie/550");
  assert.equal(url(episode, "autoPlayTrue"), "https://vidbolt.xyz/tv/1396/2/3?autoPlay=true");
  assert.equal(with_(movie, 42.5), "https://vidbolt.xyz/movie/550?autoPlay=true&startAt=42.5");
  assert.equal(with_(movie, null, "en"), "https://vidbolt.xyz/movie/550?autoPlay=true&audio=en");
  assert.equal(with_(episode, null, "ja"), "https://vidbolt.xyz/tv/1396/2/3?autoPlay=true&audio=ja");
  assert.equal(with_(movie, 15, "de"), "https://vidbolt.xyz/movie/550?autoPlay=true&startAt=15&audio=de");
  assert.equal(with_(movie, null, "auto"), "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.equal(url({ showId: 1396, season: 0, episode: 1 }), null);
  assert.equal(catalog.parse("?type=movie&id=550&provider=vidbolt").provider, "vidbolt");
});

test("VidBolt commands use exact payloads and origin", () => {
  const posted = [];
  const frame = { contentWindow: { postMessage(data, origin) { posted.push({ data, origin }); } } };
  assert.equal(providers.sendCommand(frame, "play", [], "vidbolt"), true);
  assert.equal(providers.sendCommand(frame, "pause", [], "vidbolt"), true);
  assert.equal(providers.sendCommand(frame, "seek", [120], "vidbolt"), true);
  assert.equal(providers.sendCommand(frame, "volume100", [], "vidbolt"), true);
  assert.deepEqual(posted.map(item => JSON.stringify(item.data)), [
    '{"type":"play"}', '{"type":"pause"}', '{"type":"seek","time":120}', '{"type":"volume","volume":1}'
  ]);
  assert.ok(posted.every(item => item.origin === "https://vidbolt.xyz"));
  assert.equal(providers.sendCommand(frame, "seek", [-1], "vidbolt"), false);
  assert.equal(providers.sendCommand(frame, "unmute", [], "vidbolt"), false);
  assert.equal(providers.sendCommand(frame, "play", [], "yapgrid"), false);
});

test("VidBolt events validate origin, source and payloads", () => {
  const source = {};
  const frame = { contentWindow: source };
  const bolt = data => ({ origin: "https://vidbolt.xyz", source, data });
  assert.equal(providers.acceptEvent(bolt({ type: "ready" }), frame, "vidbolt").type, "vidbolt:ready");
  assert.equal(providers.acceptEvent(bolt({ type: "timeupdate", time: 12.5 }), frame, "vidbolt").currentTime, 12.5);
  assert.equal(providers.acceptEvent(bolt({ type: "durationchange", duration: 100 }), frame, "vidbolt").duration, 100);
  assert.equal(providers.acceptEvent(bolt({ type: "timeupdate", time: "12" }), frame, "vidbolt"), null);
  assert.equal(providers.acceptEvent({ ...bolt({ type: "ready" }), source: {} }, frame, "vidbolt"), null);
  assert.equal(providers.acceptEvent(bolt({ type: "ready" }), frame, "yapgrid"), null);
  assert.equal(providers.diagnosticRejection({ ...bolt({ type: "ready" }), origin: "https://wrong.test" }, frame, "vidbolt"), "origin");
  assert.equal(providers.diagnosticRejection(bolt({ type: "unknown" }), frame, "vidbolt"), "envelope");
});

test("VidBolt mobile-panel diagnostics validate the frame and expose counts only", () => {
  const source = {};
  const frame = { contentWindow: source };
  const event = { origin: "https://vidbolt.xyz", source,
    data: { type: "mobile-panel", initialGroup: "Subtitles", options: [
      { option: "subtitles", group: "Subtitles", label: "English", value: "0" },
      { option: "subtitles", group: "Subtitles", label: "Off", value: "-1" },
      { option: "audio", group: "Audio", label: "English", value: "en" },
    ] } };
  assert.equal(JSON.stringify(providers.acceptEvent(event, frame, "vidbolt")),
    '{"type":"vidbolt:mobile-panel","optionCount":3,"subtitleOptionCount":2,"englishOptionCount":1,"offOptionCount":1}');
  assert.equal(providers.acceptEvent({ ...event, source: {} }, frame, "vidbolt"), null);
  assert.equal(providers.acceptEvent({ ...event, origin: "https://example.test" }, frame, "vidbolt"), null);
  assert.equal(providers.acceptEvent({ ...event, data: { type: "mobile-panel", options: null } }, frame, "vidbolt"), null);
  assert.equal(providers.acceptEvent({ ...event, data: { type: "error" } }, frame, "vidbolt"), null);
});

test("a relayed tap repeats the command until the player answers, and reports a player that never does", async () => {
  for (const webkit of [true, false]) {
    const paced = [], win = { URL: { createObjectURL: () => "blob:x", revokeObjectURL() { paced.push("revoked"); } }, Blob,
      fetch: async url => { paced.push(url); await new Promise(setImmediate); }, setTimeout };
    if (webkit) win.GestureEvent = class {};
    const run = (ms, answerAfter) => new Promise(resolve => {
      let sent = 0;
      providers.relayTap(win, ms, () => { sent += 1; if (sent <= answerAfter) return true; resolve(["answered", sent]); return false; },
        () => resolve(["expired", sent]));
    });
    assert.deepEqual(await run(5000, 2), ["answered", 3]);
    assert.equal((await run(120, Infinity))[0], "expired");
    // Only fetch keeps WebKit's user activation alive; elsewhere a timer is enough.
    assert.equal(paced.includes("blob:x"), webkit);
  }
});

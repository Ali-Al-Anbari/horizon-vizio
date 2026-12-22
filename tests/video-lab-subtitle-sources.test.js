import test from "node:test";
import assert from "node:assert/strict";
import { unxz } from "../video-lab-xz.js";
import { assToVtt } from "../video-lab-subtitle-ass.js";
import { episodeFile, releaseScore } from "../video-lab-subtitle-sources.js";
import { subtitleApi } from "../video-lab-subtitles-api.js";

// Python's lzma.compress of the text below: one LZMA2 block with real matches.
const XZ = "/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj4AXFAFddAC2UyMtHifLr5yTJxebCHStgi1ARwGczjz1OF7lC3FpXiCTQkMyOfUApG+xQcoYMW7O5hLzDSwcbugpZRSnW+gnHQ1TPmJ1wE+ag5exxrKPPHmnFuv8KYAAAJRiRrxQhbrsAAXPGCwAAAMgxt/+xxGf7AgAAAAAEWVo=";
const PLAIN = "[Script Info]\n" + "Dialogue line repeated for matches. ".repeat(40) + "\nunique tail 0123456789\n";

test("XZ attachments decode exactly and refuse oversized or damaged input", () => {
  const packed = Uint8Array.from(Buffer.from(XZ, "base64"));
  assert.equal(new TextDecoder().decode(unxz(packed, 4096)), PLAIN);
  assert.throws(() => unxz(packed, 100), /too_large/);
  assert.throws(() => unxz(packed.slice(0, 60), 4096), /invalid_xz/);
  assert.throws(() => unxz(new Uint8Array(64), 4096), /invalid_xz/);
});

const line = (start, end, style, text) => "Dialogue: 0,0:00:" + start + ",0:00:" + end + "," + style + ",,0,0,0,," + text;
const ASS = ["[Script Info]", "[Events]",
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  line("01.00", "03.00", "Default", "{\\i1}Hello, there.{\\i0}\\NAre you coming?"),
  line("02.00", "04.00", "Top-Alt", "{\\pos(10,10)}Wait for me!"),
  line("05.00", "05.04", "Signs", "{\\pos(100,100)}Town Hall"),
  line("05.04", "05.08", "Signs", "{\\pos(101,100)}Town Hall"),
  line("05.08", "06.50", "Signs", "{\\pos(102,100)}Town Hall"),
  line("07.00", "09.00", "Default", "{\\p1}m 0 0 l 10 0 10 10{\\p0}"),
  line("07.00", "09.00", "OP-Romaji", "kimi no na wa"),
  line("07.00", "09.00", "Default", "{\\k20}ka{\\k30}ra"),
  line("10.00", "10.10", "Signs", "flash"),
  line("11.00", "12.00", "Signs", "P3cmCn8aUpUoDQ"),
].join("\r\n");

test("ASS keeps dialogue, overlaps and on-screen text while dropping drawings, songs and frame copies", () => {
  const { vtt, dialogue } = assToVtt(ASS);
  assert.equal(dialogue, 2);
  assert.equal(vtt, "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello, there.\nAre you coming?\n\n"
    + "00:00:02.000 --> 00:00:04.000\nWait for me!\n\n00:00:05.000 --> 00:00:06.500\n[Town Hall]\n");
});

test("batch episodes and release ranking", () => {
  const files = ["[G] Show - 05 [1080p x264 5.1].mkv", "[G] Show - 15 [1080p].mkv", "[G] Show - NCOP 05.mkv"]
    .map(filename => ({ filename }));
  assert.equal(episodeFile(files, 5), files[0]);
  assert.equal(episodeFile(files, 1), null, "an unlisted episode never falls back to a codec number");
  assert.equal(episodeFile([{ filename: "Show.S01E07.1080p.mkv" }], 7).filename, "Show.S01E07.1080p.mkv");
  assert.equal(releaseScore("Film.2014.HDCAM.x264"), -1);
  assert.equal(releaseScore("Film 2014 TS XviD"), -1);
  assert.ok(releaseScore("Film.2014.WEB-DL") > releaseScore("Film.2014.HDTV"));
  assert.ok(releaseScore("Film.2014.HDTV") > releaseScore("Film.2014.DVDSCR"));
});

// Frieren S1E1: TMDB 209867 → AniList 154587 through the shipped mapping shape.
const shard = { "tmdb_show:209867:s1": { "anilist:154587": { "1-28": "1-28" } } };
const ASSETS = { fetch: async () => new Response(JSON.stringify(shard)) };
const srt = n => Array.from({ length: n }, (_, i) =>
  i + "\n00:01:" + String(i % 60).padStart(2, "0") + ",000 --> 00:01:59,000\nLine " + i).join("\n\n");
const xzStored = text => { // XZ with an uncompressed LZMA2 chunk
  const data = Buffer.from(text), size = data.length - 1;
  return Buffer.concat([Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 0, 0, 0, 0, 0, 0,
    2, 0, 0x21, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, size >> 8, size & 255]), data, Buffer.alloc(1 + (-data.length & 3)),
    Buffer.alloc(18), Buffer.from("YZ")]); // end of block, padding, empty index, footer
};
function upstream(calls, overrides = {}) {
  const track = (id, name) => ({ id, type: 1, info: { codec: "SRT", lang: "en", name, default: 1 } });
  return async url => {
    const at = new URL(String(url));
    calls.push(at.hostname + at.pathname);
    if (overrides[at.hostname]) return overrides[at.hostname](at);
    const json = body => new Response(JSON.stringify(body));
    if (at.pathname === "/v1/animes/anilist/154587") return json({ id: 19 });
    if (at.pathname === "/v1/animes/19/episodes/1") return json({ results: [
      { id: 1, state: "completed", sublangs: ["en"], name: "[Other] Show - 01", group: { name: "Other" } },
      { id: 2, state: "completed", sublangs: ["en"], name: "[SubsPlease] Show - 01", group: { name: "SubsPlease" } },
      { id: 3, state: "completed", sublangs: ["en"], name: "Show (Mini Anime) - 01", group: null }] });
    if (at.pathname === "/v1/torrents/2") return json({ files: [{ attachments: [track(11, "Signs & Songs"), track(12, "English")] }] });
    if (at.pathname === "/v1/torrents/1") return json({ files: [{ attachments: [track(13, "English")] }] });
    if (at.hostname === "storage.tsukihime.org")
      return new Response(xzStored(srt(at.pathname.endsWith("/12.xz") ? 50 : 45)));
    return new Response("", { status: 404 });
  };
}
const ask = (query, env, fetcher, host = "a") => subtitleApi(new Request("https://" + host
  + ".example/api/subtitles?" + query), env, true, fetcher, null);
const frieren = "type=tv&tmdb_id=209867&season=1&episode=1";

test("mapped anime uses TsukiHime first, skips signs tracks and offers a different script next", async () => {
  const calls = [];
  const env = { ASSETS };
  const first = await (await ask(frieren, env, upstream(calls), "one")).json();
  assert.equal(first.source, "TsukiHime");
  assert.equal(first.release, "SubsPlease");
  assert.match(first.ref, /^t12,h[0-9a-f]+$/);
  assert.equal(calls.some(path => path.endsWith("/11.xz") || path.includes("torrents/3")), false);
  const second = await (await ask(frieren + "&not=" + first.ref, env, upstream(calls), "one")).json();
  assert.equal(second.release, "Other");
  const none = await ask(frieren + "&not=" + first.ref + "," + second.ref, env, upstream(calls), "one");
  assert.deepEqual([none.status, await none.json()], [404, { code: "subtitle_unavailable" }]);
});

test("a failing or switched-off source falls through to the next one", async () => {
  const down = { "api.tsukihime.org": () => new Response("", { status: 500 }),
    "api.subdl.com": () => new Response(JSON.stringify({ status: true, results: [],
      subtitles: [{ url: "/subtitle/1.srt", release_name: "S01E01", season: 1, episode: 1 }] })),
    "dl.subdl.com": () => new Response(srt(3)) };
  const env = { ASSETS, SUBDL_API_KEY: "k" };
  assert.equal((await (await ask(frieren, env, upstream([], down), "two")).json()).source, "SubDL");
  const calls = [];
  await ask(frieren, { ...env, SUBTITLE_SOURCES_OFF: "tsukihime" }, upstream(calls, down), "three");
  assert.equal(calls.some(path => path.includes("tsukihime")), false);
  const failed = await ask(frieren, { ASSETS, SUBTITLE_SOURCES_OFF: "subdl" }, upstream([], down), "four");
  assert.deepEqual(await failed.json(), { code: "source_unavailable" });
});

test("general TV falls back to Subvault only for the matching show, and OpenSubtitles skips camera rips", async () => {
  const hosts = {
    "api.themoviedb.org": () => new Response(JSON.stringify({ tvdb_id: 81189, imdb_id: "tt0903747" })),
    "api.subvault.tv": at => new Response(at.pathname.startsWith("/shows/")
      ? JSON.stringify({ shows: [{ id: "abc", tmdbId: 1396 }] })
      : at.pathname.endsWith("/eng") ? JSON.stringify({ matchingSubtitles: [
        { subtitleId: "x1", completed: true, version: "WEB-DL", downloadUri: "/subtitles/download/x1" }] })
        : srt(3)),
    "opensubtitles-v3.strem.io": () => new Response(JSON.stringify({ subtitles: [
      { id: "1", lang: "eng", url: "https://subs5.strem.io/cam", movieReleaseName: "Film HDCAM" },
      { id: "2", lang: "eng", url: "https://evil.example/x", movieReleaseName: "Film BluRay" },
      { id: "3", lang: "eng", url: "https://subs5.strem.io/ok", movieReleaseName: "Film BluRay" }] })),
    "subs5.strem.io": () => new Response(srt(3)),
  };
  const env = { TMDB_TOKEN: "t", SUBTITLE_SOURCES_OFF: "subdl" };
  const tv = await (await ask("type=tv&tmdb_id=1396&season=5&episode=14", env, upstream([], hosts), "five")).json();
  assert.equal(tv.source, "Subvault");
  const calls = [];
  const other = await (await ask("type=tv&tmdb_id=999&season=1&episode=1", env, upstream(calls, hosts), "six")).json();
  assert.equal(other.source, "OpenSubtitles", "a show carrying another TMDB id is not used");
  assert.deepEqual(calls.filter(path => path.startsWith("subs5")), ["subs5.strem.io/ok"]);
});

test("the selector is told which sources apply, and a chosen one is asked alone", async () => {
  const hosts = { "api.subdl.com": () => new Response("", { status: 500 }) };
  const list = async (query, env) => (await (await ask(query + "&list=1", env, upstream([], hosts))).json()).sources;
  const keys = { SUBDL_API_KEY: "k", TMDB_TOKEN: "t" };
  assert.deepEqual(await list(frieren, { ASSETS, ...keys }), ["tsukihime", "subdl", "opensubtitles"]);
  assert.deepEqual(await list("type=tv&tmdb_id=1396&season=5&episode=14", keys), ["subdl", "subvault", "opensubtitles"]);
  assert.deepEqual(await list("type=movie&tmdb_id=603", { TMDB_TOKEN: "t" }), ["opensubtitles"]);
  assert.deepEqual(await list(frieren, { ASSETS, SUBTITLE_SOURCES_OFF: "tsukihime" }), []);
  const calls = [];
  const only = await ask(frieren + "&source=subdl", { ASSETS, SUBDL_API_KEY: "k" }, upstream(calls, hosts), "seven");
  assert.deepEqual([only.status, await only.json()], [502, { code: "subdl_unavailable" }]);
  assert.equal(calls.some(path => path.includes("tsukihime")), false);
  assert.equal((await ask(frieren + "&source=embedded", { ASSETS }, upstream([]), "eight")).status, 400);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { deflateRawSync } from "node:zlib";
import { extractSubtitleZip, selectSubtitle, subtitleApi } from "../video-lab-subtitles-api.js";
import { decodeSubtitle } from "../video-lab-subtitle-sources.js";

const tv = (season, episode, id = 1) => ({ type: "tv", id, season, episode });
const found = files => ({ status: true, results: [], subtitles: [{ language: "EN", season: 1, full_season: true,
  unpack_files: files.map((file, i) => ({ url: "/subtitle/" + i + ".srt", ...file })) }] });
const srt = (label, cues = 3) => Array.from({ length: cues }, (_, i) =>
  (i + 1) + "\n00:00:0" + (i + 1) + ",000 --> 00:00:0" + (i + 1) + ",900\n" + label + " " + i).join("\n\n");

test("audio layouts and season labels are not read as episode numbers", () => {
  for (const name of ["Show.S01E15.1080p.DDP5.1.srt", "Show.Season.1.Complete.srt", "Show 1080p DDP5.1 H.264.srt"])
    assert.equal(selectSubtitle(found([{ name }]), tv(1, 1)), null, name);
  assert.equal(selectSubtitle(found([{ name: "Show.S01E02.AAC5.1.srt" }]), tv(1, 5)), null);
  assert.equal(selectSubtitle(found([{ name: "Show.srt", season: 1, episode: 15 }]), tv(1, 1)), null);
  for (const name of ["Show.S01E005.srt", "Show - Episode 05.srt", "05.srt", "Show - 05 [1080p x264].srt", "Show 1x05.srt"])
    assert.ok(selectSubtitle(found([{ name }]), tv(1, 5)), name);
});

const subdlRows = releases => ({ status: true, results: [], subtitles: releases.map((release, i) =>
  ({ url: "/subtitle/" + i + ".srt", release_name: release, season: 1, episode: 1, language: "EN" })) });
function subdlUpstream(releases, files, calls = []) {
  return async url => {
    const at = new URL(String(url));
    if (at.hostname === "api.subdl.com") return new Response(JSON.stringify(subdlRows(releases)));
    calls.push(at.pathname);
    const body = files[at.pathname];
    return body === undefined ? new Response("", { status: 404 }) : new Response(body);
  };
}
const ask = (query, host, upstream) => subtitleApi(new Request("https://" + host + ".example/api/subtitles?" + query),
  { SUBDL_API_KEY: "k", SUBTITLE_SOURCES_OFF: "subvault,opensubtitles" }, true, upstream, null);
const show = "type=tv&tmdb_id=1&season=1&episode=1";

test("SubDL ranks by release, skips forced tracks and offers its other versions", async () => {
  const upstream = subdlUpstream(["Show.S01E01.HDTV", "Show.S01E01.WEB-DL", "Show.S01E01.WEB-DL.Forced"],
    { "/subtitle/0.srt": srt("hdtv"), "/subtitle/1.srt": srt("web"), "/subtitle/2.srt": srt("forced") });
  const first = await (await ask(show, "rank", upstream)).json();
  assert.equal(first.release, "Show.S01E01.WEB-DL");
  const second = await (await ask(show + "&not=" + first.ref, "rank", upstream)).json();
  assert.equal(second.release, "Show.S01E01.HDTV");
  assert.equal(second.source, "SubDL");
  assert.equal((await ask(show + "&not=" + first.ref + "," + second.ref, "rank", upstream)).status, 404);
});

test("a dead SubDL download fails over to the next match, and a dead host is not tried eight times", async () => {
  const releases = ["A.S01E01.WEB-DL", "B.S01E01.HDTV"];
  const body = await (await ask(show, "failover", subdlUpstream(releases, { "/subtitle/1.srt": srt("b") }))).json();
  assert.equal(body.release, "B.S01E01.HDTV");
  const calls = [];
  const refusing = subdlUpstream(Array.from({ length: 6 }, (_, i) => "R" + i + ".S01E01"), {}, calls);
  const dead = await ask(show, "dead", async url => {
    const reply = await refusing(url);
    return reply.status === 404 ? new Response("", { status: 503 }) : reply;
  });
  assert.equal(dead.status, 502);
  assert.equal(calls.length, 3);
});

function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [fileName, content] of entries) {
    const name = Buffer.from(fileName), plain = Buffer.from(content), packed = deflateRawSync(plain);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(plain.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(plain.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

test("a ZIP yields the English file of the episode, not macOS metadata or another language", async () => {
  const archive = zip([["__MACOSX/._Show.S01E01.srt", "junk"], ["Show.S01E01.Arabic.srt", "arabic"],
    ["Show.S01E01.fr.srt", "french"], ["Show.S01E01.Forced.srt", "forced"], ["Show.S01E01.srt", "english"]]);
  assert.equal(await extractSubtitleZip(archive, tv(1, 1)), "english");
  await assert.rejects(extractSubtitleZip(zip([["Show.S01E01.Arabic.srt", "arabic"]]), tv(1, 1)), /no_episode_file/);
  assert.equal(await extractSubtitleZip(zip([["The.Italian.Job.srt", "movie"]]), { type: "movie", id: 1 }), "movie");
});

test("season packs beyond 100 files and episode-only names are searched", async () => {
  const pack = zip(Array.from({ length: 150 }, (_, i) => ["Show.S01E" + String(i + 1).padStart(3, "0") + ".srt", "ep" + (i + 1)]));
  assert.equal(await extractSubtitleZip(pack, tv(1, 131)), "ep131");
  const bare = zip([["01.srt", "one"], ["02.srt", "two"]]);
  assert.equal(await extractSubtitleZip(bare, tv(1, 2)), "two");
});

const ASS = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
  + Array.from({ length: 45 }, (_, i) => "Dialogue: 0,0:00:" + String(i).padStart(2, "0") + ".00,0:00:"
    + String(i).padStart(2, "0") + ".90,Default,,0,0,0,,Line " + i).join("\n");

test("an ASS-only ZIP is converted, and SRT wins when both exist", async () => {
  assert.match(await extractSubtitleZip(zip([["Show.S01E01.ass", ASS]]), tv(1, 1)), /^WEBVTT[\s\S]*Line 44/);
  assert.equal(await extractSubtitleZip(zip([["Show.S01E01.ass", ASS], ["Show.S01E01.srt", "plain"]]), tv(1, 1)), "plain");
});

test("UTF-16 and Windows-1252 subtitles are decoded instead of rejected or garbled", async () => {
  const text = "1\n00:00:01,000 --> 00:00:02,000\n\u201cCaf\u00e9\u201d \u2014 no\u2026";
  const utf16 = Buffer.from("\ufeff" + text, "utf16le");
  const bigEndian = Buffer.from(utf16).swap16();
  const cp1252 = Buffer.from([...text].map(c => ({ "\u201c": 0x93, "\u201d": 0x94, "\u2014": 0x97, "\u2026": 0x85 })[c] ?? c.charCodeAt(0)));
  for (const bytes of [utf16, bigEndian, utf16.subarray(2), cp1252, Buffer.from(text), Buffer.from("\ufeff" + text)])
    assert.equal(decodeSubtitle(bytes), text);
  // One damaged byte must not turn a UTF-8 file into mojibake.
  assert.match(decodeSubtitle(Buffer.concat([Buffer.from("\u00e9 \u00fc \u2014 "), Buffer.from([0xff])])), /\u00e9 \u00fc \u2014/);
  const body = await (await ask(show, "utf16", subdlUpstream(["S01E01"], { "/subtitle/0.srt": utf16 }))).json();
  assert.equal(body.text, text);
  assert.equal(await extractSubtitleZip(zip([["S01E01.srt", cp1252]]), tv(1, 1)), text);
});

function client() {
  const window = {};
  runInNewContext(readFileSync(new URL("../video-lab/independent-subtitles.js", import.meta.url), "utf8"),
    { window, Map, WeakMap, Math, Object, Array, Number, String, Date, Promise, Error, URLSearchParams, AbortController });
  return window.HorizonIndependentSubtitles;
}

test("cue text decodes entities and only strips real tags", () => {
  const [cue] = client().parse("1\n00:00:01,000 --> 00:00:02,000\nTom &amp; Jerry&#39;s <i>show</i> &quot;a&quot; &#x266a; 3 < 4 > 2 &lt;i&gt;");
  assert.equal(cue.text, "Tom & Jerry's show \"a\" \u266a 3 < 4 > 2 <i>");
});

test("asking for another version with an expired session says so instead of replaying the first", async () => {
  let calls = 0;
  const caption = { textContent: "", hidden: true };
  const subtitles = client().create({ caption, fetch: async () => ++calls === 1
    ? { ok: true, json: async () => ({ text: srt("one"), source: "SubDL", ref: "d1,h1" }) }
    : { ok: false, status: 403, json: async () => ({ code: "not_authorized" }) } });
  subtitles.setTarget({ type: "movie", id: 1 });
  await subtitles.load();
  subtitles.setEnabled(true);
  const state = await subtitles.choose("auto");
  assert.equal(state.error, "not_authorized");
  assert.equal(state.wrapped, false);
});

test("TsukiHime asks for the MAL episode number when only MAL knows the series", async () => {
  const paths = [];
  const shard = { "tmdb_show:5:s2": { "anilist:100": { "1-12": "13-24" }, "mal:200": { "1-12": "1-12" } } };
  const ASSETS = { fetch: async () => new Response(JSON.stringify(shard)) };
  const upstream = async url => {
    const at = new URL(String(url));
    paths.push(at.pathname);
    if (at.pathname === "/v1/animes/mal/200") return new Response(JSON.stringify({ id: 7 }));
    if (at.pathname === "/v1/animes/7/episodes/3") return new Response(JSON.stringify({ results: [] }));
    if (at.pathname === "/v1/animes/7") return new Response(JSON.stringify({ results: [] }));
    return new Response("", { status: 404 });
  };
  await subtitleApi(new Request("https://mal.example/api/subtitles?type=tv&tmdb_id=5&season=2&episode=3&source=tsukihime"),
    { ASSETS }, true, upstream, null);
  assert.ok(paths.includes("/v1/animes/7/episodes/3"), paths.join(" "));
});

test("a Subvault version id is safe to send back as an exclusion", async () => {
  const upstream = async url => {
    const at = new URL(String(url));
    if (at.pathname.startsWith("/shows/")) return new Response(JSON.stringify({ shows: [{ id: "abc", tmdbId: 1 }] }));
    if (at.pathname.endsWith("/eng")) return new Response(JSON.stringify({ matchingSubtitles: [
      { subtitleId: "AB_12.x", completed: true, version: "WEB-DL", downloadUri: "/subtitles/download/x1" }] }));
    return new Response(srt("vault"));
  };
  const get = query => subtitleApi(new Request("https://vault.example/api/subtitles?type=tv&tmdb_id=1&season=1&episode=1&tvdb=9"
    + query), { SUBTITLE_SOURCES_OFF: "subdl,opensubtitles" }, true, upstream, null);
  const first = await (await get("")).json();
  assert.equal((await get("&not=" + first.ref)).status, 404);
});

function animeKit() {
  const window = {};
  const globals = { window, URLSearchParams, Map, Date, Math, Object, Array, Number, String, Boolean, RegExp, Error,
    Promise, AbortController, isFinite, WeakMap, setImmediate };
  for (const file of ["anime-index.js", "anime-mapping.js", "anime-player.js"])
    runInNewContext(readFileSync(new URL("../video-lab/" + file, import.meta.url), "utf8"), globals);
  return window.HorizonAnime;
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };

test("KoToTV's full English track is picked over signs and forced tracks", async () => {
  const shard = { "tmdb_show:1429:s1": { "mal:16498": { "1-25": "1-25" }, "anilist:16498": { "1-25": "1-25" } } };
  const pick = async labels => {
    let picked;
    const player = animeKit().create({
      clock: { AbortController, setTimeout: () => 1, clearTimeout: () => {}, fetch: url => Promise.resolve({ ok: true,
        json: async () => String(url).startsWith("anime-map/") ? shard
          : { url: "https://cdn.example/a.m3u8", subtitles: labels.map(label => ({ label, url: "https://cdn.example/" + label })) } }) },
      doc: { hidden: false, head: null, createElement: () => ({ addEventListener() {}, removeAttribute() {}, load() {}, remove() {}, pause() {} }) },
      surface: { appendChild() {} }, target: { type: "tv", tmdbId: 1429, season: 1, episode: 1 }, title: "x",
      update() {}, provider() {}, notice() {}, subtitles: url => { if (picked === undefined) picked = url; }, unmapped() {}, fail() {},
    });
    player.open("kototv", "sub", 0);
    await settle();
    player.destroy();
    return picked;
  };
  assert.equal(await pick(["English (Signs & Songs)", "English"]), "https://cdn.example/English");
  assert.equal(await pick(["English (Forced)", "Spanish"]), null, "a partial track leaves captions to the other sources");
});

test("an embedded track Horizon cannot read falls back to the other subtitle sources", async () => {
  const clock = { AbortController, setTimeout: () => 1, clearTimeout: () => {},
    fetch: async () => ({ ok: true, text: async () => "[Script Info]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi" }) };
  const fallback = animeKit().subtitleFetch(clock, async () => ({ ok: true, json: async () => ({ source: "SubDL" }) }),
    () => "https://player.kototv.to/en.ass");
  const response = await fallback("api/subtitles?type=tv&tmdb_id=1&season=1&episode=1", {});
  assert.equal((await response.json()).source, "SubDL");
});

test("a multi-season archive serves only the requested season, however the season is written", async () => {
  const flat = zip([["Show S1 - 05.srt", "one"], ["Show S2 - 05.srt", "two"]]);
  assert.equal(await extractSubtitleZip(flat, tv(2, 5)), "two");
  assert.equal(await extractSubtitleZip(flat, tv(1, 5)), "one");
  for (const folder of ["Show S0", "Show Season ", "S0"]) {
    const packed = zip([[folder + "1/Show - 05.srt", "one"], [folder + "2/Show - 05.srt", "two"]]);
    assert.equal(await extractSubtitleZip(packed, tv(2, 5)), "two", folder);
  }
  await assert.rejects(extractSubtitleZip(zip([["Show S1 - 05.srt", "one"]]), tv(2, 5)), /no_episode_file/);
  await assert.rejects(extractSubtitleZip(zip([["Show Season 1/05.srt", "one"]]), tv(2, 5)), /no_episode_file/);
  assert.equal(await extractSubtitleZip(zip([["Show S01-S03/Grey's 5 - 05.srt", "x"]]), tv(2, 5)), "x",
    "a range folder and an apostrophe name no season");
  assert.equal(selectSubtitle({ status: true, results: [], subtitles: [{ language: "EN", full_season: true,
    unpack_files: [{ url: "/subtitle/1.srt", name: "Show S1 - 05.srt", episode: 5 }] }] }, tv(2, 5)), null);
});

test("titles containing filter words are not mistaken for partial or foreign tracks", async () => {
  const movie = { type: "movie", id: 1 };
  const rows = release => ({ status: true, results: [], subtitles: [{ language: "EN", url: "/subtitle/1.srt", release_name: release }] });
  for (const release of ["Forced.Vengeance.1982.BluRay", "Law.Enforced.S01E01", "Unforced.Errors.2021"])
    assert.ok(selectSubtitle(rows(release), movie), release);
  for (const release of ["Movie.2019.FORCED.1080p", "Movie.2019.Foreign.Parts.Only", "Movie [Forced]"])
    assert.equal(selectSubtitle(rows(release), movie), null, release);
  for (const name of ["The.French.srt", "Love.Songs.srt"])
    assert.equal(await extractSubtitleZip(zip([[name, "kept"]]), movie), "kept", name);
  assert.equal(await extractSubtitleZip(zip([["Show.S01E05.The.Chinese.srt", "kept"]]), tv(1, 5)), "kept");
  for (const name of ["Show.S01E05.French.srt", "Show.S01E05.Signs.and.Songs.srt", "Show.S01E05.forced.srt"])
    await assert.rejects(extractSubtitleZip(zip([[name, "no"]]), tv(1, 5)), /no_episode_file/, name);
  // The whole file name can be the label, inside a folder or not.
  for (const name of ["French.srt", "Show.S01/French.srt", "Show.S01/Forced.srt", "Show.S01/fr.srt", "Signs & Songs.srt"])
    await assert.rejects(extractSubtitleZip(zip([[name, "no"]]), tv(1, 5)), /no_episode_file/, name);
  assert.equal(await extractSubtitleZip(zip([["French.srt", "no"], ["Forced.srt", "no"], ["Movie.srt", "kept"]]), movie), "kept");
  assert.equal(await extractSubtitleZip(zip([["Show.S01/Dialogue.srt", "kept"]]), tv(1, 5)), "kept");
  // SubDL opens its file names with a numeric id, which is not the year or episode a "forced" tag follows.
  const linked = url => ({ status: true, results: [], subtitles: [{ language: "EN", url, release_name: "Forced Vengeance" }] });
  assert.ok(selectSubtitle(linked("/subtitle/3214567-forced-vengeance-1982.zip"), movie));
  assert.equal(selectSubtitle(linked("/subtitle/3214567-movie-2019-forced.zip"), movie), null);
});

test("unusable files do not use up the three attempts reserved for a failing host", async () => {
  const releases = Array.from({ length: 5 }, (_, i) => "R" + i + ".S01E01");
  const calls = [];
  const response = await ask(show, "missing", subdlUpstream(releases, { "/subtitle/4.srt": srt("good") }, calls));
  assert.equal(response.status, 200, "four missing files, then a good one");
  assert.equal(calls.length, 5);
});

test("a source that times out reports an error, not an empty success", async () => {
  const upstream = async url => {
    const at = new URL(String(url));
    if (at.pathname.startsWith("/shows/")) return new Response(JSON.stringify({ shows: [{ id: "abc", tmdbId: 1 }] }));
    if (at.pathname.endsWith("/eng")) return new Response(JSON.stringify({ matchingSubtitles: Array.from({ length: 6 }, (_, i) =>
      ({ subtitleId: "id" + i, completed: true, version: "WEB-DL", downloadUri: "/subtitles/download/x" + i })) }));
    downloads++;
    throw new DOMException("slow", "TimeoutError");
  };
  let downloads = 0;
  const response = await subtitleApi(new Request("https://slow.example/api/subtitles?type=tv&tmdb_id=1&season=1&episode=1&tvdb=9"),
    { SUBTITLE_SOURCES_OFF: "subdl,opensubtitles" }, true, upstream, null);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).code, "source_unavailable");
  assert.equal(downloads, 3);
});

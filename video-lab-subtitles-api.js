// Subtitle lookups stay server-side. Only authenticated Video Lab sessions may spend the SubDL quota.
import "./video-lab/anime-mapping.js";
import { SOURCES, decodeSubtitle, releaseScore } from "./video-lab-subtitle-sources.js";
import { assToVtt } from "./video-lab-subtitle-ass.js";

const MAX_DOWNLOAD = 2 * 1024 * 1024;
const MAX_TEXT = 750 * 1024;
const MAX_ASS = 4 * 1024 * 1024;
// A tag follows a year or episode number, or sits in brackets; "Forced Vengeance" is a title.
const FORCED = /(?:\d.*[ ._\-]|[\[(] ?)(?:forced|foreign[ ._-]*parts)(?=[ ._\-\])]|$)/i;
// A language named at the end of a file name. Two- and three-letter codes are words in titles
// ("The Chi"), so they count only alone or after something with a digit, such as S01E01 or a year.
const TAIL = "(?:[ ._\\-\\])]+(?:sdh|hi|cc))*[\\])]?\\.(?:srt|vtt|ass|ssa)$";
const OTHER_LANGUAGE = new RegExp("(?<!\\bthe)(?:^|[ ._\\-\\[(])(?:arabic|french|spanish|german|italian|portuguese|russian|dutch|polish"
  + "|turkish|chinese|japanese|korean|swedish|norwegian|danish|finnish|hebrew|indonesian|vietnamese|thai|greek|czech"
  + "|hungarian|romanian|persian|farsi|hindi)" + TAIL, "i");
const OTHER_CODE = new RegExp("(?:^|\\d.*[ ._\\-\\[(])(?:ara|fre|fra|spa|ger|deu|ita|por|rus|dut|nld|pol|tur|chi|chs|cht|jpn"
  + "|kor|swe|ar|fr|es|de|pt|ru|nl|pl|tr|zh|ja|ko)" + TAIL, "i");
const PARTIAL_FILE = new RegExp("(?:^|[ ._\\-\\[(])(?:forced|foreign(?:[ ._-]*parts)?|signs?(?:(?:[ ._&-]|and)*songs?)?|commentary)" + TAIL, "i");
// "Season 2", "S02" or "S 2"; the apostrophe in "Grey's 5" does not make a label.
const SEASON_LABEL = /(?:\b(?:season|series) ?|(?<![\w'’])s ?)0*(\d{1,2})\b/gi;
const memory = new Map();
const shardCache = new Map();
const inFlightMeta = new Map();
const inFlightSub = new Map();

function metaKey(path) {
  return new Request("https://horizon-sub-meta.internal/" + path, { method: "GET" });
}
async function readMetaCache(cache, path) {
  if (!cache) return null;
  try {
    const hit = await cache.match(metaKey(path));
    return hit ? await hit.json() : null;
  } catch { return null; }
}
async function writeMetaCache(cache, path, value, ttl, waitCtx) {
  if (!cache || !ttl) return;
  try {
    const res = new Response(JSON.stringify(value), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${ttl}` },
    });
    const task = cache.put(metaKey(path), res);
    if (waitCtx && typeof waitCtx.waitUntil === "function") waitCtx.waitUntil(task.catch(() => {}));
    else await task.catch(() => {});
  } catch {}
}
async function coalesceMap(map, key, fn) {
  const existing = map.get(key);
  if (existing) {
    const res = await existing;
    return res instanceof Response ? res.clone() : res;
  }
  const p = Promise.resolve().then(fn);
  map.set(key, p);
  try {
    const res = await p;
    return res instanceof Response ? res.clone() : res;
  } finally {
    if (map.get(key) === p) map.delete(key);
  }
}

function json(status, code) {
  return new Response(JSON.stringify({ code }), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  } });
}

function subtitleResponse(body) {
  return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer" } });
}

function identity(url) {
  const allowed = new Set(["type", "tmdb_id", "season", "episode", "tvdb", "not", "source", "list"]);
  if ([...url.searchParams.keys()].some(key => !allowed.has(key))) return null;
  const type = url.searchParams.get("type");
  const id = url.searchParams.get("tmdb_id");
  const season = url.searchParams.get("season");
  const episode = url.searchParams.get("episode");
  const tvdb = url.searchParams.get("tvdb");
  const not = url.searchParams.get("not");
  const source = url.searchParams.get("source");
  const list = url.searchParams.get("list");
  if (source !== null && !["tsukihime", "subdl", "subvault", "opensubtitles"].includes(source)) return null;
  if (list !== null && list !== "1") return null;
  if (!/^[1-9]\d{0,8}$/.test(id || "") || !["movie", "tv"].includes(type)) return null;
  if (tvdb !== null && !/^[1-9]\d{0,8}$/.test(tvdb)) return null;
  if (not !== null && !/^[a-z0-9-]{1,40}(,[a-z0-9-]{1,40}){0,39}$/.test(not)) return null;
  if (type === "movie" && (season !== null || episode !== null)) return null;
  // Absolute-numbered anime seasons pass 999 episodes.
  if (type === "tv" && (!/^[1-9]\d{0,2}$/.test(season || "")
      || !/^[1-9]\d{0,3}$/.test(episode || ""))) return null;
  return { type, id: Number(id), season: Number(season), episode: Number(episode),
    tvdb: Number(tvdb) || null, seen: new Set(not ? not.split(",") : []), source, list: list === "1" };
}

function isEnglish(lang) {
  if (!lang) return true;
  return /^(?:en|eng|english)$/i.test(String(lang).trim());
}

// What a file name says about its episode. Audio layouts ("DDP5.1"), codecs, years and season labels
// are removed first: read as episode numbers they served the wrong episode.
function namedEpisode(name) {
  const text = String(name || "").split("/").pop().replace(/\.(?:srt|vtt|ass|ssa|zip)$/i, "").replace(/[._]+/g, " ");
  const exact = /(?:s|season )0*(\d{1,2})[ -]*(?:e|ep|episode )[ -]*0*(\d{1,4})(?!\d)/i.exec(text)
    || /\b(\d{1,2})x(\d{2,3})(?!\d)/i.exec(text);
  if (exact) return { season: Number(exact[1]), episode: Number(exact[2]), explicit: true };
  const plain = text.replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/\b(?:ddp?|dd\+|e?ac3|aac|dts(?:-?hd)?(?: ?ma)?|truehd|flac|opus|atmos)? ?[1-7] [01]\b/gi, " ");
  const labels = [...plain.matchAll(SEASON_LABEL)];
  const rest = plain.replace(SEASON_LABEL, " ")
    .replace(/\b[hx] ?26[45]\b|\b\d{3,4}[pi]\b|\b\d{1,2} ?bits?\b|\b(?:19|20)\d\d\b/gi, " ");
  const only = /(?:\b(?:e|ep|episode)| - ) ?0*(\d{1,4})(?:v\d)?(?!\d)/i.exec(rest)
    || /^ *0*(\d{1,4})(?:v\d)?(?= |$)/.exec(rest) || /(?:^| )0*(\d{1,4})(?:v\d)? *$/.exec(rest);
  return only ? { season: labels.length === 1 ? Number(labels[0][1]) : null, episode: Number(only[1]) } : null;
}

// The nearest folder naming exactly one season; "S01-S03" and "S01-03" are ranges and name none.
function folderSeason(path) {
  const folders = String(path).split("/").slice(0, -1);
  while (folders.length) {
    const folder = folders.pop().replace(/[._]+/g, " ");
    const labels = [...folder.matchAll(SEASON_LABEL)];
    if (labels.length === 1 && !/\d ?- ?\d/.test(folder)) return Number(labels[0][1]);
  }
  return null;
}

function episodeMatch(entry, target, parent) {
  if (target.type !== "tv") return true;
  const s = Number(entry?.season) || Number(parent?.season) || null;
  const e = Number(entry?.episode) || null;
  if (s !== null && s !== target.season) return false;
  const name = namedEpisode(entry?.name);
  // A season written in the name counts when the listing gives none.
  if (s === null && name && name.season !== null && name.season !== target.season) return false;
  if (e === target.episode) return true;
  // An explicit SxxEyy in a name outranks everything else; a different listed episode stays different.
  const exact = [name, namedEpisode(entry?.release_name)].find(found => found?.explicit);
  if (exact) return exact.season === target.season && exact.episode === target.episode;
  return e === null && !!name && name.episode === target.episode;
}

function rawPath(path) {
  if (typeof path !== "string" || !path.trim() || path.includes("..")) return null;
  try {
    const url = new URL(path, "https://dl.subdl.com");
    if (url.origin !== "https://dl.subdl.com") return null;
    if (!/^\/subtitles?\/[a-zA-Z0-9_./\-+~%()[\]@ ]{1,250}$/.test(url.pathname)) return null;
    return url.href;
  } catch (_error) { return null; }
}

// Exact episode files first, then episode rows, then season packs; within each, the release most
// likely to share the stream's timing.
export function rankSubtitles(data, target) {
  if (!data || data.status !== true || !Array.isArray(data.subtitles)) return [];
  if (Array.isArray(data.results) && data.results.length > 0) {
    const matchingId = data.results.some(r => Number(r.tmdb_id) === target.id
      && (!r.type || r.type === target.type));
    if (!matchingId) return [];
  }
  const matches = [];
  const add = (path, zip, tier, hi, release) => {
    const url = rawPath(path);
    // The digits that open a SubDL file name are its id, not a year or episode.
    if (!url || FORCED.test(release) || FORCED.test(path.split("/").pop().replace(/^\d+-/, ""))) return;
    const quality = releaseScore(release);
    matches.push({ url, zip, score: tier + (quality < 0 ? -1000 : quality) + (hi ? 0 : 5),
      release: String(release || "").slice(0, 120) });
  };
  for (const row of data.subtitles.slice(0, 30)) {
    if (!row || typeof row !== "object") continue;
    if (!isEnglish(row.language || row.lang)) continue;
    const files = Array.isArray(row.unpack_files) ? row.unpack_files : [];
    for (const file of files.slice(0, 2000)) {
      if (target.type === "tv" && !episodeMatch(file, target, row)) continue;
      if (!isEnglish(file.language || file.lang) || FORCED.test(file.name || "")) continue;
      if (!/\.(?:srt|vtt)$/i.test(file.name || "") && !/^(?:srt|vtt)$/i.test(file.format || "")) continue;
      add(file.url || file.download_link, false, 200, row.hi, file.release_name || row.release_name || "");
    }
    const isSeasonPack = !!row.full_season;
    const rowSeason = Number(row.season);
    const seasonOk = target.type === "movie" || !rowSeason || rowSeason === target.season;
    const exact = target.type === "movie" || episodeMatch(row, target, null);
    if (exact || (isSeasonPack && seasonOk)) {
      const rowPath = row.url || row.download_link;
      add(rowPath, /\.zip$/i.test(rowPath || "") || isSeasonPack, exact ? 100 : 0, row.hi, row.release_name || row.name || "");
    }
  }
  matches.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  const seen = new Set();
  return matches.filter(match => !seen.has(match.url) && seen.add(match.url));
}

export function selectSubtitle(data, target) {
  return rankSubtitles(data, target)[0] || null;
}

async function boundedBytes(response, max) {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > max) throw Error("too_large");
  const reader = response.body?.getReader();
  if (!reader) throw Error("empty");
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw Error("too_large");
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

// A failed download is marked as the host's fault (timeout, refusal) or only that file's.
async function download(fetchUpstream, address, max, options) {
  try {
    const response = await fetchUpstream(address, options);
    if (!response.ok) throw Error(response.status === 404 ? "not_found" : "source_unavailable");
    return await boundedBytes(response, max);
  } catch (error) {
    throw Object.assign(error, { host: !["not_found", "too_large", "empty"].includes(error.message) });
  }
}

// The file name says it is another language or only part of the dialogue.
function unwanted(path) {
  const name = path.split("/").pop();
  return OTHER_LANGUAGE.test(name) || OTHER_CODE.test(name) || PARTIAL_FILE.test(name);
}

// How well a file inside an archive fits: -1 rules it out.
function zipRank(path, target) {
  const name = path.split("/").pop();
  if (!/\.(?:srt|vtt|ass|ssa)$/i.test(name) || name.startsWith("._") || /(?:^|\/)__MACOSX\//i.test(path)
      || unwanted(path)) return -1;
  let rank = 0;
  if (target.type === "tv") {
    const folder = folderSeason(path);
    const named = namedEpisode(name);
    if (folder !== null && folder !== target.season) return -1;
    if (!named || named.episode !== target.episode || (named.season !== null && named.season !== target.season)) return -1;
    if (named.season !== null) rank += 8;
  }
  if (/\.(?:srt|vtt)$/i.test(name)) rank += 4;
  if (/(?:^|[ ._\-\[(])(?:en|eng|english)[\])]?(?=[ ._\-]|$)/i.test(name)) rank += 2;
  return rank + (/(?:^|[ ._\-\[(])(?:sdh|cc|hi)[\])]?(?=[ ._\-]|$)/i.test(name) ? 0 : 1);
}

// ZIP central directory avoids relying on local headers' optional data descriptors.
export async function extractSubtitleZip(bytes, target) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
    if (view.getUint32(p, true) === 0x06054b50) { end = p; break; }
  }
  if (end < 0) throw Error("invalid_zip");
  const count = Math.min(2000, view.getUint16(end + 10, true));
  let pos = view.getUint32(end + 16, true);
  const files = [];
  let only = null, subtitles = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressed = view.getUint32(pos + 20, true);
    const uncompressed = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const offset = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    const ass = /\.(?:ass|ssa)$/i.test(name);
    // UTF-16 text is twice its length in bytes; the decoded length is checked again by the caller.
    if (uncompressed > (ass ? MAX_ASS : 2 * MAX_TEXT) || compressed > MAX_DOWNLOAD) continue;
    const file = { name, method, compressed, uncompressed, offset, ass, rank: zipRank(name, target) };
    if (file.rank >= 0) files.push(file);
    // A lone file for one language needs no episode label.
    if (/\.(?:srt|vtt|ass|ssa)$/i.test(name) && !/(?:^|\/)(?:__MACOSX\/|\._)/i.test(name)) { subtitles++; only = file; }
  }
  files.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  const file = files[0] || (target.type === "tv" && subtitles === 1 && !namedEpisode(only.name)
    && (folderSeason(only.name) ?? target.season) === target.season
    && !unwanted(only.name) ? only : null);
  if (!file) throw Error("no_episode_file");
  const start = file.offset;
  if (start + 30 > bytes.length || view.getUint32(start, true) !== 0x04034b50) throw Error("invalid_zip");
  const dataStart = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
  let payload = bytes.subarray(dataStart, dataStart + file.compressed);
  if (payload.length !== file.compressed || file.method === 0 && file.compressed !== file.uncompressed) throw Error("invalid_zip");
  if (file.method !== 0) {
    if (file.method !== 8 || typeof DecompressionStream === "undefined") throw Error("zip_method_unavailable");
    const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    payload = await boundedBytes(new Response(stream), file.ass ? MAX_ASS : 2 * MAX_TEXT);
  }
  const text = decodeSubtitle(payload);
  return file.ass ? assToVtt(text).vtt : text;
}

function failure(status, code) {
  return Object.assign(Error(code), { status, code });
}

// A short stable id for a SubDL file, so "another subtitle" can skip it.
function hash(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return (value >>> 0).toString(16);
}

async function subdl({ target, env, fetchUpstream, cache, waitCtx }) {
  if (!env.SUBDL_API_KEY) throw failure(503, "subdl_unconfigured");
  const subdlCachePath = `subdl/${target.type}/${target.id}/${target.season || 0}/${target.episode || 0}`;
  let result = await readMetaCache(cache, subdlCachePath);
  if (!result) {
    result = await coalesceMap(inFlightMeta, subdlCachePath, async () => {
      const search = new URL("https://api.subdl.com/api/v1/subtitles");
      search.searchParams.set("api_key", env.SUBDL_API_KEY);
      search.searchParams.set("tmdb_id", String(target.id));
      search.searchParams.set("type", target.type);
      if (target.type === "tv") {
        search.searchParams.set("season_number", String(target.season));
        search.searchParams.set("episode_number", String(target.episode));
      }
      search.searchParams.set("languages", "EN");
      search.searchParams.set("unpack", "1");
      search.searchParams.set("subs_per_page", "20");
      search.searchParams.set("client", "custom_integration");
      let parsed;
      try {
        const found = await fetchUpstream(search, { headers: { Accept: "application/json" },
          redirect: "manual", signal: AbortSignal.timeout(4500) });
        if (found.status === 401 || found.status === 403) throw failure(502, "subdl_auth_failed");
        if (found.status === 429) throw failure(503, "subdl_rate_limited");
        if (!found.ok) throw failure(502, "subdl_unavailable");
        parsed = JSON.parse(new TextDecoder().decode(await boundedBytes(found, 300 * 1024)));
      } catch (error) { throw error.code ? error : failure(502, "subdl_unavailable"); }
      if (parsed?.status === false) {
        const reason = String(parsed.error || "").slice(0, 160).toLowerCase();
        if (/api.?key|invalid.?key|unauthori[sz]ed|forbidden/.test(reason))
          throw failure(502, "subdl_auth_failed");
        if (/rate.?limit|quota|too many requests/.test(reason))
          throw failure(503, "subdl_rate_limited");
        throw failure(502, "subdl_unavailable");
      }
      if (parsed?.status !== true || !Array.isArray(parsed.results)
          || !Array.isArray(parsed.subtitles)) throw failure(502, "subdl_invalid_response");
      if (parsed.results.length > 0) {
        const hasMatch = parsed.results.some(r => Number(r.tmdb_id) === target.id
          && (!r.type || r.type === target.type));
        if (!hasMatch) throw failure(502, "subdl_identity_mismatch");
      }
      await writeMetaCache(cache, subdlCachePath, parsed, 3600, waitCtx);
      return parsed;
    });
  }
  return rankSubtitles(result, target).map(chosen => ({ async load(seen) {
    const ref = "d" + hash(chosen.url);
    if (seen.has(ref)) return null;
    let text;
    try {
      const bytes = await download(fetchUpstream, chosen.url, MAX_DOWNLOAD,
        { redirect: "manual", signal: AbortSignal.timeout(5000) });
      text = chosen.zip ? await extractSubtitleZip(bytes, target) : decodeSubtitle(bytes);
    } catch (error) { throw Object.assign(failure(502, "download_unavailable"), { host: !!error.host }); }
    return { ref, release: chosen.release, text };
  } }));
}

// The AniBridge shard shipped with the player decides what is anime and which episode it is.
async function animeIdentity(env, origin, target) {
  if (!env.ASSETS) return null;
  const shardId = target.id % 32;
  const shardKey = origin + ":" + shardId;
  try {
    let data = shardCache.get(shardKey);
    if (data) {
      shardCache.delete(shardKey);
      shardCache.set(shardKey, data);
    } else {
      const shard = await env.ASSETS.fetch(new Request(origin + "/anime-map/" + shardId + ".json"));
      if (!shard.ok) return null;
      data = await shard.json();
      if (shardCache.size >= 8) shardCache.delete(shardCache.keys().next().value);
      shardCache.set(shardKey, data);
    }
    return globalThis.HorizonAnimeMapping.resolve(data,
      { type: target.type, tmdbId: target.id, season: target.season, episode: target.episode });
  } catch (_error) { return null; }
}

function remember(address, body) {
  if (memory.size >= 16) memory.delete(memory.keys().next().value);
  const expires = arguments[2] || Date.now() + 3600000;
  memory.set(address, { body, expires });
}

export async function subtitleApi(request, env, authorized, fetchUpstream = fetch, cache = globalThis.caches?.default, waitCtx = null) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json(405, "method_not_allowed");
  const target = identity(url);
  if (!target) return json(400, "invalid_identity");
  if (!authorized) return json(403, "not_authorized");
  const off = new Set(String(env.SUBTITLE_SOURCES_OFF || "").toLowerCase().split(",").map(s => s.trim()));
  // Anime detection reads a shard from ASSETS, so it runs only when the cache cannot answer.
  const plan = async () => {
    const anime = await animeIdentity(env, url.origin, target);
    const order = anime ? ["tsukihime", "subdl", "opensubtitles"] : ["subdl", "subvault", "opensubtitles"];
    // What this title can use as configured: the player's source selector offers exactly these.
    const usable = order.filter(name => !off.has(name)
      && (name === "subdl" ? !!env.SUBDL_API_KEY : name === "opensubtitles" ? !!env.TMDB_TOKEN
        : name === "subvault" ? target.type === "tv" && !!(target.tvdb || env.TMDB_TOKEN) : true));
    return { anime, order, usable };
  };
  if (target.list) return new Response(JSON.stringify({ sources: (await plan()).usable }), { headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
  // The settings take part in the key so turning a source or credential on or off is not masked by the cache.
  const key = new Request(url.origin + url.pathname + "?type=" + target.type + "&tmdb_id=" + target.id
    + (target.type === "tv" ? "&season=" + target.season + "&episode=" + target.episode : "")
    + "&tvdb=" + (target.tvdb || "") + "&source=" + (target.source || "") + "&not=" + [...target.seen].sort().join(",")
    + "&cfg=" + Number(!!env.SUBDL_API_KEY) + Number(!!env.TMDB_TOKEN) + [...off].sort().join("."));
  const inMemory = memory.get(key.url);
  if (inMemory && inMemory.expires > Date.now()) {
    memory.delete(key.url);
    remember(key.url, inMemory.body, inMemory.expires);
    return subtitleResponse(inMemory.body);
  }
  let cached = null;
  try { cached = await cache?.match(key); } catch (_error) { /* Cache API unavailable under Access. */ }
  if (cached) {
    const body = await cached.text();
    remember(key.url, body);
    return subtitleResponse(body);
  }
  return coalesceMap(inFlightSub, key.url, async () => {
    const { anime, order, usable } = await plan();

    const bytes = (address, max, headers) => download(fetchUpstream, address, max, { redirect: "manual",
      signal: AbortSignal.timeout(6000), headers: { "User-Agent": "subtitle-client/1.0", ...headers } });
    const fetchJson = async (address, headers) =>
      JSON.parse(new TextDecoder().decode(await bytes(address, 1024 * 1024, headers)));
    const cachedJson = async (cachePath, ttlSeconds, address, headers) => {
      const hit = await readMetaCache(cache, cachePath);
      if (hit !== null) return hit;
      return coalesceMap(inFlightMeta, cachePath, async () => {
        const value = await fetchJson(address, headers);
        await writeMetaCache(cache, cachePath, value, ttlSeconds, waitCtx);
        return value;
      });
    };
    let ids = null;
    const ctx = { target, env, fetchUpstream, anime, tvdb: target.tvdb, bytes, cache, waitCtx,
      json: fetchJson,
      cachedJson,
      // IMDb and TVDB ids need the TMDB token; without it the sources that need them are skipped.
      externalIds: () => ids || (ids = !env.TMDB_TOKEN ? Promise.resolve({})
        : cachedJson(`ext/${target.type}/${target.id}`, 86400,
          "https://api.themoviedb.org/3/" + target.type + "/" + target.id + "/external_ids",
          { Authorization: "Bearer " + env.TMDB_TOKEN }).catch(() => ({}))) };

    // A chosen source is asked alone; Automatic walks the order.
    let primaryError = null, otherError = null, searched = false;
    for (const name of target.source ? usable.filter(name => name === target.source) : order) {
      if (off.has(name)) continue;
      const note = error => {
        if (name === "subdl") primaryError = primaryError || error;
        // A DOMException (timeout) carries a numeric code of its own, which is not one of ours.
        else otherError = typeof error.code === "string" ? error : failure(502, "source_unavailable");
      };
      let candidates;
      try { candidates = name === "subdl" ? await subdl(ctx) : await SOURCES[name].find(ctx); }
      catch (error) { note(error); continue; }
      if (!candidates) continue;
      searched = true;
      // A version already seen costs nothing; eight files at most, and three timeouts or refusals
      // mean the host is in trouble rather than the file.
      let tried = 0, down = 0;
      for (const candidate of candidates) {
        if (tried === 8 || down === 3) break;
        let found;
        try { found = await candidate.load(target.seen); }
        catch (error) { note(error); if (error.host) down++; else tried++; continue; }
        if (!found) continue;
        tried++;
        const text = found.text.replace(/^\uFEFF/, "");
        if (!text || text.length > MAX_TEXT || !/\d\d:\d\d:\d\d[,.]\d{2,3}/.test(text)) {
          note(failure(422, "unsupported_subtitle"));
          continue;
        }
        // Different releases often carry one identical script; "another subtitle" must change something.
        const same = "h" + hash((text.match(/^(?!\d+\s*$|WEBVTT).+$/gm) || []).join(""));
        if (target.seen.has(same)) continue;
        const body = JSON.stringify({ language: "en", format: /^WEBVTT/.test(text) ? "vtt" : "srt",
          text, release: found.release, source: name === "subdl" ? "SubDL" : SOURCES[name].label,
          ref: found.ref + "," + same });
        remember(key.url, body);
        if (cache) {
          const stored = subtitleResponse(body);
          stored.headers.set("Cache-Control", "public, max-age=3600");
          const putTask = cache.put(key, stored);
          if (waitCtx && typeof waitCtx.waitUntil === "function") waitCtx.waitUntil(putTask.catch(() => {}));
          else await putTask.catch(() => {});
        }
        return subtitleResponse(body);
      }
    }
    // A missing SubDL key only matters when nothing else could be searched.
    if (primaryError && primaryError.code === "subdl_unconfigured" && searched) primaryError = null;
    const error = primaryError || otherError;
    return error ? json(error.status, error.code) : json(404, "subtitle_unavailable");
  });
}

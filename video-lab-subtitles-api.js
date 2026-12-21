// Subtitle lookups stay server-side. Only authenticated Video Lab sessions may spend the SubDL quota.
import "./video-lab/anime-mapping.js";
import { SOURCES } from "./video-lab-subtitle-sources.js";

const MAX_DOWNLOAD = 2 * 1024 * 1024;
const MAX_TEXT = 750 * 1024;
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

function episodeMatch(entry, target, parent) {
  if (target.type !== "tv") return true;
  const s = Number(entry?.season) || Number(parent?.season) || null;
  const e = Number(entry?.episode) || null;
  if (s !== null && s !== target.season) return false;
  if (e !== null && e === target.episode) return true;
  const token = new RegExp("(?:s|season)[ ._-]*0?" + target.season
    + "[ ._-]*(?:e|episode)[ ._-]*0?" + target.episode + "(?!\\d)", "i");
  if (token.test(entry?.name || "") || token.test(entry?.release_name || "")) return true;
  const epOnly = new RegExp("(?:e|episode)[ ._-]*0?" + target.episode + "(?!\\d)|\\b0?" + target.episode + "\\b", "i");
  if (epOnly.test(entry?.name || "")) return true;
  return false;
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

// Prefer exact episode files. A pack is usable only when unpack exposes that episode or as ZIP fallback.
export function selectSubtitle(data, target) {
  if (!data || data.status !== true || !Array.isArray(data.subtitles)) return null;
  if (Array.isArray(data.results) && data.results.length > 0) {
    const matchingId = data.results.some(r => Number(r.tmdb_id) === target.id
      && (!r.type || r.type === target.type));
    if (!matchingId) return null;
  }
  const matches = [];
  for (const row of data.subtitles.slice(0, 30)) {
    if (!row || typeof row !== "object") continue;
    if (!isEnglish(row.language || row.lang)) continue;
    const files = Array.isArray(row.unpack_files) ? row.unpack_files : [];
    for (const file of files.slice(0, 100)) {
      if (target.type === "tv" && !episodeMatch(file, target, row)) continue;
      if (!isEnglish(file.language || file.lang)) continue;
      if (!/\.(?:srt|vtt)$/i.test(file.name || "") && !/^(?:srt|vtt)$/i.test(file.format || "")) continue;
      const url = rawPath(file.url || file.download_link);
      if (url) matches.push({ url, zip: false, score: 100 + (row.hi ? 0 : 5),
        release: String(file.release_name || row.release_name || "").slice(0, 120) });
    }
    const isSeasonPack = !!row.full_season;
    const rowSeason = Number(row.season);
    const seasonOk = target.type === "movie" || !rowSeason || rowSeason === target.season;
    if (target.type === "movie" || episodeMatch(row, target, null) || (isSeasonPack && seasonOk)) {
      const rowPath = row.url || row.download_link;
      const url = rawPath(rowPath);
      const isZip = /\.zip$/i.test(rowPath || "") || isSeasonPack;
      if (url) {
        const score = (target.type === "movie" || episodeMatch(row, target, null))
          ? (50 + (row.hi ? 0 : 5))
          : (25 + (row.hi ? 0 : 5));
        matches.push({ url, zip: isZip, score,
          release: String(row.release_name || row.name || "").slice(0, 120) });
      }
    }
  }
  matches.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  return matches[0] || null;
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

// ZIP central directory avoids relying on local headers' optional data descriptors.
export async function extractSubtitleZip(bytes, target) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
    if (view.getUint32(p, true) === 0x06054b50) { end = p; break; }
  }
  if (end < 0) throw Error("invalid_zip");
  const count = Math.min(100, view.getUint16(end + 10, true));
  let pos = view.getUint32(end + 16, true);
  const files = [];
  for (let i = 0; i < count; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressed = view.getUint32(pos + 20, true);
    const uncompressed = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const offset = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.slice(pos + 46, pos + 46 + nameLen));
    if (/\.(?:srt|vtt)$/i.test(name) && uncompressed <= MAX_TEXT && compressed <= MAX_DOWNLOAD)
      files.push({ name, method, compressed, offset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  const token = target.type === "tv" ? new RegExp("(?:s|season)[ ._-]*0?" + target.season
    + "[ ._-]*(?:e|episode)[ ._-]*0?" + target.episode + "(?!\\d)", "i") : null;
  files.sort((a, b) => Number(!!token && token.test(b.name)) - Number(!!token && token.test(a.name))
    || a.name.localeCompare(b.name));
  const file = files.find(f => target.type === "movie" || token.test(f.name))
    || (target.type === "tv" && files.length === 1
      && !/(?:s|season)[ ._-]*\d+[ ._-]*(?:e|episode)[ ._-]*\d+/i.test(files[0].name)
      ? files[0] : null);
  if (!file) throw Error("no_episode_file");
  const start = file.offset;
  if (start + 30 > bytes.length || view.getUint32(start, true) !== 0x04034b50) throw Error("invalid_zip");
  const dataStart = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
  const payload = bytes.slice(dataStart, dataStart + file.compressed);
  if (payload.length !== file.compressed) throw Error("invalid_zip");
  if (file.method === 0) return new TextDecoder("utf-8").decode(payload);
  if (file.method !== 8 || typeof DecompressionStream === "undefined") throw Error("zip_method_unavailable");
  const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new TextDecoder("utf-8").decode(await boundedBytes(new Response(stream), MAX_TEXT));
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
  const chosen = selectSubtitle(result, target);
  if (!chosen) return [];
  const ref = "d" + hash(chosen.url);
  return [{ async load(seen) {
    if (seen.has(ref)) return null;
    let text;
    try {
      const download = await fetchUpstream(chosen.url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
      if (!download.ok) throw Error("download_unavailable");
      const bytes = await boundedBytes(download, MAX_DOWNLOAD);
      text = chosen.zip ? await extractSubtitleZip(bytes, target) : new TextDecoder("utf-8").decode(bytes);
    } catch (_error) { throw failure(502, "download_unavailable"); }
    return { ref, release: chosen.release, text };
  } }];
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
    + "&tvdb=" + (target.tvdb || "") + "&source=" + (target.source || "") + "&not=" + [...target.seen].join(",")
    + "&cfg=" + Number(!!env.SUBDL_API_KEY) + Number(!!env.TMDB_TOKEN) + [...off].join("."));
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

    async function bytes(address, max, headers) {
      const response = await fetchUpstream(address, { redirect: "manual", signal: AbortSignal.timeout(6000),
        headers: { "User-Agent": "subtitle-client/1.0", ...headers } });
      if (!response.ok) throw Error(response.status === 404 ? "not_found" : "source_unavailable");
      return boundedBytes(response, max);
    }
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
        else otherError = error.code ? error : failure(502, "source_unavailable");
      };
      let candidates;
      try { candidates = name === "subdl" ? await subdl(ctx) : await SOURCES[name].find(ctx); }
      catch (error) { note(error); continue; }
      if (!candidates) continue;
      searched = true;
      for (const candidate of candidates.slice(0, 8)) {
        let found;
        try { found = await candidate.load(target.seen); }
        catch (error) { note(error); continue; }
        if (!found) continue;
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

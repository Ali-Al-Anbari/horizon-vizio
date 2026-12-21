// Anime source lookup, using only endpoints the providers publish. Media never passes through here.
const KOTO = "https://kototv.to";
const KOTO_MEDIA_ORIGIN = "https://player.kototv.to";
const STRM_API = "https://api.strm.cx/v1/availability";
const ANILIST_API = "https://graphql.anilist.co";
// Cloudflare caps subrequests per call, so a title search stops after this many candidates.
const CANDIDATES = 24, PER_SEARCH = 12;
const MAX_JSON_BYTES = 512 * 1024;
const kotoIds = new Map();
const inFlight = new Map();

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  } });
}
const fail = (status, code) => json(status, { code });

function lruGet(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}
function lruSet(map, key, val, max) {
  if (map.has(key)) map.delete(key);
  while (map.size >= max) map.delete(map.keys().next().value);
  map.set(key, val);
}

function edgeKey(path) {
  return new Request("https://horizon-anime-cache.internal/" + path, { method: "GET" });
}
async function readCacheJson(cache, path) {
  if (!cache) return null;
  try {
    const hit = await cache.match(edgeKey(path));
    return hit ? await hit.json() : null;
  } catch { return null; }
}
async function writeCacheJson(cache, path, value, ttl, ctx) {
  if (!cache || !ttl) return;
  try {
    const res = new Response(JSON.stringify(value), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${ttl}` },
    });
    const task = cache.put(edgeKey(path), res);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(task.catch(() => {}));
    else await task.catch(() => {});
  } catch {}
}
async function coalesce(key, fn) {
  const existing = inFlight.get(key);
  if (existing) return existing;
  const p = Promise.resolve().then(fn);
  inFlight.set(key, p);
  try { return await p; }
  finally { if (inFlight.get(key) === p) inFlight.delete(key); }
}

async function readJsonBounded(response, maxBytes) {
  const cl = Number(response.headers && response.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > maxBytes) throw Error("upstream_too_large");
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw Error("upstream_too_large");
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw Error("upstream_too_large");
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(merged));
}

function isKotoMediaUrl(value) {
  if (typeof value !== "string" || !value) return false;
  try {
    return new URL(value).origin === KOTO_MEDIA_ORIGIN;
  } catch { return false; }
}

export async function animeApi(request, authorized, fetchUpstream = fetch, cache = globalThis.caches?.default, ctx = null) {
  const query = new URL(request.url).searchParams;
  if (request.method !== "GET") return fail(405, "method_not_allowed");
  const provider = query.get("provider"), track = query.get("track");
  const mal = query.get("mal"), episode = query.get("episode");
  const title = (query.get("title") || "").trim();
  if (!["kototv", "strm"].includes(provider) || !["sub", "dub"].includes(track)
      || !/^[1-9]\d{0,8}$/.test(mal || "") || !/^[1-9]\d{0,4}$/.test(episode || "")
      || title.length > 120) return fail(400, "invalid_request");
  if (!authorized) return fail(403, "not_authorized");

  async function get(url, init) {
    const response = await fetchUpstream(url, {
      redirect: "manual",
      headers: { Accept: "application/json", ...(init ? { "Content-Type": "application/json" } : {}) },
      ...init,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error("upstream_" + response.status);
    return readJsonBounded(response, MAX_JSON_BYTES);
  }

  // Titles only nominate candidates; a candidate counts only when its MAL id matches the mapping.
  async function findKotoId() {
    const seen = new Set();
    const triedQueries = new Set();
    async function search(text) {
      const cleaned = typeof text === "string" ? text.trim().slice(0, 120) : "";
      if (!cleaned || seen.size >= CANDIDATES) return null;
      const norm = cleaned.toLowerCase();
      if (triedQueries.has(norm)) return null;
      triedQueries.add(norm);
      const found = await get(KOTO + "/api/search?q=" + encodeURIComponent(cleaned));
      const rows = (found.data || []).slice(0, PER_SEARCH)
        .filter(row => Number.isSafeInteger(row?.id) && row.id > 0 && row.id <= 999999999 && !seen.has(row.id))
        .slice(0, CANDIDATES - seen.size);
      rows.forEach(row => seen.add(row.id));
      for (let at = 0; at < rows.length; at += 4) {
        const batch = await Promise.allSettled(rows.slice(at, at + 4)
          .map(row => get(KOTO + "/api/anime/" + row.id).then(detail => ({ id: row.id, mal: detail.data?.mal_id }))));
        const hit = batch.find(entry => entry.status === "fulfilled" && String(entry.value.mal) === mal);
        if (hit) return hit.value.id;
      }
      return null;
    }
    let id = await search(title);
    if (id) return id;
    // The TMDB title can differ from the provider's; AniList names this exact MAL entry.
    let names = {};
    try {
      names = (await get(ANILIST_API, { method: "POST", body: JSON.stringify({
        query: "query($id:Int){Media(idMal:$id,type:ANIME){title{english romaji}}}",
        variables: { id: Number(mal) } }) })).data?.Media?.title || {};
    } catch (_error) { /* The shorter title below may still match. */ }
    for (const text of [names.english, names.romaji, title.split(/[:(]| -/)[0].trim()]) {
      id = await search(text);
      if (id) return id;
    }
    return null;
  }

  try {
    if (provider === "strm") {
      const strmPath = `strm/${mal}/${episode}`;
      let found = await readCacheJson(cache, strmPath);
      if (!found) {
        found = await coalesce("strm:" + mal + ":" + episode, async () => {
          const fresh = await get(STRM_API + "?mal_id=" + mal + "&episode_number=" + episode);
          await writeCacheJson(cache, strmPath, fresh, 300, ctx);
          return fresh;
        });
      }
      const tracks = Array.isArray(found.tracks) ? found.tracks : [];
      const available = found.available === true && (track === "dub"
        ? tracks.includes("dub") : tracks.some(t => ["sub", "hsub", "ssub"].includes(t)));
      return available ? json(200, { tracks }) : fail(404, "track_unavailable");
    }

    let id = lruGet(kotoIds, mal);
    if (!id) {
      const idPath = `koto-id/${mal}`;
      const cachedId = await readCacheJson(cache, idPath);
      if (cachedId && Number.isSafeInteger(cachedId.id) && cachedId.id > 0) {
        id = cachedId.id;
        lruSet(kotoIds, mal, id, 64);
      }
    }
    if (!id) {
      id = await coalesce("koto-id:" + mal, async () => {
        const foundId = await findKotoId();
        if (foundId) {
          lruSet(kotoIds, mal, foundId, 64);
          await writeCacheJson(cache, `koto-id/${mal}`, { id: foundId }, 86400, ctx);
        }
        return foundId;
      });
      if (!id) return fail(404, "title_not_found");
    }

    const epPath = `koto-episodes/${id}`;
    let list = await readCacheJson(cache, epPath);
    if (!list) {
      list = await coalesce("koto-ep:" + id, async () => {
        const fresh = await get(KOTO + "/api/anime/" + id + "/episodes");
        if (fresh && Array.isArray(fresh.data)) {
          await writeCacheJson(cache, epPath, fresh, 1800, ctx);
        }
        return fresh;
      });
    }
    const found = (list.data || []).find(row => Number(row.number) === Number(episode));
    if (!found || !/^[A-Za-z0-9]{4,32}$/.test(found.embed_id || "")) return fail(404, "episode_unavailable");
    if (!found.streams?.[track]) return fail(404, "track_unavailable");
    // Signed stream URLs are short-lived and always fetched fresh.
    const stream = await get(KOTO + "/embed/" + found.embed_id + "/" + track + "/status");
    if (stream.success !== true || !isKotoMediaUrl(stream.playback_url)) return fail(502, "stream_unavailable");
    const marker = value => Number.isFinite(value?.start) ? { start: value.start } : null;
    return json(200, { url: stream.playback_url, ready: stream.is_ready === true,
      intro: marker(stream.intro),
      subtitles: (stream.subtitles || []).filter(row => isKotoMediaUrl(row.url))
        .map(row => ({ label: String(row.label).slice(0, 40), url: row.url })) });
  } catch (error) {
    return fail(502, /^upstream_\d+$/.test(error.message) ? error.message : "provider_unreachable");
  }
}

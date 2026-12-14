// Anime source lookup, using only endpoints the providers publish. Media never passes through here.
const KOTO = "https://kototv.to";
const KOTO_MEDIA = "https://player.kototv.to/";
const STRM_API = "https://api.strm.cx/v1/availability";
const ANILIST_API = "https://graphql.anilist.co";
// Cloudflare caps subrequests per call, so a title search stops after this many candidates.
const CANDIDATES = 24, PER_SEARCH = 12;
const kotoIds = new Map();

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  } });
}
const fail = (status, code) => json(status, { code });

export async function animeApi(request, authorized, fetchUpstream = fetch) {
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
    const response = await fetchUpstream(url, { headers: { Accept: "application/json",
      ...(init ? { "Content-Type": "application/json" } : {}) }, ...init, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw Error("upstream_" + response.status);
    return response.json();
  }

  // Titles only nominate candidates; a candidate counts only when its MAL id matches the mapping.
  async function findKotoId() {
    const seen = new Set();
    async function search(text) {
      if (!text || seen.size >= CANDIDATES) return null;
      const found = await get(KOTO + "/api/search?q=" + encodeURIComponent(text));
      const rows = (found.data || []).slice(0, PER_SEARCH)
        .filter(row => Number.isInteger(row.id) && !seen.has(row.id)).slice(0, CANDIDATES - seen.size);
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
      id = await search(typeof text === "string" && text !== title ? text.slice(0, 120) : "");
      if (id) return id;
    }
    return null;
  }

  try {
    if (provider === "strm") {
      const found = await get(STRM_API + "?mal_id=" + mal + "&episode_number=" + episode);
      const tracks = Array.isArray(found.tracks) ? found.tracks : [];
      const available = found.available === true && (track === "dub"
        ? tracks.includes("dub") : tracks.some(t => ["sub", "hsub", "ssub"].includes(t)));
      return available ? json(200, { tracks }) : fail(404, "track_unavailable");
    }

    let id = kotoIds.get(mal);
    if (!id) {
      id = await findKotoId();
      if (!id) return fail(404, "title_not_found");
      if (kotoIds.size >= 64) kotoIds.delete(kotoIds.keys().next().value);
      kotoIds.set(mal, id);
    }
    const list = await get(KOTO + "/api/anime/" + id + "/episodes");
    const found = (list.data || []).find(row => Number(row.number) === Number(episode));
    if (!found || !/^[A-Za-z0-9]{4,32}$/.test(found.embed_id || "")) return fail(404, "episode_unavailable");
    if (!found.streams?.[track]) return fail(404, "track_unavailable");
    const stream = await get(KOTO + "/embed/" + found.embed_id + "/" + track + "/status");
    const media = value => typeof value === "string" && value.startsWith(KOTO_MEDIA);
    if (stream.success !== true || !media(stream.playback_url)) return fail(502, "stream_unavailable");
    const marker = value => Number.isFinite(value?.start) ? { start: value.start } : null;
    return json(200, { url: stream.playback_url, ready: stream.is_ready === true,
      intro: marker(stream.intro),
      subtitles: (stream.subtitles || []).filter(row => media(row.url))
        .map(row => ({ label: String(row.label).slice(0, 40), url: row.url })) });
  } catch (error) {
    return fail(502, /^upstream_\d+$/.test(error.message) ? error.message : "provider_unreachable");
  }
}

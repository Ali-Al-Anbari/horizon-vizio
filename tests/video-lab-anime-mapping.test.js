import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../video-lab/anime-mapping.js";
import { animeApi } from "../video-lab-anime-api.js";

const { resolve, bounds, step } = globalThis.HorizonAnimeMapping;
const { mappings } = JSON.parse(readFileSync(new URL("../video-lab/anime-mappings.json", import.meta.url), "utf8"));

const at = (tmdbId, season, episode) => resolve(mappings, { type: "tv", tmdbId, season, episode });

test("TMDB episodes resolve to the right anime entry and local episode", () => {
  const cases = [
    [[37854, 22, 1089], "mal", 21, 1089], // One Piece keeps absolute numbering
    [[30984, 2, 14], "anilist", 159322, 1], // Bleach TYBW part 2
    [[1429, 4, 17], "anilist", 131681, 1], // Attack on Titan split cour
    [[127532, 1, 13], "mal", 58567, 1], // Solo Leveling second season inside TMDB season 1
    [[46195, 0, 2], "anilist", 5081, 13] // Bakemonogatari specials
  ];
  for (const [input, source, id, episode] of cases) {
    const found = at(...input);
    assert.deepEqual([found[source + "Id"], found[source + "Episode"]], [id, episode], input.join(":"));
  }
  assert.ok(at(30983, 1, 1), "open-ended long runner");
});

test("movies resolve to episode 1", () => {
  assert.equal(resolve(mappings, { type: "movie", tmdbId: 149 }).malId, 47);
  assert.equal(resolve(mappings, { type: "movie", tmdbId: 635302 }).anilistId, 112151);
});

test("anything unmapped is null, never a guess", () => {
  assert.equal(at(1396, 1, 1), null); // not anime
  assert.equal(at(209867, 9, 1), null); // no such season
});

test("next and previous cross seasons but never enter specials", () => {
  const seasons = [0, 1, 2, 3, 4];
  const first = { type: "tv", tmdbId: 1429, season: 1, episode: 1 };
  assert.equal(step(mappings, first, seasons, -1), null);
  const { last } = bounds(mappings, 1429, 1);
  const next = step(mappings, { ...first, episode: last }, seasons, 1);
  assert.deepEqual([next.season, next.episode], [2, bounds(mappings, 1429, 2).first]);
  assert.equal(step(mappings, next, seasons, -1).episode, last);
});

test("source lookup checks the session, the input and the provider's answers", async () => {
  const ask = async (query, authorized, replies) => {
    const response = await animeApi(new Request("https://lab.test/api/anime-source?" + query), authorized,
      async url => {
        const reply = Object.entries(replies || {}).find(([part]) => String(url).includes(part));
        return reply ? Response.json(reply[1]) : new Response("", { status: 503 });
      });
    return [response.status, await response.json()];
  };
  const koto = "provider=kototv&track=dub&mal=52991&episode=1&title=Frieren";
  const replies = (playback, malId = 52991) => ({
    "/api/search": { data: [{ id: 7 }] },
    "/episodes": { data: [{ number: 1, embed_id: "abcd1234", streams: { dub: true } }] },
    "/api/anime/7": { data: { mal_id: malId } },
    "/status": { success: true, is_ready: true, playback_url: playback, subtitles: [] }
  });
  assert.equal((await ask(koto, false))[0], 403);
  assert.equal((await ask("provider=other&track=sub&mal=1&episode=1", true))[0], 400);
  assert.equal((await ask(koto, true, replies("x", 999)))[1].code, "title_not_found"); // wrong MAL id
  assert.equal((await ask(koto, true, replies("https://elsewhere.test/a.m3u8")))[0], 502);
  assert.equal((await ask(koto, true, replies("https://player.kototv.to/a.m3u8")))[0], 200);
  const strm = "provider=strm&track=dub&mal=1&episode=1";
  assert.equal((await ask(strm, true, { availability: { available: true, tracks: ["sub"] } }))[0], 404);
  assert.equal((await ask(strm, true, {}))[1].code, "upstream_503");
});

test("a differing TMDB title falls back to AniList's name, and only the mapped MAL id counts", async () => {
  const searched = [];
  const answer = await animeApi(new Request(
    "https://lab.test/api/anime-source?provider=kototv&track=sub&mal=1735&episode=1&title=Naruto%20Shippuden"), true,
  async url => {
    const text = String(url);
    if (text.includes("anilist")) return Response.json({ data: { Media: { title: { english: "Naruto: Shippuden" } } } });
    if (text.includes("/api/search")) {
      const query = new URL(text).searchParams.get("q");
      searched.push(query);
      return Response.json({ data: query.includes(":") ? [{ id: 2 }] : [{ id: 1 }] });
    }
    if (/\/api\/anime\/1$/.test(text)) return Response.json({ data: { mal_id: 20 } });
    if (/\/api\/anime\/2$/.test(text)) return Response.json({ data: { mal_id: 1735 } });
    if (text.includes("/episodes")) return Response.json({ data: [{ number: 1, embed_id: "abcd1234", streams: { sub: true } }] });
    return Response.json({ success: true, playback_url: "https://player.kototv.to/x.m3u8", subtitles: [] });
  });
  assert.equal(answer.status, 200);
  assert.deepEqual(searched, ["Naruto Shippuden", "Naruto: Shippuden"]);
});

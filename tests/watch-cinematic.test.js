import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../universal-search-worker.js";

const env = { TMDB_TOKEN: "test" };
const request = path => new Request("https://watch.example" + path, {
  headers: { "cf-connecting-ip": "cinematic-tests" },
});

test("trailer metadata accepts official trailers and prefers the requested language", async () => {
  const official = { site: "YouTube", type: "Trailer", official: true };
  const fetch = async url => {
    assert.match(url, /\/tv\/2190\/videos\?language=ar/);
    return Response.json({ results: [
      { ...official, key: "abcdeABCDE_", iso_639_1: "en" },
      { ...official, key: "abcdeABCDE-", iso_639_1: "ar", official: false },
      { ...official, key: "abcdefghijk", iso_639_1: "ar", type: "Teaser" },
      { ...official, key: "not/a/video", iso_639_1: "ar" },
      { ...official, key: "ABCDE_12345", iso_639_1: "ar" },
    ] });
  };
  const response = await api(request("/api/trailer/tv/2190?language=ar"), env, { fetch });
  assert.deepEqual(await response.json(), { youtubeId: "ABCDE_12345" });
});

test("skip data checks title, episode and unshifted duration match with adequate confidence", async () => {
  const exact = { start_ms: 15000, end_ms: 40000, match: "exact", offset_ms: 0, adjusted: false, confidence: 0.9 };
  let reply = { imdb_id: "tt0121955", season: 13, episode: 2, segments: { intro: exact, recap: null } };
  const fetch = async (url, options) => {
    const target = new URL(url);
    if (target.hostname === "api.themoviedb.org") {
      assert.equal(target.pathname, "/3/tv/2190/external_ids");
      return Response.json({ imdb_id: "tt0121955" });
    }
    assert.equal(target.origin, "https://api.skipdb.tv");
    assert.equal(target.searchParams.get("adjust"), "none");
    assert.equal(target.searchParams.get("duration"), "1200.25");
    assert.equal(target.searchParams.get("season"), "13");
    assert.equal(target.searchParams.get("episode"), "2");
    assert.equal(options.headers.Authorization, undefined);
    return Response.json(reply);
  };
  const valid = () => api(request("/api/skips/tv/2190/13/2?duration=1200250"), env, { fetch });
  const response = await valid();
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(await response.json(), { segments: [{ kind: "intro", start: 15, end: 40 }] });
  reply.episode = 3;
  assert.deepEqual(await (await valid()).json(), { segments: [] });
  reply.episode = 2;
  for (const change of [{ adjusted: true }, { match: "shifted" }, { match: "agnostic" },
    { offset_ms: 2500 }, { confidence: 0.5 }, { end_ms: 0 }]) {
    reply.segments.intro = { ...exact, ...change };
    assert.deepEqual(await (await valid()).json(), { segments: [] });
  }
  reply.segments = { intro: exact, recap: { ...exact, start_ms: 10000, end_ms: 24000 } };
  assert.deepEqual((await (await valid()).json()).segments.map(segment => segment.kind), ["recap", "intro"]);
  assert.equal((await api(request("/api/skips/tv/2190/13/0?duration=1200250"), env, { fetch })).status, 400);
});

import test from "node:test";
import assert from "node:assert/strict";
import { api } from "../universal-search-worker.js";

const env = { TMDB_TOKEN: "test-secret-never-returned" };
const req = path => new Request("https://search.example" + path);
const fetcher = value => async (_url, options) => {
  assert.equal(options.headers.Authorization, "Bearer " + env.TMDB_TOKEN);
  return new Response(JSON.stringify(value), { status: 200 });
};

test("combined movie/TV search returns bounded safe metadata and filters people", async () => {
  const value = { results: [
    { media_type: "movie", id: 550, title: "Fight Club", release_date: "1999-10-15", overview: "Movie", poster_path: "/poster.jpg" },
    { media_type: "tv", id: 2190, name: "South Park", first_air_date: "1997-08-13", overview: "TV", popularity: 215.4 },
    { media_type: "person", id: 5, name: "Actor" },
    { media_type: "movie", id: 6, title: "Adult", adult: true },
  ] };
  const response = await api(req("/api/search?q=south&type=all"), env, { fetch: fetcher(value) });
  assert.equal(response.status, 200);
  const rows = (await response.json()).results;
  assert.deepEqual(new Set(rows.map(row => row.type)), new Set(["movie", "tv"]));
  assert.equal(rows.find(row => row.id === 550).poster, "/poster.jpg");
  assert.equal(rows.find(row => row.id === 2190).popularity, 215.4);
  assert.equal(JSON.stringify(rows).includes(env.TMDB_TOKEN), false);
});

test("short partial search widens genuine TMDB candidates, deduplicates, and ranks credible prefixes", async () => {
  const calls = [];
  const fetch = async (url) => {
    const parsed = new URL(url), q = parsed.searchParams.get("query"); calls.push(q);
    const rows = q === "sou" ? [
      { media_type: "movie", id: 1, title: "Sou", popularity: 0.7, vote_count: 0 },
      { media_type: "tv", id: 2, name: "Sour Show", popularity: 30, vote_count: 110 },
      { media_type: "movie", id: 3, title: "Sound Movie", popularity: 30, vote_count: 110 },
    ]
      : q === "sout" ? [
        { media_type: "tv", id: 2190, name: "South Park", popularity: 210, vote_count: 4000 },
        { media_type: "movie", id: 307081, title: "Southpaw", popularity: 75, vote_count: 5200 },
        { media_type: "tv", id: 2190, name: "South Park", popularity: 210, vote_count: 4000 },
      ] : [];
    return new Response(JSON.stringify({ results: rows, total_pages: 1 }));
  };
  const response = await api(req("/api/search?q=sou&type=all"), env, { fetch });
  assert.equal(response.status, 200);
  const rows = (await response.json()).results;
  assert.deepEqual(rows.slice(0, 2).map(row => row.title), ["South Park", "Southpaw"]);
  assert.equal(rows.filter(row => row.id === 2190).length, 1);
  assert.ok(calls.includes("sout"));
  assert.ok(calls.length <= 10);
  const cached = await api(req("/api/search?q=sou&type=all"), env, { fetch });
  assert.deepEqual((await cached.json()).results, rows);
  assert.ok(calls.length <= 10);
});

test("short partial search includes a second TMDB page when available", async () => {
  const calls = [];
  const response = await api(req("/api/search?q=sol&type=tv"), env, { fetch: async url => {
    const parsed = new URL(url), query = parsed.searchParams.get("query");
    const page = Number(parsed.searchParams.get("page"));
    calls.push(`${query}:${page}`);
    return new Response(JSON.stringify({ total_pages: query === "sol" ? 40 : 1,
      results: query === "sol" && page === 2
        ? [{ id: 72, name: "Solar Series", popularity: 80, vote_count: 2000 }] : [] }));
  } });
  assert.equal((await response.json()).results[0].title, "Solar Series");
  assert.ok(calls.includes("sol:2"));
  assert.ok(calls.length <= 10);
});

test("four-letter partial search probes longer prefixes in All, Movies, and TV", async () => {
  for (const type of ["all", "movie", "tv"]) {
    const calls = [];
    const response = await api(req(`/api/search?q=sout&type=${type}`), env, { fetch: async url => {
      const parsed = new URL(url), query = parsed.searchParams.get("query");
      const endpoint = parsed.pathname.split("/").at(-1);
      calls.push([query, endpoint]);
      const rows = query === "sout" ? [
        { id: 1, media_type: "movie", title: "Sout", popularity: 0.5 },
        { id: 2, media_type: "movie", title: "Southern Obscurity", popularity: 30, vote_count: 100 },
        { id: 3, media_type: "tv", name: "Sout News", popularity: 30, vote_count: 100 },
      ] : query === "south" ? [
        { id: 2190, media_type: "tv", name: "South Park", popularity: 210, vote_count: 4000 },
        { id: 307081, media_type: "movie", title: "Southpaw", popularity: 75, vote_count: 5200 },
      ] : [];
      return new Response(JSON.stringify({ results: endpoint === "multi" ? rows
        : rows.filter(row => row.media_type === endpoint), total_pages: 1 }));
    } });
    const rows = (await response.json()).results;
    const wanted = type === "tv" ? [2190] : type === "movie" ? [307081] : [2190, 307081];
    assert.deepEqual(rows.slice(0, wanted.length).map(row => row.id), wanted);
    assert.ok(calls.some(([query]) => query === "south"));
    assert.ok(calls.length <= 10);
    assert.ok(calls.every(([, endpoint]) => endpoint === (type === "all" ? "multi" : type)));
  }
});

test("longer query searches bounded pages and propagates expansion rate limits", async () => {
  const pages = [];
  const paged = await api(req("/api/search?q=south&type=movie"), env, { fetch: async url => {
    const parsed = new URL(url), page = Number(parsed.searchParams.get("page"));
    pages.push(parsed.searchParams.get("query") + ":" + page);
    return new Response(JSON.stringify({ total_pages: 50, results: parsed.searchParams.get("query") === "sout"
      ? [{ id: 307081, title: "Southpaw", popularity: 60, vote_count: 4000 }] : [] }));
  } });
  assert.deepEqual(pages, ["south:1", "south:2", "south:3", "sout:1"]);
  assert.equal((await paged.json()).results[0].title, "Southpaw");
  let calls = 0;
  const limited = await api(req("/api/search?q=sou&type=tv"), env, { fetch: async url => {
    calls++;
    return new URL(url).searchParams.get("query") === "sou"
      ? new Response(JSON.stringify({ results: [] }))
      : new Response("", { status: 429, headers: { "Retry-After": "7" } });
  } });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "7");
  assert.ok(calls <= 10);
});

test("type filter uses the correct TMDB operation and rejects arbitrary URLs or bad parameters", async () => {
  let upstream;
  const response = await api(req("/api/search?q=South%20Park&type=tv"), env, {
    fetch: async (url, options) => { upstream = url; return fetcher({ results: [] })(url, options); }
  });
  assert.equal(response.status, 200);
  assert.match(upstream, /\/search\/tv\?query=South%20Park/);
  const short = await api(req("/api/search?q=x&type=all"), env, { fetch: fetcher({ results: [] }) });
  assert.equal(short.status, 200);
  for (const path of ["/api/search?q=", "/api/search?q=movie&type=bad",
    "/api/search?q=movie&url=https%3A%2F%2Fevil.example", "/api/title/tv/0",
    "/api/season/tv/2190/0", "/api/title/movie/12?append_to_response=evil"])
    assert.equal((await api(req(path), env)).status, 400, path);
  assert.equal((await api(new Request("https://search.example/api/search?q=movie", { method: "POST" }), env)).status, 405);
});

test("upstream 429 returns a bounded Retry-After without retrying", async () => {
  let calls = 0;
  const response = await api(req("/api/search?q=test"), env, { fetch: async () => {
    calls += 1; return new Response("", { status: 429, headers: { "Retry-After": "120" } });
  } });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "60");
  assert.equal(calls, 1);
});

test("details, providers, and seasons preserve categories and exclude unaired episodes", async () => {
  const details = await api(req("/api/title/tv/2190"), env, { fetch: fetcher({ id: 2190, name: "South Park",
    genres: [{ id: 16, name: "Animation" }, { id: 35, name: "Comedy" }],
    seasons: [{ season_number: 13, episode_count: 14, name: "Season 13" },
      { season_number: 0, episode_count: 3, name: "Specials" }] }) });
  const detailData = await details.json();
  assert.deepEqual(detailData.seasons, [{ number: 13, count: 14, name: "Season 13" }]);
  assert.deepEqual(detailData.genres, ["Animation", "Comedy"]);
  const providers = await api(req("/api/providers/movie/550"), env, { fetch: fetcher({ results: { US: {
    link: "https://www.themoviedb.org/movie/550/watch?locale=US",
    flatrate: [{ provider_id: 9, provider_name: "Amazon Prime Video", logo_path: "/logo.png" }],
    rent: [{ provider_id: 2, provider_name: "Rental" }], buy: [{ provider_id: 3, provider_name: "Purchase" }]
  } } }) });
  const groups = await providers.json();
  assert.equal(groups.stream[0].id, 9);
  assert.equal(groups.rent[0].name, "Rental");
  assert.equal(groups.buy[0].name, "Purchase");
  assert.equal(groups.link, "https://www.themoviedb.org/movie/550/watch?locale=US");
  const unsafe = await api(req("/api/providers/movie/550"), env, { fetch: fetcher({ results: { US: {
    link: "https://evil.example/movie/550/watch?locale=US" } } }) });
  assert.equal((await unsafe.json()).link, null);
  const season = await api(req("/api/season/tv/2190/13"), env, { fetch: fetcher({ season_number: 13,
    episodes: [{ episode_number: 2, name: "The Coon", air_date: "2009-03-18" },
      { episode_number: 3, name: "Future", air_date: "2999-01-01" },
      { episode_number: 0, name: "Special", air_date: "2009-03-18" }] }) });
  assert.deepEqual((await season.json()).episodes.map(row => row.number), [2]);
});

test("detail metadata is bounded, verified, and omits missing fields", async () => {
  const tv = await api(req("/api/title/tv/2190"), env, { fetch: async (url) => {
    assert.match(url, /append_to_response=external_ids,credits,content_ratings/);
    return new Response(JSON.stringify({ id: 2190, name: "South Park", first_air_date: "1997-08-13",
      created_by: [{ name: "Trey Parker" }], networks: [{ name: "Comedy Central" }],
      credits: { cast: [{ name: "Trey Parker" }, { name: "Matt Stone" }] },
      content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-MA" }] },
      episode_run_time: [22], status: "Returning Series", original_language: "en" }));
  } });
  const show = await tv.json();
  assert.deepEqual(show.cast, ["Trey Parker", "Matt Stone"]);
  assert.deepEqual(show.creators, ["Trey Parker"]);
  assert.deepEqual(show.networks, ["Comedy Central"]);
  assert.equal(show.rating, "TV-MA");
  assert.equal(show.episodeRuntime, 22);
  const movie = await api(req("/api/title/movie/550"), env, { fetch: async (url) => {
    assert.match(url, /append_to_response=credits,release_dates/);
    return new Response(JSON.stringify({ id: 550, title: "Fight Club", runtime: 139,
      credits: { crew: [{ job: "Director", name: "David Fincher" }] } }));
  } });
  const film = await movie.json();
  assert.deepEqual(film.directors, ["David Fincher"]);
  assert.equal(film.runtime, 139);
  assert.deepEqual(film.studios, []);
  assert.equal(film.rating, "");
});

test("Arabic movie details expose TMDB regional dates, alternative titles, and original credit names", async () => {
  const response = await api(new Request("https://search.example/api/arabic/title/movie/1324331", { headers: { "cf-connecting-ip": "192.0.2.50" } }), env, { shoofAflam: false, fetch: async url => {
    if (url.includes("/watch/providers")) return new Response(JSON.stringify({ results: {} }));
    assert.match(url, /append_to_response=credits,release_dates,alternative_titles/);
    return new Response(JSON.stringify({
      id: 1324331, title: "الحريفة 2", original_language: "ar", overview: "ملخص", release_date: "2024-12-04",
      runtime: 110, release_dates: { results: [{ iso_3166_1: "EG", release_dates: [
        { type: 3, release_date: "2024-12-04T00:00:00Z" },
        { type: 4, release_date: "2025-01-01T00:00:00Z" },
        { type: 6, release_date: "2027-01-01T00:00:00Z" },
      ] }] },
      alternative_titles: { titles: [{ iso_3166_1: "EG", title: "الحريفة 2: الريمونتادا" }] },
      credits: { crew: [{ job: "Director", name: "Director", original_name: "المخرج" }] },
    }));
  } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.movieIdentity, { alternativeTitles: ["الحريفة 2: الريمونتادا"],
    releaseYears: ["2024", "2025"], originalCast: [], originalDirectors: ["المخرج"] });
});

test("TV details carry a validated external TVDB identity for player episode lookup", async () => {
  let upstream;
  const response = await api(req("/api/title/tv/105248"), env, { fetch: async (url, options) => {
    upstream = url;
    return fetcher({ id: 105248, name: "Cyberpunk: Edgerunners",
      external_ids: { tvdb_id: 384541 } })(url, options);
  } });
  assert.match(upstream, /append_to_response=external_ids/);
  assert.equal((await response.json()).tvdbId, 384541);
  const invalid = await api(req("/api/title/tv/105248"), env, {
    fetch: fetcher({ id: 105248, name: "Cyberpunk", external_ids: { tvdb_id: "384541" } }) });
  assert.equal((await invalid.json()).tvdbId, null);
});

test("missing secret and upstream failures return safe, explicit errors", async () => {
  assert.equal((await api(req("/api/search?q=movie"), {})).status, 503);
  const unavailable = await api(req("/api/search?q=movie"), env, { fetch: async () => new Response("", { status: 500 }) });
  assert.deepEqual(await unavailable.json(), { error: "metadata_unavailable" });
  const timeout = await api(req("/api/search?q=movie"), env, { fetch: async () => { throw Error("network"); } });
  assert.deepEqual(await timeout.json(), { error: "metadata_timeout_or_network" });
});

test("discover endpoint validates parameters and returns shaped titles", async () => {
  let requestedUrl = "";
  const dReq = path => new Request("https://search.example" + path, { headers: { "cf-connecting-ip": "192.168.1.99" } });
  const mockFetcher = async (url) => {
    requestedUrl = url;
    return new Response(JSON.stringify({
      results: [
        { id: 100, title: "Sci-Fi Movie", release_date: "2024-01-01", poster_path: "/sf.jpg", popularity: 50 }
      ]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const response = await api(dReq("/api/discover?type=movie&sort_by=popularity.desc&with_genres=878&year=2024"), env, { fetch: mockFetcher });
  assert.equal(response.status, 200);
  assert.match(requestedUrl, /\/discover\/movie/);
  assert.match(requestedUrl, /with_genres=878/);
  assert.match(requestedUrl, /primary_release_year=2024/);
  const data = await response.json();
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].title, "Sci-Fi Movie");

  // Invalid type fails closed
  const badType = await api(dReq("/api/discover?type=invalid"), env, { fetch: mockFetcher });
  assert.equal(badType.status, 400);

  // Invalid sort fails closed
  const badSort = await api(dReq("/api/discover?type=movie&sort_by=invalid"), env, { fetch: mockFetcher });
  assert.equal(badSort.status, 400);

  // Movie length and rating translations
  await api(dReq("/api/discover?type=movie&length=short&rating=PG-13&year=2020s&page=2"), env, { fetch: mockFetcher });
  assert.match(requestedUrl, /with_runtime\.lte=89/);
  assert.match(requestedUrl, /certification_country=US&certification=PG-13/);
  assert.match(requestedUrl, /primary_release_date\.gte=2020-01-01/);
  assert.match(requestedUrl, /page=2/);

  await api(dReq("/api/discover?type=movie&length=medium&year=2010s"), env, { fetch: mockFetcher });
  assert.match(requestedUrl, /with_runtime\.gte=90&with_runtime\.lte=120/);
  assert.match(requestedUrl, /primary_release_date\.gte=2010-01-01&primary_release_date\.lte=2019-12-31/);

  await api(dReq("/api/discover?type=movie&length=long&year=older"), env, { fetch: mockFetcher });
  assert.match(requestedUrl, /with_runtime\.gte=121/);
  assert.match(requestedUrl, /primary_release_date\.lte=1999-12-31/);

  // Cross-media rating conflation fails closed
  const conflatedMovie = await api(dReq("/api/discover?type=movie&rating=TV-14"), env, { fetch: mockFetcher });
  assert.equal(conflatedMovie.status, 400, "Movie must reject TV rating");
  const conflatedTv = await api(dReq("/api/discover?type=tv&rating=R"), env, { fetch: mockFetcher });
  assert.equal(conflatedTv.status, 400, "TV must reject Movie MPAA rating");

  // TV discover post-enrichment for content rating and episode runtime
  const tvFetcher = async (url) => {
    if (url.includes("/discover/tv")) {
      return new Response(JSON.stringify({
        results: [
          { id: 1, name: "Show Match", first_air_date: "2023-01-01", poster_path: "/s1.jpg", popularity: 50 },
          { id: 2, name: "Show Rating Mismatch", first_air_date: "2023-01-01", poster_path: "/s2.jpg", popularity: 40 },
          { id: 3, name: "Show Length Mismatch", first_air_date: "2023-01-01", poster_path: "/s3.jpg", popularity: 30 },
          { id: 4, name: "Show Missing Rating", first_air_date: "2023-01-01", poster_path: "/s4.jpg", popularity: 20 },
          { id: 5, name: "Show Missing Runtime", first_air_date: "2023-01-01", poster_path: "/s5.jpg", popularity: 10 }
        ]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/tv/1?")) {
      return new Response(JSON.stringify({
        content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-14" }] },
        episode_run_time: [22]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/tv/2?")) {
      return new Response(JSON.stringify({
        content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-MA" }] },
        episode_run_time: [22]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/tv/3?")) {
      return new Response(JSON.stringify({
        content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-14" }] },
        episode_run_time: [55]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/tv/4?")) {
      return new Response(JSON.stringify({
        content_ratings: { results: [] },
        episode_run_time: [22]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/tv/5?")) {
      return new Response(JSON.stringify({
        content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-14" }] },
        episode_run_time: []
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };

  const tvRes = await api(dReq("/api/discover?type=tv&rating=TV-14&length=short"), env, { fetch: tvFetcher });
  assert.equal(tvRes.status, 200);
  const tvData = await tvRes.json();
  assert.equal(tvData.results.length, 1, "Only exact TV-14 & <=30m episode must match");
  assert.equal(tvData.results[0].id, 1);
  assert.equal(tvData.results[0].rating, "TV-14");
  assert.equal(tvData.results[0].episodeRuntime, 22);

  // Upstream 429 propagates retry-after
  const rateLimitFetcher = async () => new Response("", { status: 429, headers: { "Retry-After": "12" } });
  const rlRes = await api(dReq("/api/discover?type=movie"), env, { fetch: rateLimitFetcher });
  assert.equal(rlRes.status, 429);
  assert.equal(rlRes.headers.get("Retry-After"), "12");

  // Upstream 500 fails with safe metadata_unavailable error
  const failFetcher = async () => new Response("", { status: 500 });
  const failRes = await api(dReq("/api/discover?type=movie"), env, { fetch: failFetcher });
  assert.equal(failRes.status, 502);
  assert.deepEqual(await failRes.json(), { error: "metadata_unavailable" });
});

test("discover-similar: input validation strictly rejects invalid, missing, or malformed parameters", async () => {
  const sReq = path => new Request("https://search.example" + path, { headers: { "cf-connecting-ip": "192.168.1.110" } });

  // Missing query string or missing required fields
  assert.equal((await api(sReq("/api/discover-similar"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=tv"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?id=100088"), env)).status, 400);

  // Unknown extra query parameters
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=100088&extra=bad"), env)).status, 400);

  // Invalid types
  assert.equal((await api(sReq("/api/discover-similar?type=book&id=100088"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=anime&id=100088"), env)).status, 400);

  // Invalid IDs
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=abc"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=0"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=-42"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=1.5"), env)).status, 400);

  // Invalid target parameter
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=100088&target=invalid"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=100088&target=all"), env)).status, 400);

  // Invalid avoid parameter
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=100088&avoid=bad_seed"), env)).status, 400);
  assert.equal((await api(sReq("/api/discover-similar?type=tv&id=100088&avoid=movie:-1"), env)).status, 400);
});

test("discover-similar: movie seed handles movie schema, director/cast credits, and cross-media target options", async () => {
  const sReq = path => new Request("https://search.example" + path, { headers: { "cf-connecting-ip": "192.168.1.111" } });
  const calls = [];

  const movieFetch = async url => {
    calls.push(url);
    if (url.includes("/movie/157336?")) {
      return new Response(JSON.stringify({
        id: 157336, title: "Interstellar", release_date: "2014-11-05",
        overview: "A team of explorers travel through a wormhole in space.",
        genres: [{ id: 878, name: "Science Fiction" }, { id: 18, name: "Drama" }],
        keywords: { keywords: [{ id: 401, name: "black hole" }, { id: 402, name: "space travel" }] },
        credits: {
          crew: [{ name: "Christopher Nolan", job: "Director" }],
          cast: [{ name: "Matthew McConaughey" }]
        },
        release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ certification: "PG-13" }] }] }
      }));
    }
    if (url.includes("/recommendations?")) {
      return new Response(JSON.stringify({
        results: [
          { id: 27205, title: "Inception", release_date: "2010-07-16", overview: "Dream theft", genre_ids: [28, 878, 12], popularity: 140, vote_count: 35000, vote_average: 8.4 },
          { id: 99999, title: "Avoided Film", genre_ids: [18], popularity: 10, vote_count: 50 }
        ]
      }));
    }
    if (url.includes("/similar?")) {
      return new Response(JSON.stringify({
        results: [
          { id: 157337, title: "Contact", release_date: "1997-07-11", overview: "Radio signal from space", genre_ids: [18, 878], popularity: 45, vote_count: 4000, vote_average: 7.4 }
        ]
      }));
    }
    if (url.includes("/discover/movie")) {
      return new Response(JSON.stringify({
        results: [
          { id: 264660, title: "Ex Machina", release_date: "2014-12-16", overview: "AI evaluation", genre_ids: [18, 878], popularity: 75, vote_count: 12000, vote_average: 7.6 }
        ]
      }));
    }
    if (url.includes("/discover/tv")) {
      return new Response(JSON.stringify({
        results: [
          { id: 70523, name: "Dark", first_air_date: "2017-12-01", overview: "Time travel mystery", genre_ids: [18, 10765], popularity: 85, vote_count: 5000, vote_average: 8.5 }
        ]
      }));
    }
    return new Response("{}", { status: 404 });
  };

  // Test target=both on Movie seed
  const res = await api(sReq("/api/discover-similar?type=movie&id=157336&target=both&avoid=movie:99999"), env, { fetch: movieFetch });
  assert.equal(res.status, 200);
  const data = await res.json();

  // Verify movie seed parsing
  assert.equal(data.seed.title, "Interstellar");
  assert.equal(data.seed.rating, "PG-13");
  assert.deepEqual(data.seed.genreIds, [878, 18]);
  assert.deepEqual(data.seed.keywordIds, [401, 402]);
  assert.equal(data.seed.directors[0], "Christopher Nolan");
  assert.equal(data.seed.cast[0], "Matthew McConaughey");

  // Verify candidates extraction and avoid filtering
  const candIds = data.candidates.map(c => c.id);
  assert.ok(candIds.includes(27205), "Inception should be included");
  assert.ok(candIds.includes(157337), "Contact should be included");
  assert.ok(candIds.includes(70523), "Dark (TV series) should be included via cross-media discovery");
  assert.ok(!candIds.includes(99999), "Avoided movie 99999 must be excluded");
  assert.ok(!candIds.includes(157336), "Seed itself must not be in candidate pool");

  // Verify cross-media endpoint was invoked for TV with mapped sci-fi genre (10765)
  assert.ok(calls.some(c => c.includes("/discover/tv") && c.includes("with_genres=10765")),
    "Cross-media query must translate movie genre 878 to TV genre 10765");
});

test("discover-similar: cross-media retrieval favors distinctive genre and avoids generic first keyword", async () => {
  const calls = [];
  const fetch = async url => {
    const parsed = new URL(url); calls.push(parsed.pathname + parsed.search);
    if (parsed.pathname === "/3/tv/95396") return new Response(JSON.stringify({
      id: 95396, name: "Severance", genres: [{ id: 18, name: "Drama" },
        { id: 9648, name: "Mystery" }, { id: 10765, name: "Sci-Fi & Fantasy" }],
      keywords: { results: [{ id: 1438, name: "office" }, { id: 10937, name: "memory" }] }
    }));
    if (parsed.pathname === "/3/tv/2190") return new Response(JSON.stringify({
      id: 2190, name: "South Park", genres: [{ id: 35, name: "Comedy" }, { id: 16, name: "Animation" }],
      keywords: { results: [{ id: 1981, name: "colorado" },
        { id: 8102, name: "elementary school" }, { id: 8201, name: "satire" }] }
    }));
    return new Response(JSON.stringify({ results: [] }));
  };
  const response = await api(req("/api/discover-similar?type=tv&id=95396&target=movie"), env, { fetch });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).candidates.length, 0);
  const cross = calls.filter(path => path.startsWith("/3/discover/movie?"));
  assert.equal(cross.length, 2, "request budget remains unchanged");
  assert.ok(cross.every(path => path.includes("with_genres=878")));
  assert.ok(cross.some(path => path.includes("with_keywords=10937")));
  assert.ok(cross.every(path => !path.includes("with_keywords=1438")));
  const southPark = await api(req("/api/discover-similar?type=tv&id=2190&target=movie"), env, { fetch });
  assert.equal(southPark.status, 200);
  const comedy = calls.filter(path => path.startsWith("/3/discover/movie?") && path.includes("with_genres=35"));
  assert.equal(comedy.length, 2, "South Park targets story genre (Comedy 35), not Animation (16)");
  assert.ok(comedy.some(path => path.includes("with_keywords=8201")));
  assert.ok(calls.every(path => !path.includes("with_genres=16")), "Animation (16) does not dominate cross-media retrieval");
});

test("discover-similar: edge caching serves identical queries and distinguishes target/avoid parameter variations", async () => {
  const sReq = path => new Request("https://search.example" + path, { headers: { "cf-connecting-ip": "192.168.1.112" } });
  let fetchCount = 0;

  const countingFetch = async url => {
    fetchCount++;
    if (url.includes("/tv/70523?")) {
      return new Response(JSON.stringify({
        id: 70523, name: "Dark", first_air_date: "2017-12-01", overview: "Time mystery",
        genres: [{ id: 18, name: "Drama" }, { id: 10765, name: "Sci-Fi & Fantasy" }],
        keywords: { results: [{ id: 101, name: "time travel" }] },
        content_ratings: { results: [{ iso_3166_1: "US", rating: "TV-MA" }] }
      }));
    }
    return new Response(JSON.stringify({ results: [{ id: 100088, name: "Severance", genre_ids: [18, 10765], popularity: 50, vote_count: 500, vote_average: 8.0 }] }));
  };

  // First request: hits fetcher
  const res1 = await api(sReq("/api/discover-similar?type=tv&id=70523&target=same"), env, { fetch: countingFetch });
  assert.equal(res1.status, 200);
  const initialFetchCount = fetchCount;
  assert.ok(initialFetchCount > 0, "Initial request must call upstream fetcher");

  // Second identical request: served from cache without any additional fetcher calls
  const res2 = await api(sReq("/api/discover-similar?type=tv&id=70523&target=same"), env, { fetch: countingFetch });
  assert.equal(res2.status, 200);
  assert.equal(fetchCount, initialFetchCount, "Cached request must not invoke fetcher");
  assert.deepEqual(await res2.json(), await res1.json());

  // Third request with different target: cache miss, invokes fetcher
  const res3 = await api(sReq("/api/discover-similar?type=tv&id=70523&target=both"), env, { fetch: countingFetch });
  assert.equal(res3.status, 200);
  assert.ok(fetchCount > initialFetchCount, "Target change must constitute a cache miss and invoke fetcher");
});

test("discover-similar: handles upstream 404, 500, 429, timeout, and partial candidate query resilience", async () => {
  const sReq = path => new Request("https://search.example" + path, { headers: { "cf-connecting-ip": "192.168.1.113" } });

  // 1. Upstream 404 on seed details returns safe 404 not_found
  const notFoundFetch = async () => new Response("{}", { status: 404 });
  const res404 = await api(sReq("/api/discover-similar?type=movie&id=9999999"), env, { fetch: notFoundFetch });
  assert.equal(res404.status, 404);
  assert.deepEqual(await res404.json(), { error: "not_found" });

  // 2. Upstream 500 on seed details returns safe 502 metadata_unavailable
  const errorFetch = async () => new Response("{}", { status: 500 });
  const res502 = await api(sReq("/api/discover-similar?type=movie&id=8888888"), env, { fetch: errorFetch });
  assert.equal(res502.status, 502);
  assert.deepEqual(await res502.json(), { error: "metadata_unavailable" });

  // 3. Upstream 429 returns 429 rate_limited with forwarded Retry-After header
  const rateLimitFetch = async () => new Response("{}", { status: 429, headers: { "Retry-After": "25" } });
  const res429 = await api(sReq("/api/discover-similar?type=movie&id=7777777"), env, { fetch: rateLimitFetch });
  assert.equal(res429.status, 429);
  assert.equal(res429.headers.get("Retry-After"), "25");
  assert.deepEqual(await res429.json(), { error: "rate_limited" });

  // 4. Upstream timeout / network abort returns 504 metadata_timeout_or_network
  const timeoutFetch = async () => {
    const err = new Error("aborted");
    err.name = "AbortError";
    throw err;
  };
  const res504 = await api(sReq("/api/discover-similar?type=movie&id=6666666"), env, { fetch: timeoutFetch });
  assert.equal(res504.status, 504);
  assert.deepEqual(await res504.json(), { error: "metadata_timeout_or_network" });

  // 5. Partial failure resilience: seed succeeds, recommendations fails (500), but similar succeeds -> 200 with candidates
  const partialFetch = async url => {
    if (url.includes("/movie/550?")) {
      return new Response(JSON.stringify({
        id: 550, title: "Fight Club", release_date: "1999-10-15", overview: "Disillusioned worker",
        genres: [{ id: 18, name: "Drama" }], keywords: { keywords: [{ id: 1, name: "insomnia" }] },
        release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ certification: "R" }] }] }
      }));
    }
    if (url.includes("/recommendations?")) {
      return new Response("{}", { status: 500 }); // Partial failure
    }
    if (url.includes("/similar?")) {
      return new Response(JSON.stringify({
        results: [{ id: 680, title: "Pulp Fiction", release_date: "1994-09-10", genre_ids: [18, 80], popularity: 90, vote_count: 24000, vote_average: 8.5 }]
      }));
    }
    return new Response("{}", { status: 404 });
  };
  const resPartial = await api(sReq("/api/discover-similar?type=movie&id=550&target=same"), env, { fetch: partialFetch });
  assert.equal(resPartial.status, 200);
  const partialData = await resPartial.json();
  assert.equal(partialData.seed.title, "Fight Club");
  assert.ok(partialData.candidates.some(c => c.id === 680), "Candidates from successful endpoint should be returned despite partial failure");
});

test("an anime season is listed whole while other seasons keep the 80-episode cap", async () => {
  const episodes = Array.from({ length: 131 }, (_, index) => ({ episode_number: index + 1, name: "E" + (index + 1),
    air_date: "2016-01-01" }));
  const count = async id => {
    const response = await api(new Request(`https://search.example/api/season/tv/${id}/1`,
      { headers: { "cf-connecting-ip": "192.0.2.77" } }), env,
      { fetch: fetcher({ season_number: 1, episodes }) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.episodes.length;
  };
  assert.equal(await count(62715), 131); // Dragon Ball Super
  assert.equal(await count(1399), 80);
});

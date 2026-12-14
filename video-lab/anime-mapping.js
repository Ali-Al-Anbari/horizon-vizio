(function (root) {
  "use strict";
  // AniBridge v3: { "tmdb_show:1429:s4": { "mal:48583": { "17-28": "1-12" } } }
  var RANGE = /^(\d+)(-(\d*))?$/;
  function pick(entries, prefix, episode) {
    for (var target in entries) {
      if (target.indexOf(prefix) !== 0) continue;
      for (var source in entries[target]) {
        var from = RANGE.exec(source), to = RANGE.exec(entries[target][source]);
        if (!from || !to) continue; // ratio ("|") and list mappings are treated as unmapped
        var start = Number(from[1]);
        var end = from[2] ? from[3] ? Number(from[3]) : Infinity : start;
        if (episode >= start && episode <= end)
          return { id: Number(target.slice(prefix.length)), episode: Number(to[1]) + episode - start };
      }
    }
    return null;
  }
  // target: { type: "movie"|"tv", tmdbId, season, episode } → provider ids, or null when not mapped.
  function resolve(mappings, target) {
    if (!mappings || !target) return null;
    var movie = target.type === "movie";
    var entries = mappings[movie ? "tmdb_movie:" + target.tmdbId
      : "tmdb_show:" + target.tmdbId + ":s" + target.season];
    var episode = movie ? 1 : target.episode;
    if (!entries || !(episode >= 1)) return null;
    var mal = pick(entries, "mal:", episode), anilist = pick(entries, "anilist:", episode);
    if (!mal && !anilist) return null;
    return { malId: mal && mal.id, malEpisode: mal && mal.episode,
      anilistId: anilist && anilist.id, anilistEpisode: anilist && anilist.episode };
  }
  // First and last mapped TMDB episode of one season (absolute-numbered seasons do not start at 1).
  function bounds(mappings, tmdbId, season) {
    var entries = mappings && mappings["tmdb_show:" + tmdbId + ":s" + season];
    var first = Infinity, last = 0;
    for (var target in entries || {}) {
      for (var source in entries[target]) {
        var from = RANGE.exec(source);
        if (!from) continue;
        first = Math.min(first, Number(from[1]));
        last = Math.max(last, from[2] ? from[3] ? Number(from[3]) : Infinity : Number(from[1]));
      }
    }
    return last ? { first: first, last: last } : null;
  }
  // The neighbouring mapped episode; crosses season boundaries but never into specials (season 0).
  function step(mappings, target, seasons, delta) {
    if (!target || target.type !== "tv") return null;
    var next = { type: "tv", tmdbId: target.tmdbId, season: target.season, episode: target.episode + delta };
    if (resolve(mappings, next)) return next;
    var regular = seasons.filter(function (n) { return delta > 0 ? n > target.season : n > 0 && n < target.season; });
    if (!regular.length || target.season === 0) return null;
    var season = delta > 0 ? regular[0] : regular[regular.length - 1];
    var range = bounds(mappings, target.tmdbId, season);
    var episode = range && (delta > 0 ? range.first : range.last);
    return episode && isFinite(episode) ? { type: "tv", tmdbId: target.tmdbId, season: season, episode: episode } : null;
  }
  root.HorizonAnimeMapping = { resolve: resolve, bounds: bounds, step: step };
})(typeof window !== "undefined" ? window : globalThis);

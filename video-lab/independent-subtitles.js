(function (root) {
  "use strict";
  var MAX_CUES = 12000;
  var MAX_TEXT = 750000;
  var memory = new Map();
  var cueEndBounds = new WeakMap();
  function remember(key, value) {
    memory.delete(key);
    if (memory.size >= 8) memory.delete(memory.keys().next().value);
    memory.set(key, value);
  }

  function timestamp(value) {
    var match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/.exec(value.trim());
    if (!match) return null;
    var hours = Number(match[1] || 0), minutes = Number(match[2]), seconds = Number(match[3]);
    var millis = match[4] ? Number(match[4].padEnd(3, "0")) : 0;
    if (minutes > 59 || seconds > 59) return null;
    return hours * 3600 + minutes * 60 + seconds + millis / 1000;
  }

  var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
  function entity(match, name) {
    if (name.charAt(0) !== "#") return ENTITIES.hasOwnProperty(name) ? ENTITIES[name] : match;
    var code = name.charAt(1).toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  }
  function cleanText(value) {
    // Subtitle markup is data. Strip tags, retain line breaks, then render via textContent.
    // Entities are decoded after the tags, so an escaped "<" stays visible text.
    return value.replace(/\{\\[^}]*\}/g, "").replace(/<\/?[a-z][^<>]*>|<\d[\d:.]*>/gi, "")
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, entity).replace(/\r/g, "").trim().slice(0, 500);
  }

  function parse(text) {
    if (typeof text !== "string" || text.length > MAX_TEXT) return [];
    var blocks = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n\s*\n/);
    var cues = [];
    blocks.forEach(function (block) {
      if (cues.length >= MAX_CUES) return;
      var lines = block.split("\n");
      if (/^WEBVTT/.test(lines[0])) lines.shift();
      var index = lines.findIndex(function (line) { return line.indexOf("-->") !== -1; });
      if (index < 0) return;
      var parts = lines[index].split("-->");
      var start = timestamp(parts[0]);
      var end = timestamp((parts[1] || "").trim().split(/\s+/)[0]);
      var value = cleanText(lines.slice(index + 1).join("\n"));
      if (start === null || end === null || end <= start || !value) return;
      cues.push(Object.freeze({ start: start, end: end, text: value }));
    });
    cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var maxEnd = 0;
    cueEndBounds.set(cues, cues.map(function (cue) { return maxEnd = Math.max(maxEnd, cue.end); }));
    return cues;
  }

  // Find the latest-starting active cue. Earlier cues can still overlap it.
  function cueAt(cues, time) {
    if (!Array.isArray(cues) || !Number.isFinite(time) || time < 0) return null;
    var low = 0, high = cues.length;
    while (low < high) {
      var mid = (low + high) >> 1;
      if (cues[mid].start <= time) low = mid + 1; else high = mid;
    }
    var endBounds = cueEndBounds.get(cues);
    var active = [], texts = [];
    for (var i = low - 1; i >= 0 && (!endBounds || endBounds[i] > time); i--) {
      if (time < cues[i].end && texts.indexOf(cues[i].text) < 0) { active.push(cues[i]); texts.push(cues[i].text); }
    }
    if (active.length < 2) return active[0] || null;
    // Overlapping speakers stack. Past three, spoken lines win over bracketed on-screen text.
    var shown = active.filter(function (cue) { return cue.text.charAt(0) !== "["; })
      .concat(active.filter(function (cue) { return cue.text.charAt(0) === "["; })).slice(0, 3);
    shown.sort(function (a, b) { return active.indexOf(b) - active.indexOf(a); });
    return { start: active[0].start, end: Math.min.apply(Math, shown.map(function (cue) { return cue.end; })),
      text: shown.map(function (cue) { return cue.text; }).join("\n") };
  }

  function titleIdentityKey(target) {
    return target.type + ":" + target.id + (target.type === "tv"
      ? ":" + target.season + ":" + target.episode : "");
  }
  function cacheKey(target) {
    return titleIdentityKey(target) + (target.variant ? ":" + target.variant : "");
  }

  function create(options) {
    var fetcher = options.fetch || root.fetch.bind(root);
    var pairFetcher = options.pairFetch;
    var caption = options.caption;
    if (caption && typeof caption.setAttribute === "function") caption.setAttribute("dir", "auto");
    var status = options.status;
    var target = null, generation = 0, enabled = false, offsetSteps = 0;
    var cues = [], lastText = "", lastTime = null, loading = false, available = false;
    var error = null, release = "", source = "", ref = "", excluded = [];
    var choice = "auto", missed = "", wrapped = false, sources = [], listed = "";
    var loadAbort = null, sourcesAbort = null;
    function abortCtrl(ctrl) {
      if (ctrl) try { ctrl.abort(); } catch (_e) {}
      return null;
    }
    function nextCtrl(ctrl) {
      abortCtrl(ctrl);
      return typeof AbortController === "function" ? new AbortController() : null;
    }

    function render(text) {
      if (text === lastText) return;
      lastText = text;
      caption.textContent = text;
      caption.hidden = !text;
    }
    function renderCurrentCue() {
      var match = lastTime !== null && enabled && available ? cueAt(cues, lastTime - offsetSteps / 2) : null;
      render(match ? match.text : "");
    }
    function clear() { lastTime = null; renderCurrentCue(); }
    function state() { return { enabled: enabled, offset: offsetSteps / 2, loading: loading,
      available: available, error: error, release: release, source: source, choice: choice,
      missed: missed, wrapped: wrapped, sources: sources, count: cues.length }; }
    function announce() { if (status) status(state()); }
    // Drops the loaded track so the next load() fetches for the current target and source.
    function unload() {
      generation += 1;
      loadAbort = abortCtrl(loadAbort);
      excluded = []; missed = ""; wrapped = false;
      cues = []; loading = false; available = false; error = null; release = source = ref = "";
    }
    function setTarget(next, preserve) {
      var sameEpisode = !!(target && next && titleIdentityKey(target) === titleIdentityKey(next));
      var sameVariant = !!(target && next && cacheKey(target) === cacheKey(next));
      if (!sameVariant) offsetSteps = 0;
      if (!sameEpisode) {
        sourcesAbort = abortCtrl(sourcesAbort);
        sources = []; listed = "";
      }
      target = next;
      unload();
      if (!preserve) enabled = false;
      clear(); announce();
    }
    function setEnabled(value) {
      enabled = !!value && available;
      renderCurrentCue();
      announce();
      return enabled;
    }
    function adjust(direction) {
      if (!Number.isFinite(direction)) return offsetSteps / 2;
      var next = direction === 0 ? 0 : offsetSteps + (direction > 0 ? 1 : -1);
      if (!Number.isSafeInteger(next) || next === offsetSteps) return offsetSteps / 2;
      offsetSteps = next;
      renderCurrentCue();
      announce(); return offsetSteps / 2;
    }
    function setOffset(seconds) {
      if (!Number.isFinite(seconds)) return offsetSteps / 2;
      var steps = Math.round(seconds * 2);
      if (!Number.isSafeInteger(steps)) return offsetSteps / 2;
      offsetSteps = steps || 0;
      renderCurrentCue();
      announce(); return offsetSteps / 2;
    }
    function resetOffset() {
      return adjust(0);
    }
    function restore(value) {
      if (!value) return;
      var steps = Number.isFinite(value.offset) && Math.round(value.offset * 2);
      offsetSteps = Number.isSafeInteger(steps) ? steps || 0 : 0;
      enabled = value.enabled === true;
      if (value.choice && value.choice !== choice) { choice = value.choice; unload(); }
      renderCurrentCue();
      announce();
    }
    function update(time, reliable) {
      lastTime = reliable && Number.isFinite(time) && time >= 0 ? time : null;
      renderCurrentCue();
    }
    function load() {
      if (!target || loading || available) return Promise.resolve(state());
      var key = cacheKey(target) + "|" + choice + "|" + excluded.join(","), cached = memory.get(key), myGeneration = generation;
      if (cached && cached.expires > Date.now()) {
        cues = cached.cues; release = cached.release; source = cached.source; ref = cached.ref;
        available = cues.length > 0;
        error = available ? null : cached.error || "subtitle_unavailable";
        renderCurrentCue(); announce(); return Promise.resolve(state());
      }
      loading = true; error = null; announce();
      loadAbort = nextCtrl(loadAbort);
      var params = query();
      if (choice !== "auto") params.set("source", choice);
      if (excluded.length) params.set("not", excluded.join(","));
      return fetcher("api/subtitles?" + params, { credentials: "same-origin", signal: loadAbort ? loadAbort.signal : undefined }).then(function (response) {
        if (response.ok) return response.json();
        if (response.status !== 403 && root.location && /^(localhost|127\.0\.0\.1)$/.test(root.location.hostname)
            && target.type === "tv" && target.id === 2190 && target.season === 15 && target.episode === 7)
          return fetcher("/tests/fixtures/south-park-s15e7-demo.srt").then(function (fixture) {
            if (!fixture.ok) throw Error("subtitle_unavailable");
            return fixture.text().then(function (text) { return { text: text, release: "Local demonstration fixture" }; });
          });
        return response.json().then(function (body) {
          throw Error(typeof body.code === "string" ? body.code : "worker_unavailable");
        }, function () { throw Error("worker_unavailable"); });
      }).then(function (data) {
        if (myGeneration !== generation) return state();
        cues = parse(data.text); release = String(data.release || "").slice(0, 120);
        source = String(data.source || "").slice(0, 30); ref = String(data.ref || "").slice(0, 90);
        available = cues.length > 0; error = available ? null : "unsupported_subtitle";
        if (available) remember(key, { cues: cues, release: release, source: source, ref: ref,
          expires: Date.now() + 3600000 });
        loading = false;
        renderCurrentCue(); announce(); return state();
      }).catch(function (failure) {
        if (myGeneration !== generation) return state();
        if (failure && failure.name === "AbortError") { loading = false; announce(); return state(); }
        loading = false; available = false; cues = []; error = failure.message || "subtitle_unavailable";
        // No further alternative, or it could not be fetched: go back to the first one. An expired
        // session is neither, and is reported so the viewer can connect again.
        if (excluded.length && error !== "not_authorized") { excluded = []; wrapped = true; return load(); }
        // A chosen source that cannot deliver never costs the viewer their captions.
        if (choice !== "auto" && error !== "not_authorized") { missed = choice; choice = "auto"; return load(); }
        if (error === "subtitle_unavailable" || error === "subdl_unconfigured")
          remember(key, { cues: [], release: "", error: error, expires: Date.now() + 300000 });
        enabled = false; clear(); announce(); return state();
      });
    }
    function query() {
      var params = new URLSearchParams({ type: target.type, tmdb_id: String(target.id) });
      if (target.type === "tv") { params.set("season", String(target.season)); params.set("episode", String(target.episode)); }
      if (target.tvdb) params.set("tvdb", String(target.tvdb));
      return params;
    }
    // Which sources apply to this title; asked once, when the selector is first shown.
    function loadSources() {
      if (!target || listed === titleIdentityKey(target)) return Promise.resolve();
      var key = listed = titleIdentityKey(target);
      sourcesAbort = nextCtrl(sourcesAbort);
      var params = query();
      params.set("list", "1");
      return fetcher("api/subtitles?" + params, { credentials: "same-origin", signal: sourcesAbort ? sourcesAbort.signal : undefined }).then(function (response) {
        if (!response.ok) throw Error("unavailable");
        return response.json();
      }).then(function (data) {
        if (listed !== key || !Array.isArray(data.sources)) return;
        sources = data.sources.slice(0, 8);
        announce();
      }).catch(function () { if (listed === key) listed = ""; });
    }
    // Picking a source turns captions on with it. Picking the one already showing asks it for another
    // version; a different file needs its own timing.
    function choose(id) {
      if (id === choice && available) {
        if (!enabled) { setEnabled(true); return Promise.resolve(state()); }
        if (!ref) return Promise.resolve(state());
        var shown = excluded.concat(ref.split(",")).slice(-40);
        unload(); excluded = shown;
      } else { choice = id; unload(); }
      enabled = true; offsetSteps = 0;
      clear(); announce();
      return load();
    }
    function refreshPairing() {
      if (typeof pairFetcher !== "function") return Promise.resolve();
      return pairFetcher("api/pair/session", { credentials: "same-origin", cache: "no-store" })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (session) {
          if (!session || session.state !== "paired" || session.rotationDue !== true) return;
          return pairFetcher("api/pair/rotate", { method: "POST", credentials: "same-origin",
            cache: "no-store", headers: { "X-Horizon-Action": "pair" } });
        }).catch(function () { /* Renewal is best effort and never blocks playback. */ });
    }
    return { choose: choose, loadSources: loadSources, setTarget: setTarget, setEnabled: setEnabled, adjust: adjust, setOffset: setOffset, resetOffset: resetOffset, restore: restore,
      update: update, load: load, refreshPairing: refreshPairing, clear: clear, state: state };
  }

  root.HorizonIndependentSubtitles = { parse: parse, cueAt: cueAt, create: create };
})(typeof window !== "undefined" ? window : globalThis);

// Anime playback for the Horizon player: identification, the three anime providers, failover between
// them, AniSkip timestamps and scene alignment across audio tracks. The player owns all controls and
// progress; this only reports what the active provider is doing.
(function (root) {
  "use strict";

  var PROVIDERS = ["kototv", "strm", "megaplay"];
  var LABELS = { kototv: "KoToTV", strm: "strm.cx", megaplay: "MegaPlay" };
  var STRM = "https://strm.cx";
  var MEGAPLAY = "https://megaplay.buzz";
  var SANDBOX = "allow-scripts allow-same-origin allow-presentation"; // no popups, no top navigation
  var HLS_SRC = "vendor/hls.light.1.5.20.min.js";
  var SHARDS = 32; // maintenance/build-anime-mappings.mjs
  var shardCacheByClock = typeof WeakMap === "function" ? new WeakMap() : null;
  function loadShard(clock, tmdbId) {
    var shardId = tmdbId % SHARDS;
    var bucket = shardCacheByClock && clock ? shardCacheByClock.get(clock) : null;
    if (shardCacheByClock && clock && !bucket) {
      bucket = new Map();
      shardCacheByClock.set(clock, bucket);
    }
    if (bucket && bucket.has(shardId)) {
      var hit = bucket.get(shardId);
      bucket.delete(shardId);
      bucket.set(shardId, hit);
      return hit;
    }
    var promise = clock.fetch("anime-map/" + shardId + ".json").then(function (response) {
      if (!response.ok) throw Error("mapping_unavailable");
      return response.json();
    }).catch(function (err) {
      if (bucket && bucket.get(shardId) === promise) bucket.delete(shardId);
      throw err;
    });
    if (bucket) {
      while (bucket.size >= 8) bucket.delete(bucket.keys().next().value);
      bucket.set(shardId, promise);
    }
    return promise;
  }
  function withTimeoutSignal(clock, outerSignal, ms) {
    var Ctor = (clock && clock.AbortController) || root.AbortController;
    if (typeof Ctor !== "function") return { signal: outerSignal, cleanup: function () {} };
    var ctrl = new Ctor();
    var onOuter = null;
    if (outerSignal) {
      if (outerSignal.aborted) ctrl.abort();
      else {
        onOuter = function () { ctrl.abort(); };
        outerSignal.addEventListener("abort", onOuter);
      }
    }
    var timer = clock && typeof clock.setTimeout === "function"
      ? clock.setTimeout(function () { ctrl.abort(); }, ms) : null;
    return {
      signal: ctrl.signal,
      cleanup: function () {
        if (timer !== null && clock && typeof clock.clearTimeout === "function") clock.clearTimeout(timer);
        if (outerSignal && onOuter) outerSignal.removeEventListener("abort", onOuter);
      }
    };
  }
  // strm.cx intermittently never attaches its video; reloading it usually clears that.
  var START = { kototv: { ms: 25000, tries: 1 }, strm: { ms: 12000, tries: 3 }, megaplay: { ms: 25000, tries: 1 } };
  // On a phone the frame may instead be waiting for the viewer's tap, which a reload would take away.
  var TAP_MS = 30000;
  var STALL_MS = 30000;
  var SEEK_MS = 10000;
  var SEEK_TOLERANCE = 2;

  function isProvider(value) { return PROVIDERS.indexOf(value) >= 0; }
  function isAnime(isMovie, tmdbId, season) {
    var index = root.HorizonAnimeIndex;
    if (!index) return false;
    if (isMovie) return index.movie.indexOf(tmdbId) >= 0;
    var seasons = Object.prototype.hasOwnProperty.call(index.tv, tmdbId) && index.tv[tmdbId];
    return !!seasons && seasons.indexOf(season) >= 0;
  }

  // AniSkip timings are tied to a file length, so entries made for a different cut are dropped.
  function skipTimes(clock, ids, duration, signal) {
    if (!ids.malId || !(duration > 0)) return Promise.resolve([]);
    var url = "https://api.aniskip.com/v2/skip-times/" + ids.malId + "/" + ids.malEpisode
      + "?types%5B%5D=op&types%5B%5D=ed&types%5B%5D=recap&episodeLength=" + duration.toFixed(2);
    var kinds = { op: "intro", ed: "outro", recap: "recap" };
    var guard = withTimeoutSignal(clock, signal, 8000);
    return clock.fetch(url, { credentials: "omit", signal: guard.signal }).then(function (response) {
      return response.ok ? response.json() : null;
    }).then(function (body) {
      guard.cleanup();
      return (body && Array.isArray(body.results) ? body.results : []).reduce(function (list, row) {
        var at = row && row.interval, kind = row && kinds[row.skipType];
        if (kind && at && at.startTime >= 0 && at.endTime - at.startTime >= 5 && at.endTime - at.startTime <= 300
            && at.endTime <= duration + 2 && Math.abs(row.episodeLength - duration) <= 3)
          list.push({ kind: kind, start: at.startTime, end: at.endTime, source: "AniSkip" });
        return list;
      }, []);
    }).catch(function () { guard.cleanup(); return []; });
  }

  var hlsLoading = null;
  function loadHls(doc) {
    if (root.Hls || !doc.head) return Promise.resolve();
    if (!hlsLoading) hlsLoading = new Promise(function (resolve) {
      var script = doc.createElement("script");
      script.src = HLS_SRC;
      script.onload = resolve;
      script.onerror = function () { hlsLoading = null; resolve(); }; // native HLS may still work
      doc.head.appendChild(script);
    });
    return hlsLoading;
  }

  function embed(doc, src, referrerPolicy, sandbox) {
    var frame = doc.createElement("iframe");
    frame.title = "Anime video player";
    frame.tabIndex = -1;
    frame.setAttribute("referrerpolicy", referrerPolicy);
    frame.setAttribute("allow", "autoplay; encrypted-media; fullscreen");
    if (sandbox) frame.setAttribute("sandbox", sandbox);
    frame.src = src;
    return frame;
  }

  // Each adapter returns { play, pause, seek, destroy } and reports through `on`.
  var adapters = {
    kototv: function (env, source, startAt, on) {
      var video = env.doc.createElement("video"), hls = null;
      var netRetries = 0, mediaRecoveries = 0, retryTimer = null, recoveredAt = 0;
      video.playsInline = true;
      video.crossOrigin = "anonymous";
      env.surface.appendChild(video);
      function play() {
        var started = video.play();
        if (started) started.catch(function (error) { if (error.name === "NotAllowedError") on.blocked(); });
      }
      video.addEventListener("timeupdate", function () { on.time(video.currentTime, video.duration); });
      video.addEventListener("playing", function () { on.playing(true); });
      video.addEventListener("pause", function () { if (!video.ended) on.playing(false); });
      video.addEventListener("ended", function () { on.ended(); });
      video.addEventListener("error", function () { on.error(); });
      if (root.Hls && root.Hls.isSupported()) {
        // hls.js keeps every played second (backBufferLength defaults to Infinity) until the browser
        // evicts it, which on a TV's small MSE quota ends in QuotaExceeded stalls. Keep one minute behind
        // the playhead, enough for the longest Rewind step, and bound what is held ahead.
        hls = new root.Hls({ startPosition: startAt > 0 ? startAt : -1, maxBufferLength: 30,
          maxMaxBufferLength: 60, backBufferLength: 60, maxBufferSize: 40 * 1000 * 1000 });
        // A fatal error is a stopped loader or a wedged decoder, not necessarily a dead stream. Retry the
        // load (network) or reattach the decoder (media) a few times before giving up on the provider.
        // The budget refills once a fragment buffers again at least 15 s after the last recovery.
        hls.on(root.Hls.Events.FRAG_BUFFERED, function () {
          if (recoveredAt && Date.now() - recoveredAt > 15000) { netRetries = 0; mediaRecoveries = 0; recoveredAt = 0; }
        });
        hls.on(root.Hls.Events.ERROR, function (_event, detail) {
          if (!detail.fatal || !hls) return;
          if (detail.type === root.Hls.ErrorTypes.NETWORK_ERROR && netRetries < 3) {
            netRetries += 1;
            recoveredAt = Date.now();
            if (retryTimer !== null) env.clock.clearTimeout(retryTimer);
            retryTimer = env.clock.setTimeout(function () { retryTimer = null; if (hls) hls.startLoad(); }, 1000 * netRetries);
          } else if (detail.type === root.Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
            mediaRecoveries += 1;
            recoveredAt = Date.now();
            if (mediaRecoveries === 2) hls.swapAudioCodec(); // the second attempt also tries the other audio decoder
            hls.recoverMediaError();
          } else on.error();
        });
        hls.on(root.Hls.Events.MANIFEST_PARSED, play);
        hls.loadSource(source.url);
        hls.attachMedia(video);
      } else {
        video.addEventListener("loadedmetadata", function () { if (startAt > 0) video.currentTime = startAt; play(); });
        video.src = source.url;
      }
      return { play: play, pause: function () { video.pause(); },
        seek: function (t) { video.currentTime = t; },
        destroy: function () {
          if (retryTimer !== null) { env.clock.clearTimeout(retryTimer); retryTimer = null; }
          if (hls) hls.destroy();
          hls = null;
          video.removeAttribute("src");
          video.load();
          video.remove();
        } };
    },
    // strm.cx "strmcx/v1": commands and events travel over a MessageChannel handed to the frame.
    strm: function (env, source, _startAt, on) {
      var frame = embed(env.doc, source.url, "no-referrer", SANDBOX), port = null;
      function send(command, payload) {
        if (port) port.postMessage({ protocol: "strmcx/v1", type: "command", command: command, payload: payload });
      }
      frame.addEventListener("load", function () {
        on.loaded();
        if (port) port.close();
        var channel = new env.clock.MessageChannel();
        port = channel.port1;
        port.onmessage = function (event) {
          var message = event.data;
          if (!message || message.protocol !== "strmcx/v1" || message.type !== "event") return;
          var payload = message.payload || {};
          if (message.event === "strmcx-time-update") on.time(payload.currentTime, payload.duration);
          else if (message.event === "strmcx-state-change") {
            if (payload.state === "playing" || payload.state === "paused") on.playing(payload.state === "playing");
          } else if (message.event === "strmcx-ended") on.ended();
          else if (message.event === "strmcx-error") on.error();
        };
        frame.contentWindow.postMessage({ protocol: "strmcx/v1", type: "connect" }, STRM, [channel.port2]);
      });
      env.surface.appendChild(frame);
      return { play: function () { send("play"); }, pause: function () { send("pause"); },
        seek: function (t) { send("seek", { time: t }); },
        destroy: function () { if (port) port.close(); frame.remove(); } };
    },
    // MegaPlay documents time events only; PLAY_TOGGLE and the seek message are undocumented.
    // It refuses any sandbox and its server needs a referrer, so its ad script is held back only by
    // the frame never receiving a click or focus.
    megaplay: function (env, source, startAt, on) {
      var frame = embed(env.doc, source.url, "strict-origin", null);
      var paused = false, heard = false, pendingSeek = startAt > 0 ? startAt : null;
      function send(message) { frame.contentWindow.postMessage(message, MEGAPLAY); }
      function toggle(next) { paused = next; send({ cmd: "PLAY_TOGGLE" }); on.playing(!next); }
      function receive(event) {
        if (event.origin !== MEGAPLAY || event.source !== frame.contentWindow) return;
        var message = event.data;
        try { if (typeof message === "string") message = JSON.parse(message); } catch (_error) { return; }
        if (!message || message.channel !== "megacloud") return;
        if (message.event === "error") return on.error();
        if (message.event === "complete") return on.ended();
        if (message.event !== "time" || !isFinite(message.time)) return;
        heard = true;
        if (pendingSeek !== null) { send({ event: "seek", time: pendingSeek }); pendingSeek = null; return; }
        on.time(message.time, message.duration);
      }
      env.clock.addEventListener("message", receive);
      env.surface.appendChild(frame);
      return { play: function () { if (paused || !heard) toggle(false); },
        pause: function () { if (!paused) toggle(true); },
        seek: function (t) { send({ event: "seek", time: t }); },
        destroy: function () {
          env.clock.removeEventListener("message", receive);
          frame.remove();
        } };
    }
  };

  // env: clock, doc, surface, target {type, tmdbId, season, episode}, title, touch, and the callbacks
  // update(kind), provider(id, notice), notice(text), subtitles(url, variant, track), unmapped(), fail().
  function create(env) {
    var clock = env.clock;
    var ids = null, adapter = null, source = null, generation = 0, activeAbort = null;
    var request = null, tried = {}, trackMissing = false;
    var startTimer = null, onStartTimeout = null, seekTimer = null, watchTimer = null;
    var progressAt = 0, lastTime = null;
    var segmentsRequested = false, alignWith = null;
    var state = blank();

    function blank() {
      return { track: "sub", position: 0, duration: NaN, paused: false, started: false, ended: false,
        failed: false, seekTarget: null, segments: [] };
    }
    function teardown() {
      generation += 1;
      if (activeAbort) { try { activeAbort.abort(); } catch (_e) {} activeAbort = null; }
      [startTimer, seekTimer, watchTimer].forEach(function (timer) { if (timer !== null) clock.clearTimeout(timer); });
      startTimer = seekTimer = watchTimer = null;
      if (adapter) adapter.destroy();
      adapter = null;
    }
    function mapping() {
      if (ids) return Promise.resolve(ids);
      return loadShard(clock, env.target.tmdbId).then(function (mappings) {
        ids = root.HorizonAnimeMapping.resolve(mappings, env.target);
        return ids;
      });
    }

    // Turns mapped ids into what one provider plays.
    function lookup(provider, track, startAt, signal) {
      var mal = ids.malId, episode = ids.malEpisode;
      if (provider === "megaplay") return Promise.resolve({ url: MEGAPLAY + "/stream/" + (mal
        ? "mal/" + mal + "/" + episode : "ani/" + ids.anilistId + "/" + ids.anilistEpisode) + "/" + track });
      var strmUrl = STRM + "/stream/" + (mal ? "mal/" + mal + "/" + episode
        : "anilist/" + ids.anilistId + "/" + ids.anilistEpisode) + "/" + track
        + "?autoplay=1" + (startAt > 0 ? "&start=" + Math.floor(startAt) : "");
      if (!mal) return provider === "strm" ? Promise.resolve({ url: strmUrl })
        : Promise.reject(Error("no_mal_mapping"));
      var answer = clock.fetch("api/anime-source?provider=" + provider + "&mal=" + mal + "&episode=" + episode
        + "&track=" + track + "&title=" + encodeURIComponent(String(env.title || "").slice(0, 120)),
      { credentials: "same-origin", signal: signal }).then(function (response) {
        return response.json().then(function (body) {
          if (!response.ok) throw Error(body.code || "lookup_failed");
          return body;
        });
      });
      // strm.cx plays without our lookup; it only spares a wait for a track that does not exist.
      if (provider === "strm") return answer.then(function () { return { url: strmUrl }; }, function (error) {
        if (error.message === "track_unavailable") throw error;
        return { url: strmUrl };
      });
      return Promise.all([answer, loadHls(env.doc)]).then(function (both) { return both[0]; });
    }

    function handlers(mine) {
      var first = null, playing = false;
      var live = function () { return mine === generation; };
      // null waits for as long as the viewer takes to tap.
      function awaitTap(ms) {
        if (!env.touch || request.provider !== "strm" || state.started) return;
        clock.clearTimeout(startTimer);
        startTimer = ms === null ? null : clock.setTimeout(onStartTimeout, ms);
      }
      return {
        loaded: function () { if (live()) awaitTap(TAP_MS); },
        time: function (position, duration) {
          if (!live() || !isFinite(position)) return;
          if (duration > 0) state.duration = duration;
          if (position !== lastTime) { lastTime = position; progressAt = Date.now(); }
          if (!state.started) {
            if (first === null) { first = position; if (!playing) awaitTap(null); }
            else if (position > first) { state.position = position; begin(); }
            return;
          }
          if (state.seekTarget !== null) {
            if (Math.abs(position - state.seekTarget) > SEEK_TOLERANCE) return; // keep showing the target
            clock.clearTimeout(seekTimer);
            state.seekTarget = seekTimer = null;
            state.position = position;
            return env.update("seeked");
          }
          state.position = position;
          loadSegments(mine); // a start that was blocked has no duration until it plays
          env.update("time");
        },
        playing: function (value) {
          if (!live()) return;
          playing = value;
          awaitTap(value ? START.strm.ms : null);
          if (value) state.ended = false;
          progressAt = Date.now();
          if (state.paused === !value) return;
          state.paused = !value;
          env.update("state");
        },
        ended: function () {
          if (!live() || !state.started) return;
          state.ended = state.paused = true;
          env.update("ended");
        },
        error: function () { if (live()) failover(); },
        blocked: function () {
          if (!live()) return;
          state.paused = true;
          if (!state.started) begin(); // timers, skip timings and alignment must not depend on autoplay being allowed
          if (mine !== generation) return;
          env.notice("Press Play to start.");
          env.update("state");
        }
      };
    }

    function begin() {
      var mine = generation;
      clock.clearTimeout(startTimer);
      startTimer = null;
      state.started = true;
      alignWith = request.previous;
      request.previous = null;
      env.update("started");
      if (mine !== generation) return;
      if (request.paused) { adapter.pause(); state.paused = true; env.update("state"); }
      watch(mine);
      loadSegments(mine);
    }
    function loadSegments(mine) {
      if (segmentsRequested || !state.started || !(state.duration > 0) || mine !== generation) return;
      segmentsRequested = true;
      var previous = alignWith;
      alignWith = null;
      var duration = state.duration, marker = source.intro;
      var sig = activeAbort ? activeAbort.signal : undefined;
      skipTimes(clock, ids, duration, sig).then(function (segments) {
        if (mine !== generation) return;
        state.segments = segments;
        if (previous) align(mine, previous, marker, duration, segments);
      });
    }

    // Sub and dub can be different cuts. Move only when the opening moved by the whole length
    // difference, which places the extra time before it.
    function align(mine, previous, marker, duration, segments) {
      var change = duration - previous.duration;
      if (!(Math.abs(change) > 3)) return;
      var opening = function (list) {
        var intro = list.filter(function (row) { return row.kind === "intro"; })[0];
        return intro ? intro.start : null;
      };
      var sig = activeAbort ? activeAbort.signal : undefined;
      (previous.intro !== null ? Promise.resolve(previous.intro)
        : skipTimes(clock, ids, previous.duration, sig).then(opening)).then(function (before) {
        if (mine !== generation) return;
        var after = marker ? marker.start : opening(segments);
        if (before !== null && after !== null && Math.abs(after - before - change) <= 1.5) {
          seek(state.position + after - before);
          env.notice("Position adjusted for this audio track.");
        } else env.notice("This audio track is " + Math.round(Math.abs(change)) + " s "
          + (change > 0 ? "longer" : "shorter") + ", so the scene may have moved.");
      });
    }

    function watch(mine) {
      progressAt = Date.now();
      watchTimer = clock.setTimeout(function tick() {
        if (mine !== generation) return;
        if (!state.paused && !state.ended && state.seekTarget === null && !env.doc.hidden
            && Date.now() - progressAt > STALL_MS) return failover();
        if (state.paused || env.doc.hidden) progressAt = Date.now();
        watchTimer = clock.setTimeout(tick, 5000);
      }, 5000);
    }

    function start(attempt) {
      teardown();
      var Ctor = (clock && clock.AbortController) || root.AbortController;
      activeAbort = typeof Ctor === "function" ? new Ctor() : null;
      var mine = generation, provider = request.provider, sig = activeAbort ? activeAbort.signal : undefined;
      state = blank();
      segmentsRequested = false;
      alignWith = null;
      state.track = request.track;
      state.position = request.startAt;
      lastTime = null;
      env.update("loading");
      onStartTimeout = function () {
        if (mine !== generation || state.started) return;
        if (attempt < START[provider].tries) {
          env.notice("Retrying " + LABELS[provider] + "…");
          start(attempt + 1);
        } else failover();
      };
      startTimer = clock.setTimeout(onStartTimeout, START[provider].ms);
      mapping().then(function (found) {
        if (mine !== generation) return;
        if (!found) return env.unmapped(request.startAt);
        return lookup(provider, request.track, request.startAt, sig).then(function (result) {
          if (mine !== generation) return;
          source = result;
          // A signs-and-songs or forced track is not the dialogue; the other sources do better.
          var english = (result.subtitles || []).filter(function (row) {
            return /^english/i.test(row.label) && !/sign|song|forced/i.test(row.label); })[0];
          env.subtitles(english ? english.url : null, english ? provider + "-" + request.track : "", request.track);
          adapter = adapters[provider](env, result, request.startAt, handlers(mine));
        });
      }).catch(function (error) {
        if (mine !== generation) return;
        if (!ids) { teardown(); state.failed = true; return env.fail(); } // no mapping, no provider can help
        failover(error && error.message);
      });
    }

    function failover(reason) {
      if (state.started) {
        request.startAt = state.position;
        request.paused = state.paused && !state.ended;
      }
      if (reason === "track_unavailable") trackMissing = true;
      var from = request.provider;
      tried[from] = true;
      var next = PROVIDERS.filter(function (id) { return !tried[id]; })[0];
      if (next) {
        request.provider = next;
        env.provider(next, (reason === "not_authorized" ? "Pair this screen to use " + LABELS[from] + "."
          : LABELS[from] + " could not play this.") + " Trying " + LABELS[next] + "…");
        return start(1);
      }
      if (request.track === "dub" && trackMissing) {
        tried = {};
        trackMissing = false;
        request.track = "sub";
        request.provider = PROVIDERS[0];
        env.provider(PROVIDERS[0], "English audio is not available for this. Playing Japanese.");
        return start(1);
      }
      teardown();
      state.failed = true;
      env.fail();
    }

    function open(next) {
      tried = {};
      trackMissing = false;
      request = next;
      start(1);
    }
    function seek(to) {
      if (!adapter || !state.started || !isFinite(to)) return;
      to = Math.max(0, state.duration > 1 ? Math.min(to, state.duration - 1) : to);
      state.seekTarget = state.position = to;
      state.ended = false;
      if (seekTimer !== null) clock.clearTimeout(seekTimer);
      seekTimer = clock.setTimeout(function () {
        seekTimer = state.seekTarget = null;
        env.update("time");
      }, SEEK_MS);
      adapter.seek(to);
      env.update("seek");
    }
    function setPaused(paused) {
      if (!adapter) return;
      if (paused) adapter.pause(); else adapter.play();
      if (!state.started) return;
      state.paused = paused;
      env.update("state");
    }
    function position() { return state.started ? state.position : request.startAt; }

    return {
      open: function (provider, track, startAt) {
        open({ provider: provider, track: track, startAt: startAt > 0 ? startAt : 0, paused: false, previous: null });
      },
      setTrack: function (track) {
        var paused = state.started && state.paused && !state.ended;
        var prevIntro = source && source.intro ? source.intro.start : null;
        if (prevIntro === null && Array.isArray(state.segments)) {
          var introSeg = state.segments.filter(function (row) { return row && row.kind === "intro"; })[0];
          if (introSeg) prevIntro = introSeg.start;
        }
        open({ provider: request.provider, track: track, startAt: position(), paused: paused,
          previous: state.started && state.duration > 0
            ? { duration: state.duration, intro: prevIntro } : null });
      },
      reload: function () {
        open({ provider: request.provider, track: request.track, startAt: position(), paused: false, previous: null });
      },
      toggle: function () { if (state.started) setPaused(!state.paused); else if (adapter) adapter.play(); },
      seek: seek,
      state: function () { return state; },
      destroy: teardown
    };
  }

  // Episode order from the AniBridge ranges, for when Watch's list is unavailable. TVmaze, the general
  // fallback, numbers many anime differently from TMDB, so it must not be used for them.
  function resolver(clock, tmdbId) {
    return {
      current: function () { return Promise.resolve(null); },
      resolve: function (current, direction) {
        return loadShard(clock, tmdbId).then(function (mappings) {
          var seasons = root.HorizonAnimeIndex.tv[tmdbId] || [];
          var next = root.HorizonAnimeMapping.step(mappings, { type: "tv", tmdbId: tmdbId,
            season: current.season, episode: current.episode }, seasons, direction);
          // An open-ended range does not say what has aired, so never step forward on it.
          var range = root.HorizonAnimeMapping.bounds(mappings, tmdbId, current.season);
          if (direction > 0 && (!range || !isFinite(range.last))) return { kind: "unknown", reason: "metadata_unavailable" };
          return next ? { kind: "catalogued", target: { showId: tmdbId, season: next.season,
            episode: next.episode, title: null } } : { kind: "none_known" };
        }).catch(function () { return { kind: "unknown", reason: "metadata_unavailable" }; });
      }
    };
  }

  // A provider's own subtitle track stands in for the SubDL lookup when there is one; SubDL remains
  // the fallback and is otherwise untouched.
  function subtitleFetch(clock, subdl, track) {
    return function (url, init) {
      var own = track();
      if (url.indexOf("api/subtitles?") !== 0 || /[?&]list=1(?:&|$)/.test(url)) return subdl(url, init);
      // The provider's track is "Embedded". Automatic starts with it; another choice goes to the server.
      var picked = (/[?&]source=([a-z]+)/.exec(url) || [])[1];
      var missing = function () { return { ok: false, json: function () {
        return Promise.resolve({ code: "subtitle_unavailable" }); } }; };
      // Asking the source already showing lists what was seen; this track has only one version.
      var shown = /[?&]not=(?:[^&]*%2C)?own(?:%2C|&|$)/i.test(url);
      if (!own || shown || (picked && picked !== "embedded"))
        return picked === "embedded" ? Promise.resolve(missing()) : subdl(url, init);
      var guard = withTimeoutSignal(clock, init && init.signal, 10000);
      return clock.fetch(own, { signal: guard.signal }).then(function (response) {
        if (!response.ok) throw Error("subtitle_unavailable");
        return response.text();
      }).then(function (text) {
        // Only SRT and WebVTT can be shown here; an ASS script would leave the screen without captions.
        if (text.indexOf("-->") < 0) throw Error("unsupported_subtitle");
        guard.cleanup();
        return { ok: true, json: function () { return Promise.resolve({ text: text, release: "English", source: "KoToTV", ref: "own" }); } };
      }).catch(function (err) {
        guard.cleanup();
        if (init && init.signal && init.signal.aborted) throw err;
        return picked ? missing() : subdl(url, init);
      });
    };
  }

  root.HorizonAnime = { resolver: resolver, subtitleFetch: subtitleFetch, PROVIDERS: PROVIDERS, label: function (id) { return LABELS[id]; },
    isProvider: isProvider, isAnime: isAnime, skipTimes: skipTimes, create: create };
})(typeof window !== "undefined" ? window : globalThis);

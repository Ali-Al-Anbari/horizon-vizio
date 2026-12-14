// Isolated anime provider lab. Not linked from Watch and shares no state with it.
(function () {
  "use strict";
  var STORAGE = "horizon-video-lab-anime-progress-v1";
  // strm.cx intermittently loads without ever attaching its video (in bad spells, up to half of
  // loads); reloading the same provider usually clears it. Another provider is never substituted.
  var ATTEMPT_MS = 12000, ATTEMPTS = 3;
  var STRM = "https://strm.cx";
  var MEGAPLAY = "https://megaplay.buzz";
  var $ = function (id) { return document.getElementById(id); };
  var data = null, session = null, generation = 0, subtitlesWanted = false, resumeWanted = true;

  function status(text, isError) {
    $("status").textContent = text;
    $("status").className = isError ? "is-error" : "";
  }
  function clock(value) {
    if (!isFinite(value)) return "—";
    var s = Math.floor(value);
    return Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2);
  }

  // ---- Progress, keyed by TMDB identity exactly like the rest of Horizon ----
  function progressKey(t) {
    return t.type === "movie" ? "movie:" + t.tmdbId : "tv:" + t.tmdbId + ":" + t.season + ":" + t.episode;
  }
  function records() {
    try {
      var rows = JSON.parse(localStorage.getItem(STORAGE) || "[]");
      return Array.isArray(rows) ? rows : [];
    } catch (_error) { return []; }
  }
  function save() {
    if (!session || !session.started || !(session.duration > 0)) return;
    var key = progressKey(session.target);
    var rows = records().filter(function (row) { return row.key !== key; });
    rows.unshift({ key: key, position: session.position, duration: session.duration,
      completed: session.position / session.duration >= 0.95, provider: session.provider,
      audio: session.track, updatedAt: Date.now() });
    try { localStorage.setItem(STORAGE, JSON.stringify(rows.slice(0, 50))); } catch (_error) {}
    session.savedAt = Date.now();
  }

  // ---- Providers: each returns { play, pause, seek, destroy } and reports through `on` ----
  var SANDBOX = "allow-scripts allow-same-origin allow-presentation"; // no popups, no top navigation
  function embed(src, referrerPolicy, sandbox) {
    var frame = document.createElement("iframe");
    frame.title = "Provider player";
    frame.tabIndex = -1;
    frame.setAttribute("referrerpolicy", referrerPolicy);
    frame.setAttribute("allow", "autoplay; encrypted-media; fullscreen");
    if (sandbox) frame.setAttribute("sandbox", sandbox);
    frame.src = src;
    return frame;
  }
  var providers = {
    kototv: function (source, startAt, on) {
      var video = document.createElement("video"), hls = null;
      video.playsInline = true;
      video.crossOrigin = "anonymous";
      $("surface").appendChild(video);
      function play() {
        var started = video.play();
        if (started) started.catch(function (error) {
          if (error.name === "NotAllowedError") on.error("Autoplay was blocked. Press Play.");
        });
      }
      video.addEventListener("timeupdate", function () { on.time(video.currentTime, video.duration); });
      video.addEventListener("playing", function () { on.playing(true); });
      video.addEventListener("pause", function () { on.playing(false); });
      video.addEventListener("waiting", on.stall);
      video.addEventListener("error", function () {
        on.error("Video error " + (video.error && video.error.code));
      });
      if (window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls({ startPosition: startAt || -1, maxBufferLength: 30 });
        hls.on(window.Hls.Events.ERROR, function (_event, detail) {
          if (detail.fatal) on.error("Stream error: " + detail.type + " / " + detail.details);
        });
        hls.on(window.Hls.Events.MANIFEST_PARSED, play);
        hls.loadSource(source.url);
        hls.attachMedia(video);
      } else {
        video.addEventListener("loadedmetadata", function () { if (startAt) video.currentTime = startAt; play(); });
        video.src = source.url;
      }
      return { play: play, pause: function () { video.pause(); },
        seek: function (t) { video.currentTime = t; },
        destroy: function () {
          if (hls) hls.destroy();
          video.removeAttribute("src");
          video.load();
          video.remove();
        } };
    },
    // strm.cx "strmcx/v1": commands and events travel over a MessageChannel handed to the frame.
    strm: function (source, _startAt, on) {
      var frame = embed(source.url, "no-referrer", SANDBOX), port = null;
      function send(command, payload) {
        if (port) port.postMessage({ protocol: "strmcx/v1", type: "command", command: command, payload: payload });
      }
      frame.addEventListener("load", function () {
        if (port) port.close();
        var channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = function (event) {
          var message = event.data;
          if (!message || message.protocol !== "strmcx/v1" || message.type !== "event") return;
          var payload = message.payload || {};
          if (message.event === "strmcx-time-update") on.time(payload.currentTime, payload.duration);
          else if (message.event === "strmcx-state-change") on.playing(payload.state === "playing");
          else if (message.event === "strmcx-error") on.error("strm.cx: " + String(payload.title || "playback error"));
        };
        frame.contentWindow.postMessage({ protocol: "strmcx/v1", type: "connect" }, STRM, [channel.port2]);
      });
      $("surface").appendChild(frame);
      return { play: function () { send("play"); }, pause: function () { send("pause"); },
        seek: function (t) { send("seek", { time: t }); },
        destroy: function () { if (port) port.close(); frame.remove(); } };
    },
    // MegaPlay documents time events only. PLAY_TOGGLE and the seek message are undocumented.
    megaplay: function (source, startAt, on) {
      // Its server requires a referrer (only the origin is sent) and it refuses any sandbox, so its
      // ad script is held back only by the frame never receiving a click.
      var frame = embed(source.url, "strict-origin", null);
      var paused = false, heard = false, lastTime = -1, lastAdvance = 0, pendingSeek = startAt > 0 ? startAt : null;
      function send(message) { frame.contentWindow.postMessage(message, MEGAPLAY); }
      function toggle(next) { paused = next; send({ cmd: "PLAY_TOGGLE" }); on.playing(!next); }
      function receive(event) {
        if (event.origin !== MEGAPLAY || event.source !== frame.contentWindow) return;
        var message = event.data;
        try { if (typeof message === "string") message = JSON.parse(message); } catch (_error) { return; }
        if (!message || message.channel !== "megacloud") return;
        if (message.event === "error") return on.error("MegaPlay reported a playback error.");
        if (message.event !== "time" || !isFinite(message.time)) return;
        heard = true;
        if (pendingSeek !== null) { send({ event: "seek", time: pendingSeek }); pendingSeek = null; return; }
        if (message.time !== lastTime) {
          lastTime = message.time;
          lastAdvance = Date.now();
          if (!paused) on.playing(true);
        }
        on.time(message.time, message.duration);
      }
      // No pause or buffering event: silence from a playing video counts as a stall.
      var stalled = false;
      var watch = setInterval(function () {
        var quiet = heard && !paused && Date.now() - lastAdvance > 2000;
        if (quiet && !stalled) on.stall();
        stalled = quiet;
      }, 500);
      window.addEventListener("message", receive);
      $("surface").appendChild(frame);
      return { play: function () { if (paused || !heard) toggle(false); },
        pause: function () { if (!paused) toggle(true); },
        seek: function (t) { send({ event: "seek", time: t }); },
        destroy: function () {
          clearInterval(watch);
          window.removeEventListener("message", receive);
          frame.remove();
        } };
    },
  };

  // Turns mapped ids into what one provider plays. No provider ever falls back to another.
  function source(provider, ids, track, name, startAt) {
    var mal = ids.malId, episode = ids.malEpisode;
    if (provider === "megaplay") {
      return Promise.resolve({ url: MEGAPLAY + "/stream/" + (mal ? "mal/" + mal + "/" + episode
        : "ani/" + ids.anilistId + "/" + ids.anilistEpisode) + "/" + track });
    }
    if (!mal) return Promise.reject(Error("This episode has no MyAnimeList mapping."));
    var query = "provider=" + provider + "&mal=" + mal + "&episode=" + episode + "&track=" + track
      + "&title=" + encodeURIComponent(name);
    return fetch("api/anime-source?" + query, { credentials: "same-origin" }).then(function (response) {
      return response.json().then(function (body) {
        if (!response.ok) throw Error(body.code || "lookup_failed");
        if (provider !== "strm") return body;
        return { url: STRM + "/stream/mal/" + mal + "/" + episode + "/" + track
          + "?autoplay=1" + (startAt ? "&start=" + Math.floor(startAt) : "") };
      });
    });
  }

  // Sub and dub can be different cuts (one dub file starts 22 s later). Shift only when the
  // provider's intro and outro markers both moved by the same amount.
  function cutShift(from, to) {
    if (!from || !from.intro || !from.outro || !to.intro || !to.outro) return 0;
    var shift = to.intro.start - from.intro.start;
    return Math.abs(to.outro.start - from.outro.start - shift) <= 1 ? shift : 0;
  }

  // ---- Session ----
  function selectedTitle() { return data.titles[Number($("title").value)]; }
  function selectedTarget() {
    var title = selectedTitle();
    return title.type === "movie" ? { type: "movie", tmdbId: title.tmdbId }
      : { type: "tv", tmdbId: title.tmdbId, season: Number($("season").value), episode: Number($("episode").value) };
  }
  function close() {
    generation += 1;
    if (!session) return;
    save();
    clearTimeout(session.startupTimer);
    if (session.captions) session.captions.setEnabled(false);
    if (session.player) session.player.destroy();
    session = null;
    $("caption").hidden = true;
  }
  function renderPlayState() { $("playpause").textContent = session && session.playing ? "Pause" : "Play"; }
  function attachSubtitles(current) {
    var english = (current.source.subtitles || []).filter(function (row) { return /^english/i.test(row.label); })[0];
    current.captions = window.HorizonIndependentSubtitles.create({
      caption: $("caption"),
      // The provider's own English track when it publishes one, otherwise Horizon's SubDL route.
      fetch: function (url, options) {
        if (!english) return fetch(url, options);
        return fetch(english.url).then(function (response) {
          return response.text().then(function (text) {
            return { ok: response.ok, json: function () {
              return Promise.resolve({ text: text, release: "Provider English track" });
            } };
          });
        });
      },
      status: function (state) {
        $("subtitle-status").textContent = !subtitlesWanted ? "Off" : state.loading ? "Loading…"
          : state.available ? "On · " + state.release : "Unavailable (" + (state.error || "not loaded") + ")";
      },
    });
    var t = current.target;
    current.captions.setTarget(t.type === "movie" ? { type: "movie", id: t.tmdbId }
      : { type: "tv", id: t.tmdbId, season: t.season, episode: t.episode }, false);
    if (subtitlesWanted) { current.captions.restore({ enabled: true }); current.captions.load(); }
  }

  // `previous` is the session being left by an audio switch.
  function load(startAt, keepPaused, previous) {
    close();
    var mine = generation, target = selectedTarget(), name = selectedTitle().name;
    var provider = $("provider").value, track = $("audio").value;
    var ids = window.HorizonAnimeMapping.resolve(data.mappings, target);
    $("time").textContent = "— / —";
    $("startup").textContent = $("seek").textContent = "—";
    $("stalls").textContent = "0";
    renderPlayState();
    if (!ids) {
      $("mapping").textContent = "none";
      status("No anime mapping for this TMDB item. It is not sent to general providers.", true);
      return;
    }
    $("mapping").textContent = "MAL " + (ids.malId || "—") + " ep " + (ids.malEpisode || "—")
      + " · AniList " + (ids.anilistId || "—") + " ep " + (ids.anilistEpisode || "—");
    if (startAt === undefined) {
      var saved = records().filter(function (row) { return row.key === progressKey(target); })[0];
      startAt = resumeWanted && saved && !saved.completed && saved.position > 15 ? saved.position : 0;
    }
    status("Looking up " + provider + "…");
    var requestedAt = Date.now();
    source(provider, ids, track, name, startAt).then(function (found) {
      if (mine !== generation) return;
      var shift = previous ? cutShift(previous.source, found) : 0;
      if (shift) startAt = Math.max(0, startAt + shift);
      var current = session = { provider: provider, track: track, target: target, source: found,
        position: startAt, duration: NaN, playing: false, started: false, firstPosition: null,
        startupMs: null, stalls: 0, attempts: 0, seekTarget: null, seekError: null, error: null, keepPaused: keepPaused };
      var live = function () { return session === current; };
      var on = {
        time: function (position, duration) {
          if (!live() || !isFinite(position)) return;
          current.position = position;
          if (duration > 0) current.duration = duration;
          if (current.firstPosition === null) current.firstPosition = position;
          else if (!current.started && position > current.firstPosition) {
            current.started = true;
            current.startupMs = Date.now() - requestedAt;
            clearTimeout(current.startupTimer);
            $("startup").textContent = (current.startupMs / 1000).toFixed(1) + " s";
            var longer = previous ? Math.round(current.duration - previous.duration) : 0;
            status("Playing from " + provider + "." + (Math.abs(longer) <= 3 ? "" : shift
              ? " Position adjusted by " + shift + " s for this audio track."
              : " This audio file is " + Math.abs(longer) + " s " + (longer > 0 ? "longer" : "shorter")
                + " than the last, so the scene may have moved."));
            if (current.keepPaused) current.player.pause();
          }
          if (current.seekTarget !== null && Math.abs(position - current.seekTarget) <= 2) {
            current.seekError = position - current.seekTarget;
            current.seekTarget = null;
            $("seek").textContent = "Landed " + current.seekError.toFixed(2) + " s from target";
          }
          $("time").textContent = clock(position) + " / " + clock(current.duration);
          if (current.captions) current.captions.update(position, current.started);
          if (current.started && (!current.savedAt || Date.now() - current.savedAt >= 5000)) save();
        },
        playing: function (value) {
          if (!live()) return;
          current.playing = value;
          renderPlayState();
          if (!value) save();
        },
        stall: function () {
          if (!live() || !current.started || current.seekTarget !== null) return;
          current.stalls += 1;
          $("stalls").textContent = String(current.stalls);
        },
        error: function (message) {
          if (!live()) return;
          current.error = message;
          status(message, true);
        },
      };
      attachSubtitles(current);
      status("Starting " + provider + "…");
      (function attempt() {
        current.attempts += 1;
        current.firstPosition = null;
        current.player = providers[provider](found, startAt, on);
        current.startupTimer = setTimeout(function () {
          if (!live() || current.started) return;
          if (current.attempts >= ATTEMPTS)
            return on.error("No playback from " + provider + ". Retry or choose another anime provider.");
          current.player.destroy();
          status("Retrying " + provider + " (attempt " + (current.attempts + 1) + " of " + ATTEMPTS + ")…");
          attempt();
        }, ATTEMPT_MS);
      })();
    }).catch(function (error) {
      if (mine !== generation) return;
      status(provider + " cannot play this: " + error.message + ". Choose another anime provider.", true);
    });
  }

  function toggle() {
    if (!session || !session.player) return;
    if (session.playing) session.player.pause(); else session.player.play();
  }
  function seekBy(delta) {
    if (!session || !session.started) return;
    var from = session.seekTarget === null ? session.position : session.seekTarget;
    var to = Math.max(0, Math.min(from + delta, session.duration - 1 || from + delta));
    session.seekTarget = to;
    $("seek").textContent = "Seeking to " + clock(to) + "…";
    session.player.seek(to);
  }
  function showEpisodes() {
    var title = selectedTitle(), tv = title.type === "tv";
    ["season", "episode", "previous", "next"].forEach(function (id) { $(id).disabled = !tv; });
    $("season").textContent = "";
    (title.seasons || []).forEach(function (n) {
      var option = document.createElement("option");
      option.value = String(n);
      option.textContent = n === 0 ? "Specials" : String(n);
      $("season").appendChild(option);
    });
    var first = (title.seasons || []).filter(function (n) { return n > 0; })[0];
    if (first !== undefined) { $("season").value = String(first); firstEpisode(); }
  }
  function firstEpisode() {
    var range = window.HorizonAnimeMapping.bounds(data.mappings, selectedTitle().tmdbId, Number($("season").value));
    $("episode").value = String(range ? range.first : 1);
  }
  function stepEpisode(delta) {
    var next = window.HorizonAnimeMapping.step(data.mappings, selectedTarget(), selectedTitle().seasons || [], delta);
    if (!next) return status(delta > 0 ? "No later mapped episode." : "No earlier mapped episode.", true);
    $("season").value = String(next.season);
    $("episode").value = String(next.episode);
    load();
  }

  // ---- Controls and remote keys ----
  $("pick").addEventListener("submit", function (event) { event.preventDefault(); if (data) load(); });
  $("title").addEventListener("change", showEpisodes);
  $("season").addEventListener("change", firstEpisode);
  $("playpause").addEventListener("click", toggle);
  $("back10").addEventListener("click", function () { seekBy(-10); });
  $("forward10").addEventListener("click", function () { seekBy(10); });
  $("previous").addEventListener("click", function () { stepEpisode(-1); });
  $("next").addEventListener("click", function () { stepEpisode(1); });
  $("reload").addEventListener("click", function () { load(session ? session.position : undefined); });
  $("language").addEventListener("click", function () {
    var from = session && session.started ? session : null;
    var at = session ? session.position : undefined, paused = from && !from.playing;
    $("audio").value = $("audio").value === "sub" ? "dub" : "sub";
    load(at, paused, from);
  });
  $("subtitles").addEventListener("click", function () {
    subtitlesWanted = !subtitlesWanted;
    $("subtitles").textContent = subtitlesWanted ? "Subtitles on" : "Subtitles off";
    $("subtitles").setAttribute("aria-pressed", String(subtitlesWanted));
    if (!session || !session.captions) return;
    if (subtitlesWanted) {
      session.captions.restore({ enabled: true });
      session.captions.load();
      session.captions.update(session.position, session.started);
    } else {
      session.captions.setEnabled(false);
      $("subtitle-status").textContent = "Off";
    }
  });
  document.addEventListener("keydown", function (event) {
    var code = event.keyCode, key = event.key;
    if (code === 10009 || code === 461 || key === "Escape") { event.preventDefault(); save(); history.back(); return; }
    if (code === 415 || code === 19 || code === 179 || key === "MediaPlayPause") { event.preventDefault(); toggle(); return; }
    var move = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
    if (!move) return;
    var items = [].filter.call(document.querySelectorAll("select, input, button"), function (el) { return !el.disabled; });
    var index = items.indexOf(document.activeElement);
    event.preventDefault();
    items[(index + move + items.length) % items.length].focus();
  });
  // An embed that grabs focus would swallow the remote; take it back.
  window.addEventListener("blur", function () {
    setTimeout(function () {
      if (document.activeElement && document.activeElement.tagName === "IFRAME") $("playpause").focus();
    }, 0);
  });
  window.addEventListener("pagehide", save);

  // Read-only view for the automated checks.
  window.horizonAnimeLab = function () {
    return session && { provider: session.provider, audio: session.track, position: session.position,
      duration: session.duration, playing: session.playing, started: session.started,
      startupMs: session.startupMs, stalls: session.stalls, attempts: session.attempts, seekError: session.seekError,
      seekPending: session.seekTarget !== null, error: session.error };
  };

  fetch("anime-mappings.json").then(function (response) { return response.json(); }).then(function (loaded) {
    data = loaded;
    data.titles.forEach(function (title, index) {
      var option = document.createElement("option");
      option.value = String(index);
      option.textContent = title.name + (title.type === "movie" ? " (movie)" : "");
      $("title").appendChild(option);
    });
    showEpisodes();
    $("load").focus();
  }).catch(function () { status("Anime mappings could not be loaded.", true); });
})();

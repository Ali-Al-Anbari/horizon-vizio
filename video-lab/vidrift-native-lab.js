(function () {
  "use strict";
  var get = function (id) { return document.getElementById(id); };
  var video = get("video");
  var params = new URLSearchParams(location.search);
  var id = params.get("id");
  var direct = params.get("delivery") === "direct";
  var key = "horizon-vidrift-native-v1:" + id;
  var ticket, loadRequest, issuedDuration, resumeAt, generation = 0, lastWrite = 0;
  var directStartupTimer;
  var playbackSpeed = 1;
  var ready = false, recovering = false, loading = false, disposed = false;
  var saved = readBookmark();
  var subtitles = window.HorizonIndependentSubtitles.create({
    caption: get("caption"),
    status: function (info) {
      get("subtitles").setAttribute("aria-pressed", String(info.enabled));
      get("subtitle-status").textContent = info.loading ? "Loading subtitles…"
        : info.error ? "Independent subtitles are unavailable for this source." : "";
    }
  });
  if (id === "45745") subtitles.setTarget({ type: "movie", id: 45745 }, false);

  function say(text) { get("status").textContent = text; }
  function readBookmark() {
    try {
      var item = JSON.parse(localStorage.getItem(key) || "null");
      return item && Number.isFinite(item.position) && Number.isFinite(item.duration)
        && item.position >= 0 && item.position <= item.duration ? item : null;
    } catch (_error) { return null; }
  }
  function checkpoint(immediate) {
    if (!ready || video.seeking || !Number.isFinite(video.currentTime) || !Number.isFinite(video.duration)) return;
    if (!immediate && Date.now() - lastWrite < 15000) return;
    if (saved && saved.position === video.currentTime && saved.duration === video.duration) return;
    saved = { position: video.currentTime, duration: video.duration, updatedAt: Date.now() };
    lastWrite = saved.updatedAt;
    try { localStorage.setItem(key, JSON.stringify(saved)); } catch (_error) { /* Private browsing. */ }
  }
  function clearSource() {
    clearTimeout(directStartupTimer);
    ready = false;
    video.pause();
    video.removeAttribute("src");
    video.load();
    subtitles.clear();
  }
  function attachSource(source, duration, run, playAfter) {
    issuedDuration = duration;
    resumeAt = saved && Math.abs(saved.duration - issuedDuration) <= 2 && saved.position < issuedDuration - 2
      ? saved.position : 0;
    say("Loading native MP4…");
    video.src = source;
    video.load();
    if (direct) directStartupTimer = setTimeout(function () {
      if (!ready && run === generation && !disposed && !video.error)
        say("Direct media did not load playable metadata. Try Reload.");
    }, 22000);
    if (playAfter) video.play().catch(function () { /* An explicit Play remains available. */ });
  }
  function load(renew, playAfter, reuseDirect) {
    if (disposed) return;
    if (id !== "45745") { say("This experiment accepts only Sintel, TMDB 45745."); return; }
    checkpoint(true);
    var previousSource = direct && reuseDirect && ready && !video.error ? video.currentSrc : null;
    if (loadRequest) loadRequest.abort();
    var run = ++generation;
    clearSource();
    if (previousSource) {
      attachSource(previousSource, issuedDuration, run, playAfter);
      return;
    }
    loading = true;
    loadRequest = new AbortController();
    say(renew ? "Refreshing the playback ticket…" : "Resolving the approved Sintel source…");
    fetch("/api/vidrift-native/ticket", {
      method: "POST", signal: loadRequest.signal, credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Horizon-Lab": "vidrift-native" },
      body: JSON.stringify({ id: id, previous: renew ? ticket : null, delivery: direct ? "direct" : "relay" })
    }).then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok) throw new Error(data.error || "ticket_unavailable");
        return data;
      });
    }).then(function (data) {
      if (disposed || run !== generation) return;
      var source = new URL(data.source, location.origin);
      var validSource = direct
        ? data.delivery === "direct" && source.origin === "https://o1.saltmeadow.link"
          && !source.username && !source.password && Math.abs(data.duration - 889.092) <= 2
        : source.origin === location.origin && source.pathname === "/relay"
          && source.searchParams.get("id") === "movie-45745"
          && typeof data.ticket === "string" && source.searchParams.get("ticket") === data.ticket;
      if (!validSource || !Number.isFinite(data.duration)) {
        throw new Error("invalid_ticket_response");
      }
      ticket = data.ticket;
      get("source-label").textContent = direct ? "Sintel · browser direct"
        : data.fixture ? "Sintel · local fixture" : "Sintel · VidRift relay";
      attachSource(source.href, data.duration, run, playAfter);
    }).catch(function (error) {
      if (disposed || run !== generation) return;
      var messages = {
        direct_not_enabled: "Browser-direct delivery is disabled in this local launcher.",
        direct_source_unavailable: "VidRift did not return the approved Sintel MP4. Check Chrome and try Reload.",
        approval_required: "No approved VidRift delivery descriptor is configured for Sintel.",
        invalid_descriptor: "The private VidRift descriptor does not match Sintel or the approved delivery host.",
        invalid_media: "The delivery response failed MP4 or Range validation.",
        upstream_unreachable: "The approved media host could not be reached.",
        ticket_unavailable: "The playback ticket could not be issued."
      };
      say(/^upstream_http_\d{3}$/.test(error.message) ? "Media host returned HTTP " + error.message.slice(-3) + "."
        : messages[error.message] || "Native MP4 setup failed. Check the local launcher and try Reload.");
    }).then(function () { if (run === generation) loading = false; });
  }

  function cycle(property, choices, button, label, format) {
    var next = choices[(choices.indexOf(video[property]) + 1) % choices.length];
    video[property] = next;
    get(button).textContent = label + format(next);
    return next;
  }
  window.HorizonVideoLab.createLab(document, location, {
    controls: ["seek-back", "play", "seek-forward", "reload", "volume", "speed", "subtitles", "fullscreen", "exit"],
    hasSource: function () { return !!video.getAttribute("src"); },
    actions: {
      play: function () { if (!loading) { recovering = false; load(false, true); } },
      reload: function () { recovering = false; load(!!ticket, !video.paused, true); },
      volume: function () { cycle("volume", [1, 0.75, 0.5, 0.25, 0], "volume", "Volume ", function (v) { return v * 100 + "%"; }); },
      speed: function () { playbackSpeed = cycle("playbackRate", [1, 1.25, 1.5, 2, 0.75], "speed", "Speed ", function (v) { return v + "×"; }); },
      subtitles: function () {
        if (subtitles.state().enabled) { subtitles.setEnabled(false); return; }
        subtitles.load().then(function () { if (!disposed) subtitles.setEnabled(true); });
      }
    },
    dispose: function () {
      checkpoint(true);
      disposed = true;
      clearTimeout(directStartupTimer);
      if (loadRequest) loadRequest.abort();
      subtitles.clear();
    }
  });
  video.addEventListener("loadedmetadata", function () {
    clearTimeout(directStartupTimer);
    if (!Number.isFinite(video.duration) || Math.abs(video.duration - issuedDuration) > 2) {
      clearSource();
      say("The video duration does not match the approved rendition.");
      return;
    }
    if (resumeAt > 0) video.currentTime = resumeAt;
    video.playbackRate = playbackSpeed;
    ready = true;
  });
  video.addEventListener("timeupdate", function () {
    subtitles.update(video.currentTime, ready && !video.seeking);
    if (!video.paused) checkpoint(false);
  });
  ["pause", "seeked", "ended"].forEach(function (event) {
    video.addEventListener(event, function () { checkpoint(true); });
  });
  video.addEventListener("error", function () {
    if (!disposed && !recovering && ticket && video.error && video.error.code === 2) {
      recovering = true;
      load(true, true);
    }
  });
  document.addEventListener("visibilitychange", function () { if (document.hidden) checkpoint(true); });
  load(false, false);
})();

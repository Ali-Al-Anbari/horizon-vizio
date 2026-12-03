(function () {
  "use strict";
  var mode = document.querySelector("main").getAttribute("data-embed-mode");
  var unsandboxed = mode === "unsandboxed" && location.protocol === "http:" && location.hostname === "vaplayer.localhost";
  var enabled = mode === "sandboxed" || unsandboxed;
  var ORIGIN = "https://vaplayer.ru";
  var STORAGE_KEY = "horizon-video-lab-vaplayer-progress-v1";
  var STARTUP_MS = 18000;
  var CHECKPOINT_MS = 15000;
  var el = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var type = params.get("type");
  var id = positive(params.get("id"));
  var season = positive(params.get("season"));
  var episode = positive(params.get("episode"));
  var approvedDuration = type === "movie" && ({ 45745: [870, 930], 10378: [580, 630] })[id];
  var target = id && (!unsandboxed || approvedDuration) && (type === "movie" || type === "tv" && season && episode)
    ? { type: type, id: id, season: season, episode: episode } : null;
  var path = target && "/embed/" + type + "/" + id + (type === "tv" ? "/" + season + "/" + episode : "");
  var identity = target && (type === "tv" ? "tv:" + id + ":" + season + ":" + episode : "movie:" + id);
  var frame, timer, first, current, saved, lastWrite = 0;
  var subtitles = window.HorizonIndependentSubtitles.create({
    caption: el("caption"),
    status: function (state) {
      el("captions").setAttribute("aria-pressed", String(state.enabled));
      el("caption-status").textContent = state.loading ? "Loading Horizon subtitles…"
        : state.error ? "Horizon subtitles unavailable for this item." : "";
    }
  });
  subtitles.setTarget(target, false);

  function object(value) {
    return !!value && Object.getPrototypeOf(value) === Object.prototype;
  }
  function positive(value) {
    return (typeof value === "string" || typeof value === "number")
      && /^\d{1,9}$/.test(String(value)) && Number(value) > 0 ? Number(value) : 0;
  }
  function validTime(position, duration) {
    return Number.isFinite(position) && position >= 0 && Number.isFinite(duration)
      && (approvedDuration ? duration >= approvedDuration[0] && duration <= approvedDuration[1]
        : duration >= (type === "tv" ? 600 : 1200) && duration <= 10000000)
      && position <= duration + 0.5;
  }
  function records() {
    try {
      var rows = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(rows) ? rows : [];
    } catch (_error) { return []; }
  }
  function checkpoint(immediate) {
    if (!current || !immediate && Date.now() - lastWrite < CHECKPOINT_MS) return;
    if (saved && saved.position === current.position && saved.duration === current.duration
        && saved.completed === current.completed) return;
    var row = { identity: identity, position: current.position, duration: current.duration,
      completed: current.completed, updatedAt: Date.now() };
    try {
      var rows = records().filter(function (entry) { return entry && entry.identity !== identity; });
      localStorage.setItem(STORAGE_KEY, JSON.stringify([row].concat(rows).slice(0, 50)));
      saved = row;
      lastWrite = row.updatedAt;
    } catch (_error) { /* Playback remains usable when local storage is unavailable. */ }
  }
  function formatTime(seconds) {
    var whole = Math.floor(seconds);
    var remainder = whole % 60;
    return Math.floor(whole / 60) + ":" + (remainder < 10 ? "0" : "") + remainder;
  }
  function status(message) { el("status").textContent = message; }
  function stop() {
    checkpoint(true);
    clearTimeout(timer);
    if (frame) frame.remove();
    frame = null;
    first = null;
    current = null;
    subtitles.clear();
    el("placeholder").hidden = false;
    el("reload").disabled = true;
    el("focus-player").disabled = true;
    el("captions").disabled = true;
    el("timing").textContent = "— / —";
    el("start").textContent = saved && !saved.completed && saved.position > 0 ? "Resume" : "Load player";
  }
  function load() {
    if (!enabled || !target) return;
    stop();
    var url = new URL(ORIGIN + path);
    url.searchParams.set("autoplay", "0");
    var start = saved && !saved.completed ? saved.position : Number(params.get("startAt") || 0);
    if (Number.isFinite(start) && start > 0 && start <= 10000000) {
      url.searchParams.set(saved && !saved.completed ? "resumeAt" : "startAt", String(start));
    }
    frame = document.createElement("iframe");
    frame.title = "VAplayer native playback controls";
    if (!unsandboxed) frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.tabIndex = 0;
    if (unsandboxed) frame.setAttribute("allow", "fullscreen https://vaplayer.ru");
    else frame.setAttribute("allowfullscreen", "");
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.src = url.href;
    frame.addEventListener("error", function () {
      if (this === frame && !current) status("The player frame reported a loading error. Try Reload.");
    });
    el("placeholder").hidden = true;
    el("reload").disabled = false;
    el("focus-player").disabled = false;
    el("captions").disabled = false;
    el("timing").textContent = "— / —";
    status("Waiting for playback. Use the controls in VAplayer.");
    el("stage").insertBefore(frame, el("caption"));
    timer = setTimeout(function () {
      status("No advancing playback reported yet. Check the player or try Reload.");
    }, STARTUP_MS);
  }
  window.addEventListener("message", function (event) {
    if (!frame || !frame.contentWindow || event.source !== frame.contentWindow || event.origin !== ORIGIN) return;
    var message = event.data;
    if (!object(message) || message.type !== "PLAYER_EVENT" || !object(message.data)) return;
    var data = message.data, info = data.player_info, action = data.player_status;
    if (!object(info) || info.mediaType !== type || positive(info.tmdb) !== id
        || type === "tv" && (positive(info.season) !== season || positive(info.episode) !== episode)) return;
    if (["playing", "paused", "seeked", "completed"].indexOf(action) < 0
        || !validTime(data.player_progress, data.player_duration)) return;
    var position = Math.min(data.player_progress, data.player_duration), duration = data.player_duration;
    // The envelope identifies the request. Require an advancing, feature-length
    // timeline before using its clock, and keep this data out of Watch history.
    if (!current) {
      if (action !== "playing") { first = null; return; }
      var prior = first;
      first = { position: position, duration: duration };
      if (!prior || Math.abs(prior.duration - duration) > 1 || position <= prior.position
          || position - prior.position > 15) return;
    } else {
      if (Math.abs(current.duration - duration) > 1) return;
      if (action === "playing" && position < current.position - 0.5) return;
    }
    if (action === "completed" && duration - position > 10) return;
    clearTimeout(timer);
    current = { position: position, duration: duration, completed: action === "completed" };
    el("timing").textContent = formatTime(position) + " / " + formatTime(duration);
    subtitles.update(position, true);
    status({ playing: "Playback advancing", paused: "Paused", seeked: "Seek reported",
      completed: "Playback completed" }[action]);
    checkpoint(action !== "playing");
  });

  function back() {
    stop();
    location.assign("index.html");
  }
  el("start").addEventListener("click", load);
  el("reload").addEventListener("click", load);
  el("back").addEventListener("click", back);
  el("focus-player").addEventListener("click", function () { if (frame) frame.focus(); });
  el("captions").addEventListener("click", function () {
    var activeFrame = frame;
    if (subtitles.state().enabled) { subtitles.setEnabled(false); return; }
    subtitles.load().then(function () {
      if (frame && frame === activeFrame) subtitles.setEnabled(true);
    });
  });
  window.addEventListener("pagehide", stop);
  function readyStatus() {
    status(unsandboxed ? "Ready to load. The provider can open new tabs or redirect." : "Ready to load the sandboxed player.");
  }
  window.addEventListener("pageshow", function (event) {
    if (event.persisted && enabled && target) readyStatus();
  });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) checkpoint(true);
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      var buttons = Array.prototype.slice.call(document.querySelectorAll("nav button:not(:disabled)"));
      var index = buttons.indexOf(document.activeElement);
      event.preventDefault();
      var next = index < 0 ? 0 : Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)));
      if (buttons[next]) buttons[next].focus();
      return;
    }
    var code = event.keyCode || event.which;
    if (["Escape", "Backspace", "GoBack", "BrowserBack"].indexOf(event.key) >= 0
        || [8, 27, 461, 10009].indexOf(code) >= 0) {
      event.preventDefault();
      back();
    }
  });
  if (enabled && target) {
    saved = records().find(function (row) {
      return row && row.identity === identity && validTime(row.position, row.duration);
    });
    el("start").disabled = false;
    if (saved && !saved.completed && saved.position > 0) el("start").textContent = "Resume";
    readyStatus();
  } else if (enabled) {
    status(unsandboxed ? "The isolated lab supports Sintel and Big Buck Bunny." : "Choose a movie ID or an exact TV season and episode in the lab URL.");
  }
})();

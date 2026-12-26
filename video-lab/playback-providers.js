(function (root) {
  "use strict";

  var VIDBOLT_ORIGIN = "https://vidbolt.xyz";
  var LAB_ORIGINS = { vidy: "https://www.vidy.st", vidzen: "https://vidzen.fun" };
  var LAB_LABELS = { vidy: "Vidy", vidzen: "VidZen" };
  var YAPGRID = "yapgrid";
  var VIDBOLT = "vidbolt";
  var PRIMARY = YAPGRID;
  var FALLBACK = YAPGRID;
  var VISIBLE = [VIDBOLT, "vidy", "vidzen", YAPGRID];
  var VIDZEN_SERVERS = ["auto", "hyperion", "proxima", "mars", "jupiter"];

  function positive(value) {
    return typeof value === "number" && isFinite(value) && value > 0
      && value % 1 === 0 && value <= 9007199254740991;
  }
  function finiteNonnegative(value) {
    return typeof value === "number" && isFinite(value) && value >= 0;
  }
  function select(value) {
    return value === VIDBOLT || Object.prototype.hasOwnProperty.call(LAB_ORIGINS, value) ? value : PRIMARY;
  }
  function next(value) {
    var index = VISIBLE.indexOf(value);
    return VISIBLE[(index + 1) % VISIBLE.length];
  }
  function compatible(target) {
    return VISIBLE.slice();
  }
  function label(value) {
    var s = select(value);
    return LAB_LABELS[s] || (s === VIDBOLT ? "VidBolt" : "YapGrid");
  }

  function embedUrl(target, provider, subtitle, pageOrigin, catalog, testMode, startAt, audioLang, server) {
    if (!target || !catalog) return null;
    if (Object.prototype.hasOwnProperty.call(LAB_ORIGINS, provider)) {
      var movie = positive(target.movieId);
      var tv = positive(target.showId) && positive(target.season) && positive(target.episode);
      if (!movie && !tv) return null;
      var id = movie ? target.movieId : target.showId;
      var suffix = tv ? "/" + target.season + "/" + target.episode : "";
      if (provider === "vidy") return LAB_ORIGINS.vidy + (movie ? "/movie/" : "/tv/")
        + id + suffix + "?autoplay=true&nextEpisode=false&episodeSelector=false&autoplayNextEpisode=false"
        + (finiteNonnegative(startAt) && startAt > 0 ? "&progress=" + Math.floor(startAt) : "");
      return LAB_ORIGINS.vidzen + (movie ? "/movie/" + id
        : "/tv/" + id + "/" + target.season + "/" + target.episode)
        + "?autoPlay=true" + (VIDZEN_SERVERS.indexOf(server) > 0 ? "&server=" + server : "")
        + (finiteNonnegative(startAt) && startAt > 0 ? "&startAt=" + Math.floor(startAt) : "");
    }
    var chosen = select(provider);
    if (chosen === YAPGRID) {
      var yapgrid = catalog.embedUrl(target);
      if (!yapgrid) return null;
      if (positive(target.movieId)) return yapgrid;
      if (subtitle === "on") return yapgrid + "?lang=en";
      var origin = pageOrigin && pageOrigin !== "null" ? pageOrigin
        : "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
      return yapgrid + "?sub_url=" + encodeURIComponent(origin + "/empty.vtt")
        + "&sub_lang=en&sub_label=Off";
    }
    var base = VIDBOLT_ORIGIN;
    if (positive(target.movieId)) base += "/movie/" + target.movieId;
    else if (positive(target.showId) && positive(target.season) && positive(target.episode)) {
      base += "/tv/" + target.showId + "/" + target.season + "/" + target.episode;
    } else return null;
    var params = testMode === "autoPlayOff" ? "" : "?autoPlay=true";
    if (finiteNonnegative(startAt)) params += (params ? "&" : "?") + "startAt=" + startAt;
    if (audioLang && audioLang !== "auto") params += (params ? "&" : "?") + "audio=" + encodeURIComponent(audioLang);
    return base + params;
  }

  function positiveInteger(value) {
    if (typeof value === "number") return isFinite(value) && Math.floor(value) === value && value > 0 ? value : null;
    return typeof value === "string" && /^[1-9][0-9]*$/.test(value) ? Number(value) : null;
  }

  function identityIssue(data, target) {
    if (!target) return null;
    var expectedId = positive(target.movieId) ? target.movieId : target.showId;
    var expectedType = positive(target.movieId) ? "movie" : "tv";
    if (data.tmdbId == null) return "missing-tmdbId";
    if (positiveInteger(data.tmdbId) !== expectedId) return "mismatch-tmdbId";
    if (data.mediaType == null) return "missing-mediaType";
    if (data.mediaType !== expectedType) return "mismatch-mediaType";
    if (expectedType === "tv") {
      if (data.season == null) return "missing-season";
      if (positiveInteger(data.season) !== target.season) return "mismatch-season";
      if (data.episode == null) return "missing-episode";
      if (positiveInteger(data.episode) !== target.episode) return "mismatch-episode";
    }
    return null;
  }
  function exactLabFrame(frame, chosen, target) {
    if (!target || typeof frame.src !== "string") return false;
    var movie = positive(target.movieId);
    var tv = positive(target.showId) && positive(target.season) && positive(target.episode);
    if (!movie && !tv) return false;
    var base = LAB_ORIGINS[chosen] + (movie ? "/movie/" + target.movieId
      : "/tv/" + target.showId + "/" + target.season + "/" + target.episode);
    return frame.src.indexOf(base + "?") === 0;
  }

  function acceptEvent(event, frame, provider, target) {
    try {
      var chosen = select(provider);
      if (!event || !frame || !frame.contentWindow || event.source !== frame.contentWindow) return null;

      if (Object.prototype.hasOwnProperty.call(LAB_ORIGINS, chosen)) {
        if (event.origin !== LAB_ORIGINS[chosen]
            && !(chosen === "vidy" && event.origin === "https://vidy.st")) return null;
        var lab = event.data;
        if (chosen === "vidzen") {
          if (!exactLabFrame(frame, chosen, target)) return null;
          if (!lab || typeof lab !== "object" || Array.isArray(lab)) return null;
          // VidZen now answers getStatus with a "playerstatus" event; the older form is kept.
          if (lab.type === "vidzen:status" || lab.type === "vidzen" && lab.event === "playerstatus") {
            if (!finiteNonnegative(lab.currentTime) || !finiteNonnegative(lab.duration)
                || typeof lab.paused !== "boolean") return null;
            return { type: "lab:status", currentTime: lab.currentTime,
              duration: lab.duration, paused: lab.paused, identityVerified: true };
          }
          if (lab.type !== "vidzen" || ["play", "pause", "seeked", "timeupdate", "ended"].indexOf(lab.event) < 0)
            return null;
          if (lab.currentTime !== undefined && !finiteNonnegative(lab.currentTime)
              || lab.duration !== undefined && !finiteNonnegative(lab.duration)) return null;
          return { type: "lab:" + lab.event,
            currentTime: finiteNonnegative(lab.currentTime) ? lab.currentTime : null,
            duration: finiteNonnegative(lab.duration) ? lab.duration : null,
            identityVerified: true };
        }
        if (typeof lab === "string") {
          if (lab.length > 2048) return null;
          try { lab = JSON.parse(lab); } catch (_error) { return null; }
        }
        if (!lab || typeof lab !== "object" || Array.isArray(lab) || lab.type !== "PLAYER_EVENT") return null;
        var payload = lab.data;
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
        var name = payload.event;
        if (["play", "pause", "timeupdate", "ended", "seeked"].indexOf(name) < 0) return null;
        if (identityIssue({ tmdbId: payload.id, mediaType: payload.mediaType || payload.type,
          season: payload.season, episode: payload.episode }, target)) return null;
        var position = payload.currentTime == null ? payload.timestamp : payload.currentTime;
        if ((name === "timeupdate" || name === "seeked")
            && (!finiteNonnegative(position) || !finiteNonnegative(payload.duration))) return null;
        return { type: "lab:" + name,
          currentTime: finiteNonnegative(position) ? position : null,
          duration: finiteNonnegative(payload.duration) ? payload.duration : null,
          identityVerified: exactLabFrame(frame, chosen, target) };
      }

      if (chosen === VIDBOLT) {
        if (event.origin !== VIDBOLT_ORIGIN) return null;
        var b = event.data;
        if (!b || typeof b !== "object" || Array.isArray(b) || typeof b.type !== "string") return null;
        if (["ready", "play", "pause", "ended", "nostream"].indexOf(b.type) >= 0)
          return { type: "vidbolt:" + b.type };
        if (b.type === "timeupdate" && finiteNonnegative(b.time))
          return { type: "vidbolt:timeupdate", currentTime: b.time,
            duration: finiteNonnegative(b.duration) ? b.duration : null };
        if (b.type === "durationchange" && finiteNonnegative(b.duration))
          return { type: "vidbolt:durationchange", duration: b.duration };
        // Passive diagnostics only. The documented mobile-panel API is limited to
        // mobile iframe layouts; never reply with mobile-option on the TV.
        if (b.type === "mobile-panel" && Array.isArray(b.options)) {
          var subtitleOptions = 0;
          var englishOptions = 0;
          var offOptions = 0;
          for (var bi = 0; bi < b.options.length && bi < 99; bi += 1) {
            if (b.options[bi] && typeof b.options[bi] === "object"
                && b.options[bi].option === "subtitles" && b.options[bi].group === "Subtitles") {
              subtitleOptions += 1;
              if (typeof b.options[bi].label === "string" && /\benglish\b/i.test(b.options[bi].label))
                englishOptions += 1;
              if (typeof b.options[bi].label === "string" && /^off$/i.test(b.options[bi].label.trim()))
                offOptions += 1;
            }
          }
          return { type: "vidbolt:mobile-panel", optionCount: Math.min(99, b.options.length),
            subtitleOptionCount: subtitleOptions, englishOptionCount: englishOptions,
            offOptionCount: offOptions };
        }
        return null;
      }

      return null;
    } catch (_error) { return null; }
  }

  function diagnosticRejection(event, frame, provider, target) {
    try {
      var chosen = select(provider);
      if (!event || !frame || !frame.contentWindow) return null;
      if (event.source !== frame.contentWindow) return null;
      if (Object.prototype.hasOwnProperty.call(LAB_ORIGINS, chosen)) {
        if (event.origin !== LAB_ORIGINS[chosen]
            && !(chosen === "vidy" && event.origin === "https://vidy.st")) return "origin";
        if (!exactLabFrame(frame, chosen, target)) return "frame";
        var lab = event.data;
        if (chosen === "vidy" && typeof lab === "string") {
          if (lab.length > 2048) return "shape";
          try { lab = JSON.parse(lab); } catch (_error) { return "shape"; }
        }
        if (!lab || typeof lab !== "object" || Array.isArray(lab)) return "shape";
        if (chosen === "vidy" && lab.type === "MEDIA_DATA") return "media-data";
        if (chosen === "vidy" && lab.type === "PLAYER_EVENT" && lab.data && typeof lab.data === "object") {
          var vIssue = identityIssue({
            tmdbId: lab.data.id, mediaType: lab.data.mediaType || lab.data.type,
            season: lab.data.season, episode: lab.data.episode
          }, target);
          if (vIssue) return "identity:" + vIssue;
        }
        return "shape";
      }
      if (chosen === VIDBOLT) return event.origin === VIDBOLT_ORIGIN ? "envelope" : "origin";
      return null;
    } catch (_error) { return null; }
  }

  function sendCommand(frame, command, args, provider) {
    if (!frame || !frame.contentWindow || typeof frame.contentWindow.postMessage !== "function") return false;
    var chosen = select(provider);

    if (chosen === "vidzen") {
      var vidzenCommand = null;
      if (command === "play" || command === "pause" || command === "getStatus")
        vidzenCommand = { command: command };
      else if (command === "seek" && Array.isArray(args) && args.length === 1
          && finiteNonnegative(args[0])) vidzenCommand = { command: "seek", time: args[0] };
      if (!vidzenCommand) return false;
      try { frame.contentWindow.postMessage(vidzenCommand, LAB_ORIGINS.vidzen); return true; }
      catch (_error) { return false; }
    }

    if (chosen !== VIDBOLT) return false;
    var payload = null;
    if (command === "play" || command === "pause") payload = { type: command };
    else if (command === "seek" && Array.isArray(args) && args.length === 1
        && finiteNonnegative(args[0])) payload = { type: "seek", time: args[0] };
    else if (command === "volume100") payload = { type: "volume", volume: 1 };
    if (!payload) return false;
    try { frame.contentWindow.postMessage(payload, VIDBOLT_ORIGIN); return true; }
    catch (_error) { return false; }
  }

  // Hands the viewer's tap on Horizon to a provider frame that is still loading, by repeating the command until
  // send() says the player has answered. WebKit lets a tap start media for 10 s across fetch() and postMessage()
  // but across no other wait, so there the repeats are paced by local fetches, which never reach the network.
  function relayTap(win, windowMs, send, expired) {
    var url = win.GestureEvent ? win.URL.createObjectURL(new win.Blob([""])) : null;
    var waitedFrom = Date.now(), sentAt = 0;
    function finish(late) { if (url) win.URL.revokeObjectURL(url); if (late) expired(); }
    function step() {
      if (url) win.fetch(url).then(tick, function () { finish(true); });
      else win.setTimeout(tick, 50);
    }
    function tick() {
      var at = Date.now();
      if (at - waitedFrom >= windowMs) { finish(true); return; }
      if (at - sentAt >= 10) { sentAt = at; if (!send()) { finish(false); return; } }
      step();
    }
    step();
  }

  root.HorizonPlaybackProviders = {
    YAPGRID: YAPGRID,
    VIDBOLT: VIDBOLT,
    PRIMARY: PRIMARY,
    FALLBACK: FALLBACK,
    VIDBOLT_ORIGIN: VIDBOLT_ORIGIN,
    LAB_ORIGINS: LAB_ORIGINS,
    vidzenServers: function () { return VIDZEN_SERVERS.slice(); },
    isPlaybackOnly: function (value) { return Object.prototype.hasOwnProperty.call(LAB_ORIGINS, value); },
    select: select,
    next: next,
    compatible: compatible,
    label: label,
    embedUrl: embedUrl,
    acceptEvent: acceptEvent,
    diagnosticRejection: diagnosticRejection,
    sendCommand: sendCommand,
    relayTap: relayTap
  };
})(typeof window !== "undefined" ? window : globalThis);

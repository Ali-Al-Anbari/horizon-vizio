(function (root) {
  "use strict";

  var AVC_AAC = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
  var AVC_MAIN_AAC = 'video/mp4; codecs="avc1.4D401F, mp4a.40.2"';
  var TS_AVC_AAC = 'video/mp2t; codecs="avc1.42E01E, mp4a.40.2"';
  function safeEventValue(value, maxLength) {
    if (typeof value !== "string" || !value || value.length > maxLength
        || /https?:|[\/?=&@]|token|signature|secret|credential/i.test(value)
        || !/^[A-Za-z0-9 _.-]+$/.test(value)) return "(redacted)";
    return value;
  }

  var staticProbeCache = typeof WeakMap === "function" ? new WeakMap() : null;

  function create(host, doc, frame, clock) {
    function labProvider(value) {
      return value === "vidy" || value === "vidzen";
    }
    var mediaSource = host.MediaSource || host.WebKitMediaSource || null;
    var probes = staticProbeCache && host ? staticProbeCache.get(host) : null;
    if (!probes) {
      var video = null;
      try { video = doc.createElement("video"); } catch (_error) { /* Capability unavailable. */ }
      var canPlay = function (type) {
        try {
          if (!video || typeof video.canPlayType !== "function") return "unknown";
          return video.canPlayType(type) || "no";
        } catch (_error) { return "unknown"; }
      };
      var mse = function (type) {
        try {
          if (!mediaSource) return "absent";
          if (typeof mediaSource.isTypeSupported !== "function") return "unknown";
          return mediaSource.isTypeSupported(type) ? "yes" : "no";
        } catch (_error) { return "unknown"; }
      };
      probes = {
        hlsApple: canPlay("application/vnd.apple.mpegurl"),
        hlsAlternate: canPlay("application/x-mpegURL"),
        mseAvc: mse(AVC_AAC),
        mseMain: mse(AVC_MAIN_AAC),
        mseTs: mse(TS_AVC_AAC),
        html5: "MP4 AVC/AAC " + canPlay(AVC_AAC) + "; Main AVC/AAC "
          + canPlay(AVC_MAIN_AAC) + "; AAC " + canPlay('audio/mp4; codecs="mp4a.40.2"'),
        userAgent: host.navigator && typeof host.navigator.userAgent === "string"
          ? host.navigator.userAgent.slice(0, 240) : "unavailable"
      };
      if (staticProbeCache && host) staticProbeCache.set(host, probes);
    }
    function attribute(name) {
      try { return frame && typeof frame.getAttribute === "function" ? frame.getAttribute(name) : null; }
      catch (_error) { return null; }
    }
    function now() {
      return clock.performance && typeof clock.performance.now === "function"
        ? clock.performance.now() : Date.now();
    }
    var hlsApple = probes.hlsApple;
    var hlsAlternate = probes.hlsAlternate;
    var mseAvc = probes.mseAvc;
    var mseMain = probes.mseMain;
    var mseTs = probes.mseTs;
    var html5 = probes.html5;
    var userAgent = probes.userAgent;
    function permissions() {
      var pointer = "unknown";
      try { if (typeof host.getComputedStyle === "function") pointer = host.getComputedStyle(frame).pointerEvents || "unknown"; }
      catch (_error) { /* Optional host probe. */ }
      return "allow: " + (attribute("allow") || "absent")
        + "; fullscreen: " + (frame && (frame.allowFullscreen || attribute("allowfullscreen") !== null) ? "yes" : "no")
        + "; sandbox: " + (attribute("sandbox") === null ? "absent" : "present")
        + "; referrer: " + (attribute("referrerpolicy") || "default")
        + "; pointer events: " + pointer;
    }
    var startedAt = now();
    var provider = "yapgrid";
    var events = [];
    var frameEvents = [];
    var rejectedOrigin = 0;
    var rejectedEnvelope = 0;
    var rejectedEnvelopeType = null;
    var ready = false;
    var play = false;
    // Only these sources post messages the player validates.
    function observed() { return provider === "vidbolt" || labProvider(provider); }
    function elapsedSeconds() { return Math.max(0, Math.floor((now() - startedAt) / 1000)); }
    function logEvent(text) {
      events.push("+" + elapsedSeconds() + "s " + text);
      if (events.length > 6) events.shift();
    }

    function reset(nextProvider) {
      provider = nextProvider;
      startedAt = now();
      events = [];
      frameEvents = [];
      rejectedOrigin = 0;
      rejectedEnvelope = 0;
      rejectedEnvelopeType = null;
      ready = false;
      play = false;
    }
    function recordFrame(kind) {
      if (!observed() || (kind !== "load" && kind !== "error")) return;
      frameEvents.push("+" + elapsedSeconds() + "s iframe " + kind);
      if (frameEvents.length > 4) frameEvents.shift();
    }
    function recordRejected(kind, event) {
      if (provider !== "vidbolt") return;
      if (kind === "origin") rejectedOrigin = Math.min(9999, rejectedOrigin + 1);
      if (kind === "envelope") {
        rejectedEnvelope = Math.min(9999, rejectedEnvelope + 1);
        if (event && event.data) {
          var raw = event.data;
          if (typeof raw === "string") {
            try { raw = JSON.parse(raw); } catch (_e) { rejectedEnvelopeType = "string"; return; }
          }
          if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            var rawType = typeof raw.type === "string" ? raw.type : (typeof raw.event === "string" ? raw.event : null);
            if (rawType) rejectedEnvelopeType = safeEventValue(rawType, 24);
          }
        }
      }
    }
    function record(message) {
      if (!message || !observed()) return;
      var type = message.type || "";
      var prefix = provider === "vidbolt" ? "vidbolt:" : "lab:";
      if (type.indexOf(prefix) !== 0) return;
      var action = type.slice(prefix.length);
      if (action === "ready") ready = true;
      if (action === "play") play = true;
      if (action === "pause" || action === "ended") play = false;
      if (action !== "timeupdate" || !events.length || !/timeupdate$/.test(events[events.length - 1])) logEvent(action);
    }
    function assessment() {
      if (labProvider(provider)) {
        if (play) return "Provider reported play; advancing frames and sound require direct verification. Horizon transport controls are unsupported.";
        if (ready) return "Provider reported ready; video playback and sound remain unverified. Horizon transport controls are unsupported.";
        return "Iframe load alone does not confirm video. Horizon transport controls are unsupported.";
      }
      if (provider === "vidbolt") {
        if (play) return "Provider reported play; visible video and audible sound require TV verification.";
        if (ready) return "Provider reported ready/state; playback and sound remain unverified.";
        return "Awaiting provider signals; iframe load alone does not confirm playback.";
      }
      return "No provider events are collected for this source; verify picture and sound on screen.";
    }
    function snapshot() {
      return {
        userAgent: userAgent,
        mediaSource: (mediaSource ? (host.MediaSource ? "present" : "prefixed") : "absent")
          + "; MSE fMP4 AVC/AAC " + mseAvc
          + "; MSE Main AVC/AAC " + mseMain
          + "; MSE TS AVC/AAC " + mseTs,
        nativeHls: "Apple HLS " + hlsApple + "; x-mpegURL " + hlsAlternate,
        html5: html5,
        permissions: permissions(),
        frameEvents: frameEvents.length ? frameEvents.join(" | ") : "none observed",
        events: events.length ? events.join(" | ") : "none received",
        messageChecks: "Direct-frame ignored: origin " + rejectedOrigin + "; envelope " + rejectedEnvelope
          + (rejectedEnvelopeType ? " (last: " + rejectedEnvelopeType + ")" : ""),
        elapsed: observed() ? elapsedSeconds()
          + "s since iframe launch; confirmed video/audio cannot be observed by Horizon"
          : "Not tracked for this source",
        assessment: assessment(),
      };
    }
    function recordCommand(command) {
      if (provider !== "vidbolt" || typeof command !== "string" || !/^[a-z-]{1,24}$/.test(command)) return;
      logEvent("sent " + command);
    }
    return { reset: reset, record: record, recordFrame: recordFrame, recordCommand: recordCommand,
      recordRejected: recordRejected, snapshot: snapshot };
  }

  root.HorizonPlayerDiagnostics = { create: create };
})(typeof window !== "undefined" ? window : globalThis);

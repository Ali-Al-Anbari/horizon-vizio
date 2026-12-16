// Native Watch hero trailers for desktop and TV.
(function (root) {
  "use strict";
  var DWELL_MS = 3000;
  var SETTLE_MS = 300;
  var GIVE_UP_MS = 25000;

  // volume() gives 0..100, or -1 when trailers are off.
  function create(doc, clock, host, volume) {
    var key = "", video = null, timers = [], generation = 0;

    function later(fn, ms) {
      var timer = clock.setTimeout(fn, ms);
      timers.push(timer);
      return timer;
    }
    function clear() {
      generation += 1;
      timers.forEach(function (timer) { clock.clearTimeout(timer); });
      timers = [];
      host.classList.remove("is-playing");
      if (video) {
        var old = video;
        video = null;
        old.pause();
        old.removeAttribute("src");
        old.load();
        old.remove();
      }
    }
    function stop() { clear(); key = ""; }

    function show(row) {
      var next = row && (row.type === "movie" || row.type === "tv") && /^[1-9][0-9]{0,8}$/.test(String(row.id))
        ? row.type + "/" + row.id : "";
      if (next === key) return;
      stop();
      if (!next || doc.hidden || volume() < 0) return;
      key = next;
      var current = generation, shown = false, framePending = false, stalled;
      function live() { return current === generation; }

      later(function () {
        var media = doc.createElement("video");
        video = media;
        media.tabIndex = -1;
        media.controls = false;
        media.setAttribute("playsinline", "");
        media.preload = "auto";
        media.muted = true;
        ["error", "ended"].forEach(function (event) {
          media.addEventListener(event, function () { if (live()) clear(); });
        });
        media.addEventListener("waiting", function () {
          if (!live()) return;
          host.classList.remove("is-playing");
          if (shown) {
            clock.clearTimeout(stalled);
            stalled = later(function () { if (live()) clear(); }, 8000);
          }
        });
        media.addEventListener("pause", function () {
          if (live() && shown) clear();
        });
        media.addEventListener("playing", function () {
          if (!live()) return;
          clock.clearTimeout(stalled);
          if (framePending) return;
          function reveal() {
            framePending = false;
            if (!live() || media.paused || media.readyState < 2) return;
            shown = true;
            host.classList.add("is-playing");
          }
          framePending = true;
          if (media.requestVideoFrameCallback) media.requestVideoFrameCallback(reveal);
          else later(reveal, 0);
        });
        host.appendChild(media);
        media.src = "/api/hero-trailer/" + next;
      }, SETTLE_MS);
      later(function () {
        var media = video;
        var level = volume(), activation = root.navigator && root.navigator.userActivation;
        if (!media || level < 0) { clear(); return; }
        media.volume = level / 100;
        media.muted = level === 0 || Boolean(activation && !activation.hasBeenActive);
        Promise.resolve(media.play()).catch(function () {
          if (!live()) return;
          if (media.muted) { clear(); return; }
          media.muted = true;
          Promise.resolve(media.play()).catch(function () { if (live()) clear(); });
        });
      }, DWELL_MS);
      later(function () { if (!shown) clear(); }, GIVE_UP_MS);
    }
    return { show: show, stop: stop };
  }

  // Volume preview in Settings. One tone at a time.
  var audio = null, tone = null;
  function beep(level) {
    var Context = root.AudioContext || root.webkitAudioContext;
    if (tone) { try { tone.stop(); } catch (_error) {} tone = null; }
    if (!Context || !level) return;
    try {
      audio = audio || new Context();
      if (audio.state === "suspended") audio.resume();
      var oscillator = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level / 100 * 0.3, at + 0.01);
      gain.gain.linearRampToValueAtTime(0, at + 0.14);
      oscillator.frequency.value = 660;
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.15);
      tone = oscillator;
    } catch (_error) {}
  }
  root.HorizonHeroTrailer = { create: create, beep: beep };
})(typeof window !== "undefined" ? window : globalThis);

// Desktop and TV Watch trailers are primed hidden, then played after the selected focus dwell.
// The viewer has no control over it: no pointer, focus or keys reach the frame.
(function (root) {
  "use strict";
  var SETTLE_MS = 300; // no embed while focus is still moving
  // The hidden frame loads and decodes while it waits, so it is embedded this long before the dwell ends
  // instead of at SETTLE_MS: with a 20 s delay a trailer the viewer scrolls past never costs a frame.
  var PRIME_LEAD_MS = 3000;
  // YouTube draws a centre pause glyph for ~4 s after play. 4000 keeps the artwork up until it has gone.
  var REVEAL_MS = 0;
  var GIVE_UP_MS = 10000;
  var CROP = 100; // px pushed past the top and bottom edges to hide YouTube's title and logo bars

  var ytApiPromise = null;
  function loadYouTubeApi(doc) {
    if (root.YT && root.YT.Player) return Promise.resolve(root.YT);
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise(function (resolve, reject) {
      var prev = root.onYouTubeIframeAPIReady;
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; reject(new Error("YouTube IFrame API timed out")); }
      }, 8000);
      root.onYouTubeIframeAPIReady = function () {
        if (typeof prev === "function") { try { prev(); } catch (_e) {} }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (root.YT && root.YT.Player) resolve(root.YT);
          else reject(new Error("YT.Player missing"));
        }
      };
      var script = doc.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = function () {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error("Failed to load YouTube IFrame API")); }
      };
      (doc.head || doc.body || doc.documentElement).appendChild(script);
    }).catch(function (error) {
      ytApiPromise = null; // a failed load must not stick: playback uses this loader too
      throw error;
    });
    return ytApiPromise;
  }
  root.HorizonLoadYouTubeApi = loadYouTubeApi;

  // resolve(row) gives a promise of a YouTube id or null. volume() gives 0..100, or -1 when trailers are off.
  function create(doc, clock, host, resolve, volume, delaySeconds) {
    var key = "", frame = null, player = null, timers = [], generation = 0;

    function later(fn, ms) { timers.push(clock.setTimeout(fn, ms)); }
    // Removing the frame also cancels its network requests. The key stays, so an ended trailer does not loop.
    function clear() {
      generation += 1;
      timers.forEach(function (timer) { clock.clearTimeout(timer); });
      timers = [];
      host.classList.remove("is-playing");
      if (player) try { player.destroy(); } catch (_error) {}
      if (frame) frame.remove();
      player = frame = null;
    }
    function stop() { clear(); key = ""; }

    function show(row) {
      var next = row && (row.type === "movie" || row.type === "tv") ? row.type + ":" + row.id : "";
      if (next === key) return;
      stop();
      if (!next || doc.hidden || volume() < 0) return;
      key = next;
      var delay = delaySeconds ? Number(delaySeconds()) : 3;
      var dwellMs = (Number.isFinite(delay) ? Math.max(3, Math.min(20, Math.round(delay))) : 3) * 1000;
      var current = generation, due = false, primed = false, asked = false, shown = false, resumes = 0, unmuting = false;
      function live() { return current === generation; }

      function reveal() {
        later(function () {
          if (player.getPlayerState() !== 1) return;
          shown = true;
          host.classList.add("is-playing");
        }, shown ? 0 : REVEAL_MS);
      }
      function start() {
        if (!primed || asked) return;
        asked = true;
        var level = volume(), activation = root.navigator && root.navigator.userActivation;
        // Unmuting before any key press or click would make the browser pause the video.
        unmuting = level > 0 && (!activation || activation.hasBeenActive);
        if (unmuting) { player.setVolume(level); player.unMute(); }
        else player.mute();
        player.playVideo();
        // A blocked unmute can leave it paused without any event (no userActivation API): fall back to muted.
        later(function () {
          var status = player.getPlayerState();
          if (status !== 1 && status !== 3) { player.mute(); player.playVideo(); }
        }, 1000);
      }
      function changed(event) {
        if (!live()) return;
        var status = event.data;
        if (status === 0) { clear(); return; }
        if (status === 1) {
          try { player.unloadModule("captions"); } catch (_error) {}
          if (!asked) {
            primed = true;
            if (!due) { player.pauseVideo(); player.seekTo(0, true); return; }
            start(); // slow boot: it is already playing from the beginning
          }
          reveal();
        } else if (!asked) {
          return;
        } else if (status === 2) {
          // A blocked unmute pauses it without any other signal: retry once muted, not unmuted again.
          if (unmuting && !shown) { unmuting = false; player.mute(); player.playVideo(); return; }
          // A media key paused it. It should just play.
          if (++resumes > 3) { clear(); return; }
          player.playVideo();
        } else if (status === 3) {
          host.classList.remove("is-playing"); // never show the buffering spinner
          later(function () { if (player.getPlayerState() === 3) clear(); }, 8000);
        }
      }
      function embed(id, YT) {
        var width = Math.max(host.clientWidth, (host.clientHeight + 2 * CROP) * 16 / 9), height = width * 9 / 16;
        frame = doc.createElement("iframe");
        frame.tabIndex = -1;
        frame.title = "Trailer";
        frame.allow = "autoplay; encrypted-media";
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.style.width = width + "px";
        frame.style.height = height + "px";
        frame.style.left = (host.clientWidth - width) / 2 + "px";
        frame.style.top = (host.clientHeight - height) / 2 + "px";
        // The nocookie host keeps this player's stored volume apart from the youtube.com playback player.
        frame.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(id)
          + "?enablejsapi=1&controls=0&mute=1&playsinline=1&rel=0&disablekb=1&fs=0&iv_load_policy=3&origin="
          + encodeURIComponent(root.location.origin);
        host.appendChild(frame);
        player = new YT.Player(frame, { events: {
          onReady: function () { if (live()) { player.mute(); player.playVideo(); } },
          onStateChange: changed,
          onError: function () { if (live()) clear(); },
          onAutoplayBlocked: function () { if (live()) { player.mute(); player.playVideo(); } }
        } });
      }

      // Resolution, YouTube API load and embed wait for focus to settle so rapid browsing sends zero requests.
      later(function () {
        if (!live()) return;
        Promise.resolve(resolve(row)).then(function (id) {
          return id && live() ? root.HorizonLoadYouTubeApi(doc).then(function (YT) { return [id, YT]; }) : null;
        }).then(function (found) {
          if (found && live()) embed(found[0], found[1]);
        }).catch(function () {});
      }, Math.max(SETTLE_MS, dwellMs - PRIME_LEAD_MS));
      later(function () { due = true; start(); }, dwellMs);
      later(function () { if (!shown) clear(); }, dwellMs + GIVE_UP_MS);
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

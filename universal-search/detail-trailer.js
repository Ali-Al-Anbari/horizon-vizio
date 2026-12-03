(function (root) {
  "use strict";
  // Blender Foundation's Sintel trailer, distributed as a W3C media example.
  // Add direct sources only when background playback and attribution are permitted.
  var DIRECT = { "movie:45745": "https://media.w3.org/2010/05/sintel/trailer.mp4" };

  function create(doc, clock, host, credit, delayMs) {
    var title, idle, deadline, request, video, frame, youtube;
    var waitMs = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 5000;
    function titleKey(row, arabic) {
      if (!row || ["movie", "tv"].indexOf(row.type) < 0 || !/^[1-9]\d{0,8}$/.test(String(row.id))) return "";
      return row.type + ":" + row.id + ":" + (arabic ? "ar" : "en");
    }
    function clearVideo() {
      clock.clearTimeout(deadline);
      deadline = null;
      var player = youtube;
      var oldFrame = frame;
      youtube = null;
      frame = null;
      if (player) { try { player.destroy(); } catch (_error) {} }
      if (oldFrame) oldFrame.remove();
      if (host && host.parentNode) host.parentNode.classList.remove("has-trailer");
      if (video) {
        var old = video;
        video = null;
        old.pause();
        old.removeAttribute("src");
        old.load();
        old.remove();
      }
      if (credit) credit.hidden = true;
    }
    function embedYouTube(active, id) {
      if (typeof root.HorizonLoadYouTubeApi !== "function") return;
      root.HorizonLoadYouTubeApi(doc).then(function (YT) {
        if (title !== active || doc.hidden || !host) return;
        clearVideo();
        var embed = doc.createElement("iframe");
        var url = new URL("https://www.youtube.com/embed/" + id);
        var params = {
          enablejsapi: "1",
          autoplay: "1",
          mute: "1",
          controls: "0",
          playsinline: "1",
          rel: "0",
          modestbranding: "1",
          iv_load_policy: "3",
          disablekb: "1",
          fs: "0"
        };
        if (root.location && /^https?:$/.test(root.location.protocol)) {
          params.origin = root.location.origin;
          params.widget_referrer = root.location.href;
        }
        url.search = new URLSearchParams(params).toString();
        embed.src = url.href;
        embed.title = "Official trailer on YouTube";
        embed.tabIndex = -1;
        embed.allow = "autoplay; encrypted-media";
        embed.referrerPolicy = "strict-origin-when-cross-origin";
        frame = embed;
        host.appendChild(embed);
        function current() { return title === active && frame === embed; }
        function finish() { if (current()) clearVideo(); }
        deadline = clock.setTimeout(finish, 10000);
        try {
          youtube = new YT.Player(embed, { events: {
            onReady: function (event) {
              if (!current()) return;
              try { event.target.mute(); event.target.playVideo(); } catch (_error) { finish(); }
            },
            onStateChange: function (event) {
              if (!current()) return;
              if (event.data === 1) {
                clock.clearTimeout(deadline);
                if (host.parentNode) host.parentNode.classList.add("has-trailer");
                embed.classList.add("is-playing");
              } else if (event.data === 0 && embed.classList.contains("is-playing")) {
                embed.classList.remove("is-playing");
                clock.clearTimeout(deadline);
                deadline = clock.setTimeout(finish, 300);
              } else if (event.data === 0 || event.data === 2 && embed.classList.contains("is-playing")) finish();
              else if (event.data === 3) {
                clock.clearTimeout(deadline);
                deadline = clock.setTimeout(finish, 10000);
              }
            },
            onError: finish,
            onAutoplayBlocked: finish
          } });
        } catch (_error) { finish(); }
      }).catch(function () {});
    }
    function stop() {
      title = null;
      clock.clearTimeout(idle);
      idle = null;
      if (request) request.abort();
      request = null;
      clearVideo();
    }
    function loadDirect(url, active) {
      if (!url || title !== active || doc.hidden || !host) return;
      clearVideo();
      var media = doc.createElement("video");
      video = media;
      media.muted = true;
      media.defaultMuted = true;
      media.playsInline = true;
      media.preload = "metadata";
      media.addEventListener("playing", function () {
        if (video !== media || title !== active) return;
        clock.clearTimeout(deadline);
        if (credit) credit.hidden = false;
        if (host.parentNode) host.parentNode.classList.add("has-trailer");
        media.classList.add("is-playing");
      });
      function finish() { if (video === media) clearVideo(); }
      media.addEventListener("error", finish);
      media.addEventListener("ended", function () {
        if (video !== media) return;
        media.classList.remove("is-playing");
        clock.clearTimeout(deadline);
        deadline = clock.setTimeout(finish, 300);
      });
      ["waiting", "stalled"].forEach(function (event) {
        media.addEventListener(event, function () {
          if (video !== media) return;
          clock.clearTimeout(deadline);
          deadline = clock.setTimeout(finish, 8000);
        });
      });
      host.appendChild(media);
      media.src = url;
      deadline = clock.setTimeout(finish, 8000);
      try {
        var pending = media.play();
        if (pending && pending.catch) pending.catch(finish);
      } catch (_error) { finish(); }
    }
    function load() {
      idle = null;
      if (!title || doc.hidden) return;
      var active = title;
      var direct = DIRECT[active.type + ":" + active.id];
      if (typeof root.AbortController !== "function" || typeof clock.fetch !== "function") {
        loadDirect(direct, active);
        return;
      }
      var controller = new root.AbortController();
      request = controller;
      var timeout = clock.setTimeout(function () { controller.abort(); }, 5000);
      clock.fetch("/api/trailer/" + active.type + "/" + active.id + (active.arabic ? "?language=ar" : ""), {
        signal: controller.signal,
      }).then(function (response) { return response.ok ? response.json() : null; })
        .then(function (data) {
          if (title !== active || controller.signal.aborted) return;
          if (data && /^[A-Za-z0-9_-]{11}$/.test(data.youtubeId)) embedYouTube(active, data.youtubeId);
          else loadDirect(direct, active);
        }).catch(function () {
          if (title === active) loadDirect(direct, active);
        }).then(function () {
          clock.clearTimeout(timeout);
          if (request === controller) request = null;
        });
    }
    return {
      start: function (row, arabic) {
        var nextKey = titleKey(row, arabic);
        if (!nextKey) { stop(); return; }
        if (title && title.key === nextKey) return;
        stop();
        if (doc.hidden) return;
        title = { type: row.type, id: row.id, arabic: !!arabic, key: nextKey };
        idle = clock.setTimeout(load, waitMs);
      },
      currentKey: function () { return title ? title.key : ""; },
      stop: stop
    };
  }
  root.HorizonDetailTrailer = { create: create };
})(typeof window !== "undefined" ? window : globalThis);

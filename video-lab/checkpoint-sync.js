(function (root) {
  "use strict";
  var ENDPOINT = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev/api/playback-checkpoints/write";
  var SYNC_MS = 60000;
  var RETRIES = [5000, 15000, 30000];

  function create(clock, nav, asset, fromWatch) {
    var token = /^#checkpoint=([a-f0-9]{32})$/.exec(nav.hash || "");
    if (!fromWatch || !token || typeof clock.fetch !== "function") return null;
    var pending = new Map(), inFlight = null, retry = null, attempt = 0, stopped = false;
    var lastStarted = Date.now();
    function onOnline() { attempt = 0; flush(true); }
    if (clock.addEventListener) clock.addEventListener("online", onOnline);

    function remember(record) {
      var sintel = asset === "movie:45745" && record.identity === asset
        && record.provider === "vidrift_native" && Math.abs(record.duration - 889.092) <= 2;
      if (!sintel && record.duration < (asset.indexOf("tv:") === 0 ? 600 : 1200)) return;
      var old = pending.get(record.identity);
      if (!old || old.updatedAt < record.updatedAt) pending.set(record.identity, record);
      if (pending.size > 16) pending.delete(pending.keys().next().value);
    }
    function flush(immediate, final) {
      if (stopped || !pending.size || (!final && (inFlight
          || !immediate && (retry !== null || Date.now() - lastStarted < SYNC_MS)))) return;
      if (retry !== null) { clock.clearTimeout(retry); retry = null; }
      var items = Array.from(pending.values());
      if (inFlight && items.every(function (row) {
        return inFlight.items.some(function (sent) { return sent.identity === row.identity && sent.updatedAt === row.updatedAt; });
      })) return;
      var sending = { items: items };
      inFlight = sending;
      lastStarted = Date.now();
      var deadline;
      var sent = clock.fetch(ENDPOINT, { method: "POST", credentials: "omit", keepalive: true,
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", "X-Horizon-Action": "playback-checkpoint" },
        body: JSON.stringify({ token: token[1], asset: asset, items: items }) });
      var timedOut = new Promise(function (_resolve, reject) {
        deadline = clock.setTimeout(function () { reject(new Error("checkpoint_timeout")); }, 10000);
      });
      Promise.race([sent, timedOut])
        .then(function (response) {
          if (!response.ok) {
            if (response.status === 429 || response.status >= 500) throw new Error("checkpoint_unavailable");
            stopped = true;
            return; // Incompatible versions or rejected data should not keep sending.
          }
          attempt = 0;
          items.forEach(function (item) {
            var latest = pending.get(item.identity);
            if (latest && latest.updatedAt === item.updatedAt) pending.delete(item.identity);
          });
        }).catch(function () {
          if (!stopped && inFlight === sending && attempt < RETRIES.length) {
            retry = clock.setTimeout(function () { retry = null; flush(true); }, RETRIES[attempt++]);
          }
        }).then(function () {
          clock.clearTimeout(deadline);
          if (inFlight === sending) inFlight = null;
        });
    }
    return {
      remember: remember,
      flush: flush,
      stop: function () {
        flush(true, true);
        stopped = true;
        if (retry !== null) clock.clearTimeout(retry);
        if (clock.removeEventListener) clock.removeEventListener("online", onOnline);
      },
      fragment: token[0]
    };
  }

  root.HorizonCheckpointSync = { create: create };
})(typeof window !== "undefined" ? window : globalThis);

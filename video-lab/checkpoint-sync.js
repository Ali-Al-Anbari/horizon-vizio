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
      if (record.duration < (asset.indexOf("tv:") === 0 ? 600 : 1200)) return;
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
      var Controller = clock.AbortController || root.AbortController;
      var controller = typeof Controller === "function" ? new Controller() : null;
      var sent = clock.fetch(ENDPOINT, { method: "POST", credentials: "omit", keepalive: true,
        referrerPolicy: "no-referrer", signal: controller ? controller.signal : undefined,
        headers: { "Content-Type": "application/json", "X-Horizon-Action": "playback-checkpoint" },
        body: JSON.stringify({ token: token[1], asset: asset, items: items }) });
      var timedOut = new Promise(function (_resolve, reject) {
        deadline = clock.setTimeout(function () {
          if (controller) controller.abort(); // a timed-out request must not still arrive after its retry
          reject(new Error("checkpoint_timeout"));
        }, 10000);
      });
      Promise.race([sent, timedOut])
        .then(function (response) {
          if (!response.ok) {
            if (response.status === 429 || response.status >= 500) throw new Error("checkpoint_unavailable");
            // 400/422: this batch was refused (for example one record with a skewed clock). Drop exactly
            // those records so later ones still sync. Anything else (auth, version) ends syncing.
            if (response.status === 400 || response.status === 422) {
              items.forEach(function (item) {
                var latest = pending.get(item.identity);
                if (latest && latest.updatedAt === item.updatedAt) pending.delete(item.identity);
              });
            } else stopped = true;
            return;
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

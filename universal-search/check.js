// Independent of Watch initialization. Only fixed labels and status codes reach the screen.
(function () {
  "use strict";
  var report = document.getElementById("report");
  function storage(name) {
    try {
      var key = "hz-check-" + Date.now();
      var store = window[name];
      store.setItem(key, "1");
      var ok = store.getItem(key) === "1";
      store.removeItem(key);
      return ok ? "ok" : "failed";
    } catch (_) { return "blocked"; }
  }
  var app = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  var data = {
    Mode: app ? "installed" : "browser",
    Network: navigator.onLine ? "online" : "offline",
    Local: storage("localStorage"),
    Session: storage("sessionStorage"),
    Worker: navigator.serviceWorker && navigator.serviceWorker.controller ? "active" : "none",
    HLS: document.createElement("video").canPlayType("application/vnd.apple.mpegurl") || "no native support"
  };
  function show() {
    report.textContent = Object.keys(data).map(function (key) { return key + "  " + data[key]; }).join("\n");
  }
  async function probe(label, path, expected) {
    data[label] = "checking…";
    show();
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 9000);
    try {
      var response = await fetch(path, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        var status = await response.json().catch(function () { return null; }); // a firewall answers in HTML
        data[label] = label === "Video Lab" && (response.status === 401 || response.status === 403) && status && status.code === "not_authorized"
          ? "unpaired" : "HTTP " + response.status;
      } else {
        data[label] = expected(await response.text()) ? "ok" : "unexpected response";
      }
    } catch (error) {
      data[label] = controller.signal.aborted ? "timeout" : error instanceof SyntaxError ? "invalid response" : "network error";
    } finally {
      clearTimeout(timer);
      show();
    }
  }
  probe("Watch", "/", function (body) { return body.includes("mobile.js") && body.includes("search.js"); });
  probe("Catalog", "/api/search?q=Sintel&type=movie", function (body) { return Array.isArray(JSON.parse(body).results); });
  probe("Player", "/lab/player-overlay.html", function (body) { return body.includes("player-shell"); });
  probe("Video Lab", "/lab/api/pair/session", function (body) { return JSON.parse(body).state === "paired"; });
})();

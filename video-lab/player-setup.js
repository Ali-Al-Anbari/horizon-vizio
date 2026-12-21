(function () {
  "use strict";
  var start = document.getElementById("start");
  var code = document.getElementById("code");
  var status = document.getElementById("status");
  var link = document.getElementById("continue");
  var timer = null;
  var active = false;
  var inWatch = /^\/lab\//.test(location.pathname);
  if (inWatch) {
    document.getElementById("setup-description").textContent = "Connect Video Lab for subtitles and additional anime sources. This app needs cookies to stay paired.";
    var back = document.getElementById("setup-back");
    back.href = "/";
    back.textContent = "Back to Horizon";
    link.href = "/";
    link.textContent = "Return to Horizon";
  }
  try {
    var returnPath = sessionStorage.getItem("horizon_video_lab_pair_return_v1");
    var destination = returnPath && new URL(returnPath, location.href);
    if (returnPath && returnPath.length <= 1000 && destination.origin === location.origin
        && /^(\/lab)?\/player-overlay(\.html)?$/.test(destination.pathname)) {
      link.textContent = "Open player";
      // Keep the Watch checkpoint capability so progress still syncs after pairing.
      link.href = destination.pathname + destination.search
        + (/^#checkpoint=[a-f0-9]{32}$/.test(destination.hash) ? destination.hash : "");
      link.addEventListener("click", function () {
        sessionStorage.removeItem("horizon_video_lab_pair_return_v1");
      });
    }
  } catch (_error) { /* The default player link remains available. */ }
  function api(path, post) {
    return fetch(path, { method: post ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
      headers: post ? { "X-Horizon-Action": "pair" } : {} }).then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok) throw new Error(data.code || "request_failed");
        return data;
      });
    });
  }
  function paired() {
    active = false;
    if (timer) clearTimeout(timer);
    start.hidden = true;
    code.textContent = "";
    status.textContent = "This Video Lab is paired. You can open the player.";
    link.hidden = false;
    link.focus();
  }
  function poll() {
    if (!active) return;
    api("api/pair/status", true).then(function (result) {
      if (result.state === "paired" && inWatch) {
        api("api/pair/session", false).then(paired, function (error) {
          active = false;
          code.textContent = "";
          status.textContent = error.message === "not_authorized"
            ? "Approval received, but the session cookie is missing. Check cookie settings before retrying."
            : "Could not verify approval. Reopen this page when connected.";
        });
      } else if (result.state === "paired") paired();
      else if (result.state === "pending" || result.state === "approved") {
        status.textContent = "Waiting for owner approval…";
        timer = setTimeout(poll, 2000);
      } else { active = false; status.textContent = "Pairing ended. Request a new code."; }
    }, function () {
      if (inWatch) status.textContent = "Cannot check approval. Retrying…";
      timer = setTimeout(poll, 3000);
    });
  }
  start.addEventListener("click", function () {
    if (active) return;
    active = true;
    api("api/pair/start", true).then(function (result) {
      code.textContent = result.code;
      status.textContent = "Waiting for owner approval…";
      timer = setTimeout(poll, 1500);
    }, function (error) { active = false; status.textContent = "Pairing failed: " + error.message; });
  });
  api("api/pair/session", false).then(paired, function (error) {
    if (active) return;
    status.textContent = inWatch && error.message !== "not_authorized"
      ? "Could not check Video Lab. Check your connection and try again." : "Press Show pairing code to begin.";
    start.focus();
  });
  if (inWatch) window.addEventListener("pageshow", function (event) { if (event.persisted) location.reload(); });
  window.addEventListener("pagehide", function () { active = false; if (timer) clearTimeout(timer); });
})();

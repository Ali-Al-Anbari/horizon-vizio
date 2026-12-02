(function (root) {
  "use strict";

  var base = "/api/vidrift-native/";
  var approvedOrigin = "https://o1.saltmeadow.link";

  function available(clock) {
    return clock.fetch(base + "availability", { cache: "no-store", credentials: "same-origin" })
      .then(function (response) { return response.status === 200; }, function () { return false; });
  }

  function resolve(clock, signal) {
    return clock.fetch(base + "ticket", {
      method: "POST", cache: "no-store", credentials: "same-origin", signal: signal,
      headers: { "Content-Type": "application/json", "X-Horizon-Action": "vidrift-native" },
      body: JSON.stringify({ id: "45745", delivery: "direct" })
    }).then(function (response) {
      if (!response.ok) throw new Error("source");
      return response.json();
    }).then(function (result) {
      var source = new URL(result.source);
      if (source.origin !== approvedOrigin || source.username || source.password || source.hash
          || result.delivery !== "direct" || !validDuration(result.duration)) throw new Error("source");
      return source.href;
    });
  }

  function validDuration(duration) {
    return Number.isFinite(duration) && Math.abs(duration - 889.092) <= 2;
  }

  root.HorizonVidRiftSource = { available: available, resolve: resolve, validDuration: validDuration };
})(typeof window !== "undefined" ? window : globalThis);

// Scripts only some launches need. They are written while the page is still parsing, so they keep their
// place in the deferred order, and an English launch never downloads them. search.js reloads the page
// when the library is switched to Arabic without them.
(function (root) {
  "use strict";
  var ARABIC = ["roya-catalog.js?v=lg-3", "arabic-search-engine.js?v=ar-3", "arabic-catalog.js?v=lg-4",
    "arabic-providers.js?v=lg-7", "watch-i18n.js?v=5", "lg-webos-adapter.js?v=lg-23"];
  var MOCK = ["mock-data.js", "watch-performance.js?v=hero-test-2"];
  // Al-Sabea and the 9,000,000 range are Roya's own title ids, not TMDB's.
  function royaId(id) { return id === 901714 || id > 9000000 && id < 9999999; }
  function stored(key) {
    try { return JSON.parse(root.localStorage.getItem(key)); } catch (_error) { return null; }
  }
  function needsArabic(search) {
    var pref = stored("horizon-watch-content-library-v1");
    var mobile = !!(root.HorizonWatchMobile && root.HorizonWatchMobile.enabled);
    if (!mobile && pref && pref.version === 1 && pref.mode === "arabic") return true;
    // English history can still hold a title only the Arabic player resumes.
    var history = stored("horizon-universal-search-history-v1");
    var rows = history && Array.isArray(history.items) ? history.items : [];
    // search.js imports rows handed over by Vizio Home only after this has run.
    var handed = /^#watch-import=(.*)/.exec(root.location.hash || "");
    try { if (handed) rows = rows.concat(JSON.parse(decodeURIComponent(handed[1])).items || []); }
    catch (_error) { /* search.js ignores a damaged link too. */ }
    var link = /[?&]id=([0-9]+)/.exec(search);
    return !!link && royaId(Number(link[1])) || rows.some(function (row) {
      return !!row && row.section !== "arabic" && (royaId(Number(row.id))
        || !!row.progress && (row.progress.provider === "roya_tv" || row.progress.provider === "akwam_relay"));
    });
  }
  var location = root.location;
  var files = [];
  if ((location.hostname === "localhost" || location.hostname === "127.0.0.1") && /[?&]mock=1(&|$)/.test(location.search))
    files = files.concat(MOCK);
  if (needsArabic(location.search)) files = files.concat(ARABIC);
  if (files.length) root.document.write(files.map(function (file) {
    return '<script src="' + file + '" defer></' + 'script>';
  }).join(""));
})(window);

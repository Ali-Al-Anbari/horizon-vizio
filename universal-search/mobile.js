// Horizon Watch mobile presentation: runs synchronously in <head>, before search.js.
(function (root) {
  "use strict";
  var doc = root.document, nav = root.navigator || {}, ua = nav.userAgent || "";
  var tv = /Vizio|SmartCast|Web0S|webOS|SmartTV|NetCast|Tizen|HbbTV|CrKey|BRAVIA|AFT[A-Z]|Android ?TV|Google ?TV/i.test(ua)
    || /(?:^\?|&)lg=1(?:&|$)/.test(root.location.search);
  var coarse = !!(root.matchMedia && root.matchMedia("(pointer: coarse)").matches
    && !root.matchMedia("(pointer: fine)").matches);
  // Android TV boxes often name only their model, but unlike phones and tablets they have no touch screen.
  var mobile = !tv && (coarse || /iPhone|iPad|iPod/i.test(ua) || (/Android/i.test(ua) && nav.maxTouchPoints !== 0));
  root.HorizonWatchMobile = { enabled: mobile };
  if (!mobile) return;
  doc.documentElement.classList.add("hz-mobile");

  if (nav.standalone) doc.documentElement.classList.add("hz-installed");

  function get(id) { return doc.getElementById(id); }
  // Regroup existing controls before search.js binds and localizes them; listeners travel with the nodes.
  function arrange() {
    var view = get("watch-view"), scroller = get("watch-rows-scroll"), hero = get("watch-hero");
    if (!view || !scroller || !hero || get("m-tabs")) return;
    var tabs = doc.createElement("nav");
    tabs.id = "m-tabs"; tabs.className = "m-tabs"; tabs.setAttribute("aria-label", "Browse");
    var home = get("watch-toggle"), forYou = doc.createElement("button");
    forYou.type = "button"; forYou.className = "m-tab"; forYou.dataset.focus = "";
    forYou.textContent = "For You";
    forYou.addEventListener("click", function () { home.click(); });
    function mirror() { forYou.classList.toggle("is-current", home.classList.contains("is-current")); }
    new root.MutationObserver(mirror).observe(home, { attributes: true, attributeFilter: ["class"] });
    mirror();
    tabs.appendChild(forYou);
    ["tv-toggle", "movies-toggle", "discover-toggle"].forEach(function (id) {
      var tab = get(id); if (tab) { tab.classList.add("m-tab"); tabs.appendChild(tab); }
    });
    var brand = doc.createElement("div");
    brand.className = "m-brand"; brand.setAttribute("aria-hidden", "true");
    brand.textContent = "HORIZON";
    var bar = doc.createElement("div");
    bar.className = "m-topbar"; bar.appendChild(brand); bar.appendChild(tabs);
    view.insertBefore(bar, view.firstChild);
    scroller.insertBefore(hero, scroller.firstChild);
    // Keep the sheet above the scrolling shelves and the bottom bar.
    var menu = get("watch-filter-menu");
    var dismiss = doc.createElement("button");
    dismiss.type = "button"; dismiss.className = "m-dismiss";
    dismiss.setAttribute("aria-label", "Close filters");
    view.appendChild(menu);
    view.appendChild(dismiss);
    var about = doc.querySelector(".settings-about-card");
    about.querySelector(".settings-version-tag").textContent = "Horizon Watch · Mobile";
    var check = doc.createElement("a");
    check.href = "/check.html"; check.textContent = "Check this device";
    about.appendChild(check);
    scroller.addEventListener("scroll", function () {
      bar.classList.toggle("is-solid", scroller.scrollTop > hero.offsetHeight - 160);
    }, { passive: true });
  }
  if (doc.readyState === "loading") {
    // "interactive" fires after parsing and before deferred scripts run.
    doc.addEventListener("readystatechange", function once() {
      if (doc.readyState !== "loading") { doc.removeEventListener("readystatechange", once); arrange(); }
    });
  } else arrange();

  // The app never scrolls the document itself. iOS pans it to reveal a focused field (and on rotation or
  // resume) and can leave that offset behind, which lifts the fixed bottom navigation. Undo it.
  var settleTimer;
  function settle() {
    root.clearTimeout(settleTimer);
    settleTimer = root.setTimeout(function () {
      var field = doc.activeElement;
      if (field && /^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName)) return; // keyboard is open
      if (root.scrollX || root.scrollY) root.scrollTo(0, 0);
    }, 120);
  }
  ["focusout", "orientationchange", "resize", "pageshow", "scroll"].forEach(function (name) {
    root.addEventListener(name, settle, { passive: true });
  });
  doc.addEventListener("visibilitychange", settle);
  if (root.visualViewport) root.visualViewport.addEventListener("resize", settle);

  if ("serviceWorker" in nav && (root.location.protocol === "https:" || root.location.hostname === "localhost")) {
    root.addEventListener("load", function () {
      nav.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(function () {});
    });
  }
})(window);

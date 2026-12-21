(function (root) {
  "use strict";

  // The in-player episode drawer. Playback keeps running behind it.
  function create(options) {
    var doc = options.doc;
    var get = function (id) { return doc.getElementById(id); };
    var panel = get("episode-menu");
    var list = get("episode-menu-list");
    var catalog = options.catalog;
    var current = options.current;
    var seasons = [];
    var shown = current.season;
    var rows = [];
    var token = 0;
    var open = false;
    var menuAbort = null;
    function abortMenu() {
      if (menuAbort) { try { menuAbort.abort(); } catch (_e) {} menuAbort = null; }
    }

    function make(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }
    function focusRow(index) {
      var button = rows[Math.max(0, Math.min(rows.length - 1, index))];
      if (!button) return;
      try { button.focus({ preventScroll: true }); }
      catch (_error) { button.focus(); }
      // Keep the focused episode mid-list so its neighbors stay visible.
      var box = list.getBoundingClientRect(), item = button.getBoundingClientRect();
      list.scrollTop += item.top - box.top - (box.height - item.height) / 2;
    }
    function action(label, run) {
      var button = make("button", "episode-action", label);
      button.type = "button";
      button.addEventListener("click", run);
      var item = make("li");
      item.appendChild(button);
      list.appendChild(item);
      rows.push(button);
    }
    function status(text) { get("episode-menu-status").textContent = text; }
    function header() {
      get("episode-menu-title").textContent = "Season " + shown;
      var at = seasons.indexOf(shown);
      get("episode-season-previous").disabled = at <= 0;
      get("episode-season-next").disabled = at < 0 || at >= seasons.length - 1;
    }
    function facts(episode, saved, playing) {
      var parts = [];
      if (playing) parts.push("Now playing");
      if (saved && saved.completed) parts.push("Watched");
      else if (saved && saved.duration > saved.position) {
        parts.push(Math.max(1, Math.ceil((saved.duration - saved.position) / 60)) + " min left");
      } else if (episode.runtime) parts.push(episode.runtime + " min");
      var date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(episode.date || "");
      if (date) parts.push(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        [Number(date[2]) - 1] + " " + Number(date[3]) + ", " + date[1]);
      return parts.join(" · ");
    }
    function row(episode) {
      var playing = shown === current.season && episode.number === current.episode;
      var saved = options.progress(shown, episode.number);
      var button = make("button", "episode-row" + (playing ? " is-playing" : ""));
      button.type = "button";
      if (playing) button.setAttribute("aria-current", "true");
      var art = make("span", "episode-thumb", String(episode.number));
      if (/^\/[a-zA-Z0-9._-]+$/.test(episode.still || "")) {
        var image = make("img");
        image.alt = "";
        image.setAttribute("loading", "lazy");
        image.addEventListener("error", function () { if (image.parentNode) image.parentNode.removeChild(image); });
        image.src = "https://image.tmdb.org/t/p/w300" + episode.still;
        art.appendChild(image);
      }
      if (saved && (saved.completed || saved.duration > 0 && saved.position > 0)) {
        var bar = make("span", "episode-bar"), fill = make("span");
        fill.style.width = (saved.completed ? 100 : Math.min(100, saved.position / saved.duration * 100)) + "%";
        bar.appendChild(fill);
        art.appendChild(bar);
      }
      var copy = make("span", "episode-copy");
      copy.appendChild(make("strong", "", episode.number + ". " + (episode.title || "Episode " + episode.number)));
      copy.appendChild(make("small", "", facts(episode, saved, playing)));
      if (episode.overview) copy.appendChild(make("span", "episode-overview", episode.overview));
      button.appendChild(art);
      button.appendChild(copy);
      button.addEventListener("click", function () {
        if (playing) options.onClose();
        else options.onSelect({ showId: current.showId, season: shown, episode: episode.number,
          title: episode.title || null });
      });
      var item = make("li");
      item.appendChild(button);
      list.appendChild(item);
      rows.push(button);
    }
    function failed(number, request) {
      if (!open || request !== token) return;
      status("Episodes could not be loaded.");
      action("Try again", function () { show(number); });
      action("Open the list in Watch", options.onFallback);
      focusRow(0);
    }
    function show(number) {
      var request = ++token;
      abortMenu();
      menuAbort = typeof AbortController === "function" ? new AbortController() : null;
      var sig = menuAbort ? menuAbort.signal : undefined;
      shown = number;
      rows = [];
      list.textContent = "";
      header();
      status("Loading episodes…");
      // Something inside the drawer holds focus while the list is empty.
      panel.focus();
      var listed = seasons.length ? Promise.resolve(seasons) : catalog.seasons(sig);
      return listed.then(function (numbers) {
        if (!open || request !== token) return;
        seasons = numbers;
        header();
        return catalog.season(number, sig).then(function (episodes) {
          if (!open || request !== token) return;
          status(episodes.length ? "" : "No episodes have aired in this season yet.");
          var start = 0;
          episodes.forEach(function (episode, index) {
            if (number === current.season && episode.number === current.episode) start = index;
            row(episode);
          });
          focusRow(start);
        });
      }).catch(function (err) {
        if (err && err.name === "AbortError") return;
        failed(number, request);
      });
    }
    function step(direction) {
      var next = seasons[seasons.indexOf(shown) + direction];
      if (next !== undefined) show(next);
    }
    get("episode-season-previous").addEventListener("click", function () { step(-1); });
    get("episode-season-next").addEventListener("click", function () { step(1); });
    return {
      isOpen: function () { return open; },
      open: function () {
        open = true;
        panel.hidden = false;
        show(current.season);
      },
      close: function () {
        open = false;
        token += 1;
        abortMenu();
        panel.hidden = true;
        list.textContent = "";
        rows = [];
      },
      key: function (name, repeat) {
        if (name === "ArrowUp" || name === "ArrowDown") {
          var at = rows.indexOf(doc.activeElement);
          focusRow(at < 0 ? 0 : at + (name === "ArrowDown" ? 1 : -1));
        } else if (repeat) return;
        else if (name === "ArrowLeft") step(-1);
        else if (name === "ArrowRight") step(1);
        else if (name === "Back") options.onClose();
        else if (name === "OK" && rows.indexOf(doc.activeElement) >= 0) doc.activeElement.click();
      }
    };
  }

  root.HorizonEpisodeMenu = { create: create };
})(typeof window !== "undefined" ? window : globalThis);

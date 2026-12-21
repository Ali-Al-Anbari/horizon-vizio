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
    var episodes = [], win = null;
    // A season of hundreds of episodes attaches a window around the one playing and grows it near either edge.
    var WINDOW_MIN = 60, WINDOW_SPAN = 40, WINDOW_LEAD = 12, WINDOW_CHUNK = 30, WINDOW_EDGE = 8, WINDOW_MAX = 100;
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
    function row(episode, read) {
      var playing = shown === current.season && episode.number === current.episode;
      var saved = read(shown, episode.number);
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
      return item;
    }
    // One read of the saved progress serves every row of a render.
    function progressReader() {
      return options.progressReader ? options.progressReader() : options.progress;
    }
    function addRows(from, to, atStart) {
      var read = progressReader(), frag = doc.createDocumentFragment(), made = [];
      for (var i = from; i < to; i += 1) {
        var item = row(episodes[i], read);
        frag.appendChild(item);
        made.push(item.firstChild);
      }
      if (atStart) {
        var height = list.scrollHeight;
        list.insertBefore(frag, list.firstChild);
        rows = made.concat(rows);
        list.scrollTop += list.scrollHeight - height; // the rows on screen do not move
      } else {
        list.appendChild(frag);
        rows = rows.concat(made);
      }
    }
    // Past WINDOW_MAX rows, detach from the far end; never the focused row or anything beyond it.
    function trim(fromStart) {
      var removed = 0;
      while (rows.length > WINDOW_MAX) {
        var button = rows[fromStart ? 0 : rows.length - 1];
        if (button === doc.activeElement) break;
        list.removeChild(button.parentNode);
        if (fromStart) rows.shift(); else rows.pop();
        removed += 1;
      }
      return removed;
    }
    function grow(forward) {
      if (!win) return false;
      if (forward) {
        if (win.end >= episodes.length) return false;
        var to = Math.min(episodes.length, win.end + WINDOW_CHUNK);
        addRows(win.end, to, false);
        win.end = to;
        var top = list.scrollTop, full = list.scrollHeight, dropped = trim(true);
        if (dropped) {
          win.start += dropped;
          list.scrollTop = top - (full - list.scrollHeight); // the rows on screen do not move
        }
      } else {
        if (win.start <= 0) return false;
        var from = Math.max(0, win.start - WINDOW_CHUNK);
        addRows(from, win.start, true);
        win.start = from;
        win.end -= trim(false);
      }
      return true;
    }
    function growToScroll() {
      if (!win) return;
      if (list.scrollTop + list.clientHeight > list.scrollHeight - list.clientHeight) grow(true);
      if (list.scrollTop < list.clientHeight) grow(false);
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
      episodes = [];
      win = null;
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
        return catalog.season(number, sig).then(function (loaded) {
          if (!open || request !== token) return;
          episodes = loaded;
          status(episodes.length ? "" : "No episodes have aired in this season yet.");
          var start = 0, from = 0, to = episodes.length;
          episodes.forEach(function (episode, index) {
            if (number === current.season && episode.number === current.episode) start = index;
          });
          if (to > WINDOW_MIN) {
            from = Math.max(0, Math.min(start - WINDOW_LEAD, to - WINDOW_SPAN));
            to = Math.min(to, from + WINDOW_SPAN);
            win = { start: from, end: to };
          }
          addRows(from, to, false);
          focusRow(start - from);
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
    list.addEventListener("scroll", growToScroll);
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
        episodes = [];
        win = null;
      },
      key: function (name, repeat) {
        if (name === "ArrowUp" || name === "ArrowDown") {
          var at = rows.indexOf(doc.activeElement), down = name === "ArrowDown";
          if (win && at >= 0 && (down ? at > rows.length - WINDOW_EDGE : at < WINDOW_EDGE) && grow(down))
            at = rows.indexOf(doc.activeElement);
          focusRow(at < 0 ? 0 : at + (down ? 1 : -1));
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

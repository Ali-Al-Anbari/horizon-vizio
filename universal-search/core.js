(function (root) {
  "use strict";
  var PLAYER_ORIGIN = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
  var LAUNCHER_ORIGIN = "https://horizon-vizio.ali-al-anbari.workers.dev";
  var HISTORY_KEY = "horizon-universal-search-history-v1";
  var PREFS_KEY = "horizon-universal-search-providers-v1";
  var SUBTITLE_KEY = "horizon-watch-subtitles-v1";
  var CONTENT_LIBRARY_KEY = "horizon-watch-content-library-v1";
  var CONTROL_SHADING_KEY = "horizon-watch-control-shading-v1";
  var CONTROL_SHADING_DEFAULT = "standard";
  var CONTROL_SHADING_OPTIONS = [
    { id: "off", label: "Off", detail: "0% / 0%", top: 0, bottom: 0 },
    { id: "minimal", label: "Minimal", detail: "5% / 5%", top: 5, bottom: 5 },
    { id: "light", label: "Light", detail: "8% / 8%", top: 8, bottom: 8 },
    { id: "subtle", label: "Subtle", detail: "10% / 10%", top: 10, bottom: 10 },
    { id: "medium", label: "Medium", detail: "12% / 15%", top: 12, bottom: 15 },
    { id: "standard", label: "Standard", detail: "15% / 20%", top: 15, bottom: 20 },
    { id: "strong", label: "Strong", detail: "20% / 25%", top: 20, bottom: 25 },
    { id: "maximum", label: "Maximum", detail: "25% / 35%", top: 25, bottom: 35 }
  ];
  var STATE_KEY = "horizon-universal-search-view-v1";
  var HANDOFF_KEY = "horizon-watch-player-handoff-v1";
  var BROWSED_SEASONS_KEY = "horizon-watch-browsed-seasons-v1";
  var EPISODE_CATALOG_KEY = "horizon-watch-episode-catalog-v1";
  var HIDDEN_CONTINUE_KEY = "horizon-watch-hidden-continue-v1";
  var CHECKPOINT_ACCESS_KEY = "horizon-watch-checkpoint-access-v1";
  var HISTORY_BACKUP_KEY = "horizon-universal-search-history-backup-v1";
  var HISTORY_DELETIONS_KEY = "horizon-watch-history-deletions-v1";
  var ACTIVE_EPISODES_KEY = "horizon-watch-active-episodes-v1";
  var MAX_CATALOG_SHOWS = 120;
  var MAX_CATALOG_SEASON_EPISODES = 2000;
  var MAX_CATALOG_TOTAL_EPISODES = 5000;
  var MAX_BROWSED_SEASONS = 200;
  var MAX_ACTIVE_EPISODES = 200;
  var MAX_HIDDEN_CONTINUE = 200;
  var MAX_HISTORY_DELETIONS = 300;
  var storageParseCache = typeof WeakMap === "function" ? new WeakMap() : null;
  function readCached(storage, key, parser, fallback) {
    if (!storage || typeof storage.getItem !== "function") return fallback();
    var raw;
    try { raw = storage.getItem(key); } catch (_error) { return fallback(); }
    if (!raw) return fallback();
    var bucket = storageParseCache ? storageParseCache.get(storage) : null;
    if (bucket && bucket[key] && bucket[key].raw === raw) return bucket[key].value;
    var value;
    try { value = parser(raw); } catch (_error) { return fallback(); }
    if (storageParseCache) {
      if (!bucket) { bucket = Object.create(null); storageParseCache.set(storage, bucket); }
      bucket[key] = { raw: raw, value: value };
    }
    return value;
  }
  function cloneRow(row) {
    if (!row) return row;
    var copy = Object.assign({}, row);
    if (row.progress) copy.progress = Object.assign({}, row.progress);
    return copy;
  }
  function pruneMapByTimestamp(map, maxEntries) {
    var keys = Object.keys(map);
    if (keys.length <= maxEntries) return map;
    keys.sort(function (a, b) {
      return (Number.isFinite(map[b]) ? map[b] : 0) - (Number.isFinite(map[a]) ? map[a] : 0);
    });
    var pruned = {};
    for (var i = 0; i < maxEntries; i += 1) pruned[keys[i]] = map[keys[i]];
    return pruned;
  }
  function pruneShowsByAt(shows, maxEntries) {
    var keys = Object.keys(shows);
    if (keys.length <= maxEntries) return shows;
    keys.sort(function (a, b) {
      var aAt = shows[a] && Number.isFinite(shows[a].at) ? shows[a].at : 0;
      var bAt = shows[b] && Number.isFinite(shows[b].at) ? shows[b].at : 0;
      return bAt - aAt;
    });
    var pruned = {};
    for (var i = 0; i < maxEntries; i += 1) pruned[keys[i]] = shows[keys[i]];
    return pruned;
  }
  function pruneMapByRecency(map, maxEntries) {
    var keys = Object.keys(map);
    if (keys.length <= maxEntries) return map;
    var pruned = {};
    for (var i = keys.length - maxEntries; i < keys.length; i += 1) pruned[keys[i]] = map[keys[i]];
    return pruned;
  }
  var APP_NAMES = { "Amazon Prime Video": "Prime Video", "Disney Plus": "Disney+",
    "Plex": "Plex", "YouTube": "YouTube" };
  function positive(value) { return typeof value === "number" && isFinite(value) && value % 1 === 0
    && value > 0 && value <= 999999999; }
  function validSeason(value) { return typeof value === "number" && isFinite(value) && value % 1 === 0
    && value >= 0 && value <= 10000; }
  function safeText(value, max) { return typeof value === "string" ? value.slice(0, max) : ""; }
  function progressRecord(value) {
    if (!value || typeof value !== "object") return null;
    var position = Number(value.position), duration = Number(value.duration), updatedAt = Number(value.updatedAt);
    if (!Number.isFinite(position) || position <= 0 || !Number.isFinite(duration) || duration <= 0 || duration > 10000000
        || position > duration + 2 || !Number.isFinite(updatedAt) || updatedAt <= 0
        || updatedAt > 8640000000000000
        || ["vidbolt", "vidy", "stellar", "vidzen", "kototv", "strm", "megaplay", "roya_tv", "youtube_official", "archive_pd", "akwam_relay"].indexOf(value.provider) < 0
        || ["vidbolt", "roya_tv", "youtube_official", "archive_pd", "akwam_relay"].indexOf(value.provider) < 0 && duration < 600) return null;
    return { position: Math.min(position, duration), duration: duration, updatedAt: updatedAt,
      provider: value.provider, completed: value.completed === true };
  }
  function validHandoff(saved, returned, type, now) {
    return !!(saved && returned && /^[A-Za-z0-9_-]{8,80}$/.test(saved.token || "")
      && saved.token === returned.handoff && saved.type === type && saved.id === returned.id
      && (type !== "tv" || positive(returned.season) && positive(returned.episode)
        && (saved.season === returned.season && saved.episode === returned.episode
          || Array.isArray(returned.episodeTrail) && returned.episodeTrail.some(function (entry) {
            return entry.season === saved.season && entry.episode === saved.episode;
          })))
      && Number.isFinite(saved.at) && now - saved.at >= 0 && now - saved.at <= 86400000);
  }
  function imagePath(path) { return typeof path === "string" && /^\/[a-zA-Z0-9._-]{1,90}$/.test(path) ? path : null; }
  function item(type, id, title, season, episode, subtitle, at, artwork) {
    if ((type !== "tv" && type !== "movie") || !positive(id) || !safeText(title, 160)
        || !Number.isFinite(at) || at < 0 || at > 8640000000000000) return null;
    if (type === "tv" && (!positive(season) || !positive(episode))) return null;
    artwork = artwork || {};
    var progress = progressRecord(artwork.progress);
    var built = { type: type, id: id, title: safeText(title, 160),
      season: type === "tv" ? season : null, episode: type === "tv" ? episode : null,
      subtitle: subtitle === "on" ? "on" : "off", at: at,
      poster: imagePath(artwork.poster), backdrop: imagePath(artwork.backdrop),
      episodeTitle: type === "tv" ? safeText(artwork.episodeTitle, 160) : "",
      tvdbId: type === "tv" && positive(artwork.tvdbId) ? artwork.tvdbId : null,
      progress: progress, manualWatched: typeof artwork.manualWatched === "boolean" ? artwork.manualWatched : null,
      manualOnly: artwork.manualOnly === true };
    if (artwork.section === "arabic" || artwork.section === "english") built.section = artwork.section;
    return built;
  }
  function sectionsMod() { return root.HorizonHistorySections || null; }
  function resolveSection(storage, optSection) {
    var sm = sectionsMod();
    if (!sm) return null;
    return (optSection === "arabic" || optSection === "english")
      ? optSection
      : sm.activeSection(storage, CONTENT_LIBRARY_KEY);
  }
  function historyKey(row, optSection) {
    var sm = sectionsMod();
    if (sm) return sm.sectionHistoryKey(row, optSection);
    return row.type + ":" + row.id + (row.type === "tv" ? ":" + row.season + ":" + row.episode : "");
  }
  function readAllHistory(storage) {
    if (!storage || typeof storage.getItem !== "function") return [];
    var raw;
    try { raw = storage.getItem(HISTORY_KEY); } catch (_error) { return []; }
    if (!raw) return [];
    var sm = sectionsMod();
    var cacheKey = HISTORY_KEY + (sm ? ":s" : ":b");
    var bucket = storageParseCache ? storageParseCache.get(storage) : null;
    if (bucket && bucket[cacheKey] && bucket[cacheKey].raw === raw) return bucket[cacheKey].value.map(cloneRow);
    var parsed;
    try { parsed = JSON.parse(raw); } catch (_error) { return []; }
    if (!parsed || (parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.items)) return [];
    var rows;
    if (sm) {
      rows = sm.migrateHistoryRows(parsed.items, function (row) {
        return item(row.type, row.id, row.title, row.season, row.episode, row.subtitle, row.at, row);
      });
    } else {
      var seen = {};
      rows = parsed.items.slice(0, 120).map(function (row) {
        return item(row.type, row.id, row.title, row.season, row.episode, row.subtitle, row.at, row);
      }).filter(Boolean).sort(function (a, b) { return b.at - a.at; }).filter(function (row) {
        var key = historyKey(row);
        if (seen[key]) return false;
        seen[key] = true; return true;
      }).slice(0, 100);
    }
    if (storageParseCache) {
      if (!bucket) { bucket = Object.create(null); storageParseCache.set(storage, bucket); }
      bucket[cacheKey] = { raw: raw, value: rows };
    }
    return rows.map(cloneRow);
  }
  function readHistory(storage, optSection) {
    var all = readAllHistory(storage);
    var sm = sectionsMod();
    if (!sm) return all;
    return sm.filterRowsBySection(all, resolveSection(storage, optSection)).slice(0, 100);
  }
  function writeHistoryBatch(storage, entries, optSection) {
    var sm = sectionsMod();
    if (!Array.isArray(entries) || !entries.length) return readHistory(storage, optSection);
    var valid = [];
    for (var i = 0; i < entries.length; i += 1) {
      var raw = entries[i];
      if (!raw) continue;
      var built = item(raw.type, raw.id, raw.title, raw.season, raw.episode, raw.subtitle, raw.at, raw);
      if (built) valid.push(built);
    }
    if (!valid.length) return readHistory(storage, optSection);
    if (sm) {
      var merged = readAllHistory(storage);
      var lastSec = resolveSection(storage, optSection);
      for (var j = 0; j < valid.length; j += 1) {
        var entry = valid[j];
        var sec = (optSection === "arabic" || optSection === "english")
          ? optSection
          : (entry.section === "arabic" || entry.section === "english" ? entry.section : resolveSection(storage));
        lastSec = sec;
        merged = sm.upsertSectionRow(merged, entry, sec);
      }
      try { storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: merged })); }
      catch (_error) { /* Vizio storage may be unavailable; current session still works. */ }
      return sm.filterRowsBySection(merged, lastSec).slice(0, 100);
    }
    var rows = readAllHistory(storage);
    for (var k = 0; k < valid.length; k += 1) {
      var nextEntry = valid[k];
      var key = historyKey(nextEntry);
      var previous = rows.find(function (row) { return historyKey(row) === key; });
      if (!nextEntry.progress && previous && previous.progress) nextEntry.progress = previous.progress;
      if (nextEntry.manualWatched === null && previous) nextEntry.manualWatched = previous.manualWatched;
      if (previous && previous.manualOnly) nextEntry.manualOnly = true;
      if (nextEntry.progress && previous && previous.progress
          && previous.progress.updatedAt > nextEntry.progress.updatedAt) {
        nextEntry.progress = previous.progress;
        nextEntry.at = Math.min(nextEntry.at, previous.at);
      }
      rows = rows.filter(function (row) { return historyKey(row) !== key; });
      rows.unshift(nextEntry);
    }
    rows.sort(function (a, b) { return b.at - a.at; });
    rows = rows.slice(0, 100);
    try { storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: rows })); }
    catch (_error) { /* Vizio storage may be unavailable; current session still works. */ }
    return rows;
  }
  function writeHistory(storage, entry, optSection) {
    return entry ? writeHistoryBatch(storage, [entry], optSection) : readHistory(storage, optSection);
  }
  // Deleting history must not leave the deleted titles behind in the migration backup,
  // the checkpoint tokens, or the browse caches. Tombstones stay: they only hold ids and
  // stop a deleted row from being re-imported.
  function dropKey(storage, key) {
    try { if (typeof storage.removeItem === "function") storage.removeItem(key); else storage.setItem(key, ""); }
    catch (_error) {}
  }
  function editKey(storage, key, edit) {
    try { var data = JSON.parse(storage.getItem(key) || "null");
      if (data && typeof data === "object") { var next = edit(data); storage.setItem(key, JSON.stringify(next === undefined ? data : next)); }
    } catch (_error) {}
  }
  // scope: null = the whole section was cleared; {type, id} = one title removed; undefined = one episode (backup only).
  function purgeHistoryTraces(storage, section, scope) {
    dropKey(storage, HISTORY_BACKUP_KEY);
    var english = section !== "arabic";
    if (scope === undefined) return;
    if (scope === null && english)
      [BROWSED_SEASONS_KEY, EPISODE_CATALOG_KEY, CHECKPOINT_ACCESS_KEY].forEach(function (key) { dropKey(storage, key); });
    else if (scope && english) {
      var asset = scope.type + ":" + scope.id;
      if (scope.type === "tv") [BROWSED_SEASONS_KEY, EPISODE_CATALOG_KEY].forEach(function (key) {
        editKey(storage, key, function (data) { if (data.shows) delete data.shows[String(scope.id)]; });
      });
      editKey(storage, CHECKPOINT_ACCESS_KEY, function (items) {
        return Array.isArray(items) ? items.filter(function (item) { return !item || item.asset !== asset; }) : undefined;
      });
    }
    editKey(storage, HIDDEN_CONTINUE_KEY, function (data) {
      Object.keys(data.items || {}).forEach(function (key) {
        var mine = key.indexOf("arabic:") === 0 ? !english : english;
        if (mine && (scope === null || key.replace(/^(english|arabic):/, "") === scope.type + ":" + scope.id)) delete data.items[key];
      });
    });
  }
  function clearHistory(storage, optSection) {
    purgeHistoryTraces(storage, resolveSection(storage, optSection) || "english", null);
    try { var deleted = historyDeletions(storage), sm = sectionsMod();
      if (sm) {
        var sec = resolveSection(storage, optSection);
        var res = sm.clearSectionRows(readAllHistory(storage), sec);
        res.removed.forEach(function (row) { deleted[historyKey(row, sec)] = Date.now(); });
        deleted = pruneMapByTimestamp(deleted, MAX_HISTORY_DELETIONS);
        storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: res.kept }));
        storage.setItem(HISTORY_DELETIONS_KEY, JSON.stringify({ version: 1, items: deleted }));
        try {
          var activeData = JSON.parse(storage.getItem(ACTIVE_EPISODES_KEY) || "null");
          if (activeData && activeData.version === 1 && activeData.shows) {
            Object.keys(activeData.shows).forEach(function (k) {
              if (k.indexOf(sec + ":") === 0 || (sec === "english" && k.indexOf(":") < 0)) delete activeData.shows[k];
            });
            storage.setItem(ACTIVE_EPISODES_KEY, JSON.stringify(activeData));
          }
        } catch (_e) {}
        return;
      }
      readHistory(storage).forEach(function (row) { deleted[historyKey(row)] = Date.now(); });
      deleted = pruneMapByTimestamp(deleted, MAX_HISTORY_DELETIONS);
      storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: [] }));
      storage.setItem(HISTORY_DELETIONS_KEY, JSON.stringify({ version: 1, items: deleted }));
      dropKey(storage, ACTIVE_EPISODES_KEY);
    } catch (_error) {} }
  function backupHistory(storage) {
    try { if (!storage.getItem(HISTORY_BACKUP_KEY) && storage.getItem(HISTORY_KEY))
      storage.setItem(HISTORY_BACKUP_KEY, storage.getItem(HISTORY_KEY)); } catch (_error) {}
  }
  function historyDeletions(storage) {
    var map = readCached(storage, HISTORY_DELETIONS_KEY, function (raw) {
      var parsed = JSON.parse(raw);
      return parsed && parsed.version === 1 && parsed.items && typeof parsed.items === "object" ? parsed.items : {};
    }, function () { return {}; });
    return Object.assign({}, map);
  }
  function mergeEnglishCheckpoint(storage, launch, sample) {
    var progress = progressRecord(sample);
    if (!progress || !["vidbolt", "vidy", "stellar", "vidzen", "kototv", "strm", "megaplay"].includes(progress.provider)
        || progress.updatedAt < launch.at || typeof sample.identity !== "string") return false;
    var parts = sample.identity.split(":");
    if (parts.slice(0, 2).join(":") !== launch.asset
        || parts.length !== (parts[0] === "tv" ? 4 : 2)) return false;
    var type = parts[0], id = Number(parts[1]), season = Number(parts[2]), episode = Number(parts[3]);
    var rows = readHistory(storage, "english");
    var match = rows.find(function (row) {
      return row.type === type && row.id === id && (type === "movie" || row.season === season && row.episode === episode);
    });
    if (match && match.progress && match.progress.updatedAt >= progress.updatedAt) return false;
    var titleRow = match || rows.find(function (row) { return row.type === type && row.id === id; });
    if (!titleRow) return false;
    var entry = item(type, id, titleRow.title, season, episode, titleRow.subtitle, progress.updatedAt,
      Object.assign({}, titleRow, { section: "english", episodeTitle: match && match.episodeTitle || safeText(sample.episodeTitle, 160),
        manualWatched: match ? match.manualWatched : null, manualOnly: !!(match && match.manualOnly), progress: progress }));
    if (!entry || historyDeletions(storage)[historyKey(entry, "english")] >= launch.at) return false;
    writeHistory(storage, entry, "english");
    restoreContinueAfterPlayback(storage, entry, launch.at, sample.activityAt, progress, "english");
    if (type === "tv") {
      var active = readActiveEpisode(storage, id, "english");
      if (!active || active.at < progress.updatedAt) writeActiveEpisode(storage, id,
        { season: season, episode: episode, at: progress.updatedAt }, "english");
    }
    return true;
  }
  function importHomeSnapshot(storage, snapshot) {
    if (!snapshot || (snapshot.version !== 2 && snapshot.version !== 3) || !Array.isArray(snapshot.items)
        || snapshot.items.length > 6) return 0;
    var sm = sectionsMod();
    var known = readAllHistory(storage), count = 0;
    snapshot.items.forEach(function (row) {
      var sec = sm ? sm.classifyRecordSection(row) : undefined;
      var value = row && item(row.type, row.id, row.title, row.season, row.episode, row.subtitle, row.at,
        { poster: row.poster, backdrop: row.backdrop, episodeTitle: row.episodeTitle, tvdbId: row.tvdbId, section: sec });
      if (!value || historyDeletions(storage)[historyKey(value, sec)] >= value.at
          || known.some(function (old) { return historyKey(old) === historyKey(value, sec); })) return;
      if (!count) backupHistory(storage);
      known.push(value); count += 1;
    });
    if (count) try { storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2,
      items: known.sort(function (a, b) { return b.at - a.at; }).slice(0, sm ? 200 : 100) })); } catch (_error) { return 0; }
    return count;
  }
  function deleteHistory(storage, type, id, season, episode, allTitle, optSection) {
    var sm = sectionsMod();
    if (sm) {
      var sec = resolveSection(storage, optSection);
      var res = sm.deleteSectionRows(readAllHistory(storage), sec, type, id, season, episode, allTitle);
      if (!res.removed.length) return false;
      purgeHistoryTraces(storage, sec, allTitle ? { type: type, id: id } : undefined);
      try {
        var deleted = historyDeletions(storage);
        res.removed.forEach(function (row) { deleted[historyKey(row, sec)] = Date.now(); });
        deleted = pruneMapByTimestamp(deleted, MAX_HISTORY_DELETIONS);
        storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: res.kept }));
        storage.setItem(HISTORY_DELETIONS_KEY, JSON.stringify({ version: 1, items: deleted }));
        if (allTitle && type === "tv") sm.deleteSectionActiveEpisode(storage, ACTIVE_EPISODES_KEY, id, sec);
        return true;
      } catch (_error) { return false; }
    }
    var rows = readHistory(storage), kept = rows.filter(function (row) { return row.type !== type || row.id !== id
      || !allTitle && row.type === "tv" && (row.season !== season || row.episode !== episode); });
    if (kept.length === rows.length) return false;
    purgeHistoryTraces(storage, "english", allTitle ? { type: type, id: id } : undefined);
    try { var deleted = historyDeletions(storage);
      rows.filter(function (row) { return kept.indexOf(row) < 0; }).forEach(function (row) {
        deleted[historyKey(row)] = Date.now();
      });
      deleted = pruneMapByTimestamp(deleted, MAX_HISTORY_DELETIONS);
      storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: kept }));
      storage.setItem(HISTORY_DELETIONS_KEY, JSON.stringify({ version: 1, items: deleted }));
      if (allTitle && type === "tv") {
        try {
          var activeData = JSON.parse(storage.getItem(ACTIVE_EPISODES_KEY) || "null");
          if (activeData && activeData.shows && activeData.shows[String(id)]) {
            delete activeData.shows[String(id)];
            storage.setItem(ACTIVE_EPISODES_KEY, JSON.stringify(activeData));
          }
        } catch (_e) {}
      }
      return true; }
    catch (_error) { return false; }
  }
  function setHistoryWatched(storage, type, id, season, episode, watched, optSection) {
    var sm = sectionsMod(), sec = resolveSection(storage, optSection);
    var rows = readAllHistory(storage), row = rows.find(function (entry) {
      if (sm && sm.classifyRecordSection(entry) !== sec) return false;
      return entry.type === type && entry.id === id
        && (type !== "tv" || entry.season === season && entry.episode === episode);
    });
    if (!row) return false;
    backupHistory(storage); row.manualWatched = watched;
    if (watched === true || watched === false) {
      var active = type === "tv" ? readActiveEpisode(storage, id, sec) : null;
      var floor = Math.max(row.at || 0, row.progress ? row.progress.updatedAt : 0,
        active && active.season === season && active.episode === episode ? active.at : 0);
      row.at = Math.max(Date.now(), floor + 1);
    }
    try { storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: rows })); return true; }
    catch (_error) { return false; }
  }
  function hiddenContinue(storage) {
    var items = readCached(storage, HIDDEN_CONTINUE_KEY, function (raw) {
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.items || typeof parsed.items !== "object") return {};
      if (parsed.version === 2) return parsed.items;
      if (parsed.version !== 1) return {};
      var migrated = Object.create(null), now = Date.now();
      Object.keys(parsed.items).forEach(function (key) {
        if (Number.isFinite(parsed.items[key])) migrated[key] = Math.max(now, parsed.items[key]);
      });
      try { storage.setItem(HIDDEN_CONTINUE_KEY, JSON.stringify({ version: 2, items: migrated })); } catch (_e) {}
      return migrated;
    }, function () { return {}; });
    return Object.assign({}, items);
  }
  function setContinueHidden(storage, row, hidden, optSection) {
    if (!row || !positive(row.id)) return false;
    var sm = sectionsMod(), sec = resolveSection(storage, optSection);
    var items = hiddenContinue(storage), key = sm ? sm.sectionTitleKey(row, sec) : (row.type + ":" + row.id);
    if (hidden) {
      items[key] = Date.now();
      items = pruneMapByTimestamp(items, MAX_HIDDEN_CONTINUE);
    } else {
      delete items[key];
      if (sm && sec === "english") delete items[row.type + ":" + row.id];
    }
    try { storage.setItem(HIDDEN_CONTINUE_KEY, JSON.stringify({ version: 2, items: items })); return true; }
    catch (_error) { return false; }
  }
  function isContinueHidden(storage, row, optSection) {
    var sm = sectionsMod();
    if (sm) return sm.isSectionContinueHidden(hiddenContinue(storage), row, resolveSection(storage, optSection));
    var stamp = hiddenContinue(storage)[row.type + ":" + row.id];
    return Number.isFinite(stamp);
  }
  function restoreContinueAfterPlayback(storage, row, startedAt, activityAt, progress, optSection) {
    if (!row || !progress || !Number.isSafeInteger(startedAt) || !Number.isSafeInteger(activityAt)
        || activityAt < startedAt || activityAt > progress.updatedAt || activityAt > Date.now()) return false;
    var sm = sectionsMod(), sec = resolveSection(storage, optSection), items = hiddenContinue(storage);
    var legacyKey = row.type + ":" + row.id;
    var key = sm ? sm.sectionTitleKey(row, sec) : legacyKey;
    var stamp = Math.max(Number.isFinite(items[key]) ? items[key] : -Infinity,
      sec === "english" && Number.isFinite(items[legacyKey]) ? items[legacyKey] : -Infinity);
    return Number.isFinite(stamp) && startedAt > stamp && setContinueHidden(storage, row, false, sec);
  }
  function clearProgress(storage, type, id, season, episode, optSection) {
    var sm = sectionsMod(), sec = resolveSection(storage, optSection);
    var rows = readAllHistory(storage);
    var target = rows.find(function (row) {
      if (sm && sm.classifyRecordSection(row) !== sec) return false;
      return row.type === type && row.id === id
        && (type !== "tv" || row.season === season && row.episode === episode);
    });
    if (!target) return false;
    target.progress = null;
    try { storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, items: rows })); return true; }
    catch (_error) { return false; }
  }
  function lastWatchedEpisode(rows, showId) {
    var episodes = rows.filter(function (row) { return row.type === "tv" && row.id === showId; });
    var confirmed = episodes.filter(function (row) { return row.progress
      && ["vidbolt", "vidy", "stellar", "vidzen", "kototv", "strm", "megaplay", "roya_tv", "youtube_official", "archive_pd", "akwam_relay"].indexOf(row.progress.provider) >= 0; });
    var candidates = confirmed.length ? confirmed : episodes;
    return candidates.sort(function (a, b) { return (b.progress ? b.progress.updatedAt : b.at)
      - (a.progress ? a.progress.updatedAt : a.at) || b.at - a.at; })[0] || null;
  }
  function groupedHistory(rows) {
    var groups = {}, result = [];
    rows.forEach(function (row) { var key = row.type + ":" + row.id;
      if (!groups[key]) { groups[key] = []; result.push(key); }
      groups[key].push(row);
    });
    return result.map(function (key) {
      return groups[key][0].type === "tv" ? lastWatchedEpisode(groups[key], groups[key][0].id) : groups[key][0];
    }).sort(function (a, b) { return (b.progress ? b.progress.updatedAt : b.at)
      - (a.progress ? a.progress.updatedAt : a.at); });
  }
  function homeRows(rows) { return groupedHistory(rows).slice(0, 6); }
  function homepageHistory(rows) {
    return groupedHistory(rows.filter(function (row) { return !!row.progress; })).slice(0, 12);
  }
  function readEpisodeCatalog(storage, showId) {
    var shows = readCached(storage, EPISODE_CATALOG_KEY, function (raw) {
      var data = JSON.parse(raw);
      return data && data.version === 1 && data.shows && typeof data.shows === "object" ? data.shows : null;
    }, function () { return null; });
    var entry = shows && shows[String(showId)];
    if (!entry || !Array.isArray(entry.seasons) || entry.seasons.length > 100
        || entry.seasons.reduce(function (total, s) { return total + (s && s.count || 0); }, 0) > MAX_CATALOG_TOTAL_EPISODES
        || !entry.seasons.every(function (s) { return s && positive(s.number) && s.number <= 10000
          && positive(s.count) && s.count <= MAX_CATALOG_SEASON_EPISODES; })) return null;
    return { at: entry.at, seasons: entry.seasons.map(function (s) { return { number: s.number, count: s.count }; }) };
  }
  function writeEpisodeCatalog(storage, showId, seasons, at) {
    if (!positive(showId) || !Array.isArray(seasons)) return false;
    var valid = seasons.slice(0, 100).filter(function (s) { return s && positive(s.number) && s.number <= 10000
      && positive(s.count) && s.count <= MAX_CATALOG_SEASON_EPISODES; })
      .map(function (s) { return { number: s.number, count: s.count }; });
    if (!valid.length || valid.reduce(function (total, s) { return total + s.count; }, 0) > MAX_CATALOG_TOTAL_EPISODES) return false;
    try {
      var cachedShows = readCached(storage, EPISODE_CATALOG_KEY, function (raw) {
        var data = JSON.parse(raw);
        return data && data.version === 1 && data.shows && typeof data.shows === "object" ? data.shows : {};
      }, function () { return {}; });
      var shows = Object.assign({}, cachedShows);
      shows[String(showId)] = { at: at || Date.now(), seasons: valid };
      shows = pruneShowsByAt(shows, MAX_CATALOG_SHOWS);
      storage.setItem(EPISODE_CATALOG_KEY, JSON.stringify({ version: 1, shows: shows })); return true;
    } catch (_error) { return false; }
  }
  function readActiveEpisode(storage, showId, optSection) {
    if (!positive(showId) || !storage || typeof storage.getItem !== "function") return null;
    var sm = sectionsMod();
    if (sm) return sm.readSectionActiveEpisode(storage, ACTIVE_EPISODES_KEY, showId, resolveSection(storage, optSection));
    var shows = readCached(storage, ACTIVE_EPISODES_KEY, function (raw) {
      var data = JSON.parse(raw);
      return data && data.version === 1 && data.shows && typeof data.shows === "object" ? data.shows : null;
    }, function () { return null; });
    var value = shows && shows[String(showId)];
    return value && positive(value.season) && positive(value.episode) && Number.isFinite(value.at)
      ? { season: value.season, episode: value.episode, at: value.at }
      : null;
  }
  function writeActiveEpisode(storage, showId, entry, optSection) {
    if (!positive(showId) || !storage || typeof storage.setItem !== "function" || !entry
        || !positive(entry.season) || !positive(entry.episode)) return false;
    var sm = sectionsMod();
    if (sm) return sm.writeSectionActiveEpisode(storage, ACTIVE_EPISODES_KEY, showId, entry, resolveSection(storage, optSection));
    try {
      var cachedShows = readCached(storage, ACTIVE_EPISODES_KEY, function (raw) {
        var data = JSON.parse(raw);
        return data && data.version === 1 && data.shows && typeof data.shows === "object" ? data.shows : {};
      }, function () { return {}; });
      var shows = Object.assign({}, cachedShows);
      shows[String(showId)] = {
        season: entry.season,
        episode: entry.episode,
        at: Number.isFinite(entry.at) ? entry.at : Date.now()
      };
      shows = pruneShowsByAt(shows, MAX_ACTIVE_EPISODES);
      storage.setItem(ACTIVE_EPISODES_KEY, JSON.stringify({ version: 1, shows: shows }));
      return true;
    } catch (_error) { return false; }
  }
  function isEpisodeCompleted(row) {
    if (!row) return false;
    if (row.manualWatched === true) return true;
    if (row.manualWatched === false) return false;
    if (row.progress && row.progress.completed === true) return true;
    if (row.progress && Number.isFinite(row.progress.position) && Number.isFinite(row.progress.duration)
        && row.progress.duration > 0 && (row.progress.position / row.progress.duration) >= 0.95) return true;
    return false;
  }
  function nextCatalogEpisode(current, catalog) {
    if (!current || !positive(current.season) || !positive(current.episode) || !catalog || !Array.isArray(catalog.seasons)) return null;
    var seasons = catalog.seasons.filter(function (s) {
      return s && positive(s.number) && positive(s.count);
    }).sort(function (a, b) { return a.number - b.number; });
    if (!seasons.length) return null;
    var currentSeason = seasons.find(function (s) { return s.number === current.season; });
    if (!currentSeason) return null;
    if (current.episode < currentSeason.count) {
      return { season: currentSeason.number, episode: current.episode + 1 };
    }
    var nextSeason = seasons.find(function (s) { return s.number > currentSeason.number; });
    if (nextSeason) {
      return { season: nextSeason.number, episode: 1 };
    }
    return null;
  }
  function canonicalEpisodeTarget(rows, showId, storageOrCatalog, optStorage) {
    if (!positive(showId)) return null;

    var storage = null;
    var catalog = null;
    if (optStorage && typeof optStorage.getItem === "function") {
      storage = optStorage;
    }
    if (storageOrCatalog && typeof storageOrCatalog.getItem === "function") {
      storage = storage || storageOrCatalog;
      catalog = readEpisodeCatalog(storage, showId);
    } else if (storageOrCatalog && Array.isArray(storageOrCatalog.seasons)) {
      catalog = storageOrCatalog;
    }
    if (!catalog && storage) {
      catalog = readEpisodeCatalog(storage, showId);
    }

    var episodes = (Array.isArray(rows) ? rows : []).filter(function (row) {
      return row && row.type === "tv" && row.id === showId;
    });

    var activePointer = storage ? readActiveEpisode(storage, showId) : null;
    if (!episodes.length && !activePointer) return null;

    function findEpisode(season, ep) {
      return episodes.find(function (r) { return r.season === season && r.episode === ep; }) || null;
    }

    function makeTarget(season, episode, epRow, isNextUnwatched, isFinished, completed, at, baseEp) {
      var ref = epRow || baseEp || episodes[0] || {};
      var sameEpBase = baseEp && baseEp.season === season && baseEp.episode === episode ? baseEp : null;
      return {
        id: showId,
        type: "tv",
        title: ref.title || "",
        season: season,
        episode: episode,
        episodeTitle: (epRow && epRow.episodeTitle) || (sameEpBase && sameEpBase.episodeTitle) || "",
        poster: (epRow && epRow.poster) || ref.poster || null,
        backdrop: (epRow && epRow.backdrop) || ref.backdrop || null,
        tvdbId: ref.tvdbId || null,
        progress: (!isNextUnwatched && epRow && epRow.progress) ? epRow.progress : null,
        isNextUnwatched: !!isNextUnwatched,
        isFinished: !!isFinished,
        hasCatalog: !!catalog,
        completed: !!completed,
        at: at || (epRow && epRow.progress ? epRow.progress.updatedAt : (epRow ? epRow.at : Date.now())),
        baseEpisode: baseEp || epRow || ref
      };
    }

    var byRecency = episodes.slice().sort(function (a, b) {
      var aTime = a.progress ? a.progress.updatedAt : a.at;
      var bTime = b.progress ? b.progress.updatedAt : b.at;
      return (bTime - aTime) || (b.season - a.season) || (b.episode - a.episode);
    });
    var latestConfirmed = episodes.filter(function (r) { return !!(r && r.progress); }).sort(function (a, b) {
      return (b.progress.updatedAt - a.progress.updatedAt) || (b.season - a.season) || (b.episode - a.episode);
    })[0] || null;
    if (activePointer && latestConfirmed && latestConfirmed.progress.updatedAt > activePointer.at
        && (latestConfirmed.season !== activePointer.season || latestConfirmed.episode !== activePointer.episode)) {
      activePointer = null;
    }

    if (activePointer) {
      var current = activePointer;
      var currentBase = findEpisode(current.season, current.episode);
      var maxDepth = 200;
      while (maxDepth-- > 0) {
        var row = findEpisode(current.season, current.episode);
        var rowUpdated = row ? Math.max(row.progress ? row.progress.updatedAt : 0, row.at || 0) : 0;
        var isActiveEp = current.season === activePointer.season && current.episode === activePointer.episode;
        var fresh = row && (rowUpdated >= activePointer.at
          || (isActiveEp && row.progress && row.progress.updatedAt >= activePointer.at - 2000));
        if (fresh && isEpisodeCompleted(row)) {
          var nextCandidate = catalog ? nextCatalogEpisode(current, catalog) : null;
          if (!nextCandidate) {
            return makeTarget(current.season, current.episode, row, false, !!catalog, true, rowUpdated, row);
          }
          current = nextCandidate;
          currentBase = row;
        } else {
          if (row && fresh && row.progress && row.progress.position > 0) {
            return makeTarget(current.season, current.episode, row, false, false, false, rowUpdated, currentBase || row);
          }
          return makeTarget(current.season, current.episode, row, !isActiveEp, false, false,
            currentBase ? (currentBase.progress ? currentBase.progress.updatedAt : currentBase.at) : activePointer.at,
            currentBase || row);
        }
      }
    }

    var mostRecent = byRecency[0];
    if (!mostRecent) return null;

    if (!isEpisodeCompleted(mostRecent)) {
      return makeTarget(mostRecent.season, mostRecent.episode, mostRecent, false, false, false,
        mostRecent.progress ? mostRecent.progress.updatedAt : mostRecent.at, mostRecent);
    }

    var next = catalog ? nextCatalogEpisode(mostRecent, catalog) : null;
    if (next) {
      var existingNext = findEpisode(next.season, next.episode);
      if (existingNext && !isEpisodeCompleted(existingNext) && existingNext.progress && existingNext.progress.position > 0) {
        return makeTarget(next.season, next.episode, existingNext, false, false, false,
          existingNext.progress.updatedAt, mostRecent);
      }
      return makeTarget(next.season, next.episode, existingNext, true, false, false,
        mostRecent.progress ? mostRecent.progress.updatedAt : mostRecent.at, mostRecent);
    }

    if (catalog) {
      return makeTarget(mostRecent.season, mostRecent.episode, mostRecent, false, true, true,
        mostRecent.progress ? mostRecent.progress.updatedAt : mostRecent.at, mostRecent);
    }

    return makeTarget(mostRecent.season, mostRecent.episode, mostRecent, false, false, true,
      mostRecent.progress ? mostRecent.progress.updatedAt : mostRecent.at, mostRecent);
  }
  function homepageFinishedRow(row, allRows, storage) {
    if (row.type !== "tv") return row.manualWatched === true || !!(row.progress && row.progress.completed && row.manualWatched !== false);
    var target = canonicalEpisodeTarget(allRows, row.id, storage);
    if (!target) return false;
    return target.isFinished === true;
  }
  function homepageContinueCandidates(rows, storage) {
    var groups = {}, order = [];
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || !row.progress && row.manualWatched !== true) return;
      var key = row.type + ":" + row.id;
      if (!groups[key]) { groups[key] = []; order.push({ type: row.type, id: row.id }); }
      groups[key].push(row);
    });
    var candidates = [];
    order.forEach(function (item) {
      var showRows = groups[item.type + ":" + item.id];
      if (item.type === "movie") {
        var movieRow = showRows[0];
        if (!homepageFinishedRow(movieRow, rows, storage)) candidates.push(movieRow);
      } else {
        var target = canonicalEpisodeTarget(rows, item.id, storage);
        if (target && !target.isFinished) {
          candidates.push({
            type: "tv",
            id: target.id,
            title: target.title,
            season: target.season,
            episode: target.episode,
            episodeTitle: target.episodeTitle,
            poster: target.poster,
            backdrop: target.backdrop,
            tvdbId: target.tvdbId,
            progress: target.progress,
            manualWatched: null,
            isNextUnwatched: target.isNextUnwatched,
            at: target.at
          });
        }
      }
    });
    return candidates.sort(function (a, b) {
      return (b.progress ? b.progress.updatedAt : b.at) - (a.progress ? a.progress.updatedAt : a.at);
    }).slice(0, 12);
  }
  function homepageFinished(rows, storage) {
    var groups = {}, order = [];
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || !row.progress && row.manualWatched !== true) return;
      var key = row.type + ":" + row.id;
      if (!groups[key]) { groups[key] = []; order.push({ type: row.type, id: row.id }); }
      groups[key].push(row);
    });
    var finished = [];
    order.forEach(function (item) {
      var showRows = groups[item.type + ":" + item.id];
      var baseRow = showRows[0];
      if (homepageFinishedRow(baseRow, rows, storage)) {
        finished.push(baseRow);
      }
    });
    return finished.sort(function (a, b) {
      return (b.progress ? b.progress.updatedAt : b.at) - (a.progress ? a.progress.updatedAt : a.at);
    }).slice(0, 12);
  }
  function continueRows(rows) { return groupedHistory(rows).filter(function (row) {
    return row.type === "tv" || row.manualWatched === false || row.manualWatched !== true
      && (!row.progress || row.progress.completed !== true);
  }).slice(0, 6); }
  function readBrowsedSeason(storage, showId) {
    if (!positive(showId)) return null;
    var shows = readCached(storage, BROWSED_SEASONS_KEY, function (raw) {
      var data = JSON.parse(raw);
      return data && data.version === 1 && data.shows && typeof data.shows === "object" ? data.shows : null;
    }, function () { return null; });
    var value = shows && shows[String(showId)];
    return validSeason(value) ? value : null;
  }
  function writeBrowsedSeason(storage, showId, season) {
    if (!positive(showId) || !validSeason(season)) return false;
    try {
      var cachedShows = readCached(storage, BROWSED_SEASONS_KEY, function (raw) {
        var data = JSON.parse(raw);
        return data && data.version === 1 && data.shows && typeof data.shows === "object" ? data.shows : {};
      }, function () { return {}; });
      var shows = Object.assign({}, cachedShows);
      delete shows[String(showId)];
      shows[String(showId)] = season;
      shows = pruneMapByRecency(shows, MAX_BROWSED_SEASONS);
      storage.setItem(BROWSED_SEASONS_KEY, JSON.stringify({ version: 1, shows: shows })); return true;
    } catch (_error) { return false; }
  }
  function nextConfirmedEpisode(current, currentEpisodes, nextSeason, nextEpisodes) {
    if (!current || !positive(current.id) || !positive(current.season) || !positive(current.episode)
        || !Array.isArray(currentEpisodes) || !currentEpisodes.some(function (row) {
          return row && row.number === current.episode;
        })) return null;
    var next = currentEpisodes.find(function (row) { return row && row.number === current.episode + 1; });
    if (next) return { season: current.season, episode: next.number, title: safeText(next.title, 160) };
    if (currentEpisodes.some(function (row) { return row && row.number > current.episode; })
        || !validSeason(nextSeason) || nextSeason <= current.season || !Array.isArray(nextEpisodes)) return null;
    var first = nextEpisodes.find(function (row) { return row && row.number === 1; });
    return first ? { season: nextSeason, episode: 1, title: safeText(first.title, 160) } : null;
  }
  function episodeProgressFraction(row) {
    if (!row || row.isNextUnwatched) return 0;
    if (row.manualWatched === true || row.manualWatched !== false
        && row.progress && row.progress.completed) return 1;
    if (!row.progress) return 0;
    var pos = Number(row.progress.position), dur = Number(row.progress.duration);
    if (!Number.isFinite(pos) || !Number.isFinite(dur) || dur <= 0 || pos <= 0) return 0;
    return Math.max(0, Math.min(1, pos / dur));
  }
  function rankResults(rows, query) {
    var q = String(query || "").toLocaleLowerCase().trim();
    if (!q) return rows.slice();
    function quality(value) {
      var title = String(value || "").toLocaleLowerCase().trim();
      if (title === q) return q.length <= 5 ? 95 : 125;
      if (title.indexOf(q) === 0) return 80;
      var words = title.split(/[^a-z0-9\u0600-\u06FF]+/);
      for (var i = 0; i < words.length; i++) if (words[i].indexOf(q) === 0) return 35;
      return title.indexOf(q) >= 0 ? 22 : 0;
    }
    function score(row) {
      return Math.max(quality(row.title), quality(row.originalTitle) - 8)
        + Math.log(1 + Math.max(0, Number(row.popularity) || 0)) * 8
        + Math.log(1 + Math.max(0, Number(row.voteCount) || 0)) * 7;
    }
    return rows.map(function (row, index) { return { row: row, index: index, score: score(row) }; })
      .sort(function (a, b) { return b.score - a.score
        || (Number(b.row.voteCount) || 0) - (Number(a.row.voteCount) || 0)
        || a.index - b.index; })
      .map(function (entry) { return entry.row; });
  }
  function readPrefs(storage) {
    return readCached(storage, PREFS_KEY, function (raw) {
      var parsed = JSON.parse(raw);
      return parsed && parsed.version === 1 && Array.isArray(parsed.ids)
        ? parsed.ids.filter(positive).slice(0, 50) : [];
    }, function () { return []; }).slice();
  }
  function writePrefs(storage, ids) {
    try { storage.setItem(PREFS_KEY, JSON.stringify({ version: 1, ids: ids.filter(positive).slice(0, 50) })); }
    catch (_error) { /* Local preference is optional. */ }
  }
  function readSubtitlePref(storage) {
    return readCached(storage, SUBTITLE_KEY, function (raw) {
      var value = JSON.parse(raw);
      return value && value.version === 1 && value.mode === "on" ? "on" : "off";
    }, function () { return "off"; });
  }
  function writeSubtitlePref(storage, mode) {
    if (mode !== "on" && mode !== "off") return;
    try { storage.setItem(SUBTITLE_KEY, JSON.stringify({ version: 1, mode: mode })); } catch (_error) {}
  }
  function mobileWatch() { return !!(root.HorizonWatchMobile && root.HorizonWatchMobile.enabled); }
  // Phones play through the same-origin /lab route so the installed app never leaves its scope.
  function playerOrigin() { return mobileWatch() && root.location ? root.location.origin + "/lab" : PLAYER_ORIGIN; }
  function readLibraryPref(storage) {
    // Mobile is English-only; the stored (possibly synced) Arabic preference is left untouched.
    if (mobileWatch()) return "standard";
    return readCached(storage, CONTENT_LIBRARY_KEY, function (raw) {
      var value = JSON.parse(raw);
      return value && value.version === 1 && value.mode === "arabic" ? "arabic" : "standard";
    }, function () { return "standard"; });
  }
  function writeLibraryPref(storage, mode) {
    if (mode !== "standard" && mode !== "arabic") return;
    try { storage.setItem(CONTENT_LIBRARY_KEY, JSON.stringify({ version: 1, mode: mode })); } catch (_error) {}
  }
  function validControlShading(value) {
    if (typeof value !== "string") return null;
    for (var i = 0; i < CONTROL_SHADING_OPTIONS.length; i += 1) {
      if (CONTROL_SHADING_OPTIONS[i].id === value) return value;
    }
    return null;
  }
  function readControlShadingPref(storage) {
    return readCached(storage, CONTROL_SHADING_KEY, function (raw) {
      var parsed = JSON.parse(raw);
      return parsed && parsed.version === 1 && validControlShading(parsed.preset)
        ? parsed.preset : CONTROL_SHADING_DEFAULT;
    }, function () { return CONTROL_SHADING_DEFAULT; });
  }
  function writeControlShadingPref(storage, preset) {
    var valid = validControlShading(preset);
    if (!valid || !storage) return;
    try { storage.setItem(CONTROL_SHADING_KEY, JSON.stringify({ version: 1, preset: valid })); } catch (_error) {}
  }
  function playerResumeParams(progress, startOver) {
    if (startOver) return "&startOver=1";
    var record = progressRecord(progress);
    return record ? "&resume=" + Math.floor(record.position) + "&duration=" + Math.floor(record.duration)
      + "&resumeUpdated=" + Math.floor(record.updatedAt) : "";
  }
  function tvPlayerUrl(id, season, episode, subtitle, title, tvdbId, progress, startOver, handoff, shading) {
    if (!positive(id) || !positive(season) || !positive(episode)) return null;
    var validShading = validControlShading(shading);
    var url = playerOrigin() + "/player-overlay.html?season=" + season + "&episode=" + episode
      + "&sub=" + (subtitle === "on" ? "on" : "off") + "&showId=" + id + "&from=search&provider=vidbolt";
    return url + (safeText(title, 120) ? "&name=" + encodeURIComponent(safeText(title, 120)) : "")
      + (positive(tvdbId) ? "&tvdb=" + tvdbId : "") + playerResumeParams(progress, startOver)
      + (typeof handoff === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(handoff) ? "&handoff=" + handoff : "")
      + (validShading ? "&shading=" + validShading : "");
  }
  function moviePlayerUrl(id, title, progress, startOver, handoff, shading) {
    if (!positive(id)) return null;
    var validShading = validControlShading(shading);
    return playerOrigin() + "/player-overlay.html?type=movie&id=" + id + "&from=search&provider=vidbolt"
      + (safeText(title, 120) ? "&name=" + encodeURIComponent(safeText(title, 120)) : "")
      + playerResumeParams(progress, startOver)
      + (typeof handoff === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(handoff) ? "&handoff=" + handoff : "")
      + (validShading ? "&shading=" + validShading : "");
  }
  function imageUrl(path, size) {
    if (typeof path === "string" && /^https:\/\/(image\.tmdb\.org|i\.ytimg\.com|btttr\.cc|d3mfc5qyv0pefp\.cloudfront\.net|img\.roya\.tv|arabcinemeta\.osamayousry\.com)\//i.test(path)) {
      return path;
    }
    return imagePath(path)
      ? "https://image.tmdb.org/t/p/" + (size === "hero" ? "w1280" : size === "backdrop" ? "w780"
        : size === "poster-small" ? "w342"
        : size === "provider" ? "w92" : "w500") + path : "";
  }
  function providerIdentity(name) {
    var value = safeText(name, 90).toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ").trim();
    if (/paramount/.test(value)) return "paramount-plus";
    if (/amazon|prime video/.test(value)) return "prime-video";
    if (/hbo max|^max$/.test(value)) return "max";
    if (/disney/.test(value)) return "disney-plus";
    if (/peacock/.test(value)) return "peacock";
    if (/apple tv/.test(value)) return "apple-tv";
    return value.replace(/\s+(essential|premium|standard|basic|with ads|ad-supported|no ads)$/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }
  function groupProviders(value) {
    var categories = ["stream", "free", "rent", "buy"], names = {
      "paramount-plus": "Paramount+", "prime-video": "Prime Video", "max": "Max",
      "disney-plus": "Disney+", "peacock": "Peacock", "apple-tv": "Apple TV"
    }, groups = [], byIdentity = {};
    categories.forEach(function (category) {
      (value && Array.isArray(value[category]) ? value[category] : []).forEach(function (provider) {
        var identity = providerIdentity(provider && provider.name);
        if (!identity) return;
        var group = byIdentity[identity];
        if (!group) {
          group = byIdentity[identity] = { identity: identity, id: provider.id, name: names[identity]
            || safeText(provider.name, 90).replace(/\s+(Essential|Premium|Standard|Basic|with ads|ad-supported|no ads)$/i, ""),
            logo: imagePath(provider.logo), availability: [], offerIds: [] };
          groups.push(group);
        }
        if (!group.logo && imagePath(provider.logo)) group.logo = imagePath(provider.logo);
        if (group.offerIds.indexOf(provider.id) < 0) group.offerIds.push(provider.id);
        if (group.availability.indexOf(category) < 0) group.availability.push(category);
      });
    });
    return groups;
  }
  function providerWatchUrl(link, type, id) {
    if (!positive(id) || (type !== "tv" && type !== "movie") || typeof link !== "string") return null;
    try { var url = new URL(link);
      return url.protocol === "https:" && url.hostname === "www.themoviedb.org"
        && url.pathname === "/" + type + "/" + id + "/watch" && url.searchParams.get("locale") === "US"
        ? url.href : null;
    } catch (_error) { return null; }
  }
  function providerApp(name) { return APP_NAMES[name] || null; }
  function websiteSearch(title) { return "https://www.google.com/search?q="
    + encodeURIComponent(safeText(title, 160) + " streaming availability"); }
  function returnEpisode(search) {
    var params = new URLSearchParams(search || "");
    if (params.get("return") !== "1") return null;
    var id = Number(params.get("showId")), season = Number(params.get("season"));
    var episode = Number(params.get("episode"));
    if (!positive(id) || !positive(season) || !positive(episode)) return null;
    var batch = [];
    var trail = [];
    var rawTrail = params.get("episodeTrail") || "";
    if (/^[0-9:,.]{0,180}$/.test(rawTrail)) trail = rawTrail.split(",").slice(-16).map(function (part) {
      var match = /^(\d+):(\d+)$/.exec(part);
      return match && positive(Number(match[1])) && positive(Number(match[2]))
        ? { season: Number(match[1]), episode: Number(match[2]) } : null;
    }).filter(Boolean);
    try { var raw = params.get("progressBatch");
      if (raw && raw.length < 6000) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length <= 32) batch = parsed.map(function (entry) {
          return entry && positive(entry.season) && positive(entry.episode) ? {
            season: entry.season, episode: entry.episode, progress: progressRecord(entry.progress)
          } : null;
        }).filter(function (entry) { return entry && entry.progress; });
      }
    } catch (_error) {}
    return { id: id, season: season, episode: episode, subtitle: params.get("sub") === "on" ? "on" : "off",
      episodeTitle: safeText(params.get("episodeTitle"), 160),
      showTitle: safeText(params.get("showTitle"), 120),
      progressBatch: batch,
      episodeTrail: trail,
      ...(params.has("activityAt") ? { activityAt: Number(params.get("activityAt")) } : {}),
      handoff: /^[A-Za-z0-9_-]{8,80}$/.test(params.get("handoff") || "") ? params.get("handoff") : null,
      progress: progressRecord({ position: Number(params.get("position")), duration: Number(params.get("duration")),
        updatedAt: Number(params.get("updated")), provider: params.get("progressProvider"),
        completed: params.get("completed") === "1" }) };
  }
  function returnMovie(search) {
    var params = new URLSearchParams(search || "");
    var id = Number(params.get("id"));
    return params.get("return") === "1" && params.get("type") === "movie" && positive(id) ? { id: id,
      ...(params.has("activityAt") ? { activityAt: Number(params.get("activityAt")) } : {}),
      handoff: /^[A-Za-z0-9_-]{8,80}$/.test(params.get("handoff") || "") ? params.get("handoff") : null,
      progress: progressRecord({ position: Number(params.get("position")), duration: Number(params.get("duration")),
        updatedAt: Number(params.get("updated")), provider: params.get("progressProvider"),
        completed: params.get("completed") === "1" }) } : null;
  }
  root.HorizonSearchCore = { PLAYER_ORIGIN: PLAYER_ORIGIN, LAUNCHER_ORIGIN: LAUNCHER_ORIGIN,
    HISTORY_KEY: HISTORY_KEY, PREFS_KEY: PREFS_KEY, SUBTITLE_KEY: SUBTITLE_KEY,
    CONTENT_LIBRARY_KEY: CONTENT_LIBRARY_KEY, CONTROL_SHADING_KEY: CONTROL_SHADING_KEY,
    CONTROL_SHADING_DEFAULT: CONTROL_SHADING_DEFAULT, CONTROL_SHADING_OPTIONS: CONTROL_SHADING_OPTIONS,
    STATE_KEY: STATE_KEY,
    HANDOFF_KEY: HANDOFF_KEY, BROWSED_SEASONS_KEY: BROWSED_SEASONS_KEY, EPISODE_CATALOG_KEY: EPISODE_CATALOG_KEY,
    HIDDEN_CONTINUE_KEY: HIDDEN_CONTINUE_KEY, CHECKPOINT_ACCESS_KEY: CHECKPOINT_ACCESS_KEY, HISTORY_BACKUP_KEY: HISTORY_BACKUP_KEY,
    HISTORY_DELETIONS_KEY: HISTORY_DELETIONS_KEY, ACTIVE_EPISODES_KEY: ACTIVE_EPISODES_KEY,
    readActiveEpisode: readActiveEpisode, writeActiveEpisode: writeActiveEpisode,
    readBrowsedSeason: readBrowsedSeason, writeBrowsedSeason: writeBrowsedSeason,
    readEpisodeCatalog: readEpisodeCatalog, writeEpisodeCatalog: writeEpisodeCatalog,
    progressRecord: progressRecord, validHandoff: validHandoff, item: item,
    readHistory: readHistory, writeHistory: writeHistory, writeHistoryBatch: writeHistoryBatch, clearHistory: clearHistory,
    mergeEnglishCheckpoint: mergeEnglishCheckpoint,
    clearProgress: clearProgress, groupedHistory: groupedHistory,
    homeRows: homeRows, homepageHistory: homepageHistory,
    homepageContinueCandidates: homepageContinueCandidates, homepageFinished: homepageFinished,
    importHomeSnapshot: importHomeSnapshot, deleteHistory: deleteHistory,
    setHistoryWatched: setHistoryWatched, setContinueHidden: setContinueHidden, isContinueHidden: isContinueHidden,
    restoreContinueAfterPlayback: restoreContinueAfterPlayback,
    continueRows: continueRows, lastWatchedEpisode: lastWatchedEpisode,
    nextConfirmedEpisode: nextConfirmedEpisode, episodeProgressFraction: episodeProgressFraction,
    canonicalEpisodeTarget: canonicalEpisodeTarget, isEpisodeCompleted: isEpisodeCompleted, nextCatalogEpisode: nextCatalogEpisode,
    rankResults: rankResults,
    readPrefs: readPrefs, writePrefs: writePrefs, readSubtitlePref: readSubtitlePref, writeSubtitlePref: writeSubtitlePref,
    readLibraryPref: readLibraryPref, writeLibraryPref: writeLibraryPref,
    validControlShading: validControlShading, readControlShadingPref: readControlShadingPref, writeControlShadingPref: writeControlShadingPref,
    tvPlayerUrl: tvPlayerUrl, moviePlayerUrl: moviePlayerUrl, imageUrl: imageUrl, providerApp: providerApp, providerWatchUrl: providerWatchUrl,
    websiteSearch: websiteSearch, returnEpisode: returnEpisode, returnMovie: returnMovie, providerIdentity: providerIdentity,
    groupProviders: groupProviders };
})(typeof window !== "undefined" ? window : globalThis);

(function (root) {
  "use strict";

  var STATES = {
    PLAYBACK_HIDDEN: "PLAYBACK_HIDDEN",
    CONTROLS_VISIBLE: "CONTROLS_VISIBLE",
    SUBMENU_OPEN: "SUBMENU_OPEN",
    COMMAND_IN_PROGRESS: "COMMAND_IN_PROGRESS",
    DIAGNOSTICS_OPEN: "DIAGNOSTICS_OPEN",
    NATIVE_FOCUS: "NATIVE_FOCUS",
  };
  var PREVIEW_ORIGIN = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
  var CONTROL_IDS = ["rewind", "play-pause", "forward", "previous-episode", "subtitles", "episodes", "next-episode", "manual-end", "provider-choice", "unload-provider", "diagnostics-open", "recover-provider", "experiment-play", "experiment-pause", "experiment-back", "experiment-forward", "experiment-volume", "experiment-unmute", "experiment-focus", "experiment-skip", "watch-exit", "watch-fullscreen", "audio-language", "vidzen-server", "skip-segment"];
  var LEGACY_MASK_SIZE_KEY = "horizon-video-lab-mask-size-v1";
  var CONTROL_SHADING_PRESETS = {
    off: { top: 0, bottom: 0 },
    minimal: { top: 5, bottom: 5 },
    light: { top: 8, bottom: 8 },
    subtle: { top: 10, bottom: 10 },
    medium: { top: 12, bottom: 15 },
    standard: { top: 15, bottom: 20 },
    strong: { top: 20, bottom: 25 },
    maximum: { top: 25, bottom: 35 },
  };
  var COMMANDS = { rewind: "seek_backward", "play-pause": "pause_toggle", forward: "seek_forward" };
  var IDLE_MS = 5000;
  // A watchdog for a future acknowledged adapter, not a delay before sending.
  // The 500 ms end-to-end target must be measured with the real transport.
  var COMMAND_RECOVERY_MS = 3000;
  var BATCH_RECOVERY_MS = 30000;
  var BATCH_CANCEL_GRACE_MS = 5000;
  var SEEK_COUNTS = [1, 3, 6, 12, 30, 60];
  var SEEK_LABELS = ["10s", "30s", "1m", "2m", "5m", "10m"];
  var BOLT_STARTUP_GRACE_MS = 55000;
  var BOLT_STALL_GRACE_MS = 45000;
  var BOLT_SEEK_GRACE_MS = 20000;
  var BOLT_SEEK_LANDING_S = 10;
  var FRAME_INPUT_GUARD_MS = 6000;
  var BOLT_WATCHDOG_TICK_MS = 5000;
  var RETURN_STALL_MS = 8000;
  var BOLT_CONTROL_PENDING_MS = 3000;
  var LAB_POSITION_FRESH_MS = 15000;
  var LAB_RELOAD_TIMEOUT_MS = 25000;
  var LAB_POSITION_TOLERANCE = 12;
  var PROGRESS_PROVIDERS = ["vidbolt", "vidy", "stellar", "vidzen", "kototv", "strm", "megaplay"];
  var ANIME_CHOICE_KEY = "horizon_anime_provider_v1";
  var ANIME_AUDIO_KEY = "horizon_anime_audio_v1";
  var ANIME_NOTICE_MS = 8000;

  function keyName(event) {
    var key = event && event.key;
    if (key === "Enter" || key === "Select" || key === "OK" || key === "NumpadEnter") return "OK";
    if (key === "Escape" || key === "Backspace" || key === "BrowserBack" || key === "GoBack") return "Back";
    if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") return key;
    var code = event && (event.keyCode || event.which);
    if (code === 13) return "OK";
    if (code === 8 || code === 27 || code === 4 || code === 461) return "Back"; // 461: LG webOS remote Back
    if (code >= 37 && code <= 40) return ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"][code - 37];
    return key || "Unknown";
  }

  function createPlayer(doc, nav, clock, options) {
    var get = function (id) { return doc.getElementById(id); };
    var frame = get("player-frame");
    if (!frame) return null;
    var capture = get("remote-capture");
    var overlay = get("overlay");
    var controls = CONTROL_IDS.map(get);
    var diagnosticButtons = [get("diagnostics-close"), get("compat-quality"),
      get("compat-autoplay"), get("compat-play"), get("compat-reset"),
      get("vidfast-autoplay"), get("vidfast-reset"),
      get("vidlink-default-off"), get("vidlink-default-on"), get("vidlink-jw-on"),
      get("vidlink-focus-default"), get("vidbolt-autoplay-toggle"), get("vidbolt-auto-recover"),
      get("vidbolt-stop"), get("vidbolt-native-focus")];
    var menuButtons = [get("menu-cancel"), get("menu-change")];
    var independentButtons = [get("independent-subtitle-off"), get("independent-subtitle-english"),
      get("independent-subtitle-offset"), get("independent-subtitle-setup")];
    var SOURCE_IDS = ["auto", "embedded", "tsukihime", "subdl", "subvault", "opensubtitles"];
    var SOURCE_NAMES = { auto: "Automatic", embedded: "Embedded", tsukihime: "TsukiHime", subdl: "SubDL",
      subvault: "Subvault", opensubtitles: "OpenSubtitles" };
    var sourceButtons = SOURCE_IDS.map(function (id) { return get("independent-source-" + id); });
    independentButtons = independentButtons.concat(sourceButtons);
    var audioLanguages = ["auto", "en", "ja", "de"];
    var audioLabels = { auto: "Default", en: "English", ja: "Japanese", de: "German" };
    var audioMenuButtons = [get("audio-lang-auto"), get("audio-lang-en"),
      get("audio-lang-ja"), get("audio-lang-de")];
    var audioLanguageMenuOpen = false;
    var audioLanguageSelected = 0;
    function readAudioLanguagePref() {
      try {
        var saved = clock.sessionStorage && clock.sessionStorage.getItem("horizon_audio_pref");
        return saved && audioLanguages.indexOf(saved) !== -1 ? saved : "auto";
      } catch (_e) {
        return "auto";
      }
    }
    function writeAudioLanguagePref(lang) {
      try {
        if (clock.sessionStorage) clock.sessionStorage.setItem("horizon_audio_pref", lang);
      } catch (_e) {}
    }
    var currentAudioLanguage = readAudioLanguagePref();
    // What is playing for anime (a missing dub falls back to Japanese), else the saved preference.
    function shownAudioLanguage() {
      if (!isAnimeProvider()) return currentAudioLanguage;
      var a = animeState();
      return a ? a.track === "dub" ? "en" : "ja" : readAnimeAudio();
    }
    function updateAudioLanguageUI() {
      var mode = get("audio-language-mode"), shown = shownAudioLanguage(), forAnime = isAnimeProvider();
      if (mode) mode.textContent = audioLabels[shown] || "Default";
      audioMenuButtons.forEach(function (btn, idx) {
        if (!btn) return;
        btn.hidden = forAnime && audioLanguages[idx] !== "en" && audioLanguages[idx] !== "ja";
        btn.setAttribute("aria-pressed", audioLanguages[idx] === shown ? "true" : "false");
      });
    }
    var upNextButtons = [get("up-next-play")];
    var catalog = root.HorizonEpisodes;
    var providers = root.HorizonPlaybackProviders;
    var diagnostics = root.HorizonPlayerDiagnostics.create(root, doc, frame, clock);
    var route = catalog.parse(nav.search);
    if (route.fromSearch) get("player-shell").classList.add("watch-player");
    var playerUa = root.navigator && root.navigator.userAgent || "";
    // Horizon Watch on phones/tablets: tap controls instead of remote capture. TVs keep their path.
    var televisionUa = /Vizio|SmartCast|Web0S|webOS|SmartTV|NetCast|Tizen|Android ?TV|Google ?TV/i.test(playerUa);
    // As in Watch's mobile.js: an Android box naming only its model has no touch screen.
    var touchWatch = route.fromSearch && !televisionUa
      && (/iPhone|iPad|iPod/i.test(playerUa) || /Android/i.test(playerUa) && root.navigator.maxTouchPoints !== 0
        || !!(clock.matchMedia && clock.matchMedia("(pointer: coarse)").matches
          && !clock.matchMedia("(pointer: fine)").matches));
    var desktopWatch = touchWatch || route.fromSearch && !!(clock.matchMedia
      && (clock.matchMedia("(pointer: fine)").matches || clock.matchMedia("(any-pointer: fine)").matches))
      && !televisionUa;
    var playerShell = get("player-shell");
    var desktopFullscreenButton = get("watch-fullscreen");
    var fullscreenWasActive = false;
    var fullscreenExitAt = -Infinity;
    // iPhone Safari fullscreens only video elements, never the player shell.
    var fullscreenUnsupported = doc.fullscreenEnabled === false
      || !playerShell.requestFullscreen && !playerShell.webkitRequestFullscreen;
    if (touchWatch) playerShell.classList.add("watch-touch");
    // iOS: "ambient" keeps playback out of Now Playing (Dynamic Island); the accepted cost is that silent mode mutes it.
    var audioSession = touchWatch && /iPhone|iPad|iPod|Macintosh/.test(playerUa) && clock.navigator.audioSession || null;
    function setAudioType(type) {
      if (!audioSession) return;
      try { audioSession.type = type; } catch (_error) {}
    }
    setAudioType("ambient"); // before any provider frame exists
    var phoneEvents = [];
    function phoneEvent(name) {
      if (!touchWatch) return;
      phoneEvents.push(Math.round(now() / 1000) + "s " + name);
      if (phoneEvents.length > 14) phoneEvents.shift();
    }
    if (audioSession && typeof audioSession.addEventListener === "function")
      audioSession.addEventListener("statechange", function () { phoneEvent("audio " + audioSession.state); });
    if (desktopWatch) {
      playerShell.classList.add("watch-desktop");
      capture.tabIndex = -1;
    }
    var provider = providers.select(route.provider);
    var animeKit = root.HorizonAnime || null;
    var anime = null, animeNoticeTimer = null, animePositionAt = 0, animeSubtitleUrl = null, subtitleVariant = "";
    var animeAsset = route.mediaType === "movie" ? "movie:" + (route.current || {}).movieId
      : "tv:" + (route.current || {}).showId;
    var animeTitle = !!animeKit && !route.invalid && !!route.current && animeKit.isAnime(route.mediaType === "movie",
      route.current.movieId || route.current.showId, route.current.season);
    // Anime starts on its primary provider; a manual choice for this title is kept for the session.
    if (animeTitle) {
      var animeChoice = readAnimeChoices()[animeAsset];
      provider = animeKit.isProvider(animeChoice) || providers.compatible(route.current).indexOf(animeChoice) >= 0
        ? animeChoice : animeKit.PROVIDERS[0];
    }
    function readAnimeChoices() {
      try { return JSON.parse(clock.sessionStorage && clock.sessionStorage.getItem(ANIME_CHOICE_KEY) || "{}") || {}; }
      catch (_error) { return {}; }
    }
    function writeAnimeChoice(value) {
      var choices = readAnimeChoices();
      choices[animeAsset] = value;
      try { if (clock.sessionStorage) clock.sessionStorage.setItem(ANIME_CHOICE_KEY, JSON.stringify(choices)); }
      catch (_error) {}
    }
    // Anime audio is remembered on its own, apart from the general audio preference.
    var animeStorage = null;
    try { animeStorage = options && options.progressStorage || root.localStorage; } catch (_error) {}
    function readAnimeAudio() {
      try { return animeStorage && animeStorage.getItem(ANIME_AUDIO_KEY) === "en" ? "en" : "ja"; }
      catch (_error) { return "ja"; }
    }
    function writeAnimeAudio(value) {
      try { if (animeStorage) animeStorage.setItem(ANIME_AUDIO_KEY, value); } catch (_error) {}
    }
    function isAnimeProvider(value) { return !!animeKit && animeKit.isProvider(value === undefined ? provider : value); }
    function animeState() { return isAnimeProvider() && anime ? anime.state() : null; }
    function availableProviders() {
      var general = providers.compatible(currentEpisode);
      return animeTitle ? animeKit.PROVIDERS.concat(general) : general;
    }
    var compatibilityMode = providers.BASELINE;
    var vidFastMode = providers.BASELINE;
    var vidLinkMode = "defaultOff";
    var vidBoltAutoplay = true;
    // iOS/Android only let the cross-origin VidBolt frame start sound after a touch inside that frame
    // (a tap on Horizon's controls does not count). Touch players load without autoplay and let the
    // first tap reach VidBolt's own Play button; Horizon takes over after the clock advances.
    function setTapToStart(on) { playerShell.classList[on ? "add" : "remove"]("tap-to-start"); }
    // Providers refuse to play inside a sandboxed frame, so the browser cannot be told to deny their
    // popups or top-level redirects. A tap that reaches a provider (tap-to-start, or a click that moves
    // focus into the frame) is the only way such a navigation gets user activation, so for that window
    // any navigation Horizon did not start asks the browser to confirm. Popups still open; the page survives.
    var leaving = false, frameInputUntil = 0;
    // Document and window listeners are removed again by dispose(); only pagehide/pageshow outlive it,
    // because iOS can restore a disposed page from the back-forward cache.
    var globalListeners = [];
    function listen(target, type, handler) {
      target.addEventListener(type, handler);
      globalListeners.push([target, type, handler]);
    }
    function go(url) { leaving = true; nav.replace(url); }
    var boltAutoRecover = true;
    var boltStartupGraceMs = options && typeof options.boltStartupGraceMs === "number"
      && isFinite(options.boltStartupGraceMs) && options.boltStartupGraceMs >= 30000
      && options.boltStartupGraceMs <= 120000 ? options.boltStartupGraceMs : BOLT_STARTUP_GRACE_MS;
    var boltAutoAttempts = 0;
    var boltRecoveryAttempts = 0;
    var boltLastRecoveryAt = null;
    var boltLastRecoveryReason = "none";
    var boltGeneration = 0;
    var boltSession = null;
    var boltWatchdogTimer = null;
    var boltLastConfirmed = null;
    var boltRestoreRequest = null;
    var boltPosition = null;
    var boltPositionAt = 0;
    var boltDuration = null;
    var boltSeekPending = false;
    var boltControlTimer = null;
    var boltRecoveryStartedAt = null;
    var boltRecoveryResult = "none";
    var boltRecoveryResultAt = null;
    var boltRecoveryGeneration = null;
    var boltRecoveryFromGeneration = null;
    var boltRecoveryFromLoads = null;
    var boltRecoveryDecision = "no explicit failure signal";
    var riftState = null;
    var riftPosition = null;
    var riftPositionAt = 0;
    var riftDuration = null;
    var riftSeekTarget = null;
    var riftSeekSentAt = 0;
    var riftStateRequestedAt = null;
    var riftPaused = null;
    var nativeFocusTimer = null;
    var focusAttempts = 0;
    var parentKeysDuringFocus = 0;
    var lastFocusResult = "none";
    var frameLoaded = false;
    var diagnosticSelected = 0;
    var isMovie = route.mediaType === "movie";
    var currentEpisode = route.current || {};
    var PLAYER_PROGRESS_KEY = "horizon-video-lab-progress-v1";
    var playerProgressStorage = options && options.progressStorage;
    try { if (!playerProgressStorage) playerProgressStorage = root.localStorage; } catch (_error) { playerProgressStorage = null; }
    // Retire the temporary Video Lab mask-size key so Watch Settings stays authoritative.
    try { if (playerProgressStorage && typeof playerProgressStorage.removeItem === "function") playerProgressStorage.removeItem(LEGACY_MASK_SIZE_KEY); playerProgressStorage && playerProgressStorage.removeItem && playerProgressStorage.removeItem("horizon-audio-experiment"); } catch (_error) {}
    var activeControlShading = route.shading && CONTROL_SHADING_PRESETS[route.shading] ? route.shading : "standard";
    var shadingHeights = CONTROL_SHADING_PRESETS[activeControlShading];
    if (playerShell && playerShell.style && typeof playerShell.style.setProperty === "function") {
      playerShell.style.setProperty("--mask-top-height", shadingHeights.top + "vh");
      playerShell.style.setProperty("--mask-bottom-height", shadingHeights.bottom + "vh");
    }
    var initialSavedProgress = route.startOver ? null : route.resumePosition !== null && route.resumeDuration !== null
      && route.resumePosition > 0 && route.resumePosition <= route.resumeDuration + 2
      ? { position: Math.min(route.resumePosition, route.resumeDuration), duration: route.resumeDuration,
        updatedAt: route.resumeUpdatedAt || 1, provider: "vidbolt", completed: false } : null;
    var initialRestoreTarget = null;
    var initialRestoreConsumed = false;
    var progressLastWriteAt = 0;
    var checkpointAsset = isMovie ? "movie:" + currentEpisode.movieId : "tv:" + currentEpisode.showId;
    var checkpointSync = root.HorizonCheckpointSync
      && root.HorizonCheckpointSync.create(clock, nav, checkpointAsset, route.fromSearch && !route.invalid);
    var playbackActivityAt = 0, activitySample = null;
    function observePlaybackActivity(position, playing) {
      if (!route.handoff || playbackActivityAt) return;
      if (!playing) { activitySample = null; return; }
      var stamp = Date.now();
      if (activitySample) {
        var delta = position - activitySample.position;
        var elapsed = (stamp - activitySample.at) / 1000;
        if (delta >= 0.75 && elapsed <= 15 && delta <= elapsed * 2 + 1)
          playbackActivityAt = stamp;
        else if (delta >= 0 && delta < 0.75 && elapsed <= 15) return;
      }
      activitySample = { position: position, at: stamp };
    }
    function validPlayerProgress(record) {
      if (!record || !Number.isFinite(record.position) || record.position <= 0
          || !Number.isFinite(record.duration) || record.duration <= 0 || record.duration > 10000000
          || record.position > record.duration + 2
          || !Number.isFinite(record.updatedAt) || PROGRESS_PROVIDERS.indexOf(record.provider) < 0
          || record.provider !== "vidbolt" && record.duration < (isMovie ? 1200 : 600)) return null;
      return { position: Math.min(record.position, record.duration), duration: record.duration,
        updatedAt: record.updatedAt, provider: record.provider, completed: record.completed === true };
    }
    function playerProgressItems() {
      var parsed = JSON.parse(playerProgressStorage && playerProgressStorage.getItem(PLAYER_PROGRESS_KEY) || "null");
      return parsed && parsed.version === 1 && Array.isArray(parsed.items) ? parsed.items : [];
    }
    function readPlayerProgress(identity) {
      try {
        return validPlayerProgress(playerProgressItems().find(function (entry) { return entry && entry.identity === identity; }));
      } catch (_error) { return null; }
    }
    function clearPlayerProgress(identity) {
      if (!playerProgressStorage) return;
      try {
        var parsed = JSON.parse(playerProgressStorage.getItem(PLAYER_PROGRESS_KEY) || "null");
        var items = parsed && parsed.version === 1 && Array.isArray(parsed.items) ? parsed.items : [];
        playerProgressStorage.setItem(PLAYER_PROGRESS_KEY, JSON.stringify({ version: 1,
          items: items.filter(function (entry) { return entry && entry.identity !== identity; }) }));
      } catch (_error) {}
    }
    function storePlayerProgress(position, duration, completed, force, allowRegression) {
      if (PROGRESS_PROVIDERS.indexOf(provider) < 0 || !playerProgressStorage || !Number.isFinite(position)
          || !Number.isFinite(duration) || duration <= 0 || duration > 10000000
          || position <= 0 || position > duration + 2) return null;
      // Watch bookmarks require a credible feature/episode timeline. VidBolt
      // has no content ID, so short pre-roll and preview clocks are excluded.
      if (route.fromSearch && duration < (isMovie ? 1200 : 600)) return null;
      var stamp = Date.now();
      if (!force && stamp - progressLastWriteAt < 15000) {
        if (checkpointSync) checkpointSync.flush(false);
        return null;
      }
      var record = { identity: boltIdentity(), position: Math.min(position, duration), duration: duration,
        updatedAt: stamp, provider: provider, completed: completed === true };
      if (playbackActivityAt) record.activityAt = playbackActivityAt;
      if (checkpointSync && !isMovie && currentEpisode.title) record.episodeTitle = currentEpisode.title.slice(0, 160);
      try {
        var parsed = JSON.parse(playerProgressStorage.getItem(PLAYER_PROGRESS_KEY) || "null");
        var items = parsed && parsed.version === 1 && Array.isArray(parsed.items) ? parsed.items : [];
        var existing = items.find(function (entry) { return entry && entry.identity === record.identity; });
        if (existing && existing.completed === true) {
          record.completed = true;
          if (!allowRegression) {
            record.position = Math.min(existing.position, existing.duration);
            record.duration = existing.duration;
          }
        }
        if (existing && existing.position === record.position && existing.duration === record.duration
            && existing.completed === record.completed && (!record.activityAt || existing.activityAt === record.activityAt)) {
          if (checkpointSync) checkpointSync.flush(force, force);
          return existing;
        }
        if (existing) record.updatedAt = Math.max(record.updatedAt, existing.updatedAt + 1);
        items = items.filter(function (entry) { return entry && entry.identity !== record.identity; });
        items.unshift(record); items = items.slice(0, 100);
        playerProgressStorage.setItem(PLAYER_PROGRESS_KEY, JSON.stringify({ version: 1, items: items }));
        progressLastWriteAt = stamp;
        if (checkpointSync) {
          checkpointSync.remember(record);
          checkpointSync.flush(force, force);
        }
        return record;
      } catch (_error) { return null; }
    }
    function confirmedProgressRecord() {
      if (isAnimeProvider()) {
        var a = animeState();
        if (!a || !a.started || a.seekTarget !== null || !(a.duration > 0) || !(a.position > 0)
            || a.position > a.duration + 2) return null;
        return { position: Math.min(a.position, a.duration), duration: a.duration, updatedAt: Date.now(),
          provider: provider, completed: a.ended || a.position / a.duration >= 0.95 };
      }
      if (provider === providers.VIDBOLT) {
        if (!boltSession || boltSession.identity !== boltIdentity() || boltSession.seekTarget !== null
            || boltSession.seekUnconfirmed) return null;
        var position = boltLastConfirmed && boltLastConfirmed.identity === boltIdentity()
          ? boltLastConfirmed.position : boltPosition;
        if (boltSession.restoreKind === "resume" && boltSession.restoreResult === "position confirmed"
            && boltSession.advancedAt === null && boltSession.restoreBaseline
            && !(boltLastConfirmed && boltLastConfirmed.identity === boltIdentity())
            && Math.abs((boltPosition || 0) - Math.max(0, boltSession.restoreBaseline.position - 10)) <= 12) {
          return boltSession.restoreBaseline;
        }
        var duration = boltLastConfirmed && boltLastConfirmed.identity === boltIdentity()
          ? boltLastConfirmed.duration : boltDuration;
        if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0 || duration > 10000000
            || position <= 0 || position > duration + 2) return null;
        var boltCompleted = boltSession.endedAt !== null || (duration >= 60 && position / duration >= 0.95);
        return { position: Math.min(position, duration), duration: duration,
          updatedAt: Date.now(), provider: "vidbolt", completed: boltCompleted };
      }
      if (["vidy", "stellar", "vidzen"].indexOf(provider) >= 0) {
        if (labPending || vidzenPending && vidzenPending.command === "seek") return null;
        var minDur = isMovie ? 1200 : 600;
        if (!Number.isFinite(labPosition) || !Number.isFinite(labDuration) || labDuration < minDur
            || labDuration > 10000000 || labPosition <= 0 || labPosition > labDuration + 2) return null;
        return { position: Math.min(labPosition, labDuration), duration: labDuration,
          updatedAt: Date.now(), provider: provider, completed: labPosition / labDuration >= 0.95 };
      }
      return null;
    }
    function markStoredProgressComplete() {
      var saved = readPlayerProgress(boltIdentity());
      if (saved) storePlayerProgress(saved.position, saved.duration, true, true);
    }
    function checkpointCurrent() {
      var confirmed = confirmedProgressRecord();
      var prior = confirmed && readPlayerProgress(boltIdentity());
      return confirmed && storePlayerProgress(confirmed.position, confirmed.duration, confirmed.completed, true,
        !(prior && prior.completed));
    }
    if (checkpointSync && !route.startOver && route.handoffAt > 0 && playerProgressStorage) {
      try {
        var savedCheckpoints = JSON.parse(playerProgressStorage.getItem(PLAYER_PROGRESS_KEY) || "null");
        if (savedCheckpoints && savedCheckpoints.version === 1 && Array.isArray(savedCheckpoints.items)) {
          savedCheckpoints.items.slice(0, 100).filter(function (record) {
            return record && record.updatedAt >= route.handoffAt && Date.now() - record.updatedAt < 86400000
                && (record.identity === checkpointAsset || typeof record.identity === "string"
                  && record.identity.indexOf(checkpointAsset + ":") === 0) && readPlayerProgress(record.identity);
          }).slice(0, 16).forEach(checkpointSync.remember);
          checkpointSync.flush(true);
        }
      } catch (_error) {}
    }
    // VidBolt does not identify the media behind its timeline. A very short
    // timeline may be a pre-roll, so it cannot confirm episode completion.
    // Keep its partial checkpoint and let a later content timeline take over.
    function credibleBoltCompletionTimeline() {
      return boltSession && Number.isFinite(boltSession.duration)
        && boltSession.duration >= 60;
    }
    if (route.startOver) clearPlayerProgress(isMovie ? "movie:" + currentEpisode.movieId
      : "tv:" + currentEpisode.showId + ":" + currentEpisode.season + ":" + currentEpisode.episode);
    if (!route.startOver) {
      var cachedProgress = readPlayerProgress(isMovie ? "movie:" + currentEpisode.movieId
        : "tv:" + currentEpisode.showId + ":" + currentEpisode.season + ":" + currentEpisode.episode);
      var selectedProgress = initialSavedProgress && (!cachedProgress || initialSavedProgress.updatedAt >= cachedProgress.updatedAt)
        ? initialSavedProgress : cachedProgress;
      if (selectedProgress && !selectedProgress.completed) initialRestoreTarget = Math.max(0, selectedProgress.position - 10);
    }
    var manualEndEnabled = !isMovie && route.testEnd && currentEpisode.showId === 2190 && nav.origin === PREVIEW_ORIGIN;
    var resolver = options && options.episodeResolver || (!isMovie && (currentEpisode.showId === 2190 || route.tvdbId)
      ? catalog.createResolver({ clock: clock, showId: currentEpisode.showId, tvdbId: route.tvdbId }) : {
        current: function () { return Promise.resolve(null); },
        resolve: function () { return Promise.resolve({ kind: "unknown", reason: "provider_metadata_unavailable" }); }
      });
    var watchCatalog = options && options.episodeCatalog || (route.fromSearch && !isMovie && !route.invalid
      && catalog.createWatchCatalog(clock, currentEpisode.showId,
        animeTitle ? animeKit.resolver(clock, currentEpisode.showId) : resolver));
    if (watchCatalog && !(options && options.episodeResolver)) resolver = watchCatalog;
    var episodeMenu = watchCatalog && root.HorizonEpisodeMenu && root.HorizonEpisodeMenu.create({
      doc: doc, catalog: watchCatalog, current: currentEpisode,
      progress: function (season, number) {
        var saved = readPlayerProgress("tv:" + currentEpisode.showId + ":" + season + ":" + number);
        return season === currentEpisode.season && number === currentEpisode.episode
          ? confirmedProgressRecord() || saved : saved;
      },
      // Reads the saved progress once and answers per episode, for lists of hundreds of rows.
      progressReader: function () {
        var byIdentity = Object.create(null);
        try {
          playerProgressItems().forEach(function (entry) {
            if (entry && typeof entry.identity === "string" && !(entry.identity in byIdentity)) byIdentity[entry.identity] = entry;
          });
        } catch (_error) {}
        return function (season, number) {
          var saved = validPlayerProgress(byIdentity["tv:" + currentEpisode.showId + ":" + season + ":" + number]);
          return season === currentEpisode.season && number === currentEpisode.episode
            ? confirmedProgressRecord() || saved : saved;
        };
      },
      onSelect: function (target) { launchEpisode(target); },
      onFallback: function () { transitionTo(episodeListUrl()); },
      onClose: function () { closeEpisodeMenu(); }
    });
    var adapter = options && options.commandAdapter;
    if (!adapter && root.HorizonPlayerBridge) adapter = root.HorizonPlayerBridge.create(clock);
    var subtitleMode = route.subtitle;
    var independentMenuIndex = 0;
    var providerButtons = [];
    var independentTimelineEnded = false;
    var subtitleIdentity = isMovie ? "movie:" + currentEpisode.movieId
      : "tv:" + currentEpisode.showId + ":" + currentEpisode.season + ":" + currentEpisode.episode;
    var subtitleAsset = subtitleIdentity;
    var subtitleTarget = isMovie ? { type: "movie", id: currentEpisode.movieId }
      : { type: "tv", id: currentEpisode.showId, season: currentEpisode.season, episode: currentEpisode.episode };
    if (!isMovie && route.tvdbId) subtitleTarget.tvdb = route.tvdbId;
    var subtitleFetch = options && options.subtitleFetch || clock.fetch.bind(clock);
    var fetchSubtitles = animeKit ? animeKit.subtitleFetch(clock, subtitleFetch,
      function () { return animeSubtitleUrl; }) : subtitleFetch;
    // Anime keeps its own choice per audio track, apart from general titles: on for Japanese audio and
    // off for dubs until the viewer says otherwise.
    var animeCaptionsKey = "horizon_anime_subtitles_v1", animeCaptions = { sub: true, dub: false };
    var animeTrack = null, embeddedCaptions = false;
    try {
      var storedCaptions = JSON.parse(playerProgressStorage && playerProgressStorage.getItem(animeCaptionsKey));
      if (storedCaptions) animeCaptions = { sub: storedCaptions.sub !== false, dub: storedCaptions.dub === true,
        source: SOURCE_IDS.indexOf(storedCaptions.source) < 0 ? undefined : storedCaptions.source };
    } catch (_error) {}
    function chooseSubtitles(enabled) {
      independentSubtitles.setEnabled(enabled);
      // A choice made over an embed's own captions says nothing about what to show elsewhere.
      if (!isAnimeProvider() || !animeTrack || embeddedCaptions) return;
      animeCaptions[animeTrack] = enabled;
      saveAnimeCaptions();
    }
    function saveAnimeCaptions() {
      try {
        if (playerProgressStorage) playerProgressStorage.setItem(animeCaptionsKey, JSON.stringify(animeCaptions));
      } catch (_error) {}
    }
    // True while an embed's own captions are what the viewer is reading.
    function showingEmbed(value) { return embeddedCaptions && isAnimeProvider() && !value.enabled; }
    function chooseSource(id) {
      var embed = embeddedCaptions && isAnimeProvider();
      // Over an embed, "Embedded" just means Horizon's captions step aside.
      if (id === "embedded" && embed) independentSubtitles.setEnabled(false);
      else {
        independentSubtitles.choose(id);
        saveSubtitleOffset(independentSubtitles.state().offset);
      }
      if (!isAnimeProvider() || !animeTrack) return;
      animeCaptions.source = id;
      if (!embed) animeCaptions[animeTrack] = true;
      saveAnimeCaptions();
    }
    function retargetSubtitles(url, variant, track) {
      animeSubtitleUrl = url;
      if (variant !== subtitleVariant) {
        subtitleVariant = variant;
        subtitleAsset = subtitleIdentity + (variant ? ":" + variant : "");
        independentSubtitles.setTarget(variant ? Object.assign({ variant: variant }, subtitleTarget) : subtitleTarget, false);
      }
      var saved = subtitleOffsets.find(function (entry) { return entry && entry.asset === subtitleAsset; });
      animeTrack = track;
      // The embedded players draw their own English captions, on dubs too, and offer no way to turn
      // them off from here, so Horizon's never switch themselves on over them.
      embeddedCaptions = provider !== "kototv";
      var enabled = !embeddedCaptions && animeCaptions[track] === true;
      var choice = animeCaptions.source || "auto";
      if (choice === "embedded" && embeddedCaptions) choice = "auto";
      independentSubtitles.restore({ offset: saved && saved.offset, enabled: enabled, choice: choice });
      if (enabled) independentSubtitles.load();
    }
    var subtitleOffsetsKey = "horizon_subtitle_offsets_v1";
    var subtitleOffsets = [];
    try {
      var storedOffsets = JSON.parse(playerProgressStorage && playerProgressStorage.getItem(subtitleOffsetsKey));
      if (Array.isArray(storedOffsets)) subtitleOffsets = storedOffsets.slice(0, 32);
    } catch (_error) {}
    function saveSubtitleOffset(offset) {
      subtitleOffsets = subtitleOffsets.filter(function (entry) { return entry && entry.asset !== subtitleAsset; });
      if (offset !== 0) subtitleOffsets.unshift({ asset: subtitleAsset, offset: offset });
      if (subtitleOffsets.length > 32) subtitleOffsets.length = 32;
      try {
        if (playerProgressStorage) playerProgressStorage.setItem(subtitleOffsetsKey, JSON.stringify(subtitleOffsets));
      } catch (_error) {}
    }
    var independentSubtitles = root.HorizonIndependentSubtitles.create({
      caption: get("horizon-caption-text"), fetch: fetchSubtitles,
      pairFetch: options && options.sessionFetch || (typeof clock.fetch === "function" ? clock.fetch.bind(clock) : null),
      status: function (value) {
        var status = get("independent-subtitle-status");
        var statusText = value.loading ? "Checking English subtitles…"
          : value.available ? "English available" + (value.source ? " · " + value.source : "")
            + (value.release ? " · " + (value.release.length > 40 ? value.release.slice(0, 39) + "…" : value.release) : "")
          : value.error === "subdl_unconfigured" ? "SubDL is not configured on this server."
          : value.error === "not_authorized" ? "Video Lab needs its own pairing. Select Connect Video Lab."
          : value.error === "subdl_auth_failed" ? "SubDL rejected the server credential."
          : value.error === "subdl_rate_limited" ? "SubDL request limit reached. Try again later."
          : value.error === "subdl_unavailable" || value.error === "subdl_invalid_response"
            || value.error === "subdl_identity_mismatch" ? "SubDL search failed. Try again later."
          : value.error === "download_unavailable" ? "Subtitle download failed. Try again later."
          : value.error === "unsupported_subtitle" ? "Subtitle file could not be read."
          : value.error === "subtitle_unavailable" ? "No English subtitles available."
          : value.error === "source_unavailable" ? "Subtitle sources could not be reached. Try again later."
          : value.error ? "Subtitle service could not be reached."
          : "Select English to check availability.";
        if (embeddedCaptions && isAnimeProvider()) {
          statusText = value.enabled
            ? (value.source || "English") + " over " + animeKit.label(provider)
              + "'s own captions. Choose Embedded if lines double."
            : "Embedded · " + animeKit.label(provider) + " draws its own English captions.";
        }
        if (value.wrapped && value.available) statusText = "Back to the first version. " + statusText;
        if (value.missed) statusText = SOURCE_NAMES[value.missed] + " had nothing to show. " + statusText;
        if (provider === providers.YAPGRID && !value.loading) {
          statusText += " · YapGrid cannot report playback time for subtitle sync.";
        }
        status.textContent = statusText;
        get("independent-subtitle-english").setAttribute("aria-disabled", value.available ? "false" : "true");
        get("independent-subtitle-setup").hidden = value.error !== "not_authorized";
        get("independent-subtitle-setup").tabIndex = value.error === "not_authorized" ? 0 : -1;
        var embedShowing = showingEmbed(value);
        var shownSource = embedShowing ? "embedded" : !value.enabled ? ""
          : value.source === "KoToTV" ? "embedded" : value.source.toLowerCase();
        var selectedSource = embedShowing ? "embedded" : value.choice;
        var hasEmbedded = isAnimeProvider() && (embeddedCaptions || !!animeSubtitleUrl);
        SOURCE_IDS.forEach(function (id, index) {
          var button = sourceButtons[index];
          button.hidden = id !== "auto" && (id === "embedded" ? !hasEmbedded : value.sources.indexOf(id) < 0);
          button.tabIndex = !button.hidden && state === STATES.SUBMENU_OPEN ? 0 : -1;
          button.setAttribute("aria-pressed", id === selectedSource ? "true" : "false");
          button.setAttribute("data-active", id === shownSource ? "true" : "false");
        });
        get("independent-subtitle-english").setAttribute("aria-pressed", value.enabled ? "true" : "false");
        get("independent-subtitle-off").setAttribute("aria-pressed", value.enabled ? "false" : "true");
        var offsetText = (value.offset > 0 ? "+" : "") + value.offset.toFixed(1) + "s";
        get("independent-subtitle-offset").textContent = touchWatch
          ? "‹ Earlier · Timing " + offsetText + " · Later ›"
          : "Timing: " + offsetText + " · Left earlier / Right later · OK resets";
        get("subtitle-mode").textContent = usesHorizonSubtitles()
          ? value.enabled ? "EN" : "OFF" : subtitleMode.toUpperCase();
      },
    });
    independentSubtitles.setTarget(subtitleTarget, false);
    var savedOffset = subtitleOffsets.find(function (entry) { return entry && entry.asset === subtitleAsset; });
    independentSubtitles.restore({ offset: savedOffset && savedOffset.offset, enabled: false });
    try {
      var transferred = clock.sessionStorage && clock.sessionStorage.getItem("horizon_subtitle_transfer_v1");
      if (clock.sessionStorage) clock.sessionStorage.removeItem("horizon_subtitle_transfer_v1");
      if (transferred) {
        var savedChoice = JSON.parse(transferred);
        var sameOriginReturn = false;
        try { sameOriginReturn = !!clock.document
          && new URL(clock.document.referrer).origin === nav.origin; } catch (_referrerError) {}
        var watchEpisodeReturn = savedChoice.fromWatchEpisodeList === true && !isMovie
          && savedChoice.showId === currentEpisode.showId;
        // Anime keeps its own saved choice, so a general title's never carries over to it or back.
        var samePool = (savedChoice.pool === "anime") === animeTitle && !isAnimeProvider();
        if (samePool && savedChoice.expires > Date.now() && (sameOriginReturn || watchEpisodeReturn))
          independentSubtitles.restore({ enabled: savedChoice.enabled, offset: savedOffset && savedOffset.offset,
            choice: SOURCE_IDS.indexOf(savedChoice.source) < 0 ? "auto" : savedChoice.source });
      }
    } catch (_error) {}
    if (independentSubtitles.state().enabled) independentSubtitles.load();
    var selected = 1;
    var menuSelected = 0;
    var menuConfirm = false;
    var state = STATES.PLAYBACK_HIDDEN;
    var idleTimer = null;
    var connectionTimer = null;
    var dispatchTimer = null;
    var dispatchFrame = null;
    var commandNumber = 0;
    var activeCommand = null;
    var commandMessage = "";
    var commandStartedAt = null;
    var disposed = false;
    var movieLoadTimer = null;
    var diagnosticsTimer = null;
    var labStatus = "No provider selected.";
    var labFirstEvent = null;
    var labPosition = null;
    var labDuration = null;
    var labPositionAt = 0;
    var labPaused = false;
    var labFirstClock = null; // first position this frame reported; tap-to-start ends once it moves on
    var labRestoreTarget = null;
    var labGeneration = 0;
    var labPending = null;
    var labPendingTimer = null;
    var virtualPaused = null;
    var vidzenPending = null;
    var vidzenPendingTimer = null;
    var vidzenStatusAt = null;
    var providerOptions = [];
    var providerMenuSelected = 0;
    var providerMenuOpen = false;
    var providerTab = "general";
    var vidzenServerOptions = providers.vidzenServers();
    var vidzenServerLabels = { auto: "Auto", hyperion: "Hyperion", proxima: "Proxima",
      mars: "Mars", jupiter: "Jupiter" };
    var currentVidzenServer = "auto";
    var vidzenServerMenuOpen = false;
    var vidzenServerSelected = 0;
    var providerReady = false;
    var providerPlaying = false;
    var providerFailed = false;
    var hideAfterCommand = false;
    var activeBatch = null;
    var batchPollTimer = null;
    var batchStopTimer = null;
    var seekLevels = { rewind: 0, forward: 0 };
    var upNextTarget = null;
    var upNextDismissed = false;
    var upNextLookup = 0;
    var upNextLookupPending = false;
    var leavingUpNextFocus = false;
    var transitionStarted = false;
    var episodeLookup = 0;
    var episodeLookupPending = false;
    var pauseTrace = null;
    var lastPauseTiming = null;

    function providerLabel(value) {
      return isAnimeProvider(value || provider) ? animeKit.label(value || provider) : providers.label(value || provider);
    }
    function playbackOnly() { return providers.isPlaybackOnly(provider); }
    function usesHorizonSubtitles() {
      return provider === providers.VIDBOLT || provider === "vidy"
        || provider === "vidzen" || provider === providers.YAPGRID || isAnimeProvider();
    }
    function isCommandProvider() { return provider === providers.VIDRIFT || provider === providers.VIDBOLT
      || provider === "vidzen"; }
    function transportMode() {
      if (isAnimeProvider()) return "anime";
      if (provider === "vidzen") return "direct";
      if (provider === "vidy" || provider === "stellar") return "virtual";
      if (provider === providers.VIDBOLT || provider === providers.YAPGRID) return "direct";
      return "unsupported";
    }
    function usesExperimentalRow() { return provider === providers.VIDRIFT; }
    function renderProviderChoice() {
      if (playbackOnly()) playerShell.classList.add("lab-playback");
      else playerShell.classList.remove("lab-playback");
      var choice = get("provider-choice");
      var text = "Provider: " + providerLabel();
      choice.setAttribute("aria-label", "Playback provider: " + providerLabel()
        + ". Press OK to choose a provider");
      choice.title = "Switch provider · current " + providerLabel();
      var label = choice.querySelector ? choice.querySelector(".action-label") : null;
      if (label) label.textContent = text;
      else choice.textContent = text;
      get("provider-indicator").textContent = providerLabel();
      get("vidzen-server").hidden = provider !== "vidzen";
      get("vidzen-server-label").textContent = vidzenServerLabels[currentVidzenServer];
      get("vidzen-server").setAttribute("aria-label", "Requested VidZen server: "
        + vidzenServerLabels[currentVidzenServer] + ". Press OK to choose a server");
      get("playback-timeline").hidden = true;
      var unloadBtn = get("unload-provider");
      if (unloadBtn) {
        unloadBtn.hidden = provider === providers.PRIMARY || provider === providers.VIDBOLT || isAnimeProvider();
      }
      var recoverBtn = get("recover-provider");
      recoverBtn.hidden = false;
      var recoverText = "Reload Player";
      var recoverLabel = recoverBtn.querySelector ? recoverBtn.querySelector(".action-label") : null;
      if (recoverLabel) recoverLabel.textContent = recoverText;
      else recoverBtn.textContent = recoverText;
      recoverBtn.title = recoverText;
      recoverBtn.setAttribute("aria-label", recoverText);
      desktopFullscreenButton.hidden = !desktopWatch || touchWatch && fullscreenUnsupported;
      get("watch-exit").hidden = false;
      get("watch-exit").title = route.fromSearch ? "Exit to Watch" : "Exit to Video Lab";
      get("watch-exit").setAttribute("aria-label", get("watch-exit").title);
      get("experimental-controls").hidden = !usesExperimentalRow();
      get("experiment-pause").hidden = false;
      get("experiment-volume").hidden = false;
      get("experiment-unmute").hidden = provider !== providers.VIDRIFT;
      get("experiment-focus").hidden = provider !== providers.VIDRIFT;
      get("experiment-skip").hidden = provider !== providers.VIDRIFT;
      ["rewind", "play-pause", "forward"].forEach(function (id) {
        get(id).hidden = usesExperimentalRow();
        get(id).disabled = playbackOnly() && transportMode() === "unsupported";
      });
      get("subtitle-mode").textContent = usesHorizonSubtitles()
        ? independentSubtitles.state().enabled ? "EN" : "OFF" : subtitleMode.toUpperCase();
      get("subtitles").hidden = false;
      get("subtitles").disabled = !usesHorizonSubtitles();
      get("subtitles").title = get("subtitles").disabled ? "Horizon subtitle selection unavailable for this provider"
        : provider === providers.YAPGRID ? "Horizon subtitles (sync unavailable on YapGrid)" : "Horizon subtitles";
      var audioLangBtn = get("audio-language");
      if (audioLangBtn) audioLangBtn.hidden = false;
      get("audio-language-status").textContent = isAnimeProvider()
        ? "Japanese is the original audio. Switching reloads and keeps your place."
        : provider === providers.VIDBOLT
        ? "Spoken audio preference for VidBolt. Actual track availability depends on provider."
        : "Horizon language preference only. Select audio tracks inside this provider's player when available.";
      updateAudioLanguageUI();
      renderBoltPlayPause();
      renderSeekLabels();
    }

    function now() { return clock.performance && clock.performance.now ? clock.performance.now() : Date.now(); }
    function boltIdentity() {
      return isMovie ? "movie:" + currentEpisode.movieId
        : "tv:" + currentEpisode.showId + ":" + currentEpisode.season + ":" + currentEpisode.episode;
    }
    function boltAge(value) { return value === null ? "none" : Math.max(0, Math.floor((now() - value) / 1000)) + "s ago"; }
    function boltPageTime(value) {
      return value === null ? "none" : "+" + (value / 1000).toFixed(1) + "s page time";
    }
    function boltSinceStart(value, session) {
      return value === null ? "none" : "+" + ((value - session.createdAt) / 1000).toFixed(1) + "s";
    }
    function boltStallDetail(s, reason) {
      if (reason === "suspected-playback-stall") return "position stopped advancing";
      if (s.loadedAt === null) return "iframe load not observed";
      if (s.readyAt === null && s.playAt === null) return "iframe loaded; no ready or play";
      if (s.firstTimeupdateAt === null) return "ready/play reported; no timeupdate";
      return "ready/play reported; position not advancing";
    }
    function clearBoltControlTimer() {
      if (boltControlTimer !== null) { clock.clearTimeout(boltControlTimer); boltControlTimer = null; }
    }
    // The overlay is invisible (and aria-hidden) while playback is hidden, so its DOM is only kept
    // current when it can be seen; showControls() flushes the latest state. Skipping the writes avoids
    // ~50 mutations and 4 layouts per second of provider timeupdates during normal viewing.
    function overlayLive() { return state !== STATES.PLAYBACK_HIDDEN || overlay.classList.contains("choosing-provider"); }
    function setAttr(element, name, value) { if (element.getAttribute(name) !== value) element.setAttribute(name, value); }
    function setText(element, text) { if (element.textContent !== text) element.textContent = text; }
    function hideLoadingText() { var display = get("player-loading"); if (!display.hidden) display.hidden = true; }
    function hideLoading() {
      var display = get("player-loading");
      if (!display.hidden) display.hidden = true;
      if (display.classList.contains("is-warning")) display.classList.remove("is-warning");
    }
    function renderBoltPlayPause() {
      if (!overlayLive()) return;
      var button = get("play-pause");
      if (isAnimeProvider()) {
        var a = animeState();
        var text = a && a.started ? a.paused ? "Play" : "Pause" : "Play / Pause";
        setText(get("play-pause-label"), text);
        setAttr(button, "aria-label", providerLabel() + " " + text);
        setAttr(button, "data-playback", a && a.started ? a.paused ? "paused" : "playing" : "unknown");
        if (button.title !== text) button.title = text;
        return;
      }
      if (provider !== providers.VIDBOLT) {
        var pending = (labPending && !labPending.playable) || vidzenPending;
        var label = pending ? "Awaiting player" : virtualPaused ? "Resume"
          : labPaused ? "Play" : providerPlaying ? "Pause" : "Play / Pause";
        setText(get("play-pause-label"), label);
        setAttr(button, "aria-label", providerLabel() + " " + label);
        setAttr(button, "data-playback", virtualPaused || labPaused ? "paused"
          : providerPlaying ? "playing" : "unknown");
        if (button.title !== label) button.title = label;
        return;
      }
      var s = boltSession;
      var label = s && s.controlPending ? (s.controlPending.type === "pause" ? "Pause…" : "Play…")
        : s && s.paused === false ? "Pause" : s && s.paused === true ? "Play" : "Play / Pause";
      setText(get("play-pause-label"), label);
      setAttr(button, "aria-label", "VidBolt " + label
        + (!s || s.paused === null && !s.controlPending ? "; state unknown" : ""));
      setAttr(button, "data-playback", s && s.paused === false ? "playing" : "paused");
      if (button.title !== label) button.title = label;
    }
    function labPositionUsable() {
      return Number.isFinite(labPosition) && labPosition >= 0
        && Number.isFinite(labDuration) && labDuration >= (isMovie ? 1200 : 600)
        && labPosition <= labDuration + 2
        && (now() - labPositionAt <= LAB_POSITION_FRESH_MS || provider === "vidzen" && labPaused);
    }
    function clearLabPending() {
      if (labPendingTimer !== null) { clock.clearTimeout(labPendingTimer); labPendingTimer = null; }
      labPending = null;
    }
    function armLabPending(kind, target, baseline) {
      clearLabPending();
      independentSubtitles.clear();
      labPending = { kind: kind, target: target, baseline: baseline,
        generation: labGeneration, identity: boltIdentity() };
      labPendingTimer = clock.setTimeout(function () {
        labPendingTimer = null;
        var pending = labPending;
        if (!pending || pending.generation !== labGeneration || disposed) return;
        clearLabPending();
        if (pending.kind === "server" && pending.playable) {
          hideLoadingText();
          get("player-loading").classList.remove("is-warning");
          get("command-status").textContent = "";
          renderBoltPlayPause(); resetIdle();
          return;
        }
        unloadFrame();
        if (pending.kind === "server") {
          get("player-loading").classList.add("is-warning");
          loading("VidZen could not switch to the requested server. Use Reload or choose another provider.");
          if (state === STATES.PLAYBACK_HIDDEN) showControls();
          if (state === STATES.CONTROLS_VISIBLE) focusControl(23);
          get("command-status").textContent = "";
          renderBoltPlayPause(); resetIdle();
          return;
        }
        virtualPaused = { provider: provider, identity: boltIdentity(),
          position: pending.baseline.verifiedPosition === undefined
            ? pending.baseline.position : pending.baseline.verifiedPosition,
          verifiedPosition: pending.baseline.verifiedPosition === undefined
            ? pending.baseline.position : pending.baseline.verifiedPosition,
          duration: pending.baseline.duration };
        labPosition = virtualPaused.position;
        labDuration = pending.baseline.duration;
        labPositionAt = now();
        labPaused = true;
        providerPlaying = false;
        get("player-loading").classList.add("is-warning");
        loading(providerLabel() + " did not respond. Use Resume, Reload, or choose another provider.");
        get("command-status").textContent = "";
        renderTimeline(); renderBoltPlayPause(); resetIdle();
      }, LAB_RELOAD_TIMEOUT_MS);
    }
    function virtualPauseToggle() {
      if (labPending) return;
      if (virtualPaused) {
        var saved = virtualPaused;
        if (saved.provider !== provider || saved.identity !== boltIdentity()) return;
        loadProviderFrame(saved.position, true);
        armLabPending("resume", saved.position, saved);
        get("command-status").textContent = "";
        renderBoltPlayPause(); resetIdle();
        return;
      }
      if (!labPositionUsable() || frame.src === "about:blank") return;
      var checkpoint = { provider: provider, identity: boltIdentity(),
        position: labPosition, verifiedPosition: labPosition, duration: labDuration };
      unloadFrame();
      virtualPaused = checkpoint;
      labPosition = checkpoint.position;
      labDuration = checkpoint.duration;
      labPositionAt = now();
      labPaused = true;
      providerPlaying = false;
      if (!independentTimelineEnded && checkpoint.duration >= (isMovie ? 1200 : 600)) {
        independentSubtitles.update(checkpoint.position, true);
      }
      hideLoadingText();
      get("command-status").textContent = "";
      renderTimeline(); renderBoltPlayPause(); resetIdle();
    }
    function virtualSeek(delta) {
      if (labPending) return;
      var baseline = virtualPaused || (labPositionUsable() ? {
        provider: provider, identity: boltIdentity(), position: labPosition, duration: labDuration } : null);
      if (!baseline || baseline.identity !== boltIdentity()) return;
      var target = Math.max(0, Math.min(baseline.duration, baseline.position + delta));
      if (target === baseline.position) return;
      if (virtualPaused) {
        virtualPaused.position = target;
        if (!independentTimelineEnded && virtualPaused.duration >= (isMovie ? 1200 : 600)) {
          independentSubtitles.update(target, true);
        }
        get("command-status").textContent = "";
        return;
      }
      unloadFrame();
      loadProviderFrame(target, true);
      armLabPending("seek", target, baseline);
      get("command-status").textContent = "";
      renderBoltPlayPause(); resetIdle();
    }
    function clearVidzenPending() {
      if (vidzenPendingTimer !== null) { clock.clearTimeout(vidzenPendingTimer); vidzenPendingTimer = null; }
      vidzenPending = null;
    }
    function sendVidzenControl(kind, delta) {
      if (vidzenPending) return;
      if (!labPositionUsable() || frame.src === "about:blank" || !frameLoaded
          || kind === "toggle" && vidzenStatusAt === null) {
        providers.sendCommand(frame, "getStatus", [], provider);
        return;
      }
      var command = kind === "toggle" ? labPaused ? "play" : "pause" : "seek";
      var target = command === "seek"
        ? Math.max(0, Math.min(labDuration, labPosition + delta)) : null;
      if (command === "seek" && target === labPosition) return;
      if (!providers.sendCommand(frame, command, command === "seek" ? [target] : [], provider)) {
        return;
      }
      vidzenPending = { command: command, target: target, generation: labGeneration };
      if (command === "seek") independentSubtitles.clear();
      var pending = vidzenPending;
      vidzenPendingTimer = clock.setTimeout(function () {
        if (vidzenPending !== pending) return;
        clearVidzenPending();
        providers.sendCommand(frame, "getStatus", [], provider);
        renderBoltPlayPause();
        resetIdle();
      }, 10000);
      clock.setTimeout(function () {
        if (!disposed && vidzenPending === pending && labGeneration === pending.generation)
          providers.sendCommand(frame, "getStatus", [], provider);
      }, 650);
      get("command-status").textContent = "";
      renderBoltPlayPause();
    }
    function boltDiagnostic() {
      if (provider !== providers.VIDBOLT) return "VidBolt not selected.";
      if (!boltSession) return "No active VidBolt iframe.";
      var s = boltSession;
      return "Session " + s.generation + " · " + s.identity + "; created " + boltPageTime(s.createdAt)
        + " (" + boltAge(s.createdAt) + ")"
        + "; iframe load " + boltAge(s.loadedAt) + "; ready " + boltAge(s.readyAt)
        + "; play " + boltAge(s.playAt) + "; pause " + boltAge(s.pauseAt)
        + "; first timeupdate " + boltAge(s.firstTimeupdateAt)
        + "; position " + (s.position === null ? "unavailable" : s.position + "s, " + boltAge(s.positionAt))
        + "; last confirmed " + (boltLastConfirmed && boltLastConfirmed.identity === s.identity
          ? boltLastConfirmed.position + "s" : "unavailable")
        + "; last advance " + boltAge(s.advancedAt) + " (" + boltPageTime(s.advancedAt) + ")"
        + "; duration " + (s.duration === null ? "unavailable" : s.duration + "s")
        + "; position restore " + (s.restoreResult || "none")
        + "; state " + (s.endedAt !== null ? "ended" : s.paused === true ? "paused"
          : s.pauseIntent ? "pause requested, unconfirmed" : s.paused === false ? "playing" : "unknown")
        + "; ended " + boltAge(s.endedAt) + "; iframe error " + boltAge(s.frameErrorAt)
        + "; progress gap " + (s.advancedAt === null ? "unavailable" : boltAge(s.advancedAt))
        + "; iframe loads " + s.loadCount + ", last " + boltSinceStart(s.latestLoadAt, s)
        + "; parent URL assignments " + s.parentUrlAssignments
        + "; provider error events no documented VidBolt message type"
        + "; mobile-panel messages " + s.mobilePanelCount + ", subtitle rows " + s.subtitleOptionCount
        + ", English rows " + s.englishOptionCount + ", Off rows " + s.offOptionCount
        + ", last " + boltAge(s.mobilePanelAt)
        + "; watchdog " + (boltRecoveryGeneration === s.generation && boltRecoveryResult === "awaiting position advance"
          ? "recovering" : boltRecoveryGeneration === s.generation && boltRecoveryResultAt !== null
            ? boltRecoveryResult.indexOf("position advancing") === 0 ? "recovered" : "recovery failed"
          : s.suspected ? "suspected stalled (" + s.suspected + ": " + s.suspectedDetail + ")"
          : s.healthy ? "progressing" : "initializing")
        + "; progress threshold in " + (s.suspected ? "0s" : Math.max(0, Math.ceil((s.healthy
          ? BOLT_STALL_GRACE_MS - (now() - Math.max(s.advancedAt, s.monitorSince, s.seekUntil))
          : boltStartupGraceMs - (now() - Math.max(s.createdAt, s.monitorSince))) / 1000)) + "s")
        + "; last watchdog check " + boltAge(s.watchdogCheckedAt) + " (5s interval)"
        + "; auto recovery decision " + boltRecoveryDecision
        + "; suspicion began " + boltPageTime(s.suspectedAt) + " (" + boltAge(s.suspectedAt) + ")"
        + "; autoplay " + (s.autoplayRequested ? "requested" : "off diagnostic")
        + "; volume 100% " + (s.volumeSentAt === null ? "not sent" : "command sent " + boltAge(s.volumeSentAt) + ", no provider acknowledgement")
        + "; recovery " + boltRecoveryAttempts + " total, " + boltAutoAttempts + "/1 automatic; last " + boltLastRecoveryReason
        + "; generations " + (boltRecoveryFromGeneration === null ? "none" : boltRecoveryFromGeneration + "→" + boltRecoveryGeneration)
        + "; previous iframe loads " + (boltRecoveryFromLoads === null ? "none" : boltRecoveryFromLoads)
        + "; started " + boltPageTime(boltRecoveryStartedAt)
        + "; result " + boltRecoveryResult + " at " + boltPageTime(boltRecoveryResultAt)
        + ". Picture, audio and volume effect require TV verification.";
    }
    function clearBoltWatchdog() {
      if (boltWatchdogTimer !== null) { clock.clearTimeout(boltWatchdogTimer); boltWatchdogTimer = null; }
    }
    function scheduleBoltWatchdog() {
      clearBoltWatchdog();
      if (provider !== providers.VIDBOLT || !boltSession || disposed) return;
      var generation = boltSession.generation;
      boltWatchdogTimer = clock.setTimeout(function () {
        boltWatchdogTimer = null;
        if (disposed || provider !== providers.VIDBOLT || !boltSession
            || boltSession.generation !== generation || frame.src === "about:blank") return;
        var s = boltSession;
        s.watchdogCheckedAt = now();
        if (boltSeekPending && now() >= s.seekUntil) {
          boltSeekPending = false; s.seekTarget = null; s.seekUnconfirmed = true;
          if (s.restoreSent && s.restoreResult === "awaiting position confirmation") {
            s.restoreResult = "not confirmed; playback remains available";
          }
          if (state === STATES.CONTROLS_VISIBLE) resetIdle();
        }
        var reason = null;
        if (!transitionStarted && !episodeLookupPending
            && s.endedAt === null && s.paused !== true && !s.pauseIntent
            && now() >= s.seekUntil) {
          if (!s.healthy && now() - Math.max(s.createdAt, s.monitorSince) >= boltStartupGraceMs)
            reason = "suspected-startup-stall";
          else if (s.healthy && s.paused !== true && s.advancedAt !== null
              && now() - Math.max(s.advancedAt, s.monitorSince, s.seekUntil) >= BOLT_STALL_GRACE_MS)
            reason = "suspected-playback-stall";
        }
        if (touchWatch && !doc.hidden && s.paused === false && !s.pauseIntent && !s.stallOffered
            && !transitionStarted && !episodeLookupPending && !boltSeekPending
            && now() - Math.max(s.advancedAt || 0, s.monitorSince, s.seekUntil) >= RETURN_STALL_MS) {
          s.stallOffered = true;
          phoneEvent("no clock advance");
          if (state === STATES.PLAYBACK_HIDDEN) showControls();
          if (state === STATES.CONTROLS_VISIBLE) {
            get("player-loading").classList.add("is-warning");
            loading("No playback progress. Tap the pulse icon for a report or reload.");
          }
        }
        if (reason) {
          if (s.suspected !== reason) {
            s.suspected = reason;
            s.suspectedDetail = boltStallDetail(s, reason);
            s.suspectedAt = now();
            boltRecoveryDecision = "progress threshold reached; no explicit failure signal; manual recovery available";
          }
          if (boltRecoveryGeneration === s.generation
              && boltRecoveryResult === "awaiting position advance") {
            boltRecoveryResult = "no advancing position after recovery; picture unverified; use Manual Recover";
            boltRecoveryResultAt = now();
          }
        }
        if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
        scheduleBoltWatchdog();
      }, BOLT_WATCHDOG_TICK_MS);
    }
    function initializeBoltVolume() {
      var s = boltSession;
      if (!s || s.volumeSentAt !== null || s.volumeAttempts >= 2) return;
      s.volumeAttempts += 1;
      if (providers.sendCommand(frame, "volume100", [], provider)) {
        s.volumeSentAt = now();
        diagnostics.recordCommand("volume100");
      }
    }
    function issueBoltRestore(s) {
      if (!s || s.restoreTarget === null || s.restoreAttempted || provider !== providers.VIDBOLT
          || s.identity !== boltIdentity()) return;
      s.restoreAttempted = true;
      var target = s.duration > 0 ? Math.min(s.restoreTarget, s.duration) : s.restoreTarget;
      if (!providers.sendCommand(frame, "seek", [target], provider)) {
        s.restoreResult = "seek command could not be sent";
        return;
      }
      s.restoreSent = true;
      s.restoreSentAt = now();
      s.seekOrigin = s.position;
      s.seekTarget = target;
      s.seekUntil = now() + BOLT_SEEK_GRACE_MS;
      s.seekUnconfirmed = true;
      s.captionSeekConfirmed = false;
      independentSubtitles.clear();
      s.restoreResult = "awaiting position confirmation";
      boltSeekPending = true;
      diagnostics.recordCommand("seek");
    }
    function recordBoltEvent(message) {
      var s = boltSession;
      if (!s) return;
      var time = now();
      if (message.type === "vidbolt:ready") {
        if (s.readyAt === null) s.readyAt = time;
        initializeBoltVolume();
        // A paused provider waiting for the viewer's tap may drop or defer a seek, and the unconfirmed
        // seek would hold tap-to-start (and the native player on screen) for the whole 20 s grace.
        // The restore is issued when the tap produces a play event instead.
        if (!(touchWatch && playerShell.classList.contains("tap-to-start"))) issueBoltRestore(s);
      } else if (message.type === "vidbolt:play") {
        if (s.playAt === null) s.playAt = time;
        phoneEvent("play");
        if (s.controlPending && s.controlPending.type === "pause"
            && time - s.controlPending.at < BOLT_CONTROL_PENDING_MS) return;
        s.controlPending = null;
        clearBoltControlTimer();
        var replayAfterEnd = s.endedAt !== null;
        if (s.paused !== false) { s.monitorSince = time; s.stallOffered = false; }
        s.paused = false;
        s.pauseIntent = false;
        s.endedAt = null;
        if (replayAfterEnd) {
          independentTimelineEnded = false;
          clearUpNext();
        }
        initializeBoltVolume(); // ready may have been missed.
        issueBoltRestore(s);
      } else if (message.type === "vidbolt:pause") {
        activitySample = null;
        if (s.controlPending && s.controlPending.type === "play"
            && time - s.controlPending.at < BOLT_CONTROL_PENDING_MS) return;
        s.controlPending = null;
        clearBoltControlTimer();
        phoneEvent(s.pauseIntent ? "requested pause" : "provider pause");
        s.pauseAt = time; s.paused = true; s.suspected = null;
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        get("player-loading").classList.remove("is-warning");
        hideLoadingText();
        var pausedProgress = confirmedProgressRecord();
        if (pausedProgress) storePlayerProgress(pausedProgress.position, pausedProgress.duration,
          pausedProgress.completed, true, true);
      } else if (message.type === "vidbolt:ended") {
        s.controlPending = null;
        clearBoltControlTimer();
        s.endedAt = time; s.paused = true; s.suspected = null;
        if (!isMovie) startUpNext();
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        get("player-loading").classList.remove("is-warning");
        hideLoadingText();
        if (credibleBoltCompletionTimeline()) {
          var endedProgress = confirmedProgressRecord();
          if (endedProgress) storePlayerProgress(endedProgress.position, endedProgress.duration, true, true);
          else markStoredProgressComplete();
        }
      } else if (message.type === "vidbolt:durationchange") {
        s.duration = message.duration;
      } else if (message.type === "vidbolt:mobile-panel") {
        s.mobilePanelCount = Math.min(999, s.mobilePanelCount + 1);
        s.mobilePanelAt = time;
        s.subtitleOptionCount = message.subtitleOptionCount;
        s.englishOptionCount = message.englishOptionCount;
        s.offOptionCount = message.offOptionCount;
      } else if (message.type === "vidbolt:timeupdate") {
        if (s.firstTimeupdateAt === null) s.firstTimeupdateAt = time;
        // A play event can precede the first decoded frame. Leave Play tappable through buffering.
        if (touchWatch && playerShell.classList.contains("tap-to-start") && s.paused !== true
            && (s.playAt !== null || s.seekTarget === null && !s.seekUnconfirmed)
            && s.position !== null && message.currentTime > s.position) {
          setTapToStart(false);
          phoneEvent("clock advanced");
          if (state === STATES.PLAYBACK_HIDDEN) showControls();
          else if (state === STATES.CONTROLS_VISIBLE) resetIdle();
        }
        if (typeof message.duration === "number" && isFinite(message.duration) && message.duration > 0)
          s.duration = message.duration;
        var seekDelta = s.seekTarget !== null ? Math.abs(message.currentTime - s.seekTarget) : Infinity;
        var movedFromOrigin = s.seekOrigin === null || s.seekOrigin === undefined
          || Math.abs(message.currentTime - s.seekOrigin) >= 4;
        // Providers land on the previous keyframe or segment start, which for HLS can be 6-10 s early.
        var seekArrival = s.seekTarget !== null && (seekDelta <= 2 || (movedFromOrigin && seekDelta <= BOLT_SEEK_LANDING_S
          && (s.seekOrigin === null || s.seekOrigin === undefined
            || (message.currentTime - s.seekOrigin) * (s.seekTarget - s.seekOrigin) > 0)));
        observePlaybackActivity(message.currentTime, s.paused !== true && s.seekTarget === null
          && !s.seekUnconfirmed && time >= s.seekUntil
          && s.duration >= (isMovie ? 1200 : 600) && message.currentTime <= s.duration);
        if (s.progressReference === null || seekArrival || s.seekTarget !== null
            || s.seekUnconfirmed || message.currentTime < s.progressReference)
          s.progressReference = message.currentTime;
        if (s.seekUnconfirmed) s.seekUnconfirmed = false;
        if (seekArrival) {
          s.seekTarget = null; s.seekOrigin = null; s.seekUntil = time + 5000;
          s.captionSeekConfirmed = true;
          if (s.restoreSent) {
            s.restoreResult = "position confirmed";
            if (s.restoreKind === "recovery") {
              boltLastConfirmed = { identity: s.identity, position: message.currentTime, duration: s.duration };
              storePlayerProgress(message.currentTime, s.duration, false, true, true);
            }
            s.restoreTarget = null;
            s.restoreSent = false;
          } else {
            boltLastConfirmed = { identity: s.identity, position: message.currentTime, duration: s.duration };
            storePlayerProgress(message.currentTime, s.duration, false, true, true);
          }
          if (state === STATES.CONTROLS_VISIBLE) resetIdle();
        }
        if (!seekArrival && s.seekTarget === null && time >= s.seekUntil
            && message.currentTime > s.progressReference + 0.25) {
          s.advancedAt = time;
          s.healthy = true;
          s.stallOffered = false;
          if (s.suspected) boltRecoveryDecision = "progress resumed; suspicion cleared";
          s.suspected = null;
          s.suspectedDetail = null;
          s.suspectedAt = null;
          providerFailed = false;
          s.progressReference = message.currentTime;
          boltLastConfirmed = { identity: s.identity, position: message.currentTime, duration: s.duration };
          storePlayerProgress(message.currentTime, s.duration, false, false);
          if (credibleBoltCompletionTimeline() && message.currentTime / s.duration >= 0.95)
            storePlayerProgress(message.currentTime, s.duration, true, true);
          if (s.volumeSentAt === null) initializeBoltVolume(); // Both ready and play may be missed.
          if (boltRecoveryGeneration === s.generation && boltRecoveryResult === "awaiting position advance") {
            boltRecoveryResult = "position advancing (picture/audio unverified)";
            boltRecoveryResultAt = time;
          }
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          hideLoading();
        }
        s.position = message.currentTime;
        s.positionAt = time;
        boltPosition = message.currentTime;
        boltPositionAt = time;
        boltDuration = s.duration;
        // A provider timeupdate is the confirmed position. Seek preview targets
        // never reach this check, so a validated seek to the completion range
        // is eligible just like any other reported position.
        if (!isMovie && s.duration > 0 && message.currentTime / s.duration >= 0.95) startUpNext();
      }
      renderBoltPlayPause();
      if (message.type !== "vidbolt:timeupdate") renderContextSkip();
    }
    function recoverBolt(reason) {
      if (disposed || provider !== providers.VIDBOLT || route.invalid || !boltSession || activeBatch) return;
      if (reason !== "manual" && boltAutoAttempts >= 1) return;
      var last = confirmedProgressRecord();
      var restore = boltLastConfirmed && boltLastConfirmed.identity === boltIdentity()
        ? boltLastConfirmed.position : last && last.position;
      if (restore === null && boltSession.restoreBaseline
          && boltSession.restoreBaseline.provider === "vidbolt") restore = boltSession.restoreBaseline.position;
      if (restore === null && boltSession.restoreTarget !== null
          && boltSession.identity === boltIdentity()) restore = boltSession.restoreTarget;
      if (reason !== "manual") boltAutoAttempts += 1;
      boltRecoveryAttempts += 1;
      boltLastRecoveryAt = now();
      boltRecoveryStartedAt = boltLastRecoveryAt;
      boltRecoveryResult = "awaiting position advance";
      boltRecoveryResultAt = null;
      boltLastRecoveryReason = reason + (reason === "manual" || !boltSession.suspectedDetail
        ? "" : "; " + boltSession.suspectedDetail)
        + (restore === null ? "; position unavailable" : "; resume " + restore + "s");
      clearUpNext();
      boltRecoveryFromGeneration = boltSession.generation;
      boltRecoveryFromLoads = boltSession.loadCount + " from " + boltSession.parentUrlAssignments
        + " parent URL assignment(s)";
      boltRestoreRequest = restore !== null && Number.isFinite(restore) && restore >= 0
        ? { identity: boltIdentity(), target: restore, kind: "recovery" } : null;
      unloadFrame();
      vidBoltAutoplay = true;
      loadProviderFrame(null, true);
      boltRecoveryGeneration = boltSession ? boltSession.generation : null;
      boltRecoveryDecision = reason === "manual" ? "manual recovery requested" : "active iframe error; automatic recovery used";
      get("command-status").textContent = "";
      if (reason === "manual" && state === STATES.CONTROLS_VISIBLE) focusControl(11);
      if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
    }
    function markPause(stage) { if (pauseTrace) pauseTrace[stage] = now(); }
    function finishPauseTiming() {
      if (!pauseTrace) return;
      pauseTrace.restoredAt = now();
      lastPauseTiming = pauseTrace;
      pauseTrace = null;
    }
    function renderSeekLabels() {
      get("rewind-label").textContent = "−" + SEEK_LABELS[seekLevels.rewind];
      get("forward-label").textContent = "+" + SEEK_LABELS[seekLevels.forward];
      get("rewind").setAttribute("aria-label", "Rewind " + SEEK_LABELS[seekLevels.rewind]);
      get("forward").setAttribute("aria-label", "Forward " + SEEK_LABELS[seekLevels.forward]);
    }
    function resetSeekSelection() {
      seekLevels.rewind = 0; seekLevels.forward = 0;
      renderSeekLabels();
    }
    function seekHint(id) {
      var label = id === "forward" ? "Forward " + get("forward-label").textContent
        : "Rewind " + get("rewind-label").textContent;
      var arrows = id === "forward" ? "Right more · Left less" : "Left more · Right less";
      var instructions = " · " + arrows + " · OK seeks";
      if (isAnimeProvider()) {
        var a = animeState();
        var step = SEEK_COUNTS[seekLevels[id]] * 10 * (id === "forward" ? 1 : -1);
        return label + " · target " + (a && a.started
          ? boltClock(Math.max(0, Math.min(a.duration || Infinity, a.position + step)))
          : "unavailable until playback starts") + instructions;
      }
      if (provider === providers.VIDBOLT) {
        var delta = SEEK_COUNTS[seekLevels[id]] * 10 * (id === "forward" ? 1 : -1);
        var target = boltPosition !== null && now() - boltPositionAt <= 15000
          ? Math.max(0, Math.min(boltDuration !== null && boltDuration > 0 ? boltDuration : Infinity,
            boltPosition + delta)) : null;
        return label + " · target " + (target === null ? "unavailable until fresh position" : boltClock(target))
          + instructions;
      }
      if (transportMode() === "virtual" || provider === "vidzen") {
        var position = virtualPaused ? virtualPaused.position : labPosition;
        var duration = virtualPaused ? virtualPaused.duration : labDuration;
        var deltaLab = SEEK_COUNTS[seekLevels[id]] * 10 * (id === "forward" ? 1 : -1);
        return label + " · target " + (virtualPaused || labPositionUsable()
          ? boltClock(Math.max(0, Math.min(duration, position + deltaLab))) : "unavailable until fresh position")
          + instructions;
      }
      return label + instructions;
    }
    function adjustSeek(id, key) {
      var increase = id === "forward" ? key === "ArrowRight" : key === "ArrowLeft";
      var decrease = !increase;
      if (decrease && seekLevels[id] === 0) return false;
      seekLevels[id] = Math.max(0, Math.min(SEEK_COUNTS.length - 1,
        seekLevels[id] + (increase ? 1 : -1)));
      renderSeekLabels();
      get("screen-reader-status").textContent = seekHint(id);
      return true;
    }

    function focus(element) {
      if (route.fromSearch && !touchWatch) playerShell.classList[state === STATES.SUBMENU_OPEN ? "add" : "remove"]("menu-open");
      try { element.focus({ preventScroll: true }); }
      catch (_error) { element.focus(); }
    }
    function playerFullscreen() {
      return doc.fullscreenElement === playerShell || doc.webkitFullscreenElement === playerShell;
    }
    function syncDesktopFullscreen() {
      if (!desktopWatch || disposed) return;
      var active = playerFullscreen();
      if (fullscreenWasActive && !active) {
        fullscreenExitAt = now();
      }
      fullscreenWasActive = active;
      var fullscreenText = active ? "Exit Fullscreen" : "Fullscreen";
      var fullscreenLabel = desktopFullscreenButton.querySelector
        ? desktopFullscreenButton.querySelector(".action-label") : null;
      if (fullscreenLabel) fullscreenLabel.textContent = fullscreenText;
      else desktopFullscreenButton.textContent = fullscreenText;
      desktopFullscreenButton.title = fullscreenText;
      desktopFullscreenButton.setAttribute("aria-label", fullscreenText);
      desktopFullscreenButton.setAttribute("aria-pressed", active ? "true" : "false");
    }
    function toggleDesktopFullscreen() {
      if (!desktopWatch || disposed) return;
      var action = playerFullscreen()
        ? doc.exitFullscreen || doc.webkitExitFullscreen
        : playerShell.requestFullscreen || playerShell.webkitRequestFullscreen;
      if (!action) {
        get("command-status").textContent = "Fullscreen is unavailable in this browser.";
        return;
      }
      try {
        var target = playerFullscreen() ? doc : playerShell;
        var result = action.call(target);
        Promise.resolve(result).then(function () {
          if (!disposed) syncDesktopFullscreen();
        }, function () {
          if (!disposed) get("command-status").textContent = "Fullscreen request was blocked by the browser.";
        });
      } catch (_error) {
        get("command-status").textContent = "Fullscreen request was blocked by the browser.";
      }
    }
    function clearConnectionTimer() {
      if (connectionTimer !== null) { clock.clearTimeout(connectionTimer); connectionTimer = null; }
    }
    function isPlaybackPausedOrEnded() {
      if (isAnimeProvider()) {
        var a = animeState();
        return !!a && (a.failed || a.started && a.paused);
      }
      if (virtualPaused) return true;
      if (provider === providers.VIDBOLT) {
        return !!(boltSession && (boltSession.paused === true || boltSession.pauseIntent || boltSession.endedAt !== null));
      }
      if (playbackOnly()) return !!labPaused;
      if (provider === providers.VIDRIFT) return riftPaused === true;
      return false;
    }
    function clearIdle() {
      if (idleTimer !== null) { clock.clearTimeout(idleTimer); idleTimer = null; }
    }
    function resetIdle() {
      clearIdle();
      if (state === STATES.CONTROLS_VISIBLE && !disposed && !scrub && !activeBatch && !episodeLookupPending
          && !isPlaybackPausedOrEnded()) {
        idleTimer = clock.setTimeout(function () {
          idleTimer = null;
          if (state === STATES.CONTROLS_VISIBLE) hideControls();
        }, IDLE_MS);
      }
    }
    function setOverlayVisible(visible) {
      if (visible) overlay.classList.add("is-visible");
      else overlay.classList.remove("is-visible");
      if (visible) playerShell.classList.add("controls-open");
      else playerShell.classList.remove("controls-open");
      overlay.setAttribute("aria-hidden", visible ? "false" : "true");
      controls.forEach(function (button, index) {
        if (button) button.tabIndex = visible && !button.hidden
          && !button.disabled
            && (index < 12 || usesExperimentalRow() || index === 20
            || index === 21 && desktopWatch || index === 22 || index === 23 || index === 24) ? 0 : -1;
      });
    }
    function focusControl(index) {
      if (playbackOnly() && controls[index]
          && (controls[index].disabled || controls[index].hidden)) index = 8;
      if (selected !== index) {
        episodeLookup += 1;
        episodeLookupPending = false;
      }
      selected = Math.max(0, Math.min(controls.length - 1, index));
      if (controls[selected]) focus(controls[selected]);
    }
    function showControls() {
      if (disposed || state !== STATES.PLAYBACK_HIDDEN) return;
      state = STATES.CONTROLS_VISIBLE;
      renderTimeline();
      renderBoltPlayPause();
      selected = usesExperimentalRow() ? 12 : get("play-pause").disabled ? 8 : 1;
      setOverlayVisible(true);
      focusControl(selected);
      markPause("overlayAt");
      get("command-status").textContent = "";
      if (!isCommandProvider() && !playbackOnly() && !isAnimeProvider() && adapter && typeof adapter.open === "function") {
        clearConnectionTimer();
        connectionTimer = clock.setTimeout(function () {
          connectionTimer = null;
          if (!disposed && state === STATES.CONTROLS_VISIBLE) {
            get("command-status").textContent = "Player Bridge is unavailable. Use VidBolt or retry later.";
            resetIdle();
          }
        }, 5000);
        adapter.open().then(function () {
          clearConnectionTimer();
        }, function (error) {
          clearConnectionTimer();
          if (!disposed && state === STATES.CONTROLS_VISIBLE) {
            get("command-status").textContent =
              "Bridge error: " + (error && error.message ? error.message : "unknown");
          }
        });
      }
      resetIdle();
      get("screen-reader-status").textContent = touchWatch ? "Tap the picture to hide controls." : "Playback controls visible. Use arrows to navigate; OK selects; Back hides controls.";
    }
    function hideControls(force) {
      if (disposed || state !== STATES.CONTROLS_VISIBLE) return;
      if (!force && isPlaybackPausedOrEnded()) return;
      clearIdle();
      clearConnectionTimer();
      if (upNextTarget && provider === providers.VIDBOLT && boltSeekPending) {
        resetIdle();
        return;
      }
      scrub = null;
      var restoreUpNextFocus = !!upNextTarget;
      episodeLookup += 1;
      episodeLookupPending = false;
      resetSeekSelection();
      state = STATES.PLAYBACK_HIDDEN;
      setOverlayVisible(false);
      overlay.classList.remove("is-quick-pause");
      playerShell.classList.remove("is-quick-pause");
      get("command-status").textContent = "";
      if (adapter && typeof adapter.close === "function") adapter.close();
      if (restoreUpNextFocus) {
        if (doc.activeElement !== upNextButtons[0]) focus(upNextButtons[0]);
      } else focus(capture);
      get("screen-reader-status").textContent = touchWatch ? "Tap the picture to show controls." : "Controls hidden. Press an arrow or OK to show controls. Back exits to "
        + (route.fromSearch ? "Watch." : "Video Lab.");
    }
    function endNativeFocus(reason) {
      if (state !== STATES.NATIVE_FOCUS) return;
      if (nativeFocusTimer !== null) { clock.clearTimeout(nativeFocusTimer); nativeFocusTimer = null; }
      get("player-shell").classList.remove("native-focus-trial");
      frame.tabIndex = -1;
      lastFocusResult += "; parent keys " + parentKeysDuringFocus + "; return " + reason;
      state = STATES.PLAYBACK_HIDDEN;
      focus(capture);
      showControls();
      focusControl(provider === providers.VIDBOLT ? 10 : 9);
      get("command-status").textContent = provider === providers.VIDBOLT
        ? "Native input trial ended. Diagnostics is focused; Stop / Unload remains there. CC access is unverified."
        : "Native input trial ended. Stop / Unload is focused; playback remains unverified.";
    }
    function startNativeFocus() {
      var fromVidLinkDiagnostics = provider === providers.VIDLINK
        && vidLinkMode !== "jwOn" && state === STATES.DIAGNOSTICS_OPEN;
      var fromVidRiftControls = provider === providers.VIDRIFT && state === STATES.CONTROLS_VISIBLE;
      var fromVidBoltDiagnostics = provider === providers.VIDBOLT && state === STATES.DIAGNOSTICS_OPEN;
      if ((!fromVidLinkDiagnostics && !fromVidRiftControls && !fromVidBoltDiagnostics)
          || route.invalid || desktopWatch && fromVidBoltDiagnostics) return;
      if (!frameLoaded || frame.src === "about:blank") {
        get(fromVidLinkDiagnostics ? "vidlink-compat-status"
          : fromVidBoltDiagnostics ? "vidbolt-compat-status" : "command-status").textContent =
          "Wait for iframe load before trying native input.";
        return;
      }
      if (fromVidLinkDiagnostics || fromVidBoltDiagnostics) closeDiagnostics();
      hideControls(true);
      state = STATES.NATIVE_FOCUS;
      focusAttempts = Math.min(999, focusAttempts + 1);
      parentKeysDuringFocus = 0;
      frame.tabIndex = 0;
      get("player-shell").classList.add("native-focus-trial");
      var trialSeconds = fromVidBoltDiagnostics ? 30 : 12;
      nativeFocusTimer = clock.setTimeout(function () { endNativeFocus("timeout"); }, trialSeconds * 1000);
      try {
        focus(frame);
        lastFocusResult = doc.activeElement === frame ? "iframe element focused" : "iframe element focus unconfirmed";
      } catch (_error) {
        lastFocusResult = "iframe focus failed";
        endNativeFocus("focus failure");
      }
      if (state === STATES.NATIVE_FOCUS) get("screen-reader-status").textContent =
        "Trying native " + providerLabel() + " input for " + trialSeconds
        + " seconds. Horizon will restore its controls automatically.";
    }
    function navigate(key) {
      if ((provider === providers.YAPGRID || provider === providers.VIDBOLT || playbackOnly() || isAnimeProvider())
          && navigateSharedControls(key)) return;
      if (desktopWatch && selected === 21) {
        if (key === "ArrowLeft" || key === "ArrowUp") focusControl(11);
        else if (key === "ArrowRight" || key === "ArrowDown") focusControl(20);
        return;
      }
      if (desktopWatch && selected === 20) {
        if (key === "ArrowLeft") focusControl(desktopFullscreenButton.disabled ? 11 : 21);
        else if (key === "ArrowUp") focusControl(11);
        return;
      }
      if (desktopWatch && selected === 11 && (key === "ArrowRight" || key === "ArrowDown")) {
        focusControl(desktopFullscreenButton.disabled ? 20 : 21); return;
      }
      if (route.fromSearch && selected === 20) {
        if (key === "ArrowLeft" || key === "ArrowUp") focusControl(11);
        return;
      }
      if (route.fromSearch && selected === 11 && (key === "ArrowRight" || key === "ArrowDown")) {
        focusControl(20); return;
      }
      if (usesExperimentalRow()) {
        if (selected >= 12) {
          var last = provider === providers.VIDRIFT ? 19 : 16;
          if (key === "ArrowLeft") focusControl(selected === 12 ? last : selected - 1);
          else if (key === "ArrowRight") focusControl(selected === last ? 12 : selected + 1);
          else if (key === "ArrowUp" || key === "ArrowDown") focusControl(10);
          return;
        }
        if (selected === 10 && key === "ArrowDown") { focusControl(12); return; }
        if (selected === 11 && key === "ArrowDown") { focusControl(12); return; }
      }
      if (isMovie) {
        if (key === "ArrowDown" || key === "ArrowUp") {
          if (key === "ArrowDown") {
            if (selected <= 2) focusControl(8);
            else if (selected === 8) focusControl(!get("unload-provider").hidden ? 9 : 10);
            else if (selected === 9) focusControl(10);
            else if (selected === 10 && !get("recover-provider").hidden) focusControl(11);
          } else {
            if (selected === 11) focusControl(10);
            else if (selected === 10) focusControl(!get("unload-provider").hidden ? 9 : 8);
            else if (selected === 9) focusControl(8);
            else if (selected === 8) focusControl(1);
            else if (selected !== 1) focusControl(1);
          }
          return;
        }
        if (key === "ArrowLeft") {
          if (selected === 1 || selected === 2) focusControl(selected - 1);
          else if (selected === 11) focusControl(10);
          else if (selected === 10) focusControl(!get("unload-provider").hidden ? 9 : 8);
          else if (selected === 9) focusControl(8);
          return;
        }
        if (key === "ArrowRight") {
          if (selected === 0 || selected === 1) focusControl(selected + 1);
          else if (selected === 8) focusControl(!get("unload-provider").hidden ? 9 : 10);
          else if (selected === 9) focusControl(10);
          else if (selected === 10 && !get("recover-provider").hidden) focusControl(11);
          return;
        }
      }
      var next = selected;
      if (key === "ArrowLeft") {
        if (selected === 1 || selected === 2 || (selected >= 4 && selected <= 6)) next -= 1;
        else if (selected === 9) next = 8;
        else if (selected === 11) next = 10;
        else if (selected === 10) next = !get("unload-provider").hidden ? 9 : 8;
      } else if (key === "ArrowRight") {
        if (selected === 0 || selected === 1 || (selected >= 3 && selected <= 5)) next += 1;
        else if (selected === 8) next = !get("unload-provider").hidden ? 9 : 10;
        else if (selected === 9) next = 10;
        else if (selected === 10 && !get("recover-provider").hidden) next = 11;
      } else if (key === "ArrowDown") {
        if (selected <= 2) next = [3, 4, 6][selected];
        else if (selected >= 3 && selected <= 6) next = manualEndEnabled ? 7 : 8;
        else if (selected === 7) next = 8;
        else if (selected === 8) next = !get("unload-provider").hidden ? 9 : 10;
        else if (selected === 9) next = 10;
        else if (selected === 10 && !get("recover-provider").hidden) next = 11;
      } else if (key === "ArrowUp") {
        if (selected === 0 || selected === 2) next = 1;
        else if (selected >= 3 && selected <= 6) next = selected === 3 ? 0 : selected === 6 ? 2 : 1;
        else if (selected === 7) next = 5;
        else if (selected === 8) next = manualEndEnabled ? 7 : 1;
        else if (selected === 9) next = 8;
        else if (selected === 11) next = 10;
        else if (selected === 10) next = !get("unload-provider").hidden ? 9 : 8;
      }
      if (next !== selected) focusControl(next);
    }
    function navigateSharedControls(key) {
      if (upNextTarget && !leavingUpNextFocus && key === "ArrowDown" && selected >= 3 && selected !== 24) {
        focus(upNextButtons[0]);
        return true;
      }
      var rows = [[24], [0, 1, 2], [3, 5, 6, 8, 23, 11, 7, 9, 4, 22, 10, 21, 20]]
        .map(function (row) { return row.filter(function (index) {
          return controls[index] && !controls[index].hidden && !controls[index].disabled;
        }); }).filter(function (row) { return row.length; });
      var rowIndex = rows.findIndex(function (row) { return row.indexOf(selected) !== -1; });
      if (rowIndex < 0) { focusControl(get("play-pause").disabled ? 8 : 1); return true; }
      var row = rows[rowIndex];
      var column = row.indexOf(selected);
      if (upNextTarget && !leavingUpNextFocus && rowIndex === rows.length - 1
          && row.some(function (index) { return index >= 3 && index !== 24; })
          && (key === "ArrowDown" || key === "ArrowRight" && column === row.length - 1)) {
        focus(upNextButtons[0]);
        return true;
      }
      if (key === "ArrowLeft" || key === "ArrowRight") {
        var nextColumn = column + (key === "ArrowRight" ? 1 : -1);
        if (nextColumn >= 0 && nextColumn < row.length) focusControl(row[nextColumn]);
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        var nextRow = rows[rowIndex + (key === "ArrowDown" ? 1 : -1)];
        if (nextRow) {
          var target = Math.round(column * (nextRow.length - 1) / Math.max(1, row.length - 1));
          if (row.indexOf(1) !== -1 && key === "ArrowDown" && !isMovie) {
            var preferred = [3, 11, 6][column];
            if (nextRow.indexOf(preferred) !== -1) target = nextRow.indexOf(preferred);
          }
          if (row.indexOf(1) !== -1 && key === "ArrowDown" && isMovie) {
            var moviePreferred = [8, 11, 21][column];
            if (nextRow.indexOf(moviePreferred) !== -1) target = nextRow.indexOf(moviePreferred);
          }
          focusControl(nextRow[target]);
        } else if (rows.length === 1) {
          var adjacent = column + (key === "ArrowDown" ? 1 : -1);
          if (adjacent >= 0 && adjacent < row.length) focusControl(row[adjacent]);
        }
      }
      return true;
    }
    function closeMenu() {
      if (state !== STATES.SUBMENU_OPEN) return;
      if (episodeMenu && episodeMenu.isOpen()) { closeEpisodeMenu(); return; }
      if (vidzenServerMenuOpen) { closeVidzenServerMenu(); return; }
      if (providerMenuOpen) { closeProviderMenu(); return; }
      if (audioLanguageMenuOpen) {
        closeAudioLanguageMenu();
        return;
      }
      if (usesHorizonSubtitles()) {
        get("independent-subtitle-menu").hidden = true;
        playerShell.classList.remove("subtitle-settings-open");
        independentButtons.forEach(function (button) { button.tabIndex = -1; });
        state = STATES.CONTROLS_VISIBLE;
        focusControl(4);
        resetIdle();
        return;
      }
      get("subtitle-menu").hidden = true;
      menuButtons.forEach(function (button) { button.tabIndex = -1; });
      menuConfirm = false;
      state = STATES.CONTROLS_VISIBLE;
      focusControl(4);
      resetIdle();
    }
    function openEpisodeMenu() {
      if (state !== STATES.CONTROLS_VISIBLE) return;
      clearIdle();
      episodeLookup += 1;
      episodeLookupPending = false;
      state = STATES.SUBMENU_OPEN;
      playerShell.classList.add("episodes-open");
      get("command-status").textContent = "";
      episodeMenu.open();
    }
    function closeEpisodeMenu() {
      if (!episodeMenu || !episodeMenu.isOpen()) return;
      episodeMenu.close();
      playerShell.classList.remove("episodes-open");
      state = STATES.CONTROLS_VISIBLE;
      focusControl(5);
      resetIdle();
    }
    function openMenu() {
      if (state !== STATES.CONTROLS_VISIBLE) return;
      if (usesHorizonSubtitles()) {
        clearIdle();
        state = STATES.SUBMENU_OPEN;
        playerShell.classList.add("subtitle-settings-open");
        independentMenuIndex = independentSubtitles.state().enabled ? 1 : 0;
        get("independent-subtitle-menu").hidden = false;
        independentButtons[2].hidden = provider === providers.YAPGRID;
        if (provider === providers.YAPGRID) independentSubtitles.clear();
        independentButtons.forEach(function (button) { button.tabIndex = button.hidden ? -1 : 0; });
        focus(independentButtons[independentMenuIndex]);
        independentSubtitles.loadSources();
        independentSubtitles.load().then(function (value) {
          if (value.error !== "not_authorized") independentSubtitles.refreshPairing();
        });
        return;
      }
      if (provider !== providers.PRIMARY) {
        get("command-status").textContent = "Horizon has no tested " + providerLabel()
          + " subtitle selection. Check whether the provider's native controls are accessible on this TV.";
        return;
      }
      clearIdle();
      state = STATES.SUBMENU_OPEN;
      menuConfirm = false;
      menuSelected = 0;
      get("subtitle-menu").hidden = false;
      get("menu-title").textContent = "Subtitles: " + subtitleMode.toUpperCase();
      get("menu-description").textContent = "Changing subtitles reloads YapGrid and may lose your position.";
      get("menu-cancel").textContent = "Keep playing";
      get("menu-change").textContent = "Switch to " + (subtitleMode === "on" ? "OFF" : "ON") + " · reload required";
      menuButtons.forEach(function (button) { button.tabIndex = 0; });
      focus(menuButtons[0]);
    }
    function chooseMenu() {
      if (menuSelected === 0) { closeMenu(); return; }
      if (!menuConfirm) {
        menuConfirm = true;
        menuSelected = 0;
        get("menu-title").textContent = "Reload video from the beginning?";
        get("menu-description").textContent = "The embedded player cannot provide its current position. Reloading may lose your place.";
        get("menu-cancel").textContent = "Cancel";
        get("menu-change").textContent = "Reload with subtitles " + (subtitleMode === "on" ? "OFF" : "ON");
        focus(menuButtons[0]);
        return;
      }
      var reloadUrl = appendHandoff(catalog.pageUrl(currentEpisode, subtitleMode === "on" ? "off" : "on",
        manualEndEnabled, null, route.fromSearch, route.showTitle, route.tvdbId, provider));
      transitionTo(reloadUrl && route.episodeTrail
        ? reloadUrl + "&episodeTrail=" + encodeURIComponent(route.episodeTrail) : reloadUrl);
    }
    function independentMenuKey(key) {
      if (key === "Back") { closeMenu(); return; }
      // The chips form a three-column grid below the rows; everything else is one column.
      var chips = sourceButtons.filter(function (button) { return !button.hidden; });
      var chip = chips.indexOf(independentButtons[independentMenuIndex]);
      if (chip >= 0 && key !== "OK") {
        var to = chip + (key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : key === "ArrowUp" ? -3 : 3);
        if (key === "ArrowDown" && to >= chips.length && Math.floor(chip / 3) < Math.floor((chips.length - 1) / 3))
          to = chips.length - 1;
        if (chips[to]) independentMenuIndex = independentButtons.indexOf(chips[to]);
        else if (key === "ArrowUp") {
          independentMenuIndex = 3;
          while (independentButtons[independentMenuIndex].hidden) independentMenuIndex -= 1;
        }
        focus(independentButtons[independentMenuIndex]);
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        var step = key === "ArrowDown" ? 1 : -1;
        var next = independentMenuIndex + step;
        while (independentButtons[next] && independentButtons[next].hidden) next += step;
        if (independentButtons[next]) independentMenuIndex = next;
        focus(independentButtons[independentMenuIndex]);
      } else if (key === "ArrowLeft" || key === "ArrowRight") {
        var isTiming = independentMenuIndex === 2 || doc.activeElement === independentButtons[2];
        if (isTiming && !independentButtons[2].hidden) {
          independentMenuIndex = 2;
          saveSubtitleOffset(independentSubtitles.adjust(key === "ArrowRight" ? 1 : -1));
          focus(independentButtons[2]);
        }
      } else if (key === "OK") {
        var isTiming = independentMenuIndex === 2 || doc.activeElement === independentButtons[2];
        if (independentMenuIndex === 0 && !isTiming) {
          chooseSubtitles(false);
          closeMenu(); return;
        }
        else if (independentMenuIndex === 1 && !isTiming) {
          if (independentSubtitles.state().available) {
            chooseSubtitles(true);
            closeMenu(); return;
          }
          else independentSubtitles.load();
        } else if (isTiming) {
          independentMenuIndex = 2;
          saveSubtitleOffset(independentSubtitles.resetOffset());
        } else if (independentMenuIndex >= 4) {
          chooseSource(SOURCE_IDS[independentMenuIndex - 4]);
          focus(independentButtons[independentMenuIndex]);
        } else {
          try { clock.sessionStorage && clock.sessionStorage.setItem("horizon_video_lab_pair_return_v1",
            "player-overlay.html" + nav.search + (checkpointSync ? checkpointSync.fragment : "")); } catch (_error) {}
          go("player-setup.html");
          return;
        }
        focus(independentButtons[independentMenuIndex]);
      }
    }
    function openAudioLanguageMenu() {
      if (state !== STATES.CONTROLS_VISIBLE) return;
      clearIdle();
      state = STATES.SUBMENU_OPEN;
      audioLanguageMenuOpen = true;
      playerShell.classList.add("subtitle-settings-open");
      updateAudioLanguageUI();
      var idx = audioLanguages.indexOf(shownAudioLanguage());
      audioLanguageSelected = idx >= 0 ? idx : 0;
      get("audio-language-menu").hidden = false;
      audioMenuButtons.forEach(function (button) {
        if (button) button.tabIndex = 0;
      });
      focus(audioMenuButtons[audioLanguageSelected]);
    }
    // Anime titles get two tabs (Left/Right); other titles have the single list.
    function renderProviderMenu() {
      providerOptions = !animeTitle ? providers.compatible(currentEpisode)
        : providerTab === "anime" ? animeKit.PROVIDERS : providers.compatible(currentEpisode);
      providerMenuSelected = Math.max(0, providerOptions.indexOf(provider));
      get("provider-menu").classList[animeTitle ? "add" : "remove"]("has-tabs");
      ["anime", "general"].forEach(function (name) {
        var tab = get("provider-tab-" + name);
        if (tab) tab.setAttribute("aria-selected", name === providerTab ? "true" : "false");
      });
      var list = get("provider-options");
      if (list && typeof doc.createElement === "function") {
        providerButtons = providerOptions.map(function (value, index) {
          var button = doc.createElement("button");
          button.type = "button";
          button.textContent = providerLabel(value) + (value === provider ? "  ✓" : "");
          button.setAttribute("aria-current", value === provider ? "true" : "false");
          button.addEventListener("click", function () { providerMenuSelected = index; chooseProvider(); });
          return button;
        });
        if (typeof list.replaceChildren === "function") list.replaceChildren.apply(list, providerButtons);
        else {
          while (list.firstChild) list.removeChild(list.firstChild);
          providerButtons.forEach(function (button) { list.appendChild(button); });
        }
      }
    }
    function showProviderTab(name) {
      if (!providerMenuOpen || !animeTitle) return;
      providerTab = name;
      renderProviderMenu();
      focusProviderOption();
    }
    function openProviderMenu() {
      if (state !== STATES.CONTROLS_VISIBLE) return;
      clearIdle();
      providerTab = isAnimeProvider() ? "anime" : "general";
      renderProviderMenu();
      get("provider-menu").hidden = false;
      providerMenuOpen = true;
      if (touchWatch) overlay.classList.add("choosing-provider");
      state = STATES.SUBMENU_OPEN;
      focusProviderOption();
    }
    function focusProviderOption() {
      var button = providerButtons[providerMenuSelected];
      if (button) focus(button);
    }
    function closeProviderMenu() {
      if (!providerMenuOpen) return;
      get("provider-menu").hidden = true;
      providerMenuOpen = false;
      if (touchWatch) overlay.classList.remove("choosing-provider");
      state = STATES.CONTROLS_VISIBLE;
      focusControl(8);
      resetIdle();
    }
    function chooseProvider() {
      var chosen = providerOptions[providerMenuSelected];
      if (!chosen) return;
      closeProviderMenu();
      if (chosen !== provider) switchProvider(chosen);
    }
    function openVidzenServerMenu() {
      if (state !== STATES.CONTROLS_VISIBLE || provider !== "vidzen") return;
      clearIdle();
      vidzenServerSelected = Math.max(0, vidzenServerOptions.indexOf(currentVidzenServer));
      var list = get("vidzen-server-options");
      var buttons = vidzenServerOptions.map(function (value, index) {
        var button = doc.createElement("button");
        button.type = "button";
        button.textContent = vidzenServerLabels[value] + (value === currentVidzenServer ? "  ✓" : "");
        button.setAttribute("aria-current", value === currentVidzenServer ? "true" : "false");
        button.addEventListener("click", function () { vidzenServerSelected = index; chooseVidzenServer(); });
        return button;
      });
      list.replaceChildren.apply(list, buttons);
      get("vidzen-server-menu").hidden = false;
      vidzenServerMenuOpen = true;
      state = STATES.SUBMENU_OPEN;
      focusVidzenServerOption();
    }
    function focusVidzenServerOption() {
      var list = get("vidzen-server-options");
      var button = list.children[vidzenServerSelected];
      if (button) focus(button);
    }
    function closeVidzenServerMenu() {
      if (!vidzenServerMenuOpen) return;
      get("vidzen-server-menu").hidden = true;
      vidzenServerMenuOpen = false;
      state = STATES.CONTROLS_VISIBLE;
      focusControl(23);
      resetIdle();
    }
    function chooseVidzenServer() {
      var chosen = vidzenServerOptions[vidzenServerSelected];
      if (!chosen) return;
      closeVidzenServerMenu();
      if (chosen === currentVidzenServer) return;
      if (labPending || vidzenPending) {
        get("command-status").textContent = "Wait for the current position request before changing VidZen server.";
        return;
      }
      var saved = readPlayerProgress(boltIdentity());
      var baseline = labPositionUsable() ? { position: labPosition, duration: labDuration }
        : saved && !saved.completed ? { position: saved.position, duration: saved.duration } : null;
      unloadFrame();
      currentVidzenServer = chosen;
      renderProviderChoice();
      loadProviderFrame(baseline && baseline.position, true);
      if (baseline && baseline.position > 0) armLabPending("server", baseline.position, baseline);
      get("command-status").textContent = "";
      focusControl(23);
    }
    function closeAudioLanguageMenu() {
      if (!audioLanguageMenuOpen) return;
      get("audio-language-menu").hidden = true;
      playerShell.classList.remove("subtitle-settings-open");
      audioMenuButtons.forEach(function (button) {
        if (button) button.tabIndex = -1;
      });
      audioLanguageMenuOpen = false;
      state = STATES.CONTROLS_VISIBLE;
      focusControl(22);
      resetIdle();
    }
    function audioLanguageMenuKey(key) {
      if (key === "Back") { closeAudioLanguageMenu(); return; }
      if (key === "ArrowUp" || key === "ArrowDown") {
        var step = key === "ArrowDown" ? 1 : -1, next = audioLanguageSelected + step;
        while (audioMenuButtons[next] && audioMenuButtons[next].hidden) next += step;
        if (audioMenuButtons[next]) audioLanguageSelected = next;
        focus(audioMenuButtons[audioLanguageSelected]);
      } else if (key === "OK") {
        chooseAudioLanguage(audioLanguages[audioLanguageSelected]);
      }
    }
    function chooseAudioLanguage(lang) {
      if (audioLanguages.indexOf(lang) === -1) return;
      if (isAnimeProvider()) {
        if (lang !== "en" && lang !== "ja") return;
        var changed = lang !== shownAudioLanguage();
        writeAnimeAudio(lang);
        if (changed && anime) { checkpointCurrent(); anime.setTrack(lang === "en" ? "dub" : "sub"); }
        updateAudioLanguageUI();
        closeAudioLanguageMenu();
        return;
      }
      if (currentAudioLanguage === lang) { closeAudioLanguageMenu(); return; }
      currentAudioLanguage = lang;
      writeAudioLanguagePref(lang);
      updateAudioLanguageUI();
      var confirmed = confirmedProgressRecord();
      var restore = boltLastConfirmed && boltLastConfirmed.identity === boltIdentity()
        ? boltLastConfirmed.position : confirmed && confirmed.position;
      if (restore === null && boltSession && boltSession.position !== null
          && boltSession.identity === boltIdentity()) {
        restore = boltSession.position;
      }
      if (confirmed) {
        storePlayerProgress(confirmed.position, confirmed.duration, confirmed.completed, true);
      }
      if (provider === providers.VIDBOLT) {
        boltRestoreRequest = restore !== null && Number.isFinite(restore) && restore >= 0
          ? { identity: boltIdentity(), target: restore, kind: "resume" } : null;
        unloadFrame();
        vidBoltAutoplay = true;
        loadProviderFrame(null, true);
        get("command-status").textContent = "";
      }
      closeAudioLanguageMenu();
    }
    function restoreFromCommand(reason, late, parentFocused) {
      if (disposed || state !== STATES.COMMAND_IN_PROGRESS) return;
      if (reason === "focus_error" && activeBatch) {
        activeBatch = null;
      }
      if (dispatchTimer !== null) { clock.clearTimeout(dispatchTimer); dispatchTimer = null; }
      if (dispatchFrame !== null && typeof clock.cancelAnimationFrame === "function") {
        clock.cancelAnimationFrame(dispatchFrame);
        dispatchFrame = null;
      }
      commandNumber += 1; // Ignore any late adapter result.
      state = STATES.CONTROLS_VISIBLE;
      setOverlayVisible(true);
      get("command-status").textContent = commandMessage ||
        "Controller delivery timed out; command outcome is unknown. Check the TV picture.";
      if (reason === "focus_error") get("command-status").textContent = "Could not focus " + providerLabel() + "; no command was sent.";
      if (late > 0) get("screen-reader-status").textContent = "Focus restoration timer was late by " + late + " ms.";
      else get("screen-reader-status").textContent = parentFocused
        ? "Horizon focus requested after playback command. Press OK to verify remote response."
        : "Horizon focus was requested; remote response must be checked on the TV.";
      activeCommand = null;
      commandStartedAt = null;
      finishPauseTiming();
      if (activeBatch) {
        activeBatch.focusRestoreMs = Math.round(now() - activeBatch.startedAt);
        if (reason === "timeout") {
          activeBatch.watchdogExpired = true;
          cancelActiveBatch();
          if (activeBatch) {
            batchStopTimer = clock.setTimeout(function () {
              batchStopTimer = null;
              if (!activeBatch || disposed) return;
              if (adapter && typeof adapter.close === "function") adapter.close();
              finishBatch({ state: "unknown", acknowledged: activeBatch.acknowledged });
            }, BATCH_CANCEL_GRACE_MS);
          }
        }
        if (activeBatch) get("command-status").textContent = batchMessage(activeBatch);
        return;
      }
      resetIdle();
      if (hideAfterCommand) { hideAfterCommand = false; hideControls(); }
    }
    var lease = root.HorizonFocusLease.create(function () { return frame; }, function () { return controls[selected]; }, doc, clock, restoreFromCommand);

    function batchMessage(batch) {
      var direction = (batch.command === "seek_forward" ? "+" : "−") + batch.label;
      if (batch.cancelling) return (batch.watchdogExpired ? "Focus timeout; stopping " : "Stopping ")
        + direction + " after current input · " + batch.acknowledged + "/" + batch.count
        + " SmartCast inputs acknowledged · video position unverified";
      return "Seeking " + direction + " · " + batch.acknowledged + "/" + batch.count
        + " SmartCast inputs acknowledged · video position unverified"
        + (batch.focusRestoreMs === undefined ? "" : " · focus restored " + batch.focusRestoreMs + " ms");
    }
    function finishBatch(result) {
      var batch = activeBatch;
      if (!batch) return;
      activeBatch = null;
      if (batchPollTimer !== null) { clock.clearTimeout(batchPollTimer); batchPollTimer = null; }
      if (batchStopTimer !== null) { clock.clearTimeout(batchStopTimer); batchStopTimer = null; }
      if (result.state !== "complete") {
        if (result.state === "unknown" && adapter && typeof adapter.close === "function") adapter.close();
      }
      renderSeekLabels();
      commandMessage = (batch.watchdogExpired ? "Focus watchdog expired; " : "")
        + (result.code === "keylist_acknowledged"
          ? "SmartCast KEYLIST request acknowledged for " + batch.count + " inputs"
          : "SmartCast " + result.state + ": " + result.acknowledged + "/" + batch.count + " inputs")
        + "; accept " + (batch.browserAcceptanceMs === undefined ? "?" : batch.browserAcceptanceMs)
        + " ms (bridge " + (batch.serverAcceptanceMs === null || batch.serverAcceptanceMs === undefined
          ? "?" : batch.serverAcceptanceMs) + " ms); Pico "
        + (result.metrics && typeof result.metrics.picoMs === "number" ? result.metrics.picoMs + " ms" : "time unknown")
        + "; total " + Math.round(now() - batch.startedAt)
        + " ms. " + providerLabel() + " position unverified.";
      get("command-status").textContent = commandMessage;
      if (lease.isActive()) lease.restore("batch_done");
      else {
        if (state === STATES.COMMAND_IN_PROGRESS) {
          state = STATES.CONTROLS_VISIBLE;
          focusControl(selected);
        }
        resetIdle();
      }
    }
    function pollBatch() {
      if (!activeBatch || !activeBatch.id || disposed) return;
      var id = activeBatch.id;
      Promise.resolve(adapter.batchStatus(id)).then(function (result) {
        if (!activeBatch || activeBatch.id !== id || disposed) return;
        if (!result || result.id !== id) {
          // A stale or malformed status cannot terminate the current focus lease.
          batchPollTimer = clock.setTimeout(pollBatch, 250);
          return;
        }
        activeBatch.acknowledged = result.acknowledged || 0;
        if (result.state === "complete" && result.acknowledged !== activeBatch.count) {
          // Never call a partial or malformed terminal report a completed jump.
          finishBatch({ state: "unknown", acknowledged: activeBatch.acknowledged });
          return;
        }
        if (["complete", "cancelled", "failed", "unknown"].indexOf(result.state) >= 0) {
          finishBatch(result);
          return;
        }
        get("command-status").textContent = batchMessage(activeBatch);
        batchPollTimer = clock.setTimeout(pollBatch, 250);
      }, function () {
        if (!activeBatch || activeBatch.id !== id || disposed) return;
        // A missing status reply leaves key delivery uncertain. Closing the
        // session stops further keys on the Pico when the socket is live.
        if (adapter && typeof adapter.close === "function") adapter.close();
        finishBatch({ state: "unknown", acknowledged: activeBatch.acknowledged });
      });
    }
    function cancelActiveBatch() {
      if (!activeBatch) return;
      if (!activeBatch.dispatched) {
        activeBatch = null;
        commandMessage = "Seek cancelled before sending a key.";
        if (lease.isActive()) lease.restore("cancel_requested");
        else {
          commandNumber += 1;
          state = STATES.CONTROLS_VISIBLE;
          get("command-status").textContent = commandMessage;
          resetIdle();
        }
        return;
      }
      if (!activeBatch.cancelling) {
        activeBatch.cancelling = true;
        get("command-status").textContent = "Stopping after the current SmartCast input…";
        if (activeBatch.id) sendCancel(activeBatch.id);
      }
      if (lease.isActive()) lease.restore("cancel_requested");
    }
    function sendCancel(id) {
      Promise.resolve(adapter.cancelBatch(id)).catch(function () {
        if (adapter && typeof adapter.close === "function") adapter.close();
      });
    }

    function dispatchToAdapter(sequence, command) {
      if (disposed || state !== STATES.COMMAND_IN_PROGRESS || sequence !== commandNumber || !lease.isActive()) return;
      if (doc.activeElement !== frame) {
        commandMessage = providerLabel() + " did not become the active element; no command was sent.";
        lease.restore("focus_error");
        return;
      }
      // Focus observation gates dispatch; physical remote routing and player
      // response still require verification on the Vizio.
      try {
        if (activeBatch && typeof adapter.sendBatch === "function") {
          var batch = activeBatch;
          batch.dispatched = true;
          Promise.resolve(adapter.sendBatch(command, batch.count)).then(function (result) {
            if (disposed || activeBatch !== batch) return;
            batch.id = result.id;
            batch.browserAcceptanceMs = Math.round(now() - batch.startedAt);
            batch.serverAcceptanceMs = typeof result.serverAcceptedAt === "number"
              && typeof result.serverQueuedAt === "number"
              ? result.serverAcceptedAt - result.serverQueuedAt : null;
            if (batch.cancelling) sendCancel(batch.id);
            get("command-status").textContent = batchMessage(batch);
            pollBatch();
          }, function () {
            if (disposed || activeBatch !== batch) return;
            finishBatch({ state: "unknown", acknowledged: batch.acknowledged });
          });
          return;
        }
        markPause("dispatchedAt");
        Promise.resolve(adapter.send(command)).then(function (result) {
          if (disposed || sequence !== commandNumber || state !== STATES.COMMAND_IN_PROGRESS) return;
          markPause("replyAt");
          var elapsed = clock.performance && clock.performance.now
            ? Math.round(clock.performance.now() - commandStartedAt) : null;
          commandMessage = result && result.accepted === true
            ? "SmartCast acknowledged in " + (elapsed === null ? "unknown" : elapsed) + " ms; playback effect is unverified."
            : "Controller did not accept the command; playback effect is unverified.";
          lease.restore("adapter_result");
        }, function () {
          if (disposed || sequence !== commandNumber || state !== STATES.COMMAND_IN_PROGRESS) return;
          markPause("replyAt");
          commandMessage = "Controller command failed or timed out; playback effect is unknown.";
          lease.restore("adapter_error");
        });
      } catch (_error) {
        if (activeBatch) {
          finishBatch({ state: "unknown", acknowledged: activeBatch.acknowledged });
          return;
        }
        commandMessage = "Controller command failed; playback effect is unknown.";
        lease.restore("adapter_error");
      }
    }
    function requestCommand(id) {
      if (disposed || state !== STATES.CONTROLS_VISIBLE || !COMMANDS[id]) return;
      if (id === "play-pause" && !pauseTrace) pauseTrace = { inputAt: now(), hidden: false };
      if (id !== "play-pause") pauseTrace = null;
      if (!adapter || typeof adapter.send !== "function") {
        get("command-status").textContent = "No secure Pico bridge is connected. No key was sent or focus transferred.";
        finishPauseTiming();
        resetIdle();
        return;
      }
      if (activeBatch) return;
      if (id === "rewind" || id === "forward") {
        var direction = COMMANDS[id];
        var level = seekLevels[id];
        if (level > 0 && typeof adapter.sendBatch !== "function") {
          get("command-status").textContent = "Progressive seeking requires the preview batch bridge.";
          return;
        }
        if (typeof adapter.sendBatch === "function") {
          activeBatch = { command: direction, count: SEEK_COUNTS[level], label: SEEK_LABELS[level], acknowledged: 0,
            id: null, cancelling: false, dispatched: false, startedAt: now() };
        }
      }
      clearIdle();
      state = STATES.COMMAND_IN_PROGRESS;
      commandNumber += 1;
      var sequence = commandNumber;
      activeCommand = COMMANDS[id];
      commandMessage = "";
      commandStartedAt = clock.performance && clock.performance.now ? clock.performance.now() : null;
      get("command-status").textContent = "Handing focus to " + providerLabel() + "; waiting for controller delivery…";
      get("screen-reader-status").textContent = get("command-status").textContent;
      function beginHandoff() {
        if (disposed || state !== STATES.COMMAND_IN_PROGRESS || sequence !== commandNumber) return;
        commandStartedAt = clock.performance && clock.performance.now ? clock.performance.now() : null;
        if (!lease.begin(activeBatch && activeBatch.count > 1
          ? BATCH_RECOVERY_MS : COMMAND_RECOVERY_MS)) {
          if (activeBatch) finishBatch({ state: "failed", acknowledged: 0 });
          return;
        }
        markPause("focusedAt");
        if (typeof clock.requestAnimationFrame === "function") {
          dispatchFrame = clock.requestAnimationFrame(function () {
            dispatchFrame = null;
            dispatchToAdapter(sequence, activeCommand);
          });
        } else {
          dispatchTimer = clock.setTimeout(function () {
            dispatchTimer = null;
            dispatchToAdapter(sequence, activeCommand);
          }, 0);
        }
      }
      if (typeof adapter.ready === "function") {
        get("command-status").textContent = "Waiting for secure TV connection…";
        Promise.resolve(adapter.ready()).then(function () {
          markPause("readyAt");
          beginHandoff();
        }, function () {
          if (disposed || sequence !== commandNumber || state !== STATES.COMMAND_IN_PROGRESS) return;
          if (activeBatch) activeBatch = null;
          commandMessage = "Player connection failed; no key was sent.";
          state = STATES.CONTROLS_VISIBLE;
          get("command-status").textContent = commandMessage;
          activeCommand = null;
          finishPauseTiming();
          resetIdle();
        });
        return;
      }
      // A frame callback gives the browser one focus-processing turn. It is
      // not a fixed millisecond delay or a claim of physical TV readiness.
      beginHandoff();
    }
    function clearUpNext() {
      var hadFocus = doc.activeElement === upNextButtons[0];
      upNextLookup += 1;
      upNextLookupPending = false;
      upNextTarget = null;
      get("up-next").hidden = true;
      upNextButtons.forEach(function (button) { button.tabIndex = -1; });
      if (hadFocus) {
        if (state === STATES.CONTROLS_VISIBLE) focusControl(1);
        else if (state === STATES.PLAYBACK_HIDDEN) focus(capture);
      }
    }
    function transitionTo(url) {
      if (disposed || transitionStarted || !url) return;
      // The checkpoint capability must follow every same-origin player hop, whichever provider is active.
      try {
        var hop = new URL(url, nav.origin);
        if (checkpointSync && hop.origin === nav.origin && /\/player-overlay\.html$/.test(hop.pathname)
            && !hop.hash) url += checkpointSync.fragment;
      } catch (_error) {}
      if (usesHorizonSubtitles()) {
        try {
          var destination = new URL(url, nav.origin);
          var sameOrigin = destination.origin === nav.origin;
          var watchEpisodeList = !isMovie && destination.searchParams.get("episodes") === "1"
            && destination.hostname === "horizon-universal-search-preview.ali-al-anbari.workers.dev";
          if (sameOrigin || watchEpisodeList) {
            var choice = independentSubtitles.state();
            clock.sessionStorage.setItem("horizon_subtitle_transfer_v1", JSON.stringify({
              enabled: choice.enabled, source: choice.choice, expires: Date.now() + 120000,
              fromWatchEpisodeList: watchEpisodeList, showId: currentEpisode.showId,
              pool: animeTitle ? "anime" : "general" }));
          }
        } catch (_error) {}
      }
      transitionStarted = true;
      dispose();
      go(url);
    }
    function episodeListUrl() {
      if (route.fromSearch && !isMovie && !route.invalid) {
        return watchReturnUrl(true);
      }
      return catalog.pageUrl(currentEpisode, subtitleMode, manualEndEnabled, "list", route.fromSearch, route.showTitle, route.tvdbId, urlProvider());
    }
    // Under Watch's same-origin /lab route, return to that same host (keeps the installed app in scope).
    function watchHome() {
      return /^\/lab\//.test(nav.pathname || "") ? nav.origin + "/"
        : "https://horizon-universal-search-preview.ali-al-anbari.workers.dev/";
    }
    function watchReturnUrl(episodes) {
      var query = isMovie ? "?return=1&type=movie&id=" + currentEpisode.movieId
        : "?return=1" + (episodes ? "&episodes=1" : "") + "&showId=" + currentEpisode.showId
          + "&season=" + currentEpisode.season + "&episode=" + currentEpisode.episode + "&sub=" + subtitleMode;
      if (!isMovie && currentEpisode.title) query += "&episodeTitle=" + encodeURIComponent(String(currentEpisode.title).slice(0, 160));
      if (!isMovie && route.showTitle) query += "&showTitle=" + encodeURIComponent(String(route.showTitle).slice(0, 120));
      if (!isMovie && route.episodeTrail) query += "&episodeTrail=" + encodeURIComponent(route.episodeTrail);
      if (route.handoff) query += "&handoff=" + encodeURIComponent(route.handoff);
      var confirmed = confirmedProgressRecord();
      var prior = readPlayerProgress(boltIdentity());
      var flushed = confirmed
        ? storePlayerProgress(confirmed.position, confirmed.duration,
          confirmed.completed || !!(prior && prior.completed), true, !(prior && prior.completed)) : null;
      var saved = flushed || readPlayerProgress(boltIdentity()) || confirmed;
      if (saved && PROGRESS_PROVIDERS.indexOf(saved.provider) >= 0)
        query += "&position=" + encodeURIComponent(saved.position)
        + "&duration=" + encodeURIComponent(saved.duration) + "&updated=" + encodeURIComponent(saved.updatedAt)
        + "&progressProvider=" + encodeURIComponent(saved.provider) + (saved.completed ? "&completed=1" : "");
      if (saved && playbackActivityAt && playbackActivityAt <= saved.updatedAt)
        query += "&activityAt=" + encodeURIComponent(playbackActivityAt);
      if (!isMovie && route.handoff && playerProgressStorage) {
        try { var store = JSON.parse(playerProgressStorage.getItem(PLAYER_PROGRESS_KEY) || "null");
          var prefix = "tv:" + currentEpisode.showId + ":";
          var batch = store && store.version === 1 && Array.isArray(store.items) ? store.items
            .filter(function (entry) { return entry && typeof entry.identity === "string"
              && entry.identity.indexOf(prefix) === 0
              && PROGRESS_PROVIDERS.indexOf(entry.provider) >= 0
              && route.handoffAt > 0 && entry.updatedAt >= route.handoffAt; })
            .slice(0, 16).map(function (entry) { var parts = entry.identity.slice(prefix.length).split(":");
              return { season: Number(parts[0]), episode: Number(parts[1]), progress: {
                position: entry.position, duration: entry.duration, updatedAt: entry.updatedAt,
                provider: entry.provider, completed: entry.completed === true } }; }) : [];
          if (batch && batch.length) query += "&progressBatch=" + encodeURIComponent(JSON.stringify(batch));
        } catch (_error) {}
      }
      return watchHome() + query;
    }
    function launchEpisode(target) {
      checkpointCurrent();
      var trail = (route.episodeTrail ? route.episodeTrail + "," : "")
        + currentEpisode.season + ":" + currentEpisode.episode;
      var trailItems = trail.split(",");
      if (trailItems.length > 16) trail = [trailItems[0]].concat(trailItems.slice(-15)).join(",");
      var url = appendHandoff(catalog.pageUrl(target, subtitleMode, manualEndEnabled, null,
        route.fromSearch, route.showTitle, route.tvdbId, urlProvider(), route.shading));
      transitionTo(url ? url + "&episodeTrail=" + encodeURIComponent(trail) : null);
    }
    // Anime providers are never carried in URLs: each anime title picks its own from the saved choice.
    function urlProvider() { return isAnimeProvider() ? providers.VIDBOLT : provider; }
    function appendHandoff(url) {
      return url && route.handoff ? url + (url.indexOf("?") >= 0 ? "&" : "?")
        + "handoff=" + encodeURIComponent(route.handoff)
        + (route.handoffAt ? "&handoffAt=" + encodeURIComponent(route.handoffAt) : "") : url;
    }
    function exitPlayer() {
      if (!route.fromSearch) { dispose(); go("embed-matrix.html"); return; }
      var url = isMovie && route.invalid ? watchHome()
        : watchReturnUrl(false);
      dispose(); go(url);
    }
    function transitionEpisode(direction) {
      if (episodeLookupPending || transitionStarted) return;
      episodeLookupPending = true;
      clearIdle();
      var lookup = ++episodeLookup;
      get("command-status").textContent = direction < 0 ? "Loading previous episode…" : "Loading next episode…";
      var failed = "Episode information is unavailable. Press OK to retry.";
      Promise.resolve().then(function () { return resolver.resolve(currentEpisode, direction); }).then(function (result) {
        if (disposed || lookup !== episodeLookup || state !== STATES.CONTROLS_VISIBLE) return;
        episodeLookupPending = false;
        if (result && result.kind === "catalogued") {
          launchEpisode(result.target);
          return;
        }
        if (result && result.kind === "none_known") {
          get(direction < 0 ? "previous-episode" : "next-episode").setAttribute("aria-disabled", "true");
          get("command-status").textContent = direction < 0
            ? "This is the first episode." : "No later episode has aired yet.";
        } else get("command-status").textContent = failed;
        get("screen-reader-status").textContent = get("command-status").textContent;
        resetIdle();
      }, function () {
        if (disposed || lookup !== episodeLookup || state !== STATES.CONTROLS_VISIBLE) return;
        episodeLookupPending = false;
        get("command-status").textContent = failed;
        resetIdle();
      });
    }
    function startUpNext() {
      if (isMovie || disposed || transitionStarted || upNextLookupPending || upNextDismissed || upNextTarget) return;
      // VidBolt reports one timeline for ads and content; a pre-roll "ending" is not an episode ending.
      if (provider === providers.VIDBOLT && boltSession && boltSession.duration > 0
          && !credibleBoltCompletionTimeline()) return;
      upNextLookupPending = true;
      var lookup = ++upNextLookup;
      var activeProvider = provider;
      var generation = activeProvider === providers.VIDBOLT ? (boltSession && boltSession.generation) : labGeneration;
      var identity = boltIdentity();
      Promise.resolve().then(function () { return resolver.resolve(currentEpisode, 1); }).then(function (result) {
        if (lookup !== upNextLookup) return;
        upNextLookupPending = false;
        if (disposed || provider !== activeProvider || isMovie || identity !== boltIdentity()) return;
        if (activeProvider === providers.VIDBOLT && (!boltSession || boltSession.generation !== generation)) return;
        if (activeProvider !== providers.VIDBOLT && (playbackOnly() || isAnimeProvider())
            && labGeneration !== generation) return;
        if (!result || result.kind !== "catalogued") return;
        beginUpNext(result.target);
      }, function () { if (lookup === upNextLookup) upNextLookupPending = false; });
    }
    function beginUpNext(next) {
      if (upNextTarget || upNextDismissed || !next
          || typeof next.season !== "number" || !isFinite(next.season) || next.season < 0
          || Math.floor(next.season) !== next.season
          || typeof next.episode !== "number" || !isFinite(next.episode) || next.episode < 1
          || Math.floor(next.episode) !== next.episode) return;
      var activeSeekInteraction = state === STATES.CONTROLS_VISIBLE
        && (selected === 0 || selected === 2 || boltSeekPending
          || (labPending && labPending.kind === "seek")
          || (vidzenPending && vidzenPending.command === "seek"));
      upNextTarget = next;
      get("up-next-identity").textContent = "S" + next.season + " E" + next.episode;
      get("up-next-name").textContent = next.title || "";
      get("up-next-separator").hidden = !next.title;
      var actionName = "Play next episode, Season " + next.season + ", Episode " + next.episode
        + (next.title ? ": " + next.title : "");
      upNextButtons[0].setAttribute("aria-label", actionName);
      upNextButtons[0].title = actionName;
      get("up-next").hidden = false;
      upNextButtons[0].tabIndex = 0;
      get("screen-reader-status").textContent = "Next episode available. Press OK to Play Next, or Back to return to the current player.";
      var safeToFocus = state !== STATES.SUBMENU_OPEN && state !== STATES.DIAGNOSTICS_OPEN
        && state !== STATES.COMMAND_IN_PROGRESS && state !== STATES.NATIVE_FOCUS && !activeSeekInteraction;
      if (safeToFocus) focus(upNextButtons[0]);
      renderUpNextTitleOverflow();
    }
    function chooseUpNext() {
      if (!upNextTarget || transitionStarted) return;
      launchEpisode(upNextTarget);
    }
    function dismissUpNext() {
      if (!upNextTarget) return;
      var hadFocus = doc.activeElement === upNextButtons[0];
      upNextDismissed = true;
      upNextTarget = null;
      get("up-next").hidden = true;
      upNextButtons[0].tabIndex = -1;
      if (hadFocus) {
        if (state === STATES.CONTROLS_VISIBLE) focusControl(1);
        else if (state === STATES.PLAYBACK_HIDDEN) focus(capture);
      }
      if (state === STATES.CONTROLS_VISIBLE) resetIdle();
    }
    function renderUpNextTitleOverflow() {
      if (!upNextTarget) return;
      var viewport = get("up-next-name-viewport");
      var title = get("up-next-name");
      var overflow = Number(title.scrollWidth) - Number(viewport.clientWidth);
      if (isFinite(overflow) && overflow > 8) {
        viewport.classList.add("is-overflowing");
        if (viewport.style && typeof viewport.style.setProperty === "function")
          viewport.style.setProperty("--up-next-overflow", "-" + Math.ceil(overflow) + "px");
      } else {
        viewport.classList.remove("is-overflowing");
        if (viewport.style && typeof viewport.style.removeProperty === "function")
          viewport.style.removeProperty("--up-next-overflow");
      }
    }
    function boltClock(seconds) {
      var whole = Math.max(0, Math.floor(seconds));
      var minutes = Math.floor(whole / 60);
      var secondsPart = ("0" + (whole % 60)).slice(-2);
      if (route.fromSearch && minutes >= 60)
        return Math.floor(minutes / 60) + ":" + ("0" + (minutes % 60)).slice(-2) + ":" + secondsPart;
      return minutes + ":" + secondsPart;
    }
    // Pointer scrubbing: preview while held, one seek on release through the provider's existing path.
    var scrub = null;
    function canScrub() {
      if (!desktopWatch || disposed || state !== STATES.CONTROLS_VISIBLE || get("playback-timeline").hidden) return false;
      if (isAnimeProvider()) { var a = animeState(); return !!a && a.started && a.duration > 0; }
      if (frame.src === "about:blank" && !virtualPaused) return false;
      if (provider === providers.VIDBOLT) return !!boltSession && frameLoaded && !boltSeekPending
        && (providerReady || providerPlaying || boltSession.paused === true);
      if (transportMode() === "virtual") return !labPending && !!(virtualPaused || labPositionUsable());
      return provider === "vidzen" && frameLoaded && !vidzenPending && labPositionUsable();
    }
    function drawTimeline(position, duration) {
      var elapsed = boltClock(position);
      setText(get("timeline-current"), elapsed);
      setText(get("timeline-duration"), boltClock(duration));
      var widthPct = Math.max(0, Math.min(100, position / duration * 100)).toFixed(2) + "%";
      var fillEl = get("timeline-fill"), playheadEl = get("timeline-playhead");
      if (fillEl && fillEl.style && fillEl.style.width !== widthPct) fillEl.style.width = widthPct;
      if (playheadEl && playheadEl.style && playheadEl.style.left !== widthPct) playheadEl.style.left = widthPct;
      if (desktopWatch && !touchWatch && playheadEl) {
        if (scrub) playheadEl.setAttribute("data-scrub", elapsed);
        else if (playheadEl.getAttribute("data-scrub")) playheadEl.setAttribute("data-scrub", "");
      }
    }
    function moveScrub(event) {
      var box = get("timeline-track").getBoundingClientRect();
      if (!box.width) return;
      scrub.target = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * scrub.duration;
      drawTimeline(scrub.target, scrub.duration);
    }
    function startScrub(event) {
      if (scrub || event.button > 0 || !canScrub()) return;
      var duration = isAnimeProvider() ? anime.state().duration
        : provider === providers.VIDBOLT ? boltDuration
        : virtualPaused ? virtualPaused.duration : labDuration;
      if (!(duration > 0) || !isFinite(duration)) return;
      event.preventDefault();
      scrub = { id: event.pointerId, duration: duration, target: null, provider: provider, identity: boltIdentity() };
      try { get("timeline-track").setPointerCapture(event.pointerId); } catch (_error) {}
      clearIdle();
      moveScrub(event);
    }
    function endScrub(commit) {
      var done = scrub;
      if (!done) return;
      scrub = null;
      if (commit && done.target !== null && done.provider === provider && done.identity === boltIdentity() && canScrub()) {
        if (isAnimeProvider()) anime.seek(done.target);
        else if (provider === providers.VIDBOLT) sendBoltSeek(done.target - boltPosition, true);
        else if (transportMode() === "virtual")
          virtualSeek(done.target - (virtualPaused ? virtualPaused.position : labPosition));
        else sendVidzenControl("seek", done.target - labPosition);
      }
      renderTimeline();
      resetIdle();
    }
    function renderTimeline() {
      renderContextSkip();
      if (!overlayLive()) return;
      var timeline = get("playback-timeline");
      if (isAnimeProvider()) {
        var a = animeState(), ready = !!a && a.started && a.duration > 0;
        timeline.hidden = !ready;
        if (scrub && ready) return drawTimeline(scrub.target, scrub.duration);
        scrub = null;
        if (ready) drawTimeline(a.position, a.duration);
        return;
      }
      var labUsable = (provider === "vidy" || provider === "stellar" || provider === "vidzen")
        && labPosition !== null && labDuration !== null && labDuration > 0
        && (labPaused || now() - labPositionAt <= 15000);
      var usable = labUsable || provider === providers.VIDBOLT && boltSession
        && boltSession.identity === boltIdentity() && frame.src !== "about:blank"
        && boltPosition !== null && isFinite(boltPosition) && boltPosition >= 0
        && boltDuration !== null && isFinite(boltDuration) && boltDuration > 0
        && boltPosition <= boltDuration + 2
        && (boltSession.paused === true || now() - boltPositionAt <= 15000);
      timeline.hidden = !usable;
      if (scrub) {
        // Playback reports must not move the playhead out from under the finger.
        if (usable) return drawTimeline(scrub.target, scrub.duration);
        scrub = null;
      }
      var fillEl = get("timeline-fill");
      var playheadEl = get("timeline-playhead");
      if (!usable) {
        if (fillEl) {
          if (fillEl.style) fillEl.style.width = "0%";
        }
        if (playheadEl) {
          if (playheadEl.style) playheadEl.style.left = "0%";
        }
        return;
      }
      drawTimeline(virtualPaused ? virtualPaused.position : labUsable ? labPosition : boltPosition,
        labUsable ? labDuration : boltDuration);
    }
    var skipRequest = null, currentSkip = null, skipBoundary = null, skipBoundaryAt = 0;
    // Called on every position report, so it only touches the DOM or the boundary timer when something changed.
    function showContextSkip(segment, timeLeft) {
      var button = get("skip-segment");
      if (!button) return;
      var same = !!segment && !!currentSkip && currentSkip.kind === segment.kind
        && currentSkip.start === segment.start && currentSkip.end === segment.end
        && currentSkip.source === segment.source;
      var boundaryAt = segment && timeLeft > 0 ? now() + timeLeft : null;
      var boundaryKept = same && (boundaryAt === null ? skipBoundary === null
        : skipBoundary !== null && Math.abs(boundaryAt - skipBoundaryAt) < 1000);
      if (!boundaryKept) {
        if (skipBoundary !== null) clock.clearTimeout(skipBoundary);
        skipBoundary = null;
        if (boundaryAt !== null) {
          skipBoundaryAt = boundaryAt;
          skipBoundary = clock.setTimeout(function () { showContextSkip(null); }, timeLeft);
        }
      }
      currentSkip = segment;
      var tab = segment && state === STATES.CONTROLS_VISIBLE ? 0 : -1;
      if (button.hidden !== !segment) button.hidden = !segment;
      if (button.tabIndex !== tab) button.tabIndex = tab;
      if (segment) {
        if (!same) {
          button.textContent = segment.kind === "intro" ? "Skip Intro"
            : segment.kind === "outro" ? "Skip Outro" : "Skip Recap";
          button.title = "Timestamps from " + (segment.source || "SkipDB");
        }
      } else if (doc.activeElement === button && state === STATES.CONTROLS_VISIBLE) focusControl(2);
    }
    function resetContextSkip() {
      if (skipRequest) skipRequest.controller.abort();
      skipRequest = null;
      showContextSkip(null);
    }
    function renderContextSkip() {
      var a = animeState();
      if (!get("skip-segment") || !catalog.fetchSkipSegments || !route.fromSearch || !a && !frameLoaded || providerFailed || disposed
          || activeBatch || virtualPaused || typeof clock.fetch !== "function"
          || typeof root.AbortController !== "function") return showContextSkip(null);
      var bolt = provider === providers.VIDBOLT;
      var usable = a ? a.started && a.seekTarget === null && !a.ended
        : bolt ? boltSession && boltSession.identity === boltIdentity()
        && boltSession.advancedAt !== null && boltSession.seekTarget === null && !boltSession.seekUnconfirmed
        && !boltSeekPending && boltSession.endedAt === null
        && (boltSession.paused === true || now() - boltPositionAt <= LAB_POSITION_FRESH_MS)
        : provider === "vidzen" && labPositionUsable() && !labPending && !vidzenPending && !independentTimelineEnded;
      var position = a ? a.position : bolt ? boltPosition : labPosition;
      var duration = a ? a.duration : bolt ? boltDuration : labDuration;
      if (!usable || !Number.isFinite(position) || !Number.isFinite(duration)
          || duration < (isMovie ? 1200 : 600) || duration > 43200) return showContextSkip(null);
      var path = isMovie ? "movie/" + currentEpisode.movieId
        : "tv/" + currentEpisode.showId + "/" + currentEpisode.season + "/" + currentEpisode.episode;
      var key = path + "?duration=" + (Math.round(duration) * 1000);
      if (!skipRequest || skipRequest.key !== key) {
        resetContextSkip();
        var lookup = { key: key, segments: [], controller: new AbortController() };
        skipRequest = lookup;
        catalog.fetchSkipSegments(clock, key, lookup.controller.signal).then(function (value) {
          if (skipRequest !== lookup || !value || !Array.isArray(value.segments)) return;
          lookup.segments = value.segments;
          renderContextSkip();
        }).catch(function () {});
      }
      var known = skipRequest.segments;
      var extra = a ? a.segments.filter(function (row) {
        return !known.some(function (other) { return row.start < other.end && other.start < row.end; });
      }) : [];
      var hit = known.concat(extra).find(function (segment) {
        return position >= segment.start && position < segment.end;
      });
      var elapsed = isPlaybackPausedOrEnded() ? 0 : now() - (a ? animePositionAt : bolt ? boltPositionAt : labPositionAt);
      var left = hit ? (hit.end - position) * 1000 - elapsed : 0;
      showContextSkip(left > 0 ? hit : null, !isPlaybackPausedOrEnded() && Math.min(left, LAB_POSITION_FRESH_MS - elapsed));
    }
    function sendBoltSeek(delta, allowPausedPosition) {
      if (provider !== providers.VIDBOLT || !boltSession || !frameLoaded || frame.src === "about:blank") return false;
      if (!providerReady && !providerPlaying && boltSession.paused !== true) return false;
      // A second press while a seek is unconfirmed is dropped rather than stacked: stacking sends extra
      // seeks to a player that is already re-buffering, which worsens VidBolt's audio/video desync.
      if (boltSeekPending) return false;
      var position = boltPosition;
      var positionAt = boltPositionAt;
      if (position === null || !isFinite(position) || position < 0
          || now() - positionAt > 15000 && !(allowPausedPosition && boltSession.paused === true)) return false;
      var target = Math.max(0, Math.min(boltDuration !== null && boltDuration > 0 ? boltDuration : Infinity,
        position + delta));
      if (target === position) return false;
      if (!providers.sendCommand(frame, "seek", [target], provider)) return false;
      boltSeekPending = true;
      showContextSkip(null);
      boltSession.seekUntil = now() + BOLT_SEEK_GRACE_MS;
      boltSession.seekOrigin = position;
      boltSession.seekTarget = target;
      boltSession.seekUnconfirmed = false;
      boltSession.captionSeekConfirmed = false;
      independentSubtitles.clear();
      diagnostics.recordCommand("seek");
      get("command-status").textContent = "";
      get("screen-reader-status").textContent = "Seeking to " + boltClock(target);
      return true;
    }
    function toggleBoltPlayPause() {
      var s = boltSession;
      if (!s) return;
      if (s.controlPending) return;
      if (s.controlLastSentAt !== null && now() - s.controlLastSentAt < 750) return;
      var command = s.paused === false ? "pause" : "play";
      if (!providers.sendCommand(frame, command, [], provider)) return;
      s.controlLastSentAt = now();
      s.controlPending = { type: command, at: now() };
      s.pauseIntent = command === "pause";
      diagnostics.recordCommand(command);
      renderBoltPlayPause();
      get("command-status").textContent = "";
      clearBoltControlTimer();
      var generation = s.generation;
      boltControlTimer = clock.setTimeout(function () {
        boltControlTimer = null;
        if (!boltSession || boltSession.generation !== generation || !boltSession.controlPending) return;
        boltSession.controlPending = null;
        boltSession.paused = null;
        renderBoltPlayPause();
      }, BOLT_CONTROL_PENDING_MS);
    }
    function activateExperimental(id) {
      if (id === "experiment-focus") { startNativeFocus(); return; }
      if (!usesExperimentalRow() || !frameLoaded || frame.src === "about:blank") {
        get("command-status").textContent = "Wait for the player to load.";
        return;
      }
      var command = id.slice(11);
      var args = [];
      function requestRiftState(reason) {
        var requested = false;
        if (riftStateRequestedAt === null || now() - riftStateRequestedAt >= 2000) {
          if (providers.sendCommand(frame, "get-state", [], provider)) {
            riftStateRequestedAt = now();
            diagnostics.recordCommand("get-state");
            requested = true;
          }
        }
        get("command-status").textContent = reason + (requested ? " Requested VidRift state;"
          : " Awaiting VidRift state;") + " retry after its position arrives.";
      }
      if (command === "back" || command === "forward") {
        if (provider === providers.VIDRIFT) {
          if (riftSeekTarget !== null) {
            requestRiftState("Previous seek has no confirmed position.");
            return;
          }
          if (riftPosition === null || riftDuration === null || now() - riftPositionAt > 8000) {
            requestRiftState("VidRift position is missing or stale" + (riftPaused ? " while paused." : "."));
            return;
          }
          var destination = Math.max(0, Math.min(riftDuration,
            riftPosition + (command === "forward" ? 10 : -10)));
          if (destination === riftPosition) {
            get("command-status").textContent = "VidRift is at the seek boundary; no seek sent.";
            return;
          }
          args = [destination];
          command = "resume";
        }
        else {
          if (boltSeekPending) {
            get("command-status").textContent = "Await a fresh VidBolt position before another seek; no command sent.";
            return;
          }
          if (boltPosition === null || now() - boltPositionAt > 15000) {
            get("command-status").textContent = "VidBolt position is unavailable or stale; no seek sent.";
            return;
          }
          args = [Math.max(0, Math.min(boltDuration === null ? Infinity : boltDuration,
            boltPosition + (command === "forward" ? 10 : -10)))];
          command = "seek";
        }
      } else if (command === "volume") command = "volume50";
      else if (command === "skip" && provider === providers.VIDRIFT) command = "seek-forward";
      if (command === "unmute" && provider !== providers.VIDRIFT) return;
      var sent = providers.sendCommand(frame, command, args, provider);
      if (sent && provider === providers.VIDBOLT && command === "seek") {
        boltSeekPending = true;
        if (boltSession) {
          boltSession.seekUntil = now() + BOLT_SEEK_GRACE_MS;
          boltSession.seekOrigin = boltPosition;
          boltSession.seekTarget = args[0];
          boltSession.seekUnconfirmed = false;
          boltSession.captionSeekConfirmed = false;
          independentSubtitles.clear();
        }
      }
      if (sent && provider === providers.VIDRIFT && command === "resume") {
        riftSeekTarget = args[0];
        riftSeekSentAt = now();
      }
      if (sent) diagnostics.recordCommand(command);
      get("command-status").textContent = sent
        ? providerLabel() + " " + command + " sent; provider response and TV effect remain unverified."
        : providerLabel() + " " + command + " could not be sent.";
      if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
    }
    function activateControl() {
      var id = CONTROL_IDS[selected];
      if (id === "skip-segment") {
        renderContextSkip();
        if (!currentSkip) return;
        if (isAnimeProvider()) anime.seek(currentSkip.end);
        else if (provider === providers.VIDBOLT) sendBoltSeek(currentSkip.end - boltPosition, true);
        else if (provider === "vidzen") {
          sendVidzenControl("seek", currentSkip.end - labPosition);
          if (vidzenPending) showContextSkip(null);
        }
        return;
      }
      if (id.indexOf("experiment-") === 0) { activateExperimental(id); return; }
      if (usesExperimentalRow() && selected <= 2) return;
      if (selected <= 2 && isAnimeProvider()) {
        if (!anime) return;
        if (selected === 1) anime.toggle();
        else anime.seek(anime.state().position + (selected === 2 ? 1 : -1) * 10
          * SEEK_COUNTS[seekLevels[selected === 2 ? "forward" : "rewind"]]);
        return;
      }
      if (provider === providers.VIDBOLT && selected <= 2) {
        if (selected === 1) {
          if (frameLoaded && (route.fromSearch || providerReady || providerPlaying
              || boltSession && boltSession.paused === true))
            toggleBoltPlayPause();
          else get("command-status").textContent = "Wait for VidBolt ready; no command sent.";
        } else sendBoltSeek((selected === 2 ? 1 : -1) * 10
          * SEEK_COUNTS[seekLevels[selected === 2 ? "forward" : "rewind"]], true);
        return;
      }
      if (selected <= 2 && transportMode() === "virtual") {
        if (selected === 1) virtualPauseToggle();
        else virtualSeek((selected === 2 ? 1 : -1) * 10
          * SEEK_COUNTS[seekLevels[selected === 2 ? "forward" : "rewind"]]);
        return;
      }
      if (selected <= 2 && provider === "vidzen") {
        sendVidzenControl(selected === 1 ? "toggle" : "seek", selected === 1 ? 0
          : (selected === 2 ? 1 : -1) * 10
            * SEEK_COUNTS[seekLevels[selected === 2 ? "forward" : "rewind"]]);
        return;
      }
      if (id === "diagnostics-open") { openDiagnostics(); return; }
      if (id === "provider-choice") { openProviderMenu(); return; }
      if (id === "vidzen-server") { openVidzenServerMenu(); return; }
      if (id === "unload-provider") { stopAndUnloadProvider(); return; }
      if (id === "recover-provider") {
        if (isAnimeProvider()) { if (anime) anime.reload(); }
        else if (provider === providers.YAPGRID) reloadYapGrid();
        else if (provider === providers.VIDBOLT) recoverBolt("manual");
        else reloadProvider();
        return;
      }
      if (id === "watch-exit") { exitPlayer(); return; }
      if (id === "watch-fullscreen" && desktopWatch) { toggleDesktopFullscreen(); return; }
      if (id === "subtitles" && usesHorizonSubtitles()) { openMenu(); return; }
      if (id === "audio-language") { openAudioLanguageMenu(); return; }
      if (isMovie && !COMMANDS[id]) return;
      if (activeBatch) {
        get("command-status").textContent = "Seek in progress; wait for completion or timeout.";
        return;
      }
      if (COMMANDS[id]) requestCommand(id);
      else if (id === "previous-episode") transitionEpisode(-1);
      else if (id === "next-episode") transitionEpisode(1);
      else if (id === "subtitles") openMenu();
      else if (id === "episodes") {
        if (episodeMenu) openEpisodeMenu();
        else transitionTo(episodeListUrl());
      }
      else if (id === "manual-end") startUpNext();
    }
    function onKey(event) {
      if (disposed || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (desktopWatch && event.key === "Escape"
          && (playerFullscreen() || now() - fullscreenExitAt < 500)) {
        event.preventDefault();
        if (playerFullscreen()) toggleDesktopFullscreen();
        return;
      }
      var key = keyName(event);
      if (route.fromSearch && (provider === providers.VIDBOLT || isAnimeProvider()) && event.key === " "
          && state === STATES.PLAYBACK_HIDDEN) {
        event.preventDefault(); showControls(); activateControl(); return;
      }
      if (state === STATES.NATIVE_FOCUS) {
        if (key === "OK" || key === "Back" || key.indexOf("Arrow") === 0) {
          parentKeysDuringFocus = Math.min(999, parentKeysDuringFocus + 1);
          if (key === "Back" && !event.repeat) {
            event.preventDefault();
            if (typeof event.stopPropagation === "function") event.stopPropagation();
            endNativeFocus("parent Back");
          }
        }
        return; // Other keys are not rewritten as trusted child-frame input.
      }
      if (key !== "OK" && key !== "Back" && key.indexOf("Arrow") !== 0) return;
      event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      if (state === STATES.COMMAND_IN_PROGRESS) {
        if (key === "Back" && !event.repeat) {
          if (activeBatch) cancelActiveBatch();
          else if (lease.isActive()) hideAfterCommand = true;
          else {
            commandNumber += 1;
            state = STATES.CONTROLS_VISIBLE;
            hideControls();
          }
        }
        return;
      }
      if (upNextTarget && doc.activeElement === upNextButtons[0]) {
        if (key === "OK") {
          if (!event.repeat) chooseUpNext();
          return;
        }
        if (key === "Back") { if (!event.repeat) dismissUpNext(); return; }
        if (key.indexOf("Arrow") === 0) {
          if (state === STATES.PLAYBACK_HIDDEN) showControls();
          if (state === STATES.CONTROLS_VISIBLE) {
            focusControl(selected);
            leavingUpNextFocus = true;
            navigate(key);
            leavingUpNextFocus = false;
            resetIdle();
          }
          return;
        }
      }
      if (upNextTarget && key === "Back" && state !== STATES.SUBMENU_OPEN
          && state !== STATES.DIAGNOSTICS_OPEN && !event.repeat) {
        dismissUpNext();
        return;
      }
      if (state === STATES.PLAYBACK_HIDDEN) {
        if (key === "Back") { if (!event.repeat) exitPlayer(); }
        else if (key === "OK" && !event.repeat && (transportMode() !== "unsupported")) {
          if (provider !== providers.VIDBOLT) pauseTrace = { inputAt: now(), hidden: true };
          overlay.classList.add("is-quick-pause");
          playerShell.classList.add("is-quick-pause");
          showControls();
          activateControl();
        } else if (!event.repeat || key.indexOf("Arrow") === 0) showControls();
        return;
      }
      if (state === STATES.SUBMENU_OPEN) {
        if (episodeMenu && episodeMenu.isOpen()) {
          episodeMenu.key(key, event.repeat);
          return;
        }
        if (vidzenServerMenuOpen) {
          if (key === "Back") closeVidzenServerMenu();
          else if (key === "ArrowUp" || key === "ArrowDown") {
            vidzenServerSelected = Math.max(0, Math.min(vidzenServerOptions.length - 1,
              vidzenServerSelected + (key === "ArrowDown" ? 1 : -1)));
            focusVidzenServerOption();
          } else if (key === "OK" && !event.repeat) chooseVidzenServer();
          return;
        }
        if (providerMenuOpen) {
          if (key === "Back") closeProviderMenu();
          else if (key === "ArrowLeft") showProviderTab("anime");
          else if (key === "ArrowRight") showProviderTab("general");
          else if (key === "ArrowUp" || key === "ArrowDown") {
            providerMenuSelected = Math.max(0, Math.min(providerOptions.length - 1,
              providerMenuSelected + (key === "ArrowDown" ? 1 : -1)));
            focusProviderOption();
          } else if (key === "OK" && !event.repeat) chooseProvider();
          return;
        }
        if (audioLanguageMenuOpen) {
          if (!event.repeat || key.indexOf("Arrow") === 0) audioLanguageMenuKey(key);
        }
        else if (usesHorizonSubtitles()) {
          if (!event.repeat || key.indexOf("Arrow") === 0) independentMenuKey(key);
        }
        else if (key === "Back") { if (!event.repeat) closeMenu(); }
        else if (key.indexOf("Arrow") === 0) {
          menuSelected = key === "ArrowLeft" || key === "ArrowUp" ? 0 : 1;
          focus(menuButtons[menuSelected]);
        } else if (!event.repeat) chooseMenu();
        return;
      }
      if (state === STATES.DIAGNOSTICS_OPEN) {
        if (key === "Back" && !event.repeat) closeDiagnostics();
        else if (key === "OK" && !event.repeat) activateDiagnostic();
        else if (provider === providers.CINESRC && key === "ArrowDown" && diagnosticSelected === 0)
          focusDiagnostic(1);
        else if (key === "ArrowUp" && diagnosticSelected > 0) focusDiagnostic(0);
        else if (provider === providers.CINESRC && key === "ArrowRight" && diagnosticSelected > 0)
          focusDiagnostic(diagnosticSelected === 4 ? 1 : diagnosticSelected + 1);
        else if (provider === providers.CINESRC && key === "ArrowLeft" && diagnosticSelected > 0)
          focusDiagnostic(diagnosticSelected === 1 ? 4 : diagnosticSelected - 1);
        else if (provider === providers.VIDFAST && key === "ArrowDown" && diagnosticSelected === 0)
          focusDiagnostic(5);
        else if (provider === providers.VIDFAST && key === "ArrowRight" && diagnosticSelected === 5)
          focusDiagnostic(6);
        else if (provider === providers.VIDFAST && key === "ArrowLeft" && diagnosticSelected === 6)
          focusDiagnostic(5);
        else if (provider === providers.VIDLINK && key === "ArrowDown" && diagnosticSelected === 0)
          focusDiagnostic(7);
        else if (provider === providers.VIDLINK && key === "ArrowRight" && diagnosticSelected >= 7)
          focusDiagnostic(diagnosticSelected === (vidLinkMode === "jwOn" ? 9 : 10) ? 7 : diagnosticSelected + 1);
        else if (provider === providers.VIDLINK && key === "ArrowLeft" && diagnosticSelected >= 7)
          focusDiagnostic(diagnosticSelected === 7 ? (vidLinkMode === "jwOn" ? 9 : 10) : diagnosticSelected - 1);
        else if (provider === providers.VIDBOLT && key === "ArrowRight" && diagnosticSelected >= 11)
          focusDiagnostic(diagnosticSelected === (desktopWatch ? 13 : 14) ? 11 : diagnosticSelected + 1);
        else if (provider === providers.VIDBOLT && key === "ArrowLeft" && diagnosticSelected >= 11)
          focusDiagnostic(diagnosticSelected === 11 ? (desktopWatch ? 13 : 14) : diagnosticSelected - 1);
        else if (provider === providers.VIDBOLT && key === "ArrowDown" && diagnosticSelected === 0)
          focusDiagnostic(11);
        return;
      }
      resetIdle();
      if (key === "Back") { if (!event.repeat) {
        if (activeBatch) cancelActiveBatch();
        else if (desktopWatch) exitPlayer();
        else hideControls(true);
      } }
      else if (key === "OK") { if (!event.repeat) activateControl(); }
      else if ((selected === 0 || selected === 2)
          && (key === "ArrowLeft" || key === "ArrowRight")) {
        if (!adjustSeek(CONTROL_IDS[selected], key)) navigate(key);
      } else navigate(key);
    }
    function dispose() {
      if (disposed) return;
      checkpointCurrent();
      if (checkpointSync) checkpointSync.stop();
      disposed = true;
      phoneEvent("pagehide");
      setAudioType("auto");
      clearLabPending(); clearVidzenPending();
      playerShell.classList.remove("subtitle-settings-open");
      if (nativeFocusTimer !== null) { clock.clearTimeout(nativeFocusTimer); nativeFocusTimer = null; }
      get("player-shell").classList.remove("native-focus-trial");
      frame.tabIndex = -1;
      if (provider !== providers.PRIMARY) unloadFrame();
      if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
      if (diagnosticsTimer !== null) { clock.clearTimeout(diagnosticsTimer); diagnosticsTimer = null; }
      clearBoltWatchdog();
      clearBoltControlTimer();
      setOverlayVisible(false);
      overlay.classList.remove("is-quick-pause");
      playerShell.classList.remove("is-quick-pause");
      episodeLookup += 1;
      clearIdle();
      clearConnectionTimer();
      clearUpNext();
      if (batchPollTimer !== null) { clock.clearTimeout(batchPollTimer); batchPollTimer = null; }
      if (batchStopTimer !== null) { clock.clearTimeout(batchStopTimer); batchStopTimer = null; }
      if (dispatchTimer !== null) { clock.clearTimeout(dispatchTimer); dispatchTimer = null; }
      if (dispatchFrame !== null && typeof clock.cancelAnimationFrame === "function") {
        clock.cancelAnimationFrame(dispatchFrame);
        dispatchFrame = null;
      }
      commandNumber += 1;
      resetSeekSelection();
      lease.dispose();
      if (adapter && typeof adapter.dispose === "function") adapter.dispose();
      globalListeners.splice(0).forEach(function (entry) {
        if (typeof entry[0].removeEventListener === "function") entry[0].removeEventListener(entry[1], entry[2]);
      });
      if (animeNoticeTimer !== null) { clock.clearTimeout(animeNoticeTimer); animeNoticeTimer = null; }
      if (returnCheck !== null) { clock.clearTimeout(returnCheck); returnCheck = null; }
    }

    function loading(message) {
      var display = get("player-loading");
      display.hidden = false;
      display.textContent = message;
    }
    // Only fixed labels and bounded playback state. Never copy the full diagnostics panel.
    function renderPhoneDiagnostics() {
      var line = get("diag-phone");
      if (!line || !touchWatch) return;
      var s = boltSession, t = now();
      function age(at) { return at === null || at === undefined ? "no" : "yes (" + Math.round((t - at) / 1000) + "s ago)"; }
      var standalone = !!(clock.matchMedia && clock.matchMedia("(display-mode: standalone)").matches)
        || root.navigator.standalone === true;
      var status = !s ? "No VidBolt clock" : s.endedAt !== null ? "Ended" : s.paused === true ? "Paused"
        : s.seekTarget !== null ? "Seeking" : s.advancedAt !== null
        ? t - s.advancedAt < RETURN_STALL_MS ? "Clock advanced recently" : "Clock stopped reporting progress"
        : s.playAt !== null ? "Play without confirmed progress" : "Waiting for play";
      line.hidden = false;
      line.textContent = "Horizon mobile 25 · " + providerLabel() + " · " + (standalone ? "installed" : "browser")
        + (root.navigator.onLine === false ? " · offline" : "") + "\n"
        + get("phone-symptom").value + " · " + status + ". Picture unverified."
        + (s ? "\nFrame " + s.generation + " · loads " + s.loadCount + " · error " + age(s.frameErrorAt)
          + " · ready " + age(s.readyAt) + " · play " + age(s.playAt)
          + "\nFirst update " + age(s.firstTimeupdateAt) + " · latest " + age(s.positionAt)
          + " · last advance " + age(s.advancedAt)
          + " · position " + (s.position === null ? "unknown" : s.position < 5 ? "under 5s" : "5s or more")
          + " · paused " + (s.paused === null ? "unknown" : s.paused)
          + " · restore " + s.restoreResult + " · reloads " + boltRecoveryAttempts : "")
        + "\nTouch " + (playerShell.classList.contains("tap-to-start") ? "video" : "Horizon")
        + " · " + (doc.hidden ? "background" : "foreground") + " · audio " + (audioSession ? audioSession.type + "/" + (audioSession.state || "unknown") : "n/a")
        + "\n" + phoneEvents.join(", ");
    }
    if (touchWatch) {
      get("episode-close").hidden = false;
      get("episode-close").addEventListener("click", closeEpisodeMenu);
      get("phone-actions").hidden = false;
      get("vidbolt-autoplay-toggle").hidden = true;
      get("diagnostics-close").textContent = "Close";
      get("phone-symptom").addEventListener("change", renderPhoneDiagnostics);
      get("copy-phone").addEventListener("click", function () {
        renderPhoneDiagnostics();
        var result = get("copy-status");
        result.textContent = "If copying is unavailable, send a screenshot of the report below.";
        if (root.navigator.clipboard && root.navigator.clipboard.writeText) root.navigator.clipboard.writeText(get("diag-phone").textContent)
          .then(function () { result.textContent = "Copied. Paste the report into a message."; }, function () {});
      });
      get("switch-phone").addEventListener("click", function (event) {
        event.stopPropagation();
        closeDiagnostics();
        openProviderMenu();
      });
      get("retry-phone").addEventListener("click", function () {
        closeDiagnostics();
        get("recover-provider").click();
      });
      ["online", "offline"].forEach(function (name) {
        listen(clock, name, function () { phoneEvent(name); });
      });
    }
    function renderDiagnostics() {
      renderPhoneDiagnostics();
      var data = diagnostics.snapshot();
      var labLine = get("diag-experimental");
      labLine.hidden = !playbackOnly();
      if (playbackOnly()) labLine.textContent = providerLabel() + " · TMDB "
        + (isMovie ? currentEpisode.movieId : currentEpisode.showId + " S" + currentEpisode.season
          + " E" + currentEpisode.episode) + ": " + labStatus
        + " First provider event: " + (labFirstEvent || "none")
        + ". Host play, pause, and seek are undocumented and disabled. Initial click and popup behavior require direct observation.";
      get("diag-user-agent").textContent = data.userAgent;
      get("diag-media-source").textContent = data.mediaSource;
      get("diag-native-hls").textContent = data.nativeHls;
      get("diag-html5").textContent = data.html5;
      get("diag-permissions").textContent = data.permissions;
      get("diag-frame-events").textContent = data.frameEvents;
      get("diag-events").textContent = data.events;
      get("diag-message-checks").textContent = data.messageChecks;
      get("diag-sources").textContent = data.sources;
      get("diag-elapsed").textContent = data.elapsed;
      get("diag-assessment").textContent = data.assessment;
      get("diag-vidbolt-session").textContent = boltDiagnostic();
      get("diag-variant").textContent = "CineSrc test: " + (compatibilityMode === "quality480"
        ? "Quality 480 only" : compatibilityMode === "autoplayOff"
          ? "Autoplay off only" : "Baseline (documented defaults)");
      get("diag-vidfast-mode").textContent = "VidFast test: "
        + (vidFastMode === "autoPlayTrue" ? "Explicit autoPlay=true" : "Baseline (no optional parameters)");
      get("diag-vidlink-mode").textContent = "VidLink test: " + (vidLinkMode === "jwOn"
        ? "JWPlayer · autoplay=true" : "Default · autoplay=" + (vidLinkMode === "defaultOn" ? "true" : "false"));
      get("diag-vidbolt-mode").textContent = touchWatch ? "VidBolt · tap to start" : "VidBolt test: "
        + (vidBoltAutoplay ? "autoPlay=true (default)" : "autoplay off diagnostic");
      get("vidbolt-autoplay-toggle").textContent = vidBoltAutoplay
        ? "Test autoplay off" : "Restore autoPlay=true";
      get("vidbolt-auto-recover").textContent = "Auto Recover: " + (boltAutoRecover ? "ON" : "OFF");
      get("vidlink-focus-default").hidden = provider !== providers.VIDLINK || vidLinkMode === "jwOn";
      get("vidlink-focus-default").tabIndex = get("vidlink-focus-default").hidden ? -1
        : state === STATES.DIAGNOSTICS_OPEN ? 0 : -1;
      get("vidlink-focus-status").textContent = "Input trial: attempts " + focusAttempts + "; "
        + lastFocusResult + ". Iframe focus does not prove the player received a key.";
    }
    function focusDiagnostic(index) {
      diagnosticSelected = index;
      focus(diagnosticButtons[index]);
    }
    function changeCompatibilityMode(nextMode) {
      if (provider !== providers.CINESRC || state !== STATES.DIAGNOSTICS_OPEN
          || activeBatch || route.invalid) return;
      compatibilityMode = providers.compatibilityMode(nextMode);
      get("compat-status").textContent = "Reloading CineSrc with "
        + (compatibilityMode === providers.BASELINE ? "baseline settings" : compatibilityMode === "quality480"
          ? "quality=480 only" : "autoplay=false only")
        + ". Playback position may be lost; video is unverified.";
      loadProviderFrame();
      renderDiagnostics();
    }
    function activateDiagnostic() {
      if (diagnosticSelected === 0) { closeDiagnostics(); return; }
      if (provider === providers.VIDBOLT && diagnosticSelected === 14 && !desktopWatch) {
        startNativeFocus();
        return;
      }
      if (provider === providers.VIDBOLT && diagnosticSelected === 13) {
        closeDiagnostics();
        stopAndUnloadProvider();
        return;
      }
      if (provider === providers.VIDBOLT && diagnosticSelected === 12) {
        boltAutoRecover = !boltAutoRecover;
        get("vidbolt-compat-status").textContent = "Auto Recover " + (boltAutoRecover ? "ON" : "OFF")
          + ". Only an active iframe error can trigger one automatic reload. Playback stalls stay diagnostic.";
        renderDiagnostics();
        return;
      }
      if (provider === providers.VIDBOLT && diagnosticSelected === 11) {
        vidBoltAutoplay = !vidBoltAutoplay;
        unloadFrame();
        get("vidbolt-compat-status").textContent = "Previous iframe unloaded. Loading "
          + (vidBoltAutoplay ? "autoPlay=true" : "autoplay off diagnostic") + ". Playback remains unverified.";
        loadProviderFrame();
        renderDiagnostics();
        return;
      }
      if (provider === providers.VIDLINK && diagnosticSelected === 10) { startNativeFocus(); return; }
      if (provider === providers.VIDFAST && (diagnosticSelected === 5 || diagnosticSelected === 6)) {
        vidFastMode = diagnosticSelected === 5 ? "autoPlayTrue" : providers.BASELINE;
        get("vidfast-compat-status").textContent = "Reloading VidFast with "
          + (vidFastMode === "autoPlayTrue" ? "autoPlay=true" : "baseline settings")
          + ". Iframe load and command delivery do not confirm playback; stream status remains independent.";
        loadProviderFrame();
        renderDiagnostics();
        return;
      }
      if (provider === providers.VIDLINK && diagnosticSelected >= 7 && diagnosticSelected <= 9) {
        vidLinkMode = ["defaultOff", "defaultOn", "jwOn"][diagnosticSelected - 7];
        unloadFrame();
        get("vidlink-compat-status").textContent = "Previous iframe unloaded. Loading "
          + (vidLinkMode === "jwOn" ? "JWPlayer · autoplay=true" : "default · autoplay="
            + (vidLinkMode === "defaultOn" ? "true" : "false"))
          + ". Check actual video and audio on the TV.";
        loadProviderFrame();
        renderDiagnostics();
        return;
      }
      if (provider !== providers.CINESRC) return;
      if (diagnosticSelected === 1) changeCompatibilityMode("quality480");
      else if (diagnosticSelected === 2) changeCompatibilityMode("autoplayOff");
      else if (diagnosticSelected === 4) changeCompatibilityMode(providers.BASELINE);
      else if (diagnosticSelected === 3) {
        get("compat-status").textContent = compatibilityMode === "quality480"
          ? "Keep the quality test isolated. Reset default or choose Autoplay off before manual play; no command was sent."
          : !frameLoaded
          ? "Wait for the CineSrc iframe load event; no play command was sent."
          : providers.sendCommand(frame, "play", [])
            ? "One CineSrc play command sent; outcome is unverified. No command will be replayed."
            : "CineSrc play command could not be sent; playback is unverified.";
      }
    }
    function tickDiagnostics() {
      diagnosticsTimer = null;
      if (disposed || state !== STATES.DIAGNOSTICS_OPEN) return;
      renderDiagnostics();
      diagnosticsTimer = clock.setTimeout(tickDiagnostics, 1000);
    }
    function openDiagnostics() {
      if (disposed || state !== STATES.CONTROLS_VISIBLE || activeBatch) return;
      clearIdle();
      state = STATES.DIAGNOSTICS_OPEN;
      get("diagnostics-panel").hidden = false;
      if (touchWatch) {
        get("diagnostics-panel").scrollTop = 0;
        get("copy-status").textContent = "Only the report below is copied. Nothing is sent automatically.";
      }
      get("compat-controls").hidden = provider !== providers.CINESRC;
      get("vidfast-compat-controls").hidden = provider !== providers.VIDFAST;
      get("vidlink-compat-controls").hidden = provider !== providers.VIDLINK;
      get("vidbolt-compat-controls").hidden = provider !== providers.VIDBOLT;
      get("vidbolt-native-focus").hidden = desktopWatch || provider !== providers.VIDBOLT;
      get("vidlink-focus-default").hidden = provider !== providers.VIDLINK || vidLinkMode === "jwOn";
      overlay.classList.add("is-diagnostics");
      controls.forEach(function (button) { if (button) button.tabIndex = -1; });
      diagnosticButtons.forEach(function (button, index) {
        button.tabIndex = index === 0 || (provider === providers.CINESRC && index < 5)
          || (provider === providers.VIDFAST && index >= 5 && index <= 6)
          || (provider === providers.VIDLINK && index >= 7
            && index <= 10 && (index < 10 || vidLinkMode !== "jwOn"))
          || (provider === providers.VIDBOLT && index >= 11 && index <= (desktopWatch ? 13 : 14)) ? 0 : -1;
      });
      focusDiagnostic(0);
      tickDiagnostics();
    }
    function closeDiagnostics() {
      if (state !== STATES.DIAGNOSTICS_OPEN) return;
      if (diagnosticsTimer !== null) { clock.clearTimeout(diagnosticsTimer); diagnosticsTimer = null; }
      get("diagnostics-panel").hidden = true;
      diagnosticButtons.forEach(function (button) { button.tabIndex = -1; });
      overlay.classList.remove("is-diagnostics");
      state = STATES.CONTROLS_VISIBLE;
      setOverlayVisible(true);
      focusControl(10);
      resetIdle();
    }
    function unloadFrame() {
      clearConnectionTimer();
      clearLabPending();
      clearVidzenPending();
      independentSubtitles.clear();
      checkpointCurrent();
      if (anime) { anime.destroy(); anime = null; }
      activitySample = null;
      resetContextSkip();
      labPosition = null;
      labDuration = null;
      labPositionAt = 0;
      labPaused = false;
      clearBoltControlTimer();
      clearBoltWatchdog();
      boltSession = null;
      if (nativeFocusTimer !== null) { clock.clearTimeout(nativeFocusTimer); nativeFocusTimer = null; }
      get("player-shell").classList.remove("native-focus-trial");
      frame.tabIndex = -1;
      if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
      frameLoaded = false;
      providerReady = false;
      providerPlaying = false;
      providerFailed = false;
      labStatus = "Iframe unloaded; playback unverified.";
      labFirstEvent = null;
      boltPosition = null;
      boltDuration = null;
      get("playback-timeline").hidden = true;
      renderTimeline();
      boltSeekPending = false;
      riftState = null;
      riftPosition = null;
      riftDuration = null;
      riftSeekTarget = null;
      riftStateRequestedAt = null;
      riftPaused = null;
      try { if (frame.src !== "about:blank") frame.src = "about:blank"; } catch (_e) {}
    }
    function stopAndUnloadProvider() {
      if (disposed || activeBatch) return;
      if (touchWatch) setTapToStart(false);
      unloadFrame();
      get("player-loading").classList.remove("is-warning");
      loading(providerLabel() + " player unloaded. Use Provider to return to YapGrid.");
      get("command-status").textContent = providerLabel() + " player unloaded.";
      get("provider-telemetry").classList.remove("is-visible");
      focusControl(8);
    }
    function reloadYapGrid() {
      if (disposed || provider !== providers.YAPGRID || route.invalid || activeBatch) return;
      unloadFrame();
      loadProviderFrame();
      focusControl(11);
      get("command-status").textContent = "";
    }
    function reloadProvider() {
      if (disposed || route.invalid || activeBatch) return;
      clearLabPending(); clearVidzenPending();
      if (virtualPaused && (provider === "vidy" || provider === "stellar")) {
        focusControl(11);
        get("command-status").textContent = "";
        return;
      }
      var checkpoint = labPosition !== null && labDuration !== null ? labPosition
        : readPlayerProgress(boltIdentity()) && readPlayerProgress(boltIdentity()).position;
      unloadFrame();
      loadProviderFrame(checkpoint, true);
      if (state === STATES.PLAYBACK_HIDDEN) showControls();
      focusControl(11);
      get("command-status").textContent = "";
    }
    function loadProviderFrame(resumeAt, recovering) {
      resetContextSkip();
      labGeneration += 1;
      vidzenStatusAt = null;
      independentSubtitles.clear();
      independentTimelineEnded = false;
      if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
      clearBoltWatchdog();
      if (isAnimeProvider()) { loadAnime(resumeAt); return; }
      showAnimeSurface(false);
      if (frame.src === "about:blank" && frame.parentNode && typeof frame.cloneNode === "function") {
        var nextFrame = frame.cloneNode(false);
        if (typeof nextFrame.removeAttribute === "function") nextFrame.removeAttribute("src");
        frame.parentNode.replaceChild(nextFrame, frame);
        frame = nextFrame;
        bindFrameEvents(frame);
        diagnostics = root.HorizonPlayerDiagnostics.create(root, doc, frame, clock);
        frame.hidden = false;
      }
      diagnostics.reset(provider);
      boltPosition = null;
      boltDuration = null;
      boltPositionAt = 0;
      boltSeekPending = false;
      riftState = null;
      riftPosition = null;
      riftDuration = null;
      riftSeekTarget = null;
      riftStateRequestedAt = null;
      riftPaused = null;
      focusAttempts = 0;
      parentKeysDuringFocus = 0;
      lastFocusResult = "none";
      frameLoaded = false;
      providerReady = false;
      providerPlaying = false;
      providerFailed = false;
      var savedLabProgress = readPlayerProgress(boltIdentity()) || selectedProgress;
      var labStart = resumeAt !== undefined && resumeAt !== null ? resumeAt
        : playbackOnly() && !route.startOver && savedLabProgress && !savedLabProgress.completed
          ? savedLabProgress.position : null;
      labFirstClock = null;
      var url = route.invalid ? null : providers.embedUrl(currentEpisode, provider, subtitleMode,
        nav.origin, catalog, provider === providers.VIDFAST ? vidFastMode
          : provider === providers.VIDLINK ? vidLinkMode
          : provider === providers.VIDBOLT ? (vidBoltAutoplay && !touchWatch ? "autoPlayTrue" : "autoPlayOff")
          : compatibilityMode, labStart, currentAudioLanguage, currentVidzenServer);
      labRestoreTarget = playbackOnly() && (provider === "vidy" || provider === "stellar" || provider === "vidzen")
        ? labStart : null;
      if (!url) {
        loading(playbackOnly() ? providerLabel() + " does not document a safe exact-episode embed for this selection. Choose another provider."
          : isMovie ? "Invalid movie ID. Press Back to return to Horizon Watch."
          : "Invalid episode ID. Press Back to return to Horizon Watch.");
        return;
      }
      frame.title = providerLabel() + " video player";
      frame.setAttribute("referrerpolicy", provider === "stellar" || provider === providers.VIDRIFT
        ? "strict-origin-when-cross-origin" : "no-referrer");
      frame.setAttribute("allow", provider === "vidy" ? "autoplay *; encrypted-media; fullscreen *"
        : provider === providers.VIDBOLT || playbackOnly()
        ? "autoplay; encrypted-media; picture-in-picture; fullscreen"
        : "autoplay; fullscreen; picture-in-picture");
      if (playbackOnly()) labStatus = "Iframe requested; initialization and playback unknown.";
      if (isMovie || provider !== providers.PRIMARY) {
        get("player-loading").classList.remove("is-warning");
        loading(provider === providers.YAPGRID ? "Opening movie…" : "Opening " + providerLabel() + "…");
      } else {
        get("player-loading").classList.remove("is-warning");
        hideLoadingText();
      }
      frame.src = url;
      setTapToStart(touchWatch && (provider === providers.VIDBOLT || playbackOnly()));
      phoneEvent(providerLabel() + " frame requested");
      if (provider === providers.VIDBOLT) {
        var restoreForSession = null;
        if (boltRestoreRequest && boltRestoreRequest.identity === boltIdentity()) {
          restoreForSession = boltRestoreRequest;
          boltRestoreRequest = null;
        } else if (!recovering && !initialRestoreConsumed && initialRestoreTarget !== null) {
          restoreForSession = { identity: boltIdentity(), target: initialRestoreTarget, kind: "resume" };
          initialRestoreConsumed = true;
          initialRestoreTarget = null;
        }
        boltSession = { generation: ++boltGeneration, identity: boltIdentity(), createdAt: now(),
          loadedAt: null, latestLoadAt: null, loadCount: 0, parentUrlAssignments: 1,
          frameErrorAt: null, readyAt: null, playAt: null, pauseAt: null,
          mobilePanelCount: 0, mobilePanelAt: null, subtitleOptionCount: 0,
          englishOptionCount: 0, offOptionCount: 0,
          firstTimeupdateAt: null,
          position: null, positionAt: null, progressReference: null, advancedAt: null,
          duration: null, endedAt: null,
          paused: null, pauseIntent: false, controlPending: null, controlLastSentAt: null,
          healthy: false, suspected: null, suspectedDetail: null, watchdogCheckedAt: null,
          suspectedAt: null, seekUntil: 0, seekOrigin: null, seekTarget: null,
          seekUnconfirmed: false,
          monitorSince: now(),
          autoplayRequested: vidBoltAutoplay && !touchWatch, volumeSentAt: null, volumeAttempts: 0,
          restoreTarget: restoreForSession ? restoreForSession.target : null,
          restoreKind: restoreForSession ? restoreForSession.kind : null,
          restoreBaseline: restoreForSession && restoreForSession.kind === "resume" ? selectedProgress : null,
          restoreAttempted: false, restoreSent: false, restoreSentAt: null,
          restoreResult: restoreForSession ? "waiting for ready" : "none" };
        renderBoltPlayPause();
        scheduleBoltWatchdog();
      } else boltSession = null;
      if (provider === providers.VIDBOLT) {
        // Retire the neutral opening indicator without treating its disappearance
        // as evidence that video or audio started.
        movieLoadTimer = clock.setTimeout(function () {
          movieLoadTimer = null;
          if (!disposed && provider === providers.VIDBOLT) hideLoadingText();
        }, 12000);
      } else if (isMovie || provider !== providers.PRIMARY) {
        movieLoadTimer = clock.setTimeout(function () {
          movieLoadTimer = null;
          if (!disposed) {
            get("player-loading").classList.add("is-warning");
            loading("Horizon warning: " + providerLabel() + " is taking longer than expected. Playback is unverified; press Back or choose another provider.");
          }
        }, 12000);
      }
    }
    function showAnimeSurface(visible) {
      var surface = get("anime-surface");
      if (surface) surface.hidden = !visible;
      if (visible || frame.hidden) frame.hidden = visible;
      if (!visible && subtitleVariant) retargetSubtitles(null, "");
    }
    function animeNotice(text) {
      if (animeNoticeTimer !== null) clock.clearTimeout(animeNoticeTimer);
      get("player-loading").classList.remove("is-warning");
      loading(text);
      animeNoticeTimer = clock.setTimeout(function () {
        animeNoticeTimer = null;
        var a = animeState();
        if (a && a.started) hideLoadingText();
      }, ANIME_NOTICE_MS);
    }
    function animeStartPosition() {
      if (!initialRestoreConsumed && initialRestoreTarget !== null) return initialRestoreTarget;
      var saved = !route.startOver && readPlayerProgress(boltIdentity());
      return saved && !saved.completed ? saved.position : 0;
    }
    function loadAnime(resumeAt) {
      setTapToStart(false);
      var startAt = resumeAt !== undefined && resumeAt !== null ? resumeAt : animeStartPosition();
      initialRestoreConsumed = true;
      if (anime) anime.destroy();
      frameLoaded = false;
      providerReady = false;
      providerPlaying = false;
      providerFailed = false;
      boltSession = null;
      try { if (frame.src !== "about:blank") frame.src = "about:blank"; } catch (_error) {}
      showAnimeSurface(true);
      get("player-loading").classList.remove("is-warning");
      loading("Opening " + providerLabel() + "…");
      var target = isMovie ? { type: "movie", tmdbId: currentEpisode.movieId }
        : { type: "tv", tmdbId: currentEpisode.showId, season: currentEpisode.season, episode: currentEpisode.episode };
      var session = anime = animeKit.create({ clock: clock, doc: doc, surface: get("anime-surface"), target: target,
        title: route.showTitle,
        update: function (kind) { if (anime === session && !disposed) animeUpdate(kind); },
        subtitles: function (url, variant, track) { if (anime === session) retargetSubtitles(url, variant, track); },
        notice: function (text) { if (anime === session) animeNotice(text); },
        provider: function (next, notice) {
          if (anime !== session) return;
          checkpointCurrent();
          provider = next;
          renderProviderChoice();
          animeNotice(notice);
        },
        unmapped: function (position) {
          if (anime !== session) return;
          // No anime source can address this episode, so say so and use the usual general player.
          animeTitle = false;
          unloadFrame();
          provider = providers.VIDBOLT;
          if (position > 0) boltRestoreRequest = { identity: boltIdentity(), target: position, kind: "resume" };
          renderProviderChoice();
          loadProviderFrame(position || null);
          animeNotice("No anime source covers this episode yet. Playing with VidBolt.");
        },
        fail: function () {
          if (anime !== session) return;
          setTapToStart(false);
          get("player-loading").classList.add("is-warning");
          loading("No anime provider could play this. Use Reload to retry, or Provider to choose another source.");
          renderBoltPlayPause();
          renderTimeline();
          if (state === STATES.PLAYBACK_HIDDEN) showControls();
          if (state === STATES.CONTROLS_VISIBLE) focusControl(8);
          clearIdle();
        } });
      renderProviderChoice();
      session.open(provider, readAnimeAudio() === "en" ? "dub" : "sub", startAt);
    }
    function animeUpdate(kind) {
      var a = animeState();
      if (!a) return;
      providerPlaying = a.started && !a.paused;
      animePositionAt = now();
      // strm.cx is sandboxed (no popups or navigation), so a phone may tap it to start. MegaPlay is not.
      setTapToStart(touchWatch && provider === "strm" && !a.started);
      if (kind === "loading") {
        independentTimelineEnded = false;
        independentSubtitles.clear();
        updateAudioLanguageUI();
      }
      if (kind === "started") {
        if (animeNoticeTimer === null) hideLoadingText();
        updateAudioLanguageUI();
        get("screen-reader-status").textContent = providerLabel() + " is playing.";
      }
      if (kind === "seek") independentSubtitles.clear();
      else if (a.started && a.seekTarget === null) independentSubtitles.update(a.position, !a.ended);
      var record = confirmedProgressRecord();
      if (record && kind !== "started") storePlayerProgress(record.position, record.duration, record.completed,
        kind !== "time", kind === "seeked");
      if (!isMovie && a.started && (kind === "ended" || a.duration > 0 && a.position / a.duration >= 0.95)) startUpNext();
      renderBoltPlayPause();
      renderTimeline();
      if (kind === "state" || kind === "started") resetIdle();
    }
    function onProviderMessage(event) {
      if (disposed || frame.src === "about:blank") return;
      var message = providers.acceptEvent(event, frame, provider, currentEpisode);
      if (!message) {
        var rejected = providers.diagnosticRejection(event, frame, provider, currentEpisode);
        if (rejected) {
          diagnostics.recordRejected(rejected, event);
          if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
        }
        return;
      }
      if (playbackOnly()) {
        diagnostics.record(message);
        if (!labFirstEvent) labFirstEvent = message.type.slice(4);
        if (message.type === "lab:ready" && provider === "stellar") {
          providers.initializeLabFrame(frame, provider);
          labStatus = "Ready signal received; player initialized only when playback events confirm it.";
        } else {
          labStatus = "Provider reported " + message.type.slice(4)
            + (message.currentTime !== null ? " at " + Math.floor(message.currentTime) + "s" : "")
            + (message.duration !== null ? " / " + Math.floor(message.duration) + "s" : "")
            + "; visible frames and sound unverified.";
        }
        var credible = message.identityVerified && message.currentTime !== null && message.duration !== null
          && message.duration >= (isMovie ? 1200 : 600)
          && message.currentTime <= message.duration + 2;
        if (labPending) {
          if (labPending.generation !== labGeneration || labPending.identity !== boltIdentity()) return;
          var confirmedType = message.type === "lab:play" || message.type === "lab:timeupdate"
            || (labPending.kind === "seek" && message.type === "lab:seeked")
            || (provider === "vidzen" && message.type === "lab:status" && message.paused === false);
          if (credible && confirmedType) {
            labPending.playable = true;
            hideLoadingText();
          }
          if (!credible || Math.abs(message.currentTime - labPending.target) > LAB_POSITION_TOLERANCE
              || !confirmedType) {
            labStatus += " Requested position not confirmed.";
            if (provider === "vidzen" && credible
                && (message.type === "lab:status" || message.type === "lab:timeupdate")) {
              labPosition = message.currentTime;
              labDuration = message.duration;
              labPositionAt = now();
              if (message.type === "lab:status") {
                providerPlaying = !message.paused;
                labPaused = message.paused;
                vidzenStatusAt = now();
              } else {
                providerPlaying = true;
                labPaused = false;
              }
              renderTimeline();
              renderBoltPlayPause();
              if (labPending.kind === "server" && labRestoreTarget !== null
                  && labRestoreTarget > 0 && !vidzenPending) {
                var serverRestoreAt = labRestoreTarget;
                labRestoreTarget = null;
                sendVidzenControl("seek", serverRestoreAt - message.currentTime);
              }
            }
            if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
            return;
          }
          var confirmedSeek = labPending.kind === "seek";
          clearLabPending();
          virtualPaused = null;
          get("command-status").textContent = "";
          hideLoadingText();
          if (confirmedSeek) storePlayerProgress(message.currentTime, message.duration, false, true, true);
          if (state === STATES.CONTROLS_VISIBLE) resetIdle();
        }
        if (provider === "vidzen" && vidzenPending && vidzenPending.command === "seek"
            && (!credible || Math.abs(message.currentTime - vidzenPending.target) > LAB_POSITION_TOLERANCE)) {
          labStatus += " Seek position not confirmed.";
          return;
        }
        var prevLabPaused = labPaused;
        var prevLabPlaying = providerPlaying;
        if (message.type === "lab:play") { providerPlaying = true; labPaused = false; }
        if (message.type === "lab:timeupdate" && credible) { providerPlaying = true; labPaused = false; }
        // "play" also precedes a blocked autoplay, so only a moving clock takes the tap away from the frame.
        if ((message.type === "lab:timeupdate" || message.type === "lab:status" && !message.paused)
            && message.currentTime !== null) {
          if (labFirstClock === null) labFirstClock = message.currentTime;
          else if (message.currentTime > labFirstClock && playerShell.classList.contains("tap-to-start")) {
            setTapToStart(false);
            phoneEvent(providerLabel() + " playing");
          }
        }
        if (message.type === "lab:pause") { providerPlaying = false; labPaused = true; }
        if (message.type === "lab:ended") { providerPlaying = false; labPaused = true; }
        if (message.type === "lab:status") { providerPlaying = !message.paused; labPaused = message.paused; vidzenStatusAt = now(); }
        if (provider === "vidzen" && labPaused && state === STATES.PLAYBACK_HIDDEN) showControls();
        var vidzenConfirmedCmd = false;
        if (provider === "vidzen" && vidzenPending && vidzenPending.generation === labGeneration && credible) {
          var vp = vidzenPending;
          var confirmed = vp.command === "seek" && (message.type === "lab:timeupdate"
              || message.type === "lab:status" || message.type === "lab:seeked")
              && Math.abs(message.currentTime - vp.target) <= LAB_POSITION_TOLERANCE
            || vp.command === "pause" && (message.type === "lab:pause"
              || message.type === "lab:status" && message.paused === true)
            || vp.command === "play" && (message.type === "lab:play"
              || message.type === "lab:status" && message.paused === false);
          if (confirmed) {
            clearVidzenPending();
            vidzenConfirmedCmd = true;
            get("command-status").textContent = "";
            if (vp.command === "seek") storePlayerProgress(message.currentTime, message.duration, false, true, true);
          }
        }
        if (message.type === "lab:ended") {
          independentTimelineEnded = true;
          independentSubtitles.clear();
          if (!isMovie && (credible || (message.identityVerified && labDuration >= 600
              && labPosition !== null && labPosition >= 60))) {
            var endDur = credible ? message.duration : labDuration;
            var endPos = credible ? message.currentTime : labPosition;
            if (endDur >= 600) storePlayerProgress(endPos, endDur, true, true, true);
            startUpNext();
          }
        } else if (labPending || (provider === "vidzen" && vidzenPending && vidzenPending.command === "seek")) {
          independentSubtitles.clear();
        } else if (credible && !independentTimelineEnded) {
          independentSubtitles.update(message.currentTime, true);
        } else if (message.identityVerified && !independentTimelineEnded
            && (message.type === "lab:play" || message.type === "lab:pause")
            && labDuration !== null && labDuration >= (isMovie ? 1200 : 600)) {
          if (message.currentTime !== null && message.currentTime <= labDuration + 2) {
            independentSubtitles.update(message.currentTime, true);
          }
        } else if (!message.identityVerified || message.currentTime !== null || message.duration !== null
            || (message.type !== "lab:play" && message.type !== "lab:pause")) {
          independentSubtitles.update(0, false);
        }
        if (credible) {
          observePlaybackActivity(message.currentTime, !labPaused && !labPending && !vidzenPending
            && !vidzenConfirmedCmd && !confirmedSeek
            && (message.type === "lab:timeupdate" || message.type === "lab:status"));
          labPosition = message.currentTime;
          labDuration = message.duration;
          labPositionAt = now();
          if (message.currentTime > 0) {
            var completed = (message.type === "lab:ended" || message.type === "lab:timeupdate")
              && message.currentTime / message.duration >= 0.95;
            if (!vidzenPending || vidzenPending.command !== "seek") storePlayerProgress(message.currentTime, message.duration, completed,
              completed || message.type === "lab:pause" || message.type === "lab:seeked", true);
          }
          if (!isMovie && !independentTimelineEnded && !(labPending || (provider === "vidzen" && vidzenPending && vidzenPending.command === "seek"))
              && message.currentTime / message.duration >= 0.95) {
            startUpNext();
          }
          if (labRestoreTarget !== null) {
            labStatus += Math.abs(message.currentTime - labRestoreTarget) <= 12
              ? " Saved position confirmed." : " Saved position not yet confirmed.";
            if (Math.abs(message.currentTime - labRestoreTarget) <= 12) labRestoreTarget = null;
          }
          renderTimeline();
        }
        renderBoltPlayPause();
        if (state === STATES.CONTROLS_VISIBLE) {
          if (labPaused && !prevLabPaused) clearIdle();
          else if ((!labPaused && prevLabPaused) || (providerPlaying && !prevLabPlaying) || vidzenConfirmedCmd) resetIdle();
        }
        if (provider === "vidzen" && (message.type === "lab:status" || message.type === "lab:timeupdate") && credible
            && labRestoreTarget !== null && labRestoreTarget > 0 && !vidzenPending) {
          var restoreAt = labRestoreTarget;
          labRestoreTarget = null;
          sendVidzenControl("seek", restoreAt - message.currentTime);
        }
        if (message.type === "lab:play" || message.type === "lab:timeupdate") {
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          hideLoadingText();
        }
        if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
        return;
      }
      diagnostics.record(message);
      if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
      var telemetry = get("provider-telemetry");

      if (provider === providers.VIDRIFT || provider === providers.VIDBOLT) {
        if (provider === providers.VIDBOLT) {
          var wasPlaying = boltSession && boltSession.paused === false;
          var firstPlay = boltSession && boltSession.playAt === null;
          recordBoltEvent(message);
          if (message.type === "vidbolt:timeupdate") {
            // A short pre-roll is not an episode timeline. Longer ads cannot be
            // distinguished because VidBolt does not report content identity.
            var trustedTimeline = boltSession && (boltSession.healthy || boltSession.captionSeekConfirmed) && !boltSession.suspected
              && !independentTimelineEnded
              && boltSession.seekTarget === null && !boltSession.seekUnconfirmed
              && boltSession.duration >= (isMovie ? 1200 : 600)
              && message.currentTime <= boltSession.duration + 2;
            independentSubtitles.update(message.currentTime, !!trustedTimeline);
          } else if (message.type === "vidbolt:ended") {
            independentTimelineEnded = true;
            independentSubtitles.clear();
          }
          var reveal = message.type === "vidbolt:play" && (firstPlay || !wasPlaying)
            || message.type === "vidbolt:pause" || message.type === "vidbolt:ended";
          if (reveal && !(touchWatch && playerShell.classList.contains("tap-to-start"))) {
            if (state === STATES.PLAYBACK_HIDDEN) showControls();
            else if (state === STATES.CONTROLS_VISIBLE) resetIdle();
          }
          if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
        }
        if (provider === providers.VIDRIFT && typeof message.currentTime === "number"
            && isFinite(message.currentTime)) {
          riftPosition = message.currentTime;
          riftPositionAt = now();
          if (typeof message.duration === "number" && isFinite(message.duration) && message.duration > 0)
            riftDuration = message.duration;
          if (riftSeekTarget !== null && riftPositionAt >= riftSeekSentAt
              && (Math.abs(riftPosition - riftSeekTarget) <= 2 || riftPositionAt - riftSeekSentAt > 15000))
            riftSeekTarget = null;
        }
        if (message.type === "vidrift:state") {
          riftStateRequestedAt = null;
          riftPaused = message.paused;
          riftState = message;
          providerReady = true;
          providerPlaying = !message.paused;
          telemetry.textContent = "VidRift state: " + (message.paused ? "paused" : "playing")
            + "; time " + Math.floor(message.currentTime) + "s"
            + "; volume " + Math.round(message.volume * 100) + "%" + (message.muted ? " muted" : " unmuted")
            + "; server " + (message.server || "unknown") + ", source " + (message.source || "unknown")
            + "; audio " + message.audioCount + ", subtitles " + message.subtitleCount
            + ", qualities " + message.qualityCount + ", servers " + message.serverCount + ".";
          telemetry.classList.add("is-visible");
        } else if (message.type === "vidrift:progress" || message.type === "vidbolt:timeupdate") {
          if (provider === providers.VIDRIFT && riftState) riftState.currentTime = message.currentTime;
          if (provider === providers.VIDBOLT) {
            boltPosition = message.currentTime;
            boltPositionAt = now();
            if (message.duration !== null && message.duration !== undefined
                && isFinite(message.duration) && message.duration > 0) {
              boltDuration = message.duration;
            }
            if (boltSeekPending && boltSession && boltSession.seekTarget === null) {
              boltSeekPending = false;
            }
            renderTimeline();
          }
          if (provider === providers.VIDBOLT) {
            // Never shown for VidBolt, so there is nothing to keep current.
            if (telemetry.classList.contains("is-visible")) telemetry.classList.remove("is-visible");
          } else {
            telemetry.textContent = providerLabel() + " reports " + Math.floor(message.currentTime)
              + "s" + (message.duration !== null && message.duration !== undefined
                ? " / " + Math.floor(message.duration) + "s" : "") + "; check picture and sound on TV.";
            telemetry.classList.add("is-visible");
          }
        } else if (message.type === "vidrift:command-error") {
          get("command-status").textContent = "VidRift refused " + message.command
            + (message.field ? " (" + message.field + ")" : "") + ": " + message.reason + "."
            + (message.reason === "click-required"
              ? " Try Focus player and press OK inside VidRift, then retry; TV input support is unverified."
              : message.reason === "not-ready" ? " Wait for the stream before retrying." : "");
          if (message.reason === "click-required" || message.reason === "not-ready")
            get("screen-reader-status").textContent = get("command-status").textContent;
        } else if (message.type === "vidbolt:durationchange") {
          boltDuration = message.duration;
          renderTimeline();
        } else if (message.type === "vidbolt:ready") {
          providerReady = true;
        } else if (message.type === "vidrift:unpaused" || message.type === "vidbolt:play") {
          if (provider === providers.VIDRIFT) riftPaused = false;
          providerPlaying = true;
        } else if (message.type === "vidrift:paused" || message.type === "vidbolt:pause"
            || message.type === "vidrift:ended" || message.type === "vidbolt:ended") {
          if (provider === providers.VIDRIFT) riftPaused = true;
          providerPlaying = false;
        }
        if ((providerReady || providerPlaying) && !(touchWatch && boltSession && boltSession.stallOffered)) {
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          if (!providerFailed) hideLoadingText();
        }
        return;
      }

      if (provider === providers.VIDLINK) {
        if (message.type === "vidlink:play") {
          providerPlaying = true;
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          if (!providerFailed) hideLoadingText();
          get("screen-reader-status").textContent = providerFailed
            ? "VidLink reports play after an error; picture and audio remain unverified."
            : "VidLink reports play; confirm picture and audio on the TV.";
        } else if (message.type === "vidlink:pause" || message.type === "vidlink:seeked"
            || message.type === "vidlink:ended") {
          if (message.type !== "vidlink:seeked") providerPlaying = false;
          get("command-status").textContent = "VidLink reports " + message.event + "; verify on the TV.";
        } else if (message.type === "vidlink:timeupdate") {
          if (message.currentTime !== null && message.duration !== null) {
            telemetry.textContent = "VidLink reports " + Math.floor(message.currentTime)
              + "s / " + Math.floor(message.duration) + "s; verify against the picture.";
            telemetry.classList.add("is-visible");
          }
        } else if (message.type === "vidlink:media_data") {
          get("command-status").textContent = "VidLink progress data received; video and audio remain unverified.";
        } else if (message.type === "vidlink:error") {
          providerFailed = true;
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          get("player-loading").classList.add("is-warning");
          loading("VidLink reports an error. Playback is unverified; use Provider to return to YapGrid.");
          get("command-status").textContent = "VidLink error: " + message.error;
        }
        return;
      }

      if (message.type === "vidfast:play" || message.event === "play") {
        providerPlaying = true;
        if (!providerFailed) {
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          get("player-loading").classList.remove("is-warning");
          hideLoadingText();
        }
        get("screen-reader-status").textContent = providerFailed
          ? "VidFast reports play after a stream error; video and audio remain unverified."
          : "VidFast reports play. Verify visible video and audio on the TV.";
      } else if (message.type === "vidfast:pause" || message.event === "pause") {
        providerPlaying = false;
        get("command-status").textContent = "VidFast reported pause; verify on the TV.";
      } else if (message.type === "vidfast:timeupdate" || message.event === "timeupdate") {
        telemetry.textContent = "VidFast reports " + Math.floor(message.currentTime)
          + "s / " + Math.floor(message.duration) + "s; verify against the picture.";
        telemetry.classList.add("is-visible");
      } else if (message.type === "vidfast:playerstatus" || message.event === "playerstatus") {
        telemetry.textContent = "VidFast status: " + Math.floor(message.currentTime)
          + "s / " + Math.floor(message.duration) + "s; playback accuracy is unverified.";
        telemetry.classList.add("is-visible");
      } else if (message.type === "vidfast:ended" || message.event === "ended") {
        get("command-status").textContent = "VidFast reported ended; verify on the TV.";
      } else if (message.type === "vidfast:status" || message.event === "status") {
        if (typeof message.statusCode === "number" && message.statusCode >= 400) {
          providerFailed = true;
          if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
          get("player-loading").classList.add("is-warning");
          loading("Horizon warning: VidFast reported stream status " + message.statusCode + ". Playback is unverified; use Provider to return to YapGrid.");
        }
        get("command-status").textContent = "VidFast reported status " + message.statusCode + "; verify on the TV.";
      } else if (message.type === "vidfast:media_data" || message.event === "media_data") {
        get("command-status").textContent = "VidFast sync heartbeat received (" + message.itemCount + " items); video playback unverified.";
      } else if (message.type === "cinesrc:ready") {
        if (providerReady || providerFailed) return;
        providerReady = true;
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        if (!providerPlaying) loading("CineSrc reports player ready; video playback is unverified.");
        providers.sendCommand(frame, "getCurrentTime", [], provider);
        providers.sendCommand(frame, "getDuration", [], provider);
      } else if (message.type === "cinesrc:play") {
        providerPlaying = true;
        providerFailed = false;
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        hideLoadingText();
        get("screen-reader-status").textContent = "CineSrc reports play. Verify visible video and audio on the TV.";
      } else if (message.type === "cinesrc:error") {
        providerFailed = true;
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        loading("CineSrc reported an error. Playback is unverified; use Provider to return to YapGrid.");
        get("command-status").textContent = "CineSrc error reported: " + message.error;
      } else if (message.type === "cinesrc:timeupdate") {
        telemetry.textContent = "CineSrc reports " + Math.floor(message.currentTime)
          + "s / " + Math.floor(message.duration) + "s; verify against the picture.";
        telemetry.classList.add("is-visible");
      } else if (message.type === "cinesrc:response") {
        telemetry.textContent = "CineSrc " + message.command + " response: " + Math.floor(message.result)
          + "s; playback accuracy is unverified.";
        telemetry.classList.add("is-visible");
      } else if (message.type === "cinesrc:nextepisode") {
        get("command-status").textContent = "CineSrc reports internal S" + message.season + " E" + message.episode
          + "; Horizon's selected episode and History were not changed.";
      } else if (message.type === "cinesrc:sourceused") {
        get("command-status").textContent = "CineSrc reports source " + message.sourceId + "; playback is unverified.";
      } else if (message.type === "cinesrc:ended" || message.type === "cinesrc:pause"
          || message.type === "cinesrc:seeking" || message.type === "cinesrc:seeked"
          || message.type === "cinesrc:loadedmetadata") {
        get("command-status").textContent = "CineSrc reported " + message.type.slice(8) + "; verify on the TV.";
      } else if (message.type === "cinesrc:close") {
        exitPlayer();
      }
    }
    function switchProvider(chosen) {
      if (disposed || state !== STATES.CONTROLS_VISIBLE || activeBatch || route.invalid) return;
      if (availableProviders().indexOf(chosen) < 0 || chosen === provider) return;
      if (animeTitle) writeAnimeChoice(chosen);
      clearIdle();
      unloadFrame();
      clearLabPending(); clearVidzenPending();
      var saved = route.fromSearch && readPlayerProgress(boltIdentity());
      var resumeAt = saved && !saved.completed ? saved.position : null;
      virtualPaused = null;
      provider = chosen;
      labStatus = "Provider switched; player loading.";
      labFirstEvent = null;
      compatibilityMode = providers.BASELINE;
      vidFastMode = providers.BASELINE;
      vidLinkMode = "defaultOff";
      vidBoltAutoplay = true;
      boltAutoAttempts = 0;
      boltRecoveryAttempts = 0;
      boltLastRecoveryAt = null;
      boltLastRecoveryReason = "none";
      boltRecoveryStartedAt = null;
      boltRecoveryResult = "none";
      boltRecoveryResultAt = null;
      boltRecoveryGeneration = null;
      boltRecoveryFromGeneration = null;
      boltRecoveryFromLoads = null;
      boltRecoveryDecision = "no explicit failure signal";
      boltLastConfirmed = null;
      clearUpNext();
      get("compat-status").textContent = "Each choice reloads CineSrc with one changed setting. Play is a separate manual command.";
      get("vidfast-compat-status").textContent = "Iframe loading, provider status, and visible playback are separate results.";
      get("vidlink-compat-status").textContent = "Choose one setting, then check picture and audio on the TV. Each choice unloads the previous player.";
      get("vidbolt-compat-status").textContent = "Changing autoplay unloads and reloads the iframe.";
      renderProviderChoice();
      get("provider-telemetry").classList.remove("is-visible");
      get("provider-telemetry").textContent = "Playback position is unverified.";
      if (!isMovie && currentEpisode.showId === 2190) {
        get("metadata-provider-credit").textContent = providerLabel() + " playback availability is unverified";
      } else {
        get("metadata-credit").textContent = (isMovie ? "Movie selected by TMDB ID" : "Episode selected by TMDB ID")
          + " · " + providerLabel() + " playback availability is unverified";
      }
      get("screen-reader-status").textContent = "Switching to " + providerLabel()
        + (touchWatch ? ". Tap Play in the video to start." : ". Playback is unverified. Press an arrow to show Horizon controls.");
      if (chosen === providers.VIDBOLT && resumeAt !== null)
        boltRestoreRequest = { identity: boltIdentity(), target: resumeAt, kind: "recovery" };
      loadProviderFrame(resumeAt);
      setOverlayVisible(true);
      focusControl(8);
      resetIdle();
    }
    function bindFrameEvents(activeFrame) {
    activeFrame.addEventListener("load", function () {
      if (disposed || activeFrame !== frame || frame.src === "about:blank") return;
      frameLoaded = true;
      diagnostics.recordFrame("load");
      if (playbackOnly()) {
        labStatus = "Iframe loaded; player initialization and video unverified.";
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        if (provider === "stellar") {
          providers.initializeLabFrame(frame, provider);
        }
        if (provider === "vidzen") providers.sendCommand(frame, "getStatus", [], provider);
        hideLoadingText();
      }
      if (provider === providers.VIDBOLT && boltSession) {
        phoneEvent("frame load");
        boltSession.loadCount = Math.min(999, boltSession.loadCount + 1);
        boltSession.latestLoadAt = now();
        if (boltSession.loadedAt === null) boltSession.loadedAt = now();
      }
      if (provider === providers.VIDRIFT && providers.sendCommand(frame, "get-state", [], provider)) {
        diagnostics.recordCommand("get-state");
      }
      if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
      if (provider === providers.VIDRIFT || provider === providers.VIDBOLT) {
        if (provider === providers.VIDBOLT) hideLoadingText();
        if (provider !== providers.VIDBOLT && !providerReady && !providerPlaying && !providerFailed
            && !(provider === providers.VIDBOLT && boltSession && boltSession.healthy))
          loading(providerLabel() + " iframe loaded; awaiting player signal. Picture and sound unverified.");
      } else if (provider === providers.VIDFAST) {
        if (!providerReady && !providerPlaying && !providerFailed)
          loading("VidFast frame loaded; awaiting player signals. Video playback is unverified.");
      } else if (provider === providers.VIDLINK) {
        if (!providerPlaying && !providerFailed)
          loading("VidLink frame loaded; video and audio remain unverified.");
      } else if (provider === providers.CINESRC) {
        if (!providerReady && !providerPlaying && !providerFailed)
          loading("CineSrc frame loaded; awaiting player signals. Video playback is unverified.");
      } else if (isMovie && !playbackOnly()) {
        if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
        hideLoadingText();
        get("screen-reader-status").textContent = "Movie frame loaded. Playback remains unverified. Press Back to return to Horizon Watch.";
      }
    });
    activeFrame.addEventListener("error", function () {
      if (disposed || activeFrame !== frame || frame.src === "about:blank") return;
      frameLoaded = false;
      diagnostics.recordFrame("error");
      if (playbackOnly()) labStatus = "Iframe error; playback unavailable or blocked.";
      phoneEvent("frame error");
      if (provider === providers.VIDBOLT && boltSession) boltSession.frameErrorAt = now();
      if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
      providerFailed = true;
      if (movieLoadTimer !== null) { clock.clearTimeout(movieLoadTimer); movieLoadTimer = null; }
      if (provider === providers.VIDBOLT && boltSession) {
        var s = boltSession;
        var blocked = !boltAutoRecover ? "Auto Recover OFF"
          : boltAutoAttempts >= 1 ? "automatic recovery limit reached"
          : s.endedAt !== null ? "ended"
          : s.paused === true || s.pauseIntent ? "intentionally paused"
          : boltSeekPending || now() < s.seekUntil ? "seek in progress"
          : transitionStarted || episodeLookupPending
            ? "navigation in progress" : null;
        if (blocked) {
          boltRecoveryDecision = "active iframe error; skipped: " + blocked;
          if (boltRecoveryGeneration === s.generation && boltRecoveryResult === "awaiting position advance") {
            boltRecoveryResult = "iframe error after recovery; manual recovery available";
            boltRecoveryResultAt = now();
          }
        } else {
          if (!s.suspectedDetail) s.suspectedDetail = "active iframe error event";
          recoverBolt("iframe-error");
          return;
        }
        if (state === STATES.DIAGNOSTICS_OPEN) renderDiagnostics();
        hideLoadingText();
        return;
      }
      get("player-loading").classList.add("is-warning");
      loading(providerLabel() + " frame could not load. Playback is unverified; press Back or choose another provider.");
    });
    }
    bindFrameEvents(frame);
    listen(clock, "message", onProviderMessage);
    if (isMovie) {
      ["previous-episode", "episodes", "next-episode"].forEach(function (id) { get(id).hidden = true; });
      get("show-title").textContent = route.showTitle || "Movie";
      get("episode-caption").textContent = route.fromSearch ? (route.showTitle ? "Movie" : "") : "Movie · playback position unavailable";
      get("metadata-credit").textContent = "Movie selected by TMDB ID · " + providerLabel() + " playback availability is unverified";
    } else {
      if (currentEpisode.showId !== 2190) {
        get("show-title").textContent = route.showTitle || "TV Episode";
        get("metadata-credit").textContent = "Episode metadata: TMDB selection · " + providerLabel() + " playback availability is unverified";
      } else {
        if (route.showTitle) get("show-title").textContent = route.showTitle;
        get("metadata-provider-credit").textContent = providerLabel() + " playback availability is unverified";
      }
      get("episode-caption").textContent = "Season " + currentEpisode.season + " · Episode "
        + currentEpisode.episode;
      get("previous-episode").setAttribute("aria-disabled", "false");
      get("next-episode").setAttribute("aria-disabled", "false");
      get("manual-end").hidden = !manualEndEnabled;
      resolver.current(currentEpisode).then(function (found) {
        if (!disposed && found && found.title) {
          currentEpisode.title = found.title;
          get("episode-caption").textContent += " · " + found.title;
        }
      });
      [-1, 1].forEach(function (direction) {
        resolver.resolve(currentEpisode, direction).then(function (result) {
          if (disposed) return;
          get(direction < 0 ? "previous-episode" : "next-episode")
            .setAttribute("aria-disabled", result.kind === "none_known" ? "true" : "false");
          if (direction === 1 && result.kind === "none_known" && manualEndEnabled) {
            get("manual-end").hidden = true;
            get("manual-end").tabIndex = -1;
          }
        });
      });
    }
    renderProviderChoice();
    loadProviderFrame();
    get("subtitle-mode").textContent = provider === providers.VIDBOLT
      ? independentSubtitles.state().enabled ? "EN" : "OFF" : subtitleMode.toUpperCase();
    controls.forEach(function (button, index) {
      if (!button) return;
      button.addEventListener("focus", function () {
        if (state !== STATES.CONTROLS_VISIBLE || button.hidden) return;
        selected = index;
        resetIdle();
      });
      button.addEventListener("click", function () {
        if (touchWatch && playerShell.classList.contains("tap-to-start") && state === STATES.PLAYBACK_HIDDEN) showControls();
        if (disposed || state !== STATES.CONTROLS_VISIBLE) return;
        if (button.hidden || (index >= 12 && index <= 19 && !usesExperimentalRow())) return;
        if (selected !== index) {
          episodeLookup += 1;
          episodeLookupPending = false;
        }
        selected = index;
        resetIdle();
        activateControl();
      });
    });
    diagnosticButtons.forEach(function (button, index) {
      button.addEventListener("click", function () {
        if (state !== STATES.DIAGNOSTICS_OPEN || (index > 0 && index < 5 && provider !== providers.CINESRC)
            || (index >= 5 && index <= 6 && provider !== providers.VIDFAST)
            || (index >= 7 && index <= 10 && provider !== providers.VIDLINK)
            || (index >= 11 && provider !== providers.VIDBOLT)
            || (index === 14 && desktopWatch)) return;
        diagnosticSelected = index;
        activateDiagnostic();
      });
    });
    menuButtons.forEach(function (button, index) {
      button.addEventListener("click", function () {
        if (state !== STATES.SUBMENU_OPEN) return;
        menuSelected = index;
        chooseMenu();
      });
    });
    independentButtons.forEach(function (button, index) {
      button.addEventListener("focus", function () {
        if (state === STATES.SUBMENU_OPEN && !get("independent-subtitle-menu").hidden) independentMenuIndex = index;
      });
      button.addEventListener("click", function (event) {
        if (state !== STATES.SUBMENU_OPEN || !usesHorizonSubtitles()) return;
        independentMenuIndex = index;
        if (touchWatch && index === 2 && event && event.clientX) {
          // Touch has no arrow keys: the outer thirds nudge timing like Left/Right; the center resets like OK.
          var box = button.getBoundingClientRect(), at = (event.clientX - box.left) / (box.width || 1);
          if (at < 1 / 3 || at > 2 / 3) { saveSubtitleOffset(independentSubtitles.adjust(at > .5 ? 1 : -1)); return; }
        }
        // Safari does not focus a clicked button, and OK must act on the one that was clicked.
        focus(button);
        independentMenuKey("OK");
      });
    });
    ["anime", "general"].forEach(function (name) {
      var tab = get("provider-tab-" + name);
      if (tab) tab.addEventListener("click", function () { showProviderTab(name); });
    });
    audioMenuButtons.forEach(function (button, index) {
      if (!button) return;
      button.addEventListener("focus", function () {
        if (state === STATES.SUBMENU_OPEN && audioLanguageMenuOpen) audioLanguageSelected = index;
      });
      button.addEventListener("click", function () {
        if (state !== STATES.SUBMENU_OPEN || !audioLanguageMenuOpen) return;
        chooseAudioLanguage(audioLanguages[index]);
      });
    });
    upNextButtons.forEach(function (button, index) {
      button.addEventListener("click", function () {
        if (index === 0) chooseUpNext();
      });
    });
    listen(doc, "keydown", onKey);
    if (desktopWatch) {
      listen(doc, "fullscreenchange", syncDesktopFullscreen);
      listen(doc, "webkitfullscreenchange", syncDesktopFullscreen);
      desktopFullscreenButton.disabled = fullscreenUnsupported;
      if (desktopFullscreenButton.disabled)
        desktopFullscreenButton.title = "Fullscreen is unavailable in this browser";
      syncDesktopFullscreen();
    }
    playerShell.addEventListener("click", function (event) {
      if (state === STATES.SUBMENU_OPEN) {
        var target = event.target;
        if (episodeMenu && episodeMenu.isOpen()) {
          // The opening click bubbles here; a retry button is already gone by the time its click does.
          if (target.isConnected === false || get("episode-menu").contains(target)
              || get("episodes").contains(target)) return;
          closeEpisodeMenu();
          return;
        }
        var menu = vidzenServerMenuOpen ? get("vidzen-server-menu")
          : providerMenuOpen ? get("provider-menu")
          : audioLanguageMenuOpen ? get("audio-language-menu")
          : usesHorizonSubtitles() ? get("independent-subtitle-menu") : get("subtitle-menu");
        if (menu && (target === menu || menu.contains && menu.contains(target))) return;
        var control = target && target.closest ? target.closest("button") : target;
        var id = control && control.id;
        closeMenu();
        if (id === "provider-choice") openProviderMenu();
        else if (id === "vidzen-server") openVidzenServerMenu();
        else if (id === "audio-language") openAudioLanguageMenu();
        else if (id === "subtitles" && !get("subtitles").disabled) openMenu();
        return;
      }
      if (touchWatch && (event.target === playerShell || event.target === overlay
          || event.target && event.target.classList && event.target.classList.contains("overlay-content"))) {
        // Touch: tapping the picture shows or hides controls; play/pause stays on its button.
        if (state === STATES.PLAYBACK_HIDDEN) showControls();
        else if (state === STATES.CONTROLS_VISIBLE) hideControls();
        return;
      }
      if (desktopWatch && provider === providers.VIDBOLT && boltSession
          && typeof boltSession.paused === "boolean" && frameLoaded
          && (event.target === playerShell || event.target === overlay
            || event.target && event.target.classList
              && event.target.classList.contains("overlay-content"))) {
        if (state === STATES.PLAYBACK_HIDDEN) showControls();
        if (state === STATES.CONTROLS_VISIBLE) toggleBoltPlayPause();
        return;
      }
      if (desktopWatch && animeState() && animeState().started
          && (event.target === playerShell || event.target === overlay
            || event.target && event.target.classList
              && event.target.classList.contains("overlay-content"))) {
        if (state === STATES.PLAYBACK_HIDDEN) showControls();
        if (state === STATES.CONTROLS_VISIBLE) anime.toggle();
        return;
      }
      if (route.fromSearch && state === STATES.PLAYBACK_HIDDEN
          && event.target === playerShell) showControls();
    });
    playerShell.addEventListener("pointermove", function (event) {
      if (event.pointerType === "touch") return; // touch uses taps, not hover
      if (route.fromSearch && state === STATES.PLAYBACK_HIDDEN) showControls();
    });
    overlay.addEventListener("pointermove", function () {
      if (route.fromSearch && state === STATES.CONTROLS_VISIBLE) resetIdle();
    });
    // Desktop English: clicking empty space must not take away the keyboard focus.
    if (desktopWatch && !touchWatch) listen(doc, "mousedown", function (event) {
      if (doc.documentElement && doc.documentElement.lang === "en" && event.target.closest
          && !event.target.closest("button, a, input, select, textarea, label, [tabindex]")) event.preventDefault();
    });
    if (touchWatch) overlay.addEventListener("pointerdown", function () {
      if (state === STATES.CONTROLS_VISIBLE) resetIdle();
    }, { passive: true });
    var track = get("timeline-track");
    if (desktopWatch && track) {
      track.classList.add("is-scrubbable");
      track.addEventListener("pointerdown", startScrub);
      listen(doc, "pointermove", function (event) {
        if (scrub && event.pointerId === scrub.id) moveScrub(event);
      });
      listen(doc, "pointerup", function (event) {
        if (scrub && event.pointerId === scrub.id) { moveScrub(event); endScrub(true); }
      });
      listen(doc, "pointercancel", function (event) {
        if (scrub && event.pointerId === scrub.id) endScrub(false);
      });
      // Rotation or resize changes the geometry under the finger: abandon rather than seek somewhere unintended.
      ["resize", "orientationchange", "blur"].forEach(function (name) {
        listen(clock, name, function () { endScrub(false); });
      });
    }
    listen(clock, "resize", renderUpNextTitleOverflow);
    clock.addEventListener("pagehide", dispose);
    // iOS can bring back a page that pagehide already disposed: no frame, no controls, no way out. Start it again.
    clock.addEventListener("pageshow", function (event) {
      phoneEvent("pageshow" + (event.persisted ? " restored" : ""));
      if (event.persisted && disposed) nav.reload();
    });
    listen(clock, "blur", function () {
      phoneEvent("blur");
      if (desktopWatch && doc.activeElement === frame) frameInputUntil = now() + FRAME_INPUT_GUARD_MS;
    });
    if (desktopWatch) listen(clock, "beforeunload", function (event) {
      if (disposed || leaving) return;
      if (!playerShell.classList.contains("tap-to-start") && now() >= frameInputUntil) return;
      event.preventDefault();
      event.returnValue = "";
    });
    var returnCheck = null;
    listen(doc, "visibilitychange", function () {
      phoneEvent(doc.hidden ? "hidden" : "visible");
      if (disposed) return;
      if (doc.hidden) { checkpointCurrent(); return; }
      if (!touchWatch) return;
      // Returning on a phone (Dynamic Island, a provider's ad popup): put Exit on screen even if the provider is stuck.
      showControls();
      if (returnCheck !== null) clock.clearTimeout(returnCheck);
      var s = boltSession, since = now();
      if (s) s.monitorSince = since;
      returnCheck = clock.setTimeout(function () {
        returnCheck = null;
        if (disposed || doc.hidden || provider !== providers.VIDBOLT || boltSession !== s || !s
            || s.paused !== false || s.advancedAt !== null && s.advancedAt >= since) return;
        s.stallOffered = true;
        phoneEvent("stalled after return");
        get("player-loading").classList.add("is-warning");
        loading("Playback stopped after leaving the app. Tap Reload, then tap Play.");
        if (state === STATES.PLAYBACK_HIDDEN) showControls();
        if (state === STATES.CONTROLS_VISIBLE) focusControl(11);
      }, RETURN_STALL_MS);
    });
    setOverlayVisible(false);
    renderSeekLabels();
    if (desktopWatch) showControls();
    else focus(capture);
    if (route.fromSearch) get("screen-reader-status").textContent = desktopWatch
      ? "Horizon controls visible. Back exits to Watch; Fullscreen stays in the control row."
      : "Video playing. Press an arrow, OK, or click to show controls. Back exits to Watch.";
    return { onKey: onKey, getState: function () { return state; },
      getLastPauseTiming: function () {
        if (!lastPauseTiming) return null;
        var snapshot = {};
        Object.keys(lastPauseTiming).forEach(function (key) { snapshot[key] = lastPauseTiming[key]; });
        return snapshot;
      }, dispose: dispose };
  }

  root.HorizonPlayerOverlay = { createPlayer: createPlayer, keyName: keyName, STATES: STATES };
  if (typeof document !== "undefined") createPlayer(document, location, root);
})(typeof window !== "undefined" ? window : globalThis);

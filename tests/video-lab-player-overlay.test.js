import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../video-lab/player-overlay.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../video-lab/player-overlay.css", import.meta.url), "utf8");
const leaseScript = readFileSync(new URL("../video-lab/focus-lease.js", import.meta.url), "utf8");
const catalogScript = readFileSync(new URL("../video-lab/episode-catalog.js", import.meta.url), "utf8");
const providerScript = readFileSync(new URL("../video-lab/playback-providers.js", import.meta.url), "utf8");
const diagnosticsScript = readFileSync(new URL("../video-lab/player-diagnostics.js", import.meta.url), "utf8");
const independentScript = readFileSync(new URL("../video-lab/independent-subtitles.js", import.meta.url), "utf8");
const listHtml = readFileSync(new URL("../video-lab/episode-list-placeholder.html", import.meta.url), "utf8");
const listScript = readFileSync(new URL("../video-lab/episode-list-placeholder.js", import.meta.url), "utf8");
const playerScript = readFileSync(new URL("../video-lab/player-overlay.js", import.meta.url), "utf8");
const animeScripts = ["anime-mapping.js", "anime-index.js", "anime-player.js"]
  .map(name => readFileSync(new URL("../video-lab/" + name, import.meta.url), "utf8"));
const ids = ["episode-close", "diag-phone", "phone-actions", "phone-symptom", "copy-phone", "copy-status", "retry-phone", "switch-phone",
  "player-frame", "player-loading", "remote-capture", "overlay", "seek-preview", "playback-timeline", "timeline-current", "timeline-duration", "timeline-fill", "timeline-playhead", "timeline-track", "provider-indicator", "rewind", "rewind-label", "play-pause", "play-pause-label", "forward", "forward-label", "subtitles", "vidzen-server", "vidzen-server-label", "vidzen-server-menu", "vidzen-server-options",
  "episodes", "previous-episode", "next-episode", "manual-end", "show-title", "metadata-credit", "metadata-provider-credit", "episode-caption", "up-next", "up-next-title", "up-next-identity", "up-next-separator", "up-next-name-viewport", "up-next-name", "up-next-play",
  "subtitle-menu", "subtitle-mode", "menu-title", "menu-description", "menu-cancel", "menu-change",
  "horizon-caption-text", "independent-subtitle-menu", "independent-subtitle-status",
  "independent-subtitle-off", "independent-subtitle-english", "independent-subtitle-offset",
  "independent-subtitle-setup", "independent-source-auto", "independent-source-embedded", "independent-source-tsukihime",
    "independent-source-subdl", "independent-source-subvault", "independent-source-opensubtitles",
  "audio-language", "audio-language-mode", "audio-language-menu", "audio-language-status", "provider-menu", "provider-options", "provider-tab-anime", "provider-tab-general",
  "audio-lang-auto", "audio-lang-en", "audio-lang-ja", "audio-lang-de",
  "command-status", "screen-reader-status", "provider-choice", "unload-provider", "recover-provider", "watch-fullscreen", "watch-exit", "provider-telemetry", "diagnostics-open", "diagnostics-close", "diagnostics-panel", "diag-experimental", "diag-user-agent", "diag-media-source", "diag-native-hls", "diag-html5", "diag-permissions", "diag-frame-events", "diag-events", "diag-message-checks", "diag-sources", "diag-elapsed", "diag-assessment", "diag-vidbolt-session", "compat-controls", "compat-quality", "compat-play", "compat-autoplay", "compat-reset", "compat-status", "diag-variant", "vidfast-compat-controls", "vidfast-autoplay", "vidfast-reset", "vidfast-compat-status", "diag-vidfast-mode", "vidlink-compat-controls", "vidlink-default-off", "vidlink-default-on", "vidlink-jw-on", "vidlink-focus-default", "vidlink-focus-status", "vidlink-compat-status", "diag-vidlink-mode", "vidbolt-compat-controls", "vidbolt-autoplay-toggle", "vidbolt-auto-recover", "vidbolt-stop", "vidbolt-native-focus", "diag-vidbolt-mode", "vidbolt-compat-status", "experimental-controls", "experiment-play", "experiment-pause", "experiment-back", "experiment-forward", "experiment-volume", "experiment-unmute", "experiment-focus", "experiment-skip", "player-shell"];
const baseUrl = "https://yapgrid.com/embed/tv/2190/13/2";
const previewOrigin = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";

test("provider menu lists compatible sources and closes without reloading current selection", () => {
  const app = setup({ search: "?type=movie&id=155&provider=vidzen&from=search", desktop: true });
  const frame = app.get("player-frame");
  const oldSrc = frame.src;
  app.get("provider-choice").click();
  assert.equal(app.get("provider-menu").hidden, false);
  assert.equal(app.get("provider-options").children.length, 4);
  assert.match(app.get("provider-options").children[2].textContent, /VidZen.*✓/);
  app.key("Enter");
  assert.equal(app.get("provider-menu").hidden, true);
  assert.equal(frame.src, oldSrc);
  assert.equal(app.document.activeElement.id, "provider-choice");
  app.get("provider-choice").click();
  app.key("ArrowUp");
  app.key("Enter");
  assert.equal(app.get("provider-menu").hidden, true);
  assert.match(app.get("player-frame").src, /vidy\.st\/movie\/155/);
});
test("TV provider menu omits sources without exact episode routes", () => {
  const app = setup({ search: "?showId=2190&season=16&episode=10&provider=vidzen&from=search", desktop: true });
  app.get("provider-choice").click();
  const labels = app.get("provider-options").children.map(button => button.textContent);
  assert.equal(labels.length, 4);
  assert.equal(labels.some(label => /Stellar/.test(label)), false);
  assert.equal(labels.some(label => /APIPlayer/.test(label)), false);
  assert.equal(labels.some(label => /EmbedWave/.test(label)), false);
  assert.equal(labels.some(label => /VidBolt/.test(label)), true);
  assert.equal(labels.some(label => /Vidy/.test(label)), true);
  assert.equal(labels.some(label => /VidZen/.test(label)), true);
  assert.equal(labels.some(label => /YapGrid/.test(label)), true);
  app.key("Backspace");
  assert.equal(app.get("provider-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "provider-choice");
});

test("Reload Player keeps the exact movie and remains focused for every visible provider", () => {
  for (const provider of ["yapgrid", "vidbolt", "vidy", "stellar", "embedwave", "apiplayer", "vidzen"]) {
    const app = setup({ search: `?type=movie&id=550&provider=${provider}&from=search`, desktop: true });
    const before = app.get("player-frame");
    const src = before.src;
    assert.equal(app.get("recover-provider").hidden, false, provider);
    app.get("recover-provider").click();
    assert.equal(app.get("player-frame").src, src, provider);
    assert.equal(app.document.activeElement.id, "recover-provider", provider);
    assert.equal(app.get("overlay").getAttribute("aria-hidden"), "false", provider);
  }
});
test("desktop video-area clicks use VidBolt's confirmed command path", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", desktop: true });
  app.get("player-frame").fire("load");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  const count = app.posted.length;
  app.get("player-shell").click();
  assert.equal(app.posted[count].data.type, "pause");
  app.message({ type: "pause" }, "https://vidbolt.xyz");
  app.advance(800);
  app.get("player-shell").click();
  assert.equal(app.posted.at(-1).data.type, "play");
});
test("identity-checked Stellar completion reaches Watch history without short-ad completion", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=155&provider=stellar&from=search", progressStorage: saved,
    desktop: true });
  app.message({ type: "PLAYER_EVENT", data: { event: "ended", currentTime: 119,
    duration: 120, tmdbId: 155, mediaType: "movie" } }, "https://stellar.rip");
  assert.equal(saved.read().items.length, 0);
  app.message({ type: "PLAYER_EVENT", data: { event: "ended", currentTime: 6900,
    duration: 7200, tmdbId: 155, mediaType: "movie" } }, "https://stellar.rip");
  assert.equal(saved.read().items[0].completed, true);
  app.get("watch-exit").click();
  assert.match(app.navigation[0], /progressProvider=stellar.*completed=1/);
});

function fixtureResolver() {
  const episodes = catalog();
  const titles = ["The Ring", "The Coon", "Margaritaville"];
  const rows = Array.from({ length: 14 }, (_, index) => ({ season: 13, number: index + 1,
    title: titles[index] || (index === 13 ? "Pee" : "Episode " + (index + 1)) }));
  return { current(item) { const found = rows.find(row => row.season === item.season && row.number === item.episode);
      return Promise.resolve(found ? episodes.episode(found.season, found.number, found.title) : null); },
    resolve(item, direction) { return Promise.resolve(episodes.resolveFromRows(rows, item, direction)); } };
}

function setup({ search = "?sub=on", adapter = null, animationFrame = true, episodeResolver = fixtureResolver(),
  desktop = false, fullscreenOutcome = "allow", progressStorage = null, subtitleFetch = null, sessionFetch = null,
  subtitleSessionStorage = null, referrer = "", audioSession = null, userAgent = "iPhone", coarse = false,
  anime = null, maxTouchPoints } = {}) {
  const nodes = new Map();
  const documentEvents = {};
  const windowEvents = {};
  const timers = new Map();
  const navigation = [];
  const posted = [];
  const ports = []; // parent ends of the MessageChannels handed to embedded players
  let time = 0;
  let nextTimer = 1;
  const document = {
    activeElement: null,
    getElementById(id) { return nodes.get(id); },
    addEventListener(name, handler) { (documentEvents[name] ||= []).push(handler); },
    fire(name, event = {}) { emit(documentEvents, name, event); },
    createElement(tag) {
      if (tag === "button") return node("provider-option");
      if (!anime || tag === "p") return tag === "p" ? node("provider-heading") : { canPlayType() { return "maybe"; } };
      const made = node("anime-" + tag);
      made.canPlayType = () => "maybe";
      made.play = () => Promise.resolve();
      made.pause = made.load = () => {};
      made.contentWindow = { postMessage(data, origin) { posted.push({ data, origin }); } };
      return made;
    },
    fullscreenEnabled: fullscreenOutcome !== "unsupported",
    fullscreenElement: null,
    exitFullscreen() { this.fullscreenElement = null; this.fire("fullscreenchange"); return Promise.resolve(); },
  };
  function emit(handlers, name, event = {}) { for (const handler of handlers[name] || []) handler(event); }
  function node(id) {
    const handlers = {};
    const attributes = {};
    const classes = new Set();
    let source = "";
    const style = {};
    const element = {
      id, hidden: id === "subtitle-menu" || id === "independent-subtitle-menu" || id === "audio-language-menu" || id === "provider-menu" || id === "vidzen-server-menu" || id === "vidzen-server" || id === "horizon-caption-text" || id === "up-next" || id === "manual-end" || id === "playback-timeline" || id === "diagnostics-panel" || id === "compat-controls" || id === "vidfast-compat-controls" || id === "vidlink-compat-controls" || id === "vidbolt-compat-controls" || id === "experimental-controls", textContent: "", tabIndex: -1, sourceChanges: 0,
      children: [], replaceChildren(...items) { this.children = items; }, contains(other) { return this === other || this.children.includes(other); },
      attributes,
      style,
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
      },
      get src() { return source; },
      set src(value) { source = String(value); element.sourceChanges += 1; },
      cloneNode() { return node(id); },
      parentNode: { replaceChild(next) { nodes.set(id, next); } },
      setAttribute(name, value) { attributes[name] = String(value); },
      removeAttribute(name) { delete attributes[name]; if (name === "src") source = ""; },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
      addEventListener(name, handler) { (handlers[name] ||= []).push(handler); if (name === "pointerdown" && id === "timeline-track") element.press = handler; },
      fire(name) { emit(handlers, name, { target: element }); },
      focus() { document.activeElement = element; emit(handlers, "focus", { target: element }); },
      click() { emit(handlers, "click", { target: element }); },
    };
    if (id === "player-frame") element.contentWindow = {
      postMessage(data, origin) { posted.push({ data, origin }); },
    };
    if (id === "player-frame") {
      element.setAttribute("allow", "autoplay; fullscreen; picture-in-picture");
      element.setAttribute("allowfullscreen", "");
      element.setAttribute("referrerpolicy", "no-referrer");
    }
    if (id === "player-shell" && fullscreenOutcome !== "unsupported") element.requestFullscreen = function () {
      if (fullscreenOutcome === "reject") return Promise.reject(Error("blocked"));
      document.fullscreenElement = element;
      document.fire("fullscreenchange");
      return Promise.resolve();
    };
    return element;
  }
  for (const id of ids) nodes.set(id, node(id));
  const window = {
    document: { referrer },
    sessionStorage: subtitleSessionStorage,
    navigator: { userAgent: desktop ? "Mock Mac Desktop" : "Mock Vizio Test" },
    matchMedia() { return { matches: desktop }; },
    MediaSource: { isTypeSupported() { return true; } },
    getComputedStyle() { return { pointerEvents: "none" }; },
    performance: { now() { return time; } },
    addEventListener(name, handler) { (windowEvents[name] ||= []).push(handler); },
    removeEventListener(name, handler) { windowEvents[name] = (windowEvents[name] || []).filter(one => one !== handler); },
    setTimeout(handler, delay) {
      const id = nextTimer++;
      timers.set(id, { handler, due: time + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  if (sessionFetch) window.fetch = sessionFetch;
  if (audioSession) {
    window.navigator = { userAgent, audioSession, maxTouchPoints };
    window.matchMedia = query => ({ matches: coarse && query === "(pointer: coarse)" });
  }
  if (animationFrame) {
    window.requestAnimationFrame = handler => window.setTimeout(handler, 16);
    window.cancelAnimationFrame = id => window.clearTimeout(id);
  }
  const location = { search, origin: previewOrigin, replace(path) { navigation.push(path); }, reload() { navigation.push("reload"); } };
  runInNewContext(leaseScript, { window });
  runInNewContext(catalogScript, { window });
  runInNewContext(providerScript, { window });
  runInNewContext(diagnosticsScript, { window });
  runInNewContext(independentScript, { window, URLSearchParams });
  if (anime) {
    window.fetch = anime;
    window.MessageChannel = class { constructor() { this.port1 = { postMessage() {}, close() {} }; this.port2 = {}; ports.push(this.port1); } };
    for (const script of animeScripts) runInNewContext(script, { window });
    const surface = node("anime-surface");
    surface.appendChild = child => {
      surface.children.push(child);
      child.remove = () => { surface.children = surface.children.filter(other => other !== child); };
    };
    nodes.set("anime-surface", surface);
  }
  runInNewContext(playerScript, { window, URL });
  const player = window.HorizonPlayerOverlay.createPlayer(document, location, window,
    { commandAdapter: adapter, episodeResolver, progressStorage,
      subtitleFetch: subtitleFetch || (async () => ({ ok: false, json: async () => ({ code: "subdl_unconfigured" }) })) });
  // The script auto-initializes in a browser. In this harness, its exported
  // creator is called explicitly because the VM context has no global document.
  return {
    get: id => nodes.get(id), document, navigation, timers, player, posted, ports, progressStorage,
    state() { return player.getState(); },
    key(name, repeat = false) {
      if (document.activeElement === nodes.get("player-frame")) return { delivered: false };
      const event = { key: name, repeat, prevented: false,
        preventDefault() { this.prevented = true; }, stopPropagation() {} };
      emit(documentEvents, "keydown", event);
      return { delivered: true, prevented: event.prevented };
    },
    parentKey(name) {
      const event = { key: name, repeat: false, prevented: false,
        preventDefault() { this.prevented = true; }, stopPropagation() {} };
      emit(documentEvents, "keydown", event);
      return { prevented: event.prevented };
    },
    keyup(name) {
      const event = { key: name, prevented: false,
        preventDefault() { this.prevented = true; }, stopPropagation() {} };
      emit(documentEvents, "keyup", event);
      return { delivered: true, prevented: event.prevented };
    },
    advance(milliseconds) {
      const end = time + milliseconds;
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
        if (!next || next[1].due > end) break;
        time = next[1].due;
        timers.delete(next[0]);
        next[1].handler();
      }
      time = end;
    },
    pagehide() { emit(windowEvents, "pagehide"); },
    pageshow(persisted) { emit(windowEvents, "pageshow", { persisted }); },
    blur() { emit(windowEvents, "blur"); },
    message(data, origin = "https://yapgrid.com", source = nodes.get("player-frame").contentWindow) {
      emit(windowEvents, "message", { data, origin, source });
    },
  };
}
function chooseProvider(app, name) {
  app.get("provider-choice").click();
  const option = app.get("provider-options").children.find(button => button.textContent.startsWith(name));
  assert.ok(option, "provider option " + name + " is available");
  option.click();
  assert.equal(app.get("provider-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "provider-choice");
}

function catalog() {
  const window = {};
  runInNewContext(catalogScript, { window });
  return window.HorizonEpisodes;
}

test("preview starts hidden without fabricated progress or browser credentials", () => {
  assert.match(html, /id="overlay"[^>]*aria-hidden="true"/);
  assert.match(css, /\.overlay \{[^}]*opacity: 0; visibility: hidden; pointer-events: none/);
  assert.match(html, /id="playback-timeline"[^>]*hidden/);
  assert.doesNotMatch(html, /<progress|value="[0-9]+"/);
  assert.doesNotMatch(playerScript, /contentDocument|contentWindow|AUTH_TOKEN|key_command|fetch\(/);
  assert.match(html, /frame-src https:\/\/yapgrid\.com/);
});

test("each first arrow reveals controls without moving selection or sending a command", () => {
  for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
    const app = setup();
    const initial = app.get("player-frame").src;
    assert.equal(app.state(), "PLAYBACK_HIDDEN");
    assert.equal(app.document.activeElement.id, "remote-capture");
    app.key(key);
    assert.equal(app.state(), "CONTROLS_VISIBLE", key);
    assert.equal(app.document.activeElement.id, "play-pause", key);
    assert.equal(app.get("overlay").classList.contains("is-visible"), true);
    assert.equal(app.get("command-status").textContent, "");
    assert.equal(app.get("player-frame").src, initial);
    assert.equal(app.get("player-frame").sourceChanges, 1);
    assert.equal(app.timers.size, 1); // Only the five-second idle timer.
  }
});

test("one hidden OK reveals controls and dispatches one pause toggle, then restores Play/Pause focus", async () => {
  const calls = [];
  const app = setup({ adapter: { send(command) {
    calls.push(command);
    return Promise.resolve({ accepted: true });
  } } });
  app.key("Enter");
  assert.equal(app.state(), "COMMAND_IN_PROGRESS");
  assert.equal(app.get("overlay").classList.contains("is-visible"), true);
  assert.equal(app.document.activeElement.id, "player-frame");
  assert.deepEqual(calls, []);
  app.keyup("Enter");
  app.key("Enter", true);
  app.advance(16);
  await flush();
  assert.deepEqual(calls, ["pause_toggle"]);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.match(app.get("command-status").textContent, /playback effect is unverified/);

  app.player.onKey({ key: "Enter", repeat: true, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(calls, ["pause_toggle"]);
  app.key("Enter");
  app.advance(16);
  await flush();
  assert.deepEqual(calls, ["pause_toggle", "pause_toggle"]);
  assert.equal(app.document.activeElement.id, "play-pause");
});

test("Quick Pause displays controls immediately and records readiness, reply and focus stages", async () => {
  let ready;
  let reply;
  const sent = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(),
    ready: () => new Promise(resolve => { ready = resolve; }),
    send(command) { sent.push(command); return new Promise(resolve => { reply = resolve; }); },
    close() {},
  } });
  app.key("Enter");
  assert.equal(app.get("overlay").classList.contains("is-visible"), true);
  assert.equal(app.get("overlay").classList.contains("is-quick-pause"), true);
  assert.match(css, /\.overlay\.is-visible\.is-quick-pause \{ transition: none; \}/);
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.deepEqual(sent, []);
  app.advance(400);
  ready();
  await flush();
  assert.equal(app.document.activeElement.id, "player-frame");
  app.advance(16);
  await flush();
  assert.deepEqual(sent, ["pause_toggle"]);
  app.advance(120);
  reply({ accepted: true });
  await flush();
  const timing = app.player.getLastPauseTiming();
  assert.equal(timing.hidden, true);
  assert.equal(timing.overlayAt - timing.inputAt, 0);
  assert.equal(timing.readyAt - timing.inputAt, 400);
  assert.equal(timing.dispatchedAt - timing.inputAt, 416);
  assert.equal(timing.replyAt - timing.inputAt, 536);
  assert.equal(timing.restoredAt - timing.inputAt, 536);
  assert.doesNotMatch(app.get("command-status").textContent, /Quick Pause: bar/);
  assert.equal(app.document.activeElement.id, "play-pause");
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("overlay").classList.contains("is-quick-pause"), false);
});

test("visible controls keep normal navigation and hide only on the existing idle timeout", () => {
  const app = setup();
  app.key("ArrowLeft"); // reveal only
  app.advance(4000);
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "forward");
  app.advance(4000);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "next-episode");
  app.key("ArrowLeft");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "next-episode");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "episodes");
  app.key("ArrowUp");
  assert.equal(app.document.activeElement.id, "rewind");
  app.advance(4999);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.advance(1);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.document.activeElement.id, "remote-capture");
  assert.equal(app.get("overlay").classList.contains("is-visible"), false);
  assert.equal(app.get("player-frame").sourceChanges, 1);
});

test("VidBolt playback shows controls, idle hides them, and pause holds them visible", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  app.message({ type: "play" }, "https://vidbolt.xyz");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.advance(4500);
  app.key("ArrowRight");
  app.advance(4500);
  assert.equal(app.state(), "CONTROLS_VISIBLE", "active navigation resets idle time");
  app.advance(500);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  app.key("ArrowUp");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.message({ type: "pause" }, "https://vidbolt.xyz");
  app.advance(12000);
  assert.equal(app.state(), "CONTROLS_VISIBLE", "intentional pause suspends auto-hide");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN", "resume restarts idle hiding");
});

test("desktop pointer movement wakes controls in fullscreen without iframe reload", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt", desktop: true });
  const frame = app.get("player-frame"), loads = frame.sourceChanges;
  app.get("watch-fullscreen").click();
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  app.get("player-shell").fire("pointermove");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.get("overlay").fire("pointermove");
  app.advance(4900);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.advance(100);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("player-frame"), frame);
  assert.equal(frame.sourceChanges, loads);
});

test("hidden Watch overlay has no transparent pointer capture layer", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  app.get("remote-capture").click();
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  app.get("player-shell").click();
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("player-shell").classList.contains("controls-open"), false);
});

test("seek controls keep accessible levels without hover or focused preview text", () => {
  assert.doesNotMatch(html, /id="seek-preview"|id="(?:rewind|forward)"[^>]*title=/);
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt" });
  app.message({ type: "timeupdate", time: 120 }, "https://vidbolt.xyz");
  app.key("ArrowUp"); app.key("ArrowRight");
  assert.equal(app.get("forward").getAttribute("aria-label"), "Forward 10s");
  for (const level of ["30s", "1m", "2m", "5m", "10m"]) {
    app.key("ArrowRight", true);
    assert.equal(app.get("forward").getAttribute("aria-label"), "Forward " + level);
  }
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
});

test("reference timeline uses only matching fresh VidBolt position and duration", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  const timeline = app.get("playback-timeline");
  assert.equal(timeline.hidden, true);
  app.key("ArrowUp"); // The overlay is only kept current while it is visible.
  app.message({ type: "timeupdate", time: 84 }, "https://vidbolt.xyz");
  assert.equal(timeline.hidden, true, "position alone does not create a duration");
  app.message({ type: "durationchange", duration: 280 }, "https://vidbolt.xyz");
  assert.equal(timeline.hidden, false);
  assert.equal(app.get("timeline-current").textContent, "1:24");
  assert.equal(app.get("timeline-duration").textContent, "4:40");
  assert.equal(app.get("timeline-fill").style.width, "30.00%");
  assert.equal(app.get("timeline-playhead").style.left, "30.00%");
  app.message({ type: "timeupdate", time: 140 }, "https://vidbolt.xyz");
  assert.equal(app.get("timeline-fill").style.width, "50.00%");
  assert.equal(app.get("timeline-playhead").style.left, "50.00%");
  app.advance(16000);
  app.key("ArrowUp");
  assert.equal(timeline.hidden, true, "stale progress is not presented as a live timeline");
  app.get("provider-choice").focus(); app.key("Enter");
  assert.equal(timeline.hidden, true, "YapGrid has no validated timeline");
});

test("single secondary icon row reaches every VidBolt action without skipping", () => {
  const app = setup({ search: "?showId=1396&season=1&episode=2&from=search&provider=vidbolt" });
  app.key("ArrowUp"); app.get("previous-episode").focus();
  const visited = [app.document.activeElement.id];
  for (let i = 0; i < 9; i += 1) {
    const before = app.document.activeElement.id;
    app.key("ArrowRight");
    if (app.document.activeElement.id === before) break;
    visited.push(app.document.activeElement.id);
  }
  assert.deepEqual(visited, ["previous-episode", "episodes", "next-episode",
    "provider-choice", "recover-provider", "subtitles", "audio-language", "diagnostics-open", "watch-exit"]);
  assert.equal(app.get("subtitles").hidden, false);
  assert.equal(app.get("player-shell").classList.contains("controls-open"), true);
  app.key("Backspace");
  assert.equal(app.get("player-shell").classList.contains("controls-open"), false);
  assert.match(css, /\.player-shell:not\(\.controls-open\) \.player-loading \{ visibility: hidden; \}/);
});

test("Back hides visible controls, then exits from hidden playback", () => {
  const app = setup();
  app.key("ArrowUp");
  app.key("Backspace");
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.deepEqual(app.navigation, []);
  app.key("Backspace");
  assert.deepEqual(app.navigation, ["https://horizon-universal-search-preview.ali-al-anbari.workers.dev/"]);
});

test("without a secure bridge, playback controls never hand focus away or send a key", () => {
  const app = setup();
  app.key("ArrowUp"); // reveal
  app.key("Enter"); // request Play/Pause
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.match(app.get("command-status").textContent, /No key was sent or focus transferred/);
  assert.equal(app.timers.size, 1); // Five-second hide only.
  assert.equal(app.get("player-frame").sourceChanges, 1);
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
});

test("hidden OK with a disconnected bridge reveals controls without claiming a pause", () => {
  const app = setup();
  app.key("Enter");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("overlay").classList.contains("is-visible"), true);
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.match(app.get("command-status").textContent, /No secure Pico bridge.*No key was sent/);
});

test("uncertain hidden-OK delivery restores Play/Pause focus without replay", async () => {
  const calls = [];
  const app = setup({ adapter: { send(command) {
    calls.push(command);
    return Promise.reject(Error("connection lost after send"));
  } } });
  app.key("Enter");
  app.advance(16);
  await flush();
  assert.deepEqual(calls, ["pause_toggle"]);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.match(app.get("command-status").textContent, /playback effect is unknown/);
  app.player.onKey({ key: "Enter", repeat: true, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(calls, ["pause_toggle"]);
});

test("handoff retries the selected visible control if focus slips back to the iframe", () => {
  const app = setup({ adapter: { send() { return new Promise(() => {}); } } });
  app.key("ArrowUp");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "rewind");
  app.key("Enter");
  app.advance(3000);
  assert.equal(app.document.activeElement.id, "rewind");
  app.get("player-frame").focus();
  app.advance(250);
  assert.equal(app.document.activeElement.id, "rewind");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
});

test("repeated seeks run sequentially when the adapter acknowledges delivery", async () => {
  const calls = [];
  const app = setup({ adapter: { send(command) {
    calls.push(command);
    return Promise.resolve({ accepted: true });
  } } });
  app.key("ArrowUp");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "forward");
  app.key("Enter");
  assert.equal(app.state(), "COMMAND_IN_PROGRESS");
  app.advance(16);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.key("Enter");
  assert.equal(app.state(), "COMMAND_IN_PROGRESS");
  app.advance(16);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.deepEqual(calls, ["seek_forward", "seek_forward"]);
  assert.equal(app.get("player-frame").sourceChanges, 1);
});

test("subtitle ON/OFF URLs match existing launch modes and YapGrid uses Horizon subtitle menu", () => {
  const on = setup();
  assert.equal(on.get("player-frame").src, baseUrl + "?lang=en");
  on.key("ArrowUp");
  on.get("subtitles").focus();
  on.key("Enter");
  assert.equal(on.state(), "SUBMENU_OPEN");
  assert.equal(on.get("independent-subtitle-menu").hidden, false);
  on.advance(20000); // Menu suspends auto-hide.
  assert.equal(on.state(), "SUBMENU_OPEN");
  assert.equal(on.get("player-frame").sourceChanges, 1);
  assert.deepEqual(on.navigation, []);
  on.key("Backspace");
  assert.equal(on.state(), "CONTROLS_VISIBLE");
  assert.deepEqual(on.navigation, []);

  const off = setup({ search: "?sub=off" });
  assert.equal(off.get("player-frame").src, baseUrl + "?sub_url="
    + encodeURIComponent(previewOrigin + "/empty.vtt") + "&sub_lang=en&sub_label=Off");
  assert.equal(off.get("subtitle-mode").textContent, "OFF");
});

test("mock adapter waits for a focus turn, reports acceptance without claiming playback, and restores", async () => {
  const calls = [];
  const app = setup({ adapter: { send(command) { calls.push(command); return Promise.resolve({ accepted: true }); } } });
  app.key("Enter");
  app.key("Enter");
  assert.equal(calls.length, 0);
  app.advance(16);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["pause_toggle"]);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.match(app.get("command-status").textContent, /acknowledged.*unverified/);
  assert.equal(app.get("player-frame").sourceChanges, 1);
});

test("missing frame focus fails closed before a mock adapter dispatch; pagehide clears timers", () => {
  const calls = [];
  const app = setup({ adapter: { send(command) { calls.push(command); return Promise.resolve({ accepted: true }); } } });
  app.key("Enter");
  app.key("Enter");
  app.get("remote-capture").focus(); // Simulate the iframe refusing to retain focus.
  app.advance(16);
  assert.deepEqual(calls, []);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.match(app.get("command-status").textContent, /no command was sent/i);
  app.pagehide();
  assert.equal(app.timers.size, 0);
});

test("slow mock controller is not sent duplicate commands and late acceptance is ignored", async () => {
  const calls = [];
  let resolveCommand;
  const app = setup({ adapter: { send(command) {
    calls.push(command);
    return new Promise(resolve => { resolveCommand = resolve; });
  } } });
  app.key("Enter");
  app.key("Enter");
  app.advance(16);
  assert.deepEqual(calls, ["pause_toggle"]);
  app.player.onKey({ key: "Enter", repeat: false, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(calls, ["pause_toggle"]);
  app.advance(2984);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.match(app.get("command-status").textContent, /outcome is unknown/);
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.deepEqual(calls, ["pause_toggle"]);
  resolveCommand({ accepted: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(app.get("command-status").textContent, /Controller accepted/);
  assert.equal(app.get("player-frame").sourceChanges, 1);
});

test("Home is left to Vizio and the adapter fallback works without requestAnimationFrame", async () => {
  const calls = [];
  const app = setup({ animationFrame: false, adapter: { send(command) {
    calls.push(command);
    return Promise.resolve({ accepted: true });
  } } });
  assert.equal(app.key("Home").prevented, false);
  app.key("Enter");
  app.key("Enter");
  app.advance(0);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["pause_toggle"]);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
});

test("visible controls open and renew via adapter; hide and unload close without reloading iframe", async () => {
  let opens = 0;
  let closes = 0;
  const app = setup({ adapter: {
    open() { opens++; return Promise.resolve(); },
    close() { closes++; },
    dispose() { closes++; },
    send() { throw Error("no command expected"); },
  } });
  app.key("ArrowUp");
  assert.equal(opens, 1);
  await Promise.resolve();
  app.advance(5000);
  assert.equal(closes, 1);
  app.key("ArrowDown");
  assert.equal(opens, 2);
  app.pagehide();
  assert.equal(closes, 2);
  assert.equal(app.get("player-frame").sourceChanges, 1);
});

test("cold command waits for readiness before focus or delivery", async () => {
  let ready;
  const calls = [];
  const app = setup({ adapter: {
    open() { return new Promise(resolve => { ready = resolve; }); },
    ready() { return new Promise(resolve => { ready = resolve; }); },
    send(command) { calls.push(command); return Promise.resolve({ accepted: true }); },
    close() {},
  } });
  app.key("Enter");
  app.key("Enter");
  assert.equal(app.state(), "COMMAND_IN_PROGRESS");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.deepEqual(calls, []);
  ready();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.document.activeElement.id, "player-frame");
  app.advance(16);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["pause_toggle"]);
  assert.equal(app.document.activeElement.id, "play-pause");
});

test("failed cold preparation leaves Horizon focus and never sends a key", async () => {
  let rejectReady;
  let sent = 0;
  const app = setup({ adapter: {
    open() { return Promise.resolve(); },
    ready() { return new Promise((_resolve, reject) => { rejectReady = reject; }); },
    send() { sent++; }, close() {},
  } });
  app.key("Enter");
  app.key("Enter");
  rejectReady(Error("offline"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.equal(sent, 0);
});

const flush = () => new Promise(resolve => setImmediate(resolve));

async function startBatch(app, direction = "forward", steps = 0) {
  app.key("ArrowUp"); // reveal controls without activating Play/Pause
  app.key(direction === "forward" ? "ArrowRight" : "ArrowLeft");
  for (let i = 0; i < steps; i++) app.key(direction === "forward" ? "ArrowRight" : "ArrowLeft");
  app.key("Enter");
  await flush();
  app.advance(16);
  await flush();
}

test("arrows immediately adjust seek labels without Up or issuing playback", () => {
  const sent = [];
  const app = setup({ adapter: { open: () => Promise.resolve(), send: command => sent.push(command),
    sendBatch: (command, count) => sent.push([command, count]) } });
  app.key("ArrowUp");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "forward");
  assert.equal(app.get("forward-label").textContent, "+10s");
  app.key("ArrowRight"); app.key("ArrowRight");
  assert.equal(app.get("forward-label").textContent, "+1m");
  app.key("ArrowLeft");
  assert.equal(app.get("forward-label").textContent, "+30s");
  assert.deepEqual(sent, []);
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "next-episode");
  app.get("subtitles").focus();
  assert.equal(app.document.activeElement.id, "subtitles");
  app.key("ArrowLeft"); app.key("ArrowLeft"); app.key("ArrowLeft"); app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "episodes");
  app.get("play-pause").focus();
  assert.equal(app.document.activeElement.id, "play-pause");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "rewind");
  assert.equal(app.get("forward-label").textContent, "+30s");
  app.key("ArrowLeft"); app.key("ArrowLeft"); app.key("ArrowRight");
  assert.equal(app.get("rewind-label").textContent, "−30s");
  assert.deepEqual(sent, []);
});

test("inward arrows decrease larger amounts and move from the minimum to Play/Pause", () => {
  const sent = [];
  const app = setup({ adapter: {
    send(command) { sent.push(command); return Promise.resolve({ accepted: true }); },
    sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: "unused" }); },
  } });
  app.key("ArrowUp");
  app.key("ArrowRight"); // Focus Forward
  app.key("ArrowLeft");
  assert.equal(app.get("forward-label").textContent, "+10s");
  assert.equal(app.document.activeElement.id, "play-pause");
  app.key("ArrowLeft"); // Focus Rewind
  app.key("ArrowRight");
  assert.equal(app.get("rewind-label").textContent, "−10s");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.deepEqual(sent, []);
});

test("the displayed amount is the exact single batch sent by OK", async () => {
  const sent = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), send() {}, close() {},
    sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: "batch-12" }); },
    batchStatus() { return Promise.resolve({ id: "batch-12", state: "complete", acknowledged: 12 }); },
  } });
  app.key("ArrowUp"); app.key("ArrowRight");
  app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight");
  assert.equal(app.get("forward-label").textContent, "+2m");
  assert.deepEqual(sent, []);
  app.key("Enter");
  await flush(); app.advance(16); await flush();
  assert.deepEqual(sent, [["seek_forward", 12]]);
  assert.equal(app.get("forward-label").textContent, "+2m");
});

test("seek amount does not reset after four seconds while the control bar remains visible", () => {
  const app = setup();
  app.key("ArrowUp"); app.key("ArrowRight"); app.key("ArrowRight");
  app.advance(4000);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("forward-label").textContent, "+30s");
  app.advance(1000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("forward-label").textContent, "+10s");
  assert.equal(app.get("rewind-label").textContent, "−10s");
});

test("both seek amounts reset only when controls hide or the player exits", () => {
  const app = setup();
  app.key("ArrowUp"); app.key("ArrowRight"); app.key("ArrowRight"); // Forward +30s
  app.get("rewind").focus(); app.key("ArrowLeft"); // Rewind −30s
  assert.equal(app.get("forward-label").textContent, "+30s");
  assert.equal(app.get("rewind-label").textContent, "−30s");
  app.key("Backspace");
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("forward-label").textContent, "+10s");
  assert.equal(app.get("rewind-label").textContent, "−10s");
  app.key("ArrowUp");
  assert.equal(app.get("forward-label").textContent, "+10s");
  app.key("ArrowRight"); app.key("ArrowRight");
  app.player.dispose();
  assert.equal(app.get("forward-label").textContent, "+10s");
  assert.equal(app.get("rewind-label").textContent, "−10s");
});

test("OK dispatches exactly one batch at every selected count in either direction", async () => {
  for (const direction of ["forward", "rewind"]) {
    for (const [steps, count, label] of [[0, 1, "10s"], [1, 3, "30s"], [2, 6, "1m"],
      [3, 12, "2m"], [4, 30, "5m"], [5, 60, "10m"]]) {
      const sent = [];
      const app = setup({ adapter: {
        open: () => Promise.resolve(), ready: () => Promise.resolve(), close() {},
        send() { throw Error("seek used the single command path"); },
        sendBatch(command, requested) { sent.push([command, requested]); return Promise.resolve({ id: "batch-1" }); },
        batchStatus() { return Promise.resolve({ id: "batch-1", state: "complete", acknowledged: count }); },
      } });
      await startBatch(app, direction, steps);
      assert.deepEqual(sent, [[direction === "forward" ? "seek_forward" : "seek_backward", count]]);
      assert.equal(app.document.activeElement.id, direction);
      assert.equal(app.get(direction + "-label").textContent, (direction === "forward" ? "+" : "−") + label);
      assert.match(app.get("command-status").textContent, new RegExp(count + "/" + count + " inputs"));
      assert.match(app.get("command-status").textContent, /YapGrid position unverified/);
      assert.equal(app.get("player-frame").sourceChanges, 1);
    }
  }
});

test("a 60-input batch holds iframe focus beyond three seconds until matching terminal completion", async () => {
  let terminal = false;
  const sent = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), close() {}, send() {},
    sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: "batch-60" }); },
    batchStatus(id) { assert.equal(id, "batch-60"); return Promise.resolve({ id, state: terminal ? "complete" : "running",
      acknowledged: terminal ? 60 : 8 }); },
  } });
  await startBatch(app, "forward", 5);
  assert.deepEqual(sent, [["seek_forward", 60]]);
  assert.equal(app.document.activeElement.id, "player-frame");
  assert.match(app.get("command-status").textContent, /8\/60 SmartCast inputs acknowledged/);
  assert.equal(app.key("Backspace").delivered, false);
  app.advance(3001);
  assert.equal(app.document.activeElement.id, "player-frame");
  await flush();
  app.advance(13000);
  assert.equal(app.document.activeElement.id, "player-frame");
  terminal = true;
  await flush();
  app.advance(250);
  await flush();
  assert.equal(app.document.activeElement.id, "forward");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("forward-label").textContent, "+10m");
});

test("KEYLIST completion reports one SmartCast request acknowledgment, not observed playback", async () => {
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), close() {}, send() {},
    sendBatch() { return Promise.resolve({ id: "keylist-6" }); },
    batchStatus() { return Promise.resolve({ id: "keylist-6", state: "complete",
      code: "keylist_acknowledged", acknowledged: 6, metrics: { picoMs: 531 } }); },
  } });
  await startBatch(app, "forward", 2);
  assert.match(app.get("command-status").textContent,
    /SmartCast KEYLIST request acknowledged for 6 inputs/);
  assert.match(app.get("command-status").textContent, /YapGrid position unverified/);
  assert.equal(app.document.activeElement.id, "forward");
});

test("one-input seek keeps the original short focus lease", async () => {
  const cancelled = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), send() {}, close() {},
    sendBatch() { return Promise.resolve({ id: "single" }); },
    batchStatus() { return new Promise(() => {}); },
    cancelBatch(id) { cancelled.push(id); return Promise.resolve({ state: "cancelling" }); },
  } });
  await startBatch(app);
  app.advance(2983);
  assert.equal(app.document.activeElement.id, "player-frame");
  app.advance(1);
  assert.equal(app.document.activeElement.id, "forward");
  assert.deepEqual(cancelled, ["single"]);
});

test("rapid OK during an active batch cannot dispatch or queue another batch", async () => {
  const sent = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), close() {}, send() {},
    sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: "active" }); },
    batchStatus() { return new Promise(() => {}); },
  } });
  await startBatch(app, "forward", 2);
  assert.equal(app.key("Enter").delivered, false);
  app.player.onKey({ key: "Enter", repeat: false, preventDefault() {}, stopPropagation() {} });
  app.player.onKey({ key: "Enter", repeat: true, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(sent, [["seek_forward", 6]]);
  assert.equal(app.document.activeElement.id, "player-frame");
});

test("failure, cancellation, and status disconnect restore Horizon focus without replay", async () => {
  for (const outcome of ["failed", "cancelled", "disconnect"]) {
    const sent = [];
    const app = setup({ adapter: {
      open: () => Promise.resolve(), ready: () => Promise.resolve(), close() {}, send() {},
      sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: outcome }); },
      batchStatus() { return outcome === "disconnect" ? Promise.reject(Error("offline"))
        : Promise.resolve({ id: outcome, state: outcome, acknowledged: 2 }); },
    } });
    await startBatch(app, "forward", 1);
    assert.deepEqual(sent, [["seek_forward", 3]]);
    assert.equal(app.document.activeElement.id, "forward");
    assert.equal(app.state(), "CONTROLS_VISIBLE");
    assert.equal(app.get("forward-label").textContent, "+30s");
    assert.match(app.get("command-status").textContent, new RegExp(outcome === "disconnect" ? "unknown" : outcome));
  }
});

test("a partial terminal acknowledgment is unknown, never reported as a completed seek", async () => {
  const sent = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), send() {}, close() {},
    sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: "partial" }); },
    batchStatus() { return Promise.resolve({ id: "partial", state: "complete", acknowledged: 2 }); },
  } });
  await startBatch(app, "forward", 1);
  assert.deepEqual(sent, [["seek_forward", 3]]);
  assert.equal(app.document.activeElement.id, "forward");
  assert.equal(app.get("forward-label").textContent, "+30s");
  assert.match(app.get("command-status").textContent, /SmartCast unknown: 2\/3 inputs/);
});

test("30-second watchdog restores focus, requests cancellation, and bounds uncertain completion", async () => {
  const calls = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), send() {},
    close() { calls.push("close"); },
    sendBatch() { return Promise.resolve({ id: "long-batch" }); },
    batchStatus() { return new Promise(() => {}); },
    cancelBatch(id) { calls.push(["cancel", id]); return Promise.resolve({ state: "cancelling" }); },
  } });
  await startBatch(app, "forward", 5);
  app.advance(29983);
  assert.equal(app.document.activeElement.id, "player-frame");
  app.advance(1);
  assert.equal(app.document.activeElement.id, "forward");
  assert.deepEqual(calls, [["cancel", "long-batch"]]);
  assert.match(app.get("command-status").textContent, /Focus timeout; stopping/);
  app.advance(5000);
  assert.ok(calls.includes("close"));
  assert.match(app.get("command-status").textContent, /unknown/);
  assert.equal(app.get("forward-label").textContent, "+10m");
});

test("stale status from timed-out batch cannot finish a later batch", async () => {
  let resolveOld;
  let sends = 0;
  let wrongResponse = true;
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => Promise.resolve(), send() {}, close() {},
    sendBatch() { sends += 1; return Promise.resolve({ id: "batch-" + sends }); },
    batchStatus(id) { return id === "batch-1" ? new Promise(resolve => { resolveOld = resolve; })
      : Promise.resolve(wrongResponse ? { id: "batch-1", state: "complete", acknowledged: 6 }
        : { id, state: "running", acknowledged: 1 }); },
    cancelBatch() { return Promise.resolve({ state: "cancelling" }); },
  } });
  await startBatch(app, "forward", 2);
  app.advance(35000);
  assert.equal(app.document.activeElement.id, "forward");
  app.key("Enter");
  await flush(); app.advance(16); await flush();
  assert.equal(sends, 2);
  assert.equal(app.document.activeElement.id, "player-frame");
  wrongResponse = false;
  resolveOld({ state: "complete", acknowledged: 6 });
  await flush();
  assert.equal(app.document.activeElement.id, "player-frame");
  assert.equal(app.state(), "COMMAND_IN_PROGRESS");
});

test("Back during batch preparation cancels before dispatch and rapid OK cannot overlap", async () => {
  let resolveReady;
  const batches = [];
  const app = setup({ adapter: {
    open: () => Promise.resolve(), ready: () => new Promise(resolve => { resolveReady = resolve; }),
    send() {}, sendBatch(command, count) { batches.push([command, count]); }, close() {},
  } });
  app.key("ArrowUp"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("Enter");
  app.key("Enter"); app.key("Enter");
  assert.equal(batches.length, 0);
  app.key("Backspace");
  resolveReady();
  await flush(); app.advance(20);
  assert.deepEqual(batches, []);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("forward-label").textContent, "+30s");
});

test("catalog validates positive provider route inputs without hardcoded season boundaries", () => {
  const episodes = catalog();
  assert.equal(episodes.embedUrl(episodes.episode(13, 2)), baseUrl);
  assert.equal(episodes.pageUrl(episodes.episode(13, 3), "off", false),
    "player-overlay.html?season=13&episode=3&sub=off");
  assert.equal(episodes.episode(14, 1).season, 14);
  assert.equal(episodes.episode(13, 15).episode, 15);
  for (const [season, number] of [[13, 0], [13, -1], [0, 1], [13, 1.5]]) {
    assert.equal(episodes.episode(season, number), null);
  }
  assert.equal(episodes.pageUrl({ showId: 2191, season: 13, episode: 2 }, "on", false),
    "player-overlay.html?season=13&episode=2&sub=on&showId=2191");
  assert.equal(episodes.embedUrl({ showId: 2190, season: 13, episode: 0 }), null);
  assert.equal(episodes.parse("?season=-1&episode=0&sub=off").current.episode, 2);
  assert.equal(episodes.parse("?season=13&episode=2").subtitle, "off");
  assert.equal(episodes.parse("?season=13&episode=2&sub=on").subtitle, "on");
  const resumeRoute = episodes.parse("?type=movie&id=550&resume=120&duration=600&resumeUpdated=1700000000000&handoff=session_abc123");
  assert.equal(resumeRoute.resumePosition, 120);
  assert.equal(resumeRoute.resumeDuration, 600);
  assert.equal(resumeRoute.resumeUpdatedAt, 1700000000000);
  assert.equal(resumeRoute.handoff, "session_abc123");
  assert.equal(episodes.parse("?type=movie&id=550&startOver=1").startOver, true);
  assert.equal(episodes.parse("?season=%ZZ&episode=3").invalid, true);
  const generic = episodes.parse("?showId=1396&season=1&episode=2&sub=off&from=search&name=Breaking%20Bad");
  assert.equal(generic.current.showId, 1396);
  assert.equal(generic.fromSearch, true);
  assert.equal(episodes.embedUrl(generic.current), "https://yapgrid.com/embed/tv/1396/1/2");
  assert.equal(episodes.pageUrl(generic.current, "off", false, null, true, generic.showTitle),
    "player-overlay.html?season=1&episode=2&sub=off&showId=1396&from=search&name=Breaking%20Bad");
});

test("search-launched TV keeps validated show ID and returns safely to fixed search origin", () => {
  const app = setup({ search: "?showId=1396&season=1&episode=2&sub=off&from=search&name=Breaking%20Bad" });
  assert.match(app.get("player-frame").src, /\/embed\/tv\/1396\/1\/2\?sub_url=/);
  assert.equal(app.get("show-title").textContent, "Breaking Bad");
  assert.match(app.get("metadata-credit").textContent, /TMDB selection/);
  app.key("Backspace");
  assert.deepEqual(app.navigation, [
    "https://horizon-universal-search-preview.ali-al-anbari.workers.dev/?return=1&showId=1396&season=1&episode=2&sub=off&showTitle=Breaking%20Bad"
  ]);
});

test("returning after sequential episodes carries only this launch's verified checkpoints", () => {
  const values = new Map();
  const progressStorage = { getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value) };
  const handoffAt = Date.now() - 5000;
  const progress = (identity, position, completed, updatedAt) => ({ identity, position, duration: 100,
    updatedAt, provider: "vidbolt", completed });
  values.set("horizon-video-lab-progress-v1", JSON.stringify({ version: 1, items: [
    progress("tv:1396:1:1", 96, true, handoffAt + 1000),
    progress("tv:1396:1:2", 100, true, handoffAt + 2000),
    progress("tv:1396:1:3", 50, false, handoffAt + 3000),
    progress("tv:1396:1:4", 96, true, handoffAt - 1000),
    progress("tv:55:1:1", 96, true, handoffAt + 1000)
  ] }));
  const app = setup({ search: "?showId=1396&season=1&episode=3&from=search&provider=vidbolt"
    + "&name=Breaking%20Bad&handoff=session_abc123&handoffAt=" + handoffAt
    + "&episodeTrail=1%3A1%2C1%3A2", desktop: true, progressStorage });
  app.key("Backspace");
  const returned = new URL(app.navigation[0]);
  const batch = JSON.parse(returned.searchParams.get("progressBatch"));
  assert.deepEqual(batch.map(entry => [entry.season, entry.episode, entry.progress.completed]),
    [[1, 1, true], [1, 2, true], [1, 3, false]]);
  assert.equal(returned.searchParams.get("episodeTrail"), "1:1,1:2");
  assert.equal(returned.searchParams.get("completed"), null, "halfway exit stays incomplete");
});

test("movie uses the same player shell with a TMDB movie URL and returns to Watch", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&name=Fight%20Club" });
  assert.equal(app.get("player-frame").src, "https://yapgrid.com/embed/movie/550");
  assert.equal(app.get("player-frame").sourceChanges, 1);
  assert.equal(app.get("show-title").textContent, "Fight Club");
  assert.equal(app.get("player-loading").textContent, "Opening movie…");
  for (const id of ["previous-episode", "episodes", "next-episode"])
    assert.equal(app.get(id).hidden, true);
  assert.equal(app.get("subtitles").disabled, false);
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "play-pause");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "recover-provider", "movie focus can reach the player actions");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "provider-choice");
  app.get("player-frame").fire("load");
  assert.equal(app.get("player-loading").hidden, true);
  app.key("Backspace");
  app.key("Backspace");
  assert.deepEqual(app.navigation, [previewOrigin.replace("video-lab-preview", "universal-search-preview")
    + "/?return=1&type=movie&id=550"]);
});

test("movie provider failure and invalid ID do not claim playback", () => {
  const app = setup({ search: "?type=movie&id=550&from=search" });
  app.advance(12000);
  assert.match(app.get("player-loading").textContent, /taking longer/);
  app.get("player-frame").fire("error");
  assert.match(app.get("player-loading").textContent, /could not load/);
  assert.equal(app.get("player-loading").hidden, false);
  const invalid = setup({ search: "?type=movie&id=0&from=search" });
  assert.equal(invalid.get("player-frame").sourceChanges, 0);
  assert.match(invalid.get("player-loading").textContent, /Invalid movie ID/);
});

test("movie provider list selects VidBolt and Vidy by D-pad", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&name=Fight%20Club" });
  assert.equal(app.get("player-frame").src, "https://yapgrid.com/embed/movie/550");
  app.key("ArrowDown");
  app.key("ArrowDown");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "provider-choice");
  chooseProvider(app, "VidBolt");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.equal(app.get("provider-choice").textContent, "Provider: VidBolt");
  assert.equal(app.get("unload-provider").hidden, true);
  assert.equal(app.get("recover-provider").hidden, false);
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "provider-choice");
  chooseProvider(app, "Vidy");
  assert.equal(app.get("player-frame").src, "https://www.vidy.st/movie/550?autoplay=true&nextEpisode=false&episodeSelector=false&autoplayNextEpisode=false");
  assert.equal(app.get("provider-choice").textContent, "Provider: Vidy");
  assert.equal(app.get("unload-provider").hidden, false);
  assert.equal(app.get("recover-provider").hidden, false);
  assert.equal(app.get("play-pause").disabled, false);
});

test("Stellar virtual controls remain reachable but iframe load alone never records progress", () => {
  const app = setup({ search: "?type=movie&id=155&provider=stellar&from=search" });
  assert.equal(app.get("player-frame").src,
    "https://stellar.rip/en/watch/embed/movie/155?autoPlay=true&nextButton=false&autoNext=false");
  assert.equal(app.get("play-pause").disabled, false);
  assert.equal(app.get("rewind").disabled, false);
  assert.equal(app.get("forward").disabled, false);
  assert.equal(app.get("subtitles").disabled, true);
  app.get("player-frame").fire("load");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "play-pause");
  app.get("diagnostics-open").click();
  assert.match(app.get("diag-experimental").textContent, /Iframe loaded; player initialization and video unverified/);
  assert.match(app.get("diag-experimental").textContent, /Host play, pause, and seek are undocumented/);
});

test("Stellar progress is identity checked and a switched provider ignores the old iframe", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=155&provider=stellar", progressStorage: saved });
  const old = app.get("player-frame");
  app.message({ type: "PLAYER_EVENT", data: { event: "timeupdate", currentTime: 31, duration: 7200,
    tmdbId: 155, mediaType: "movie" } },
    "https://stellar.rip", old.contentWindow);
  app.key("ArrowDown");
  app.get("diagnostics-open").click();
  assert.match(app.get("diag-experimental").textContent, /31s/);
  app.key("Backspace");
  chooseProvider(app, "Vidy");
  assert.notEqual(app.get("player-frame"), old);
  app.message({ type: "PLAYER_EVENT", data: { event: "timeupdate", currentTime: 99, duration: 7200 } },
    "https://stellar.rip", old.contentWindow);
  app.key("ArrowDown");
  app.get("diagnostics-open").click();
  assert.doesNotMatch(app.get("diag-experimental").textContent, /99s/);
  assert.equal(saved.read().items[0].position, 31);
});

test("Stellar virtual pause stops iframe and verifies resume before advancing progress", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=155&provider=stellar", progressStorage: saved });
  const report = (time, source = app.get("player-frame").contentWindow) => app.message({ type: "PLAYER_EVENT",
    data: { event: "timeupdate", currentTime: time, duration: 7200,
      tmdbId: 155, mediaType: "movie" } }, "https://stellar.rip", source);
  app.get("player-frame").fire("load");
  report(120);
  app.key("ArrowDown");
  app.get("play-pause").click();
  const old = app.get("player-frame");
  assert.equal(old.src, "about:blank");
  assert.equal(app.get("play-pause-label").textContent, "Resume");
  assert.equal(saved.read().items[0].position, 120);
  app.get("play-pause").click();
  assert.match(app.get("player-frame").src, /startAt=120/);
  assert.notEqual(app.get("player-frame"), old);
  report(10, old.contentWindow);
  assert.equal(saved.read().items[0].position, 120, "retired iframe cannot alter progress");
  report(5);
  assert.equal(saved.read().items[0].position, 120, "restart pre-roll is not saved");
  report(122);
  assert.equal(app.get("command-status").textContent, "");
  assert.equal(app.get("play-pause-label").textContent, "Pause");
});

test("Vidy timestamp seek requires confirmation and failed reload leaves controls available", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=550&provider=vidy", progressStorage: saved });
  const report = time => app.message(JSON.stringify({ type: "PLAYER_EVENT", data: {
    event: "timeupdate", currentTime: time, duration: 7200, id: "550", mediaType: "movie" } }),
    "https://www.vidy.st");
  app.get("player-frame").fire("load");
  report(100);
  app.key("ArrowDown");
  app.get("forward").click();
  assert.match(app.get("player-frame").src, /progress=110/);
  assert.equal(saved.read().items[0].position, 100);
  report(1);
  assert.equal(saved.read().items[0].position, 100);
  app.advance(25000);
  assert.equal(app.get("player-frame").src, "about:blank");
  if (app.state() === "PLAYBACK_HIDDEN") app.key("ArrowUp"); // Hidden overlays render when shown.
  assert.equal(app.get("play-pause-label").textContent, "Resume");
  assert.notEqual(app.get("provider-choice").disabled, true);
  assert.notEqual(app.get("recover-provider").disabled, true);
  assert.notEqual(app.get("watch-exit").disabled, true);
  assert.equal(saved.read().items[0].position, 100);
});

test("virtual pause retains focus through Reload and provider switching", () => {
  const saved = progressStorage();
  const app = setup({ search: "?showId=1399&season=1&episode=1&provider=stellar", progressStorage: saved });
  app.get("player-frame").fire("load");
  app.message({ type: "PLAYER_EVENT", data: { event: "timeupdate", currentTime: 300,
    duration: 3600, tmdbId: 1399, mediaType: "tv", season: 1, episode: 1 } }, "https://stellar.rip");
  app.key("ArrowDown");
  app.get("play-pause").click();
  assert.equal(app.get("player-frame").src, "about:blank");
  app.get("recover-provider").click();
  assert.equal(app.get("player-frame").src, "about:blank", "Reload keeps virtual pause stopped");
  assert.equal(app.document.activeElement.id, "recover-provider");
  chooseProvider(app, "VidBolt");
  assert.match(app.get("player-frame").src, /vidbolt\.xyz\/tv\/1399\/1\/1/);
  assert.equal(saved.read().items[0].identity, "tv:1399:1:1");
  assert.equal(saved.read().items[0].position, 300);
  assert.equal(app.document.activeElement.id, "provider-choice");
});

test("virtual paused seek uses Horizon escalation without moving stored checkpoint", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=155&provider=stellar", progressStorage: saved });
  const report = time => app.message({ type: "PLAYER_EVENT", data: { event: "timeupdate",
    currentTime: time, duration: 7200, tmdbId: 155, mediaType: "movie" } }, "https://stellar.rip");
  app.get("player-frame").fire("load"); report(1200);
  app.key("ArrowDown"); app.get("play-pause").click();
  app.get("forward").focus();
  for (let i = 0; i < 5; i += 1) app.key("ArrowRight");
  assert.equal(app.get("forward-label").textContent, "+10m");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.equal(saved.read().items[0].position, 1200);
  app.get("play-pause").click();
  assert.match(app.get("player-frame").src, /startAt=1800/);
  report(1802);
  assert.equal(app.get("command-status").textContent, "");
  assert.equal(saved.read().items[0].position, 1200,
    "target is not a progress checkpoint until playback advances and a write is due");
});

test("VidZen commands use exact origin and require player state confirmation", () => {
  const app = setup({ search: "?type=movie&id=155&provider=vidzen" });
  app.get("player-frame").fire("load");
  assert.equal(app.posted.at(-1).data.command, "getStatus");
  assert.equal(app.posted.at(-1).origin, "https://vidzen.fun");
  app.message({ type: "vidzen:status", currentTime: 120, duration: 7200, paused: false }, "https://vidzen.fun");
  app.key("ArrowDown");
  app.get("play-pause").click();
  assert.equal(app.posted.at(-1).data.command, "pause");
  app.message({ type: "vidzen:status", currentTime: 120, duration: 7200, paused: true }, "https://vidzen.fun");
  assert.equal(app.get("command-status").textContent, "");
  app.get("play-pause").click();
  assert.equal(app.posted.at(-1).data.command, "play");
  app.message({ type: "vidzen", event: "play", currentTime: 120, duration: 7200 }, "https://vidzen.fun");
  assert.equal(app.get("command-status").textContent, "");
  app.get("forward").click();
  assert.equal(app.posted.at(-1).data.command, "seek");
  assert.equal(app.posted.at(-1).data.time, 130);
  app.message({ type: "vidzen", event: "timeupdate", currentTime: 130, duration: 7200 }, "https://vidzen.fun");
  assert.equal(app.get("command-status").textContent, "");
});

test("VidZen Server menu preserves a verified checkpoint and rejects stale events", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=155&provider=vidzen&from=search",
    progressStorage: saved });
  const old = app.get("player-frame");
  old.fire("load");
  app.message({ type: "vidzen:status", currentTime: 120, duration: 7200,
    paused: false }, "https://vidzen.fun", old.contentWindow);
  app.key("ArrowDown");
  app.get("vidzen-server").click();
  assert.equal(app.get("vidzen-server-menu").hidden, false);
  assert.equal(app.get("vidzen-server-options").children.length, 5);
  assert.match(app.get("vidzen-server-options").children[0].textContent, /Auto.*✓/);
  app.key("Escape");
  assert.equal(app.document.activeElement.id, "vidzen-server");
  app.get("vidzen-server").click();
  app.get("vidzen-server-options").children[1].click();
  assert.equal(app.get("vidzen-server-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "vidzen-server");
  assert.match(app.get("player-frame").src, /movie\/155\?autoPlay=true&server=hyperion&startAt=120/);
  assert.notEqual(app.get("player-frame"), old);
  app.message({ type: "vidzen", event: "timeupdate", currentTime: 900,
    duration: 7200 }, "https://vidzen.fun", old.contentWindow);
  assert.equal(saved.read().items[0].position, 120);
  app.message({ type: "vidzen", event: "timeupdate", currentTime: 2,
    duration: 7200 }, "https://vidzen.fun");
  assert.equal(saved.read().items[0].position, 120);
  app.message({ type: "vidzen", event: "timeupdate", currentTime: 122,
    duration: 7200 }, "https://vidzen.fun");
  assert.equal(app.get("command-status").textContent, "");
  app.get("player-frame").fire("load");
  app.message({ type: "vidzen:status", currentTime: 123, duration: 7200,
    paused: false }, "https://vidzen.fun");
  app.get("play-pause").click();
  assert.equal(app.posted.at(-1).data.command, "pause", "direct commands survive the server reload");
  app.message({ type: "vidzen:status", currentTime: 123, duration: 7200,
    paused: true }, "https://vidzen.fun");
  app.get("vidzen-server").click();
  const frame = app.get("player-frame"), src = frame.src;
  app.get("vidzen-server-options").children[1].click();
  assert.equal(app.get("player-frame"), frame, "selecting active server does not reload");
  assert.equal(frame.src, src);
  app.get("vidzen-server").click();
  app.get("player-shell").click();
  assert.equal(app.get("vidzen-server-menu").hidden, true, "outside click dismisses Server menu");
  assert.equal(app.document.activeElement.id, "vidzen-server");
});

test("VidZen Server menu keeps exact TV episode and failed confirmation recoverable", () => {
  const app = setup({ search: "?showId=1399&season=1&episode=1&provider=vidzen&from=search" });
  app.get("player-frame").fire("load");
  app.message({ type: "vidzen:status", currentTime: 300, duration: 3600,
    paused: false }, "https://vidzen.fun");
  app.key("ArrowDown"); app.get("vidzen-server").click();
  app.key("ArrowDown"); app.key("Enter");
  assert.match(app.get("player-frame").src, /\/tv\/1399\/1\/1\?autoPlay=true&server=hyperion&startAt=300/);
  app.advance(25000);
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.match(app.get("player-loading").textContent, /could not switch to the requested server/i);
  assert.notEqual(app.get("provider-choice").disabled, true);
  assert.notEqual(app.get("recover-provider").disabled, true);
  assert.notEqual(app.get("watch-exit").disabled, true);
});

test("VidZen server switch preserves playable video on checkpoint timeout and keeps direct controls", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidzen&from=search" });
  app.get("player-frame").fire("load");
  app.message({ type: "vidzen:status", currentTime: 120, duration: 7200,
    paused: false }, "https://vidzen.fun");
  app.key("ArrowDown");
  app.get("vidzen-server").click();
  app.get("vidzen-server-options").children[4].click();
  assert.match(app.get("player-frame").src, /movie\/550\?autoPlay=true&server=jupiter&startAt=120/);
  assert.equal(app.get("command-status").textContent, "");
  app.get("player-frame").fire("load");
  app.message({ type: "vidzen:status", currentTime: 2, duration: 7200,
    paused: false }, "https://vidzen.fun");
  assert.equal(app.posted.at(-1).data.command, "seek", "restore seek fires even while server switch is pending");
  assert.equal(app.posted.at(-1).data.time, 120);
  app.advance(15000);
  app.message({ type: "vidzen", event: "timeupdate", currentTime: 17, duration: 7200 }, "https://vidzen.fun");
  app.advance(10000);
  assert.notEqual(app.get("player-frame").src, "about:blank", "playable video is not terminated on 25s timeout");
  assert.equal(app.get("command-status").textContent, "");
  app.key("ArrowDown");
  app.get("play-pause").click();
  assert.equal(app.posted.at(-1).data.command, "pause", "direct play/pause survives 25s timeout");
});

test("all visible providers share D-pad access to Provider, Reload, and Exit", () => {
  for (const provider of ["yapgrid", "vidbolt", "vidy", "stellar", "embedwave", "apiplayer", "vidzen"]) {
    const app = setup({ search: `?type=movie&id=550&provider=${provider}&from=search` });
    app.key("ArrowDown");
    assert.equal(app.document.activeElement.id,
      ["embedwave", "apiplayer"].includes(provider) ? "provider-choice" : "play-pause", provider);
    app.key("ArrowDown");
    assert.equal(app.document.activeElement.id, "recover-provider", provider);
    app.key("ArrowLeft");
    if (provider === "vidzen") app.key("ArrowLeft");
    assert.equal(app.document.activeElement.id, "provider-choice", provider);
    app.key("Enter");
    assert.equal(app.get("provider-menu").hidden, false, provider);
    app.key("Escape");
    assert.equal(app.document.activeElement.id, "provider-choice", provider);
    app.key("ArrowRight");
    if (provider === "vidzen") app.key("ArrowRight");
    assert.equal(app.document.activeElement.id, "recover-provider", provider);
    for (let step = 0; step < 12 && app.document.activeElement.id !== "watch-exit"; step += 1)
      app.key("ArrowRight");
    assert.equal(app.document.activeElement.id, "watch-exit", provider);
  }
});

test("Watch opens VidBolt, pointer reveals controls, and Exit returns to Watch", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.equal(app.get("player-shell").classList.contains("watch-player"), true);
  assert.equal(app.get("watch-exit").hidden, false);
  app.get("player-shell").click();
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "recover-provider");
  app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "watch-exit");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.match(app.navigation[0], /horizon-universal-search-preview.*return=1&type=movie&id=550/);
});

test("desktop Watch auto-hides Horizon controls and blocks native iframe clicks", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt", desktop: true });
  assert.equal(app.get("player-shell").classList.contains("watch-desktop"), true);
  assert.equal(app.get("remote-capture").tabIndex, -1);
  assert.match(css, /#player-frame \{[^}]*pointer-events: none/);
  assert.doesNotMatch(css, /\.watch-desktop #player-frame \{ pointer-events: auto/);
  assert.match(css, /\.player-shell\.watch-player #remote-capture \{ pointer-events: none/);
  assert.match(css, /\.overlay\.is-visible \{[^}]*pointer-events: auto/);
  assert.match(css, /\.player-shell\.watch-desktop \.test-row \{ flex-wrap: wrap; \}/);
  assert.doesNotMatch(html, /id="desktop-controls-toggle"/);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.get("play-pause").click();
  assert.equal(app.posted.at(-1).data.type, "play", "Horizon mouse control still sends VidBolt play");
  app.advance(10000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN", "idle playback hides desktop controls");
  app.get("player-shell").fire("pointermove");
  assert.equal(app.state(), "CONTROLS_VISIBLE", "pointer movement restores controls");
  app.get("provider-choice").click();
  assert.equal(app.state(), "SUBMENU_OPEN", "provider list opens over the visible control row");
  app.get("provider-options").children[1].click();
  assert.equal(app.state(), "CONTROLS_VISIBLE", "selection closes the list");
  assert.equal(app.get("player-frame").src, "https://www.vidy.st/movie/550?autoplay=true&nextEpisode=false&episodeSelector=false&autoplayNextEpisode=false");
});

test("desktop Watch fullscreen lives in the control row, keeps the iframe, and consumes Escape", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt", desktop: true });
  const frame = app.get("player-frame"), changes = frame.sourceChanges;
  assert.match(html, /id="recover-provider"[\s\S]*id="watch-fullscreen"[\s\S]*id="watch-exit"/);
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "watch-fullscreen", "D-pad reaches Fullscreen from Recover");
  app.key("Enter");
  assert.equal(app.document.fullscreenElement, app.get("player-shell"));
  assert.equal(app.get("watch-fullscreen").textContent, "Exit Fullscreen");
  assert.equal(app.get("watch-fullscreen").getAttribute("aria-pressed"), "true");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.key("Escape").prevented, true);
  assert.equal(app.document.fullscreenElement, null);
  assert.equal(app.navigation.length, 0);
  assert.equal(app.get("player-frame"), frame);
  assert.equal(frame.sourceChanges, changes);
  app.get("watch-fullscreen").click();
  app.document.fullscreenElement = null;
  app.document.fire("fullscreenchange");
  assert.equal(app.get("watch-fullscreen").textContent, "Fullscreen");
  assert.equal(app.get("watch-fullscreen").getAttribute("aria-pressed"), "false");
  assert.equal(app.get("command-status").textContent, "");
  assert.equal(app.key("Escape").prevented, true, "browser Escape does not also exit Watch");
  assert.equal(app.navigation.length, 0);
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "watch-exit", "D-pad reaches Exit after Fullscreen");
});

test("desktop Watch reports unavailable or rejected fullscreen without replacing the player", async () => {
  const unsupported = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt",
    desktop: true, fullscreenOutcome: "unsupported" });
  assert.equal(unsupported.get("watch-fullscreen").disabled, true);
  unsupported.key("ArrowDown"); unsupported.key("ArrowRight"); unsupported.key("ArrowRight"); unsupported.key("ArrowRight"); unsupported.key("ArrowRight");
  assert.equal(unsupported.document.activeElement.id, "watch-exit", "disabled Fullscreen is skipped");
  const rejected = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt",
    desktop: true, fullscreenOutcome: "reject" });
  const frame = rejected.get("player-frame");
  rejected.get("watch-fullscreen").click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(rejected.get("command-status").textContent, /blocked by the browser/);
  assert.equal(rejected.get("player-frame"), frame);
  assert.equal(rejected.document.fullscreenElement, null);
});

test("Watch Fullscreen remains hidden on Vizio and standalone Video Lab routes", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  assert.equal(app.get("watch-fullscreen").hidden, true);
  assert.equal(app.get("player-shell").classList.contains("watch-desktop"), false);
  app.get("player-shell").click();
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  const lab = setup({ search: "?type=movie&id=550&provider=vidbolt", desktop: true });
  assert.equal(lab.get("watch-fullscreen").hidden, true);
  assert.equal(lab.get("player-shell").classList.contains("watch-desktop"), false);
});

test("desktop Watch removes the native VidBolt focus trial while Vizio keeps it", () => {
  const desktop = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt", desktop: true });
  desktop.get("diagnostics-open").click();
  assert.equal(desktop.get("vidbolt-native-focus").hidden, true);
  desktop.key("ArrowDown"); desktop.key("ArrowLeft");
  assert.equal(desktop.document.activeElement.id, "vidbolt-stop", "diagnostic navigation skips native focus");
  desktop.get("vidbolt-native-focus").click();
  assert.equal(desktop.state(), "DIAGNOSTICS_OPEN");
  const tv = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  tv.get("player-shell").click(); tv.get("diagnostics-open").click();
  assert.equal(tv.get("vidbolt-native-focus").hidden, false);
});

test("Watch provider switch remains explicit and Space exposes VidBolt Play", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  const space = app.key(" ");
  assert.equal(space.prevented, true);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  chooseProvider(app, "Vidy");
  assert.equal(app.get("player-frame").src, "https://www.vidy.st/movie/550?autoplay=true&nextEpisode=false&episodeSelector=false&autoplayNextEpisode=false");
  assert.equal(app.get("provider-choice").textContent, "Provider: Vidy");
  assert.equal(app.get("watch-exit").hidden, false);
});

test("Watch offers a deliberate Play request after iframe load when autoplay readiness is missing", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.get("player-shell").click();
  app.get("play-pause").click();
  assert.deepEqual(JSON.parse(JSON.stringify(app.posted.at(-1))),
    { data: { type: "play" }, origin: "https://vidbolt.xyz" });
  assert.equal(app.get("command-status").textContent, "");
});

test("Watch Episode List returns to the selected TV episode in Watch", () => {
  const app = setup({ search: "?showId=1396&season=1&episode=2&sub=off&from=search&provider=vidbolt" });
  app.key("ArrowDown"); app.get("episodes").focus(); app.key("Enter");
  assert.equal(app.navigation[0],
    "https://horizon-universal-search-preview.ali-al-anbari.workers.dev/?return=1&episodes=1&showId=1396&season=1&episode=2&sub=off");
});

test("Watch YapGrid reports a stalled bridge preparation without blocking provider switching", () => {
  const app = setup({ search: "?type=movie&id=550&from=search", adapter: {
    open() { return new Promise(() => {}); }, close() {}, send() { return new Promise(() => {}); },
  } });
  app.key("ArrowDown");
  app.advance(5000);
  assert.match(app.get("command-status").textContent, /Player Bridge is unavailable/);
  app.key("ArrowDown");
  chooseProvider(app, "VidBolt");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
});

test("YapGrid Reload Player replaces only its iframe and retains movie or exact TV URL", () => {
  for (const [search, expected] of [
    ["?type=movie&id=550", "https://yapgrid.com/embed/movie/550"],
    ["?sub=on", baseUrl + "?lang=en"],
    ["?sub=off", baseUrl + "?sub_url=" + encodeURIComponent(previewOrigin + "/empty.vtt")
      + "&sub_lang=en&sub_label=Off"],
  ]) {
    const app = setup({ search });
    const oldFrame = app.get("player-frame");
    assert.equal(oldFrame.src, expected);
    app.key("ArrowDown");
    app.get("recover-provider").focus();
    assert.equal(app.document.activeElement.id, "recover-provider");
    app.key("Enter");
    assert.equal(oldFrame.src, "about:blank");
    assert.notEqual(app.get("player-frame"), oldFrame);
    assert.equal(app.get("player-frame").src, expected);
    assert.equal(app.document.activeElement.id, "recover-provider");
    assert.equal(app.get("command-status").textContent, "");
    assert.deepEqual(app.navigation, []);
    app.key("Backspace");
    assert.equal(app.state(), "PLAYBACK_HIDDEN");
  }
});

test("YapGrid and VidBolt render the same control rows and D-pad targets", () => {
  const paths = [
    ["play-pause", []], ["rewind", ["ArrowLeft"]], ["forward", ["ArrowRight"]],
    ["previous-episode", ["ArrowLeft", "ArrowDown"]],
    ["episodes", ["ArrowLeft", "ArrowDown", "ArrowRight"]],
    ["next-episode", ["ArrowRight", "ArrowDown"]],
    ["provider-choice", ["ArrowDown", "ArrowLeft"]],
    ["recover-provider", ["ArrowDown"]],
  ];
  const ids = paths.map(item => item[0]);
  for (const [provider, search] of [["YapGrid", "?sub=on"], ["VidBolt", "?sub=on&provider=vidbolt"]]) {
    const sample = setup({ search });
    assert.equal(sample.get("experimental-controls").hidden, true, provider);
    assert.equal(sample.get("unload-provider").hidden, true, provider);
    assert.deepEqual(ids.filter(id => !sample.get(id).hidden), ids, provider);
    if (provider === "VidBolt") {
      sample.key("ArrowUp");
      sample.message({ type: "timeupdate", time: 6.31 }, "https://vidbolt.xyz");
      assert.equal(sample.get("provider-telemetry").classList.contains("is-visible"), false);
      assert.equal(sample.get("play-pause-label").textContent, "Play / Pause");
    }
    for (const [target, keys] of paths) {
      const app = setup({ search });
      app.key("ArrowDown");
      for (const key of keys) app.key(key);
      assert.equal(app.document.activeElement.id, target, provider + " → " + target);
      assert.equal(app.get(target).tabIndex, 0, provider + " → " + target);
      assert.equal(app.state(), "CONTROLS_VISIBLE");
      app.key("Backspace");
      assert.equal(app.state(), "PLAYBACK_HIDDEN", provider + " Back from " + target);
    }
  }
  assert.match(html, /class="control-row primary"[^>]*>[\s\S]*id="rewind"[\s\S]*id="play-pause"[\s\S]*id="forward"/);
  assert.match(css, /\.primary #play-pause \{[^}]*border: 3px solid #fff/);
});

test("minimal control grouping keeps subtitles and Exit outside the main action row", () => {
  const secondary = html.match(/class="control-row secondary"[\s\S]*?<\/div>/)[0];
  const utility = html.match(/class="control-row test-row utility-row"[\s\S]*?<\/div>/)[0];
  for (const id of ["previous-episode", "episodes", "next-episode", "provider-choice",
    "recover-provider"]) assert.match(secondary, new RegExp('id="' + id + '"'));
  for (const id of ["subtitles", "diagnostics-open", "watch-fullscreen", "watch-exit"])
    assert.match(utility, new RegExp('id="' + id + '"'));
  assert.doesNotMatch(secondary, /id="(?:subtitles|watch-exit|diagnostics-open)"/);
  const bolt = setup({ search: "?sub=off&provider=vidbolt" });
  assert.equal(bolt.get("subtitles").hidden, false, "Horizon captions are available for VidBolt");
  const yap = setup({ search: "?sub=off" });
  assert.equal(yap.get("subtitles").hidden, false, "YapGrid subtitle setting remains reachable");
});

test("VidBolt subtitle menu is D-pad accessible, defaults Off, adjusts timing, and keeps focus", async () => {
  const fixture = readFileSync(new URL("./fixtures/south-park-s15e7-demo.srt", import.meta.url), "utf8");
  const app = setup({ search: "?showId=2190&season=15&episode=7&provider=vidbolt",
    subtitleFetch: async () => ({ ok: true, json: async () => ({ text: fixture, release: "Local test fixture" }) }) });
  assert.equal(app.get("subtitle-mode").textContent, "OFF");
  app.key("ArrowUp");
  app.get("subtitles").focus();
  app.key("Enter");
  assert.equal(app.state(), "SUBMENU_OPEN");
  assert.equal(app.document.activeElement.id, "independent-subtitle-off");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(app.get("independent-subtitle-status").textContent, /English available/);
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "independent-subtitle-english");
  app.key("Enter");
  assert.equal(app.get("subtitle-mode").textContent, "EN");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("independent-subtitle-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "subtitles");
  app.key("Enter");
  assert.equal(app.document.activeElement.id, "independent-subtitle-english");
  app.key("ArrowDown"); app.key("ArrowRight");
  assert.match(app.get("independent-subtitle-offset").textContent, /\+0\.5s/);
  assert.equal(app.document.activeElement.id, "independent-subtitle-offset");
  // OK on timing control resets to 0.0s
  app.key("Enter");
  assert.match(app.get("independent-subtitle-offset").textContent, /0\.0s/);
  assert.equal(app.document.activeElement.id, "independent-subtitle-offset");
  // Left on timing control advances delay by -0.5s
  app.key("ArrowLeft");
  assert.match(app.get("independent-subtitle-offset").textContent, /-0\.5s/);
  assert.equal(app.document.activeElement.id, "independent-subtitle-offset");
  // Held navigation can move past the former -10.0s limit
  for (let i = 0; i < 25; i++) app.key("ArrowLeft");
  assert.match(app.get("independent-subtitle-offset").textContent, /-13\.0s/);
  assert.equal(app.document.activeElement.id, "independent-subtitle-offset");
  // OK resets the timing to 0.0s
  app.key("Enter");
  assert.match(app.get("independent-subtitle-offset").textContent, /0\.0s/);
  assert.equal(app.document.activeElement.id, "independent-subtitle-offset");
  // Seeking was never triggered inside the submenu
  app.key("Backspace");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "subtitles");
  assert.equal(app.navigation.length, 0);
  app.key("Enter"); app.key("ArrowUp"); app.key("Enter");
  assert.equal(app.get("subtitle-mode").textContent, "OFF");
  assert.equal(app.get("independent-subtitle-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "subtitles");
});

test("VidBolt movie can open Horizon subtitles without changing playback", async () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt" });
  const frame = app.get("player-frame"), changes = frame.sourceChanges;
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.state(), "SUBMENU_OPEN");
  assert.match(app.get("independent-subtitle-status").textContent, /not configured/);
  assert.equal(app.get("subtitle-mode").textContent, "OFF");
  assert.equal(frame.sourceChanges, changes);
  app.key("ArrowDown"); app.key("Enter");
  assert.equal(app.state(), "SUBMENU_OPEN", "unavailable English cannot appear selected");
  assert.equal(app.get("subtitle-mode").textContent, "OFF");
  app.key("Backspace");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
});

test("subtitle menu distinguishes absence from authentication and service failures", async () => {
  for (const [code, expected] of [
    ["subtitle_unavailable", /No English subtitles available/],
    ["not_authorized", /Video Lab needs its own pairing/],
    ["subdl_auth_failed", /rejected the server credential/],
    ["subdl_unavailable", /SubDL search failed/],
    ["download_unavailable", /Subtitle download failed/],
    ["unsupported_subtitle", /Subtitle file could not be read/],
  ]) {
    const app = setup({ search: "?type=movie&id=155&provider=vidbolt",
      subtitleFetch: async () => ({ ok: false, json: async () => ({ code }) }) });
    app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
    await new Promise(resolve => setImmediate(resolve));
    assert.match(app.get("independent-subtitle-status").textContent, expected);
    assert.equal(app.get("subtitle-mode").textContent, "OFF");
  }
});

test("unpaired subtitle menu opens existing Video Lab setup and preserves episode return", async () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const search = "?showId=2190&season=15&episode=7&provider=vidbolt&from=search";
  const app = setup({ search, subtitleSessionStorage: storage,
    subtitleFetch: async () => ({ ok: false, json: async () => ({ code: "not_authorized" }) }) });
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.get("independent-subtitle-setup").hidden, false);
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "independent-subtitle-setup");
  app.key("Enter");
  assert.equal(app.navigation.at(-1), "player-setup.html");
  assert.equal(values.get("horizon_video_lab_pair_return_v1"), "player-overlay.html" + search);
});

test("existing setup returns to the selected episode after pairing", async () => {
  const source = readFileSync(new URL("../video-lab/player-setup.js", import.meta.url), "utf8");
  const values = new Map([["horizon_video_lab_pair_return_v1",
    "/player-overlay.html?showId=2190&season=15&episode=7&provider=vidbolt"]]);
  const events = {};
  const nodes = Object.fromEntries(["start", "code", "status", "continue"].map(id => [id, {
    hidden: true, textContent: "", href: "player-overlay.html",
    addEventListener(name, callback) { events[id + ":" + name] = callback; }, focus() {},
  }]));
  const context = {
    document: { getElementById: id => nodes[id] },
    sessionStorage: { getItem: key => values.get(key) || null,
      removeItem: key => values.delete(key) },
    location: { origin: previewOrigin, href: previewOrigin + "/player-setup" }, URL,
    fetch: async () => ({ ok: true, json: async () => ({ state: "paired" }) }),
    window: { addEventListener() {} },
  };
  runInNewContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.continue.href, "/player-overlay.html?showId=2190&season=15&episode=7&provider=vidbolt");
  assert.equal(nodes.continue.hidden, false);
  events["continue:click"]();
  assert.equal(values.has("horizon_video_lab_pair_return_v1"), false);
});

test("valid Video Lab pairing rotates asynchronously after subtitle lookup", async () => {
  const requests = [];
  const app = setup({ search: "?showId=2190&season=15&episode=7&provider=vidbolt",
    subtitleFetch: async () => ({ ok: false, json: async () => ({ code: "subtitle_unavailable" }) }),
    sessionFetch: async (url, options) => {
      requests.push([url, options]);
      return { ok: true, json: async () => ({ state: "paired", rotationDue: true }) };
    } });
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(([url]) => url), ["api/pair/session", "api/pair/rotate"]);
  assert.equal(requests[0][1].credentials, "same-origin");
  assert.equal(requests[1][1].headers["X-Horizon-Action"], "pair");
  assert.equal(app.state(), "SUBMENU_OPEN");
});

test("explicit VidBolt subtitle choice transfers to the next episode, then a fresh session is Off", async () => {
  const values = new Map();
  const subtitleSessionStorage = { getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const fixture = readFileSync(new URL("./fixtures/south-park-s15e7-demo.srt", import.meta.url), "utf8");
  const subtitleFetch = async () => ({ ok: true, json: async () => ({ text: fixture }) });
  const first = setup({ search: "?showId=2190&season=15&episode=7&provider=vidbolt",
    subtitleFetch, subtitleSessionStorage });
  first.key("ArrowUp"); first.get("subtitles").focus(); first.key("Enter");
  await new Promise(resolve => setImmediate(resolve));
  first.key("ArrowDown"); first.key("Enter");
  first.get("episodes").focus(); first.key("Enter");
  assert.ok(values.has("horizon_subtitle_transfer_v1"));
  const next = setup({ search: "?showId=2190&season=15&episode=8&provider=vidbolt",
    subtitleFetch, subtitleSessionStorage, referrer: previewOrigin + "/episode-list-placeholder.html" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(next.get("subtitle-mode").textContent, "EN");
  assert.equal(values.size, 0, "transfer is consumed once");
  const fresh = setup({ search: "?showId=2190&season=15&episode=8&provider=vidbolt",
    subtitleFetch, subtitleSessionStorage });
  assert.equal(fresh.get("subtitle-mode").textContent, "OFF");
});

test("VidBolt captions reject short ad timelines and untrusted source messages", async () => {
  const fixture = readFileSync(new URL("./fixtures/south-park-s15e7-demo.srt", import.meta.url), "utf8");
  const app = setup({ search: "?showId=2190&season=15&episode=7&provider=vidbolt",
    subtitleFetch: async () => ({ ok: true, json: async () => ({ text: fixture }) }) });
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await new Promise(resolve => setImmediate(resolve));
  app.key("ArrowDown"); app.key("Enter");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 5, duration: 22 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 5.5, duration: 22 }, "https://vidbolt.xyz");
  assert.equal(app.get("horizon-caption-text").hidden, true);
  app.message({ type: "timeupdate", time: 5.6, duration: 1800 }, "https://evil.example");
  assert.equal(app.get("horizon-caption-text").hidden, true);
  app.message({ type: "timeupdate", time: 5.6, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 6, duration: 1800 }, "https://vidbolt.xyz");
  assert.equal(app.get("horizon-caption-text").hidden, false);
  assert.match(app.get("horizon-caption-text").textContent, /Local subtitle/);
});

test("provider switching keeps controls for VidBolt and disables unsupported lab controls", () => {
  const app = setup({ search: "?type=movie&id=550" });
  const primary = ["rewind", "play-pause", "forward"].map(id => app.get(id));
  for (const name of ["VidBolt", "Vidy"]) {
    app.key("ArrowDown"); app.get("provider-choice").focus(); chooseProvider(app, name);
    assert.equal(app.get("provider-choice").textContent, "Provider: " + name);
    assert.deepEqual(["rewind", "play-pause", "forward"].map(id => app.get(id)), primary);
    assert.equal(app.get("experimental-controls").hidden, true);
    app.key("ArrowDown");
    assert.equal(app.document.activeElement.id, "provider-choice");
    app.key("Backspace");
  }
});

test("VidFast errors stay on the selected provider until the user switches", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/movie/550");
  app.get("player-frame").fire("error");
  assert.match(app.get("player-loading").textContent, /could not load/);
  assert.equal(app.get("player-loading").hidden, false);
  app.key("ArrowDown");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "provider-choice");
  chooseProvider(app, "YapGrid");
  assert.equal(app.get("player-frame").src, "https://yapgrid.com/embed/movie/550");
});

test("VidFast warning banner is unobtrusive, and MEDIA_DATA / status messages do not falsely claim playback", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  assert.equal(app.get("player-loading").textContent, "Opening VidFast…");
  assert.equal(app.get("player-loading").classList.contains("is-warning"), false);

  // 12s timeout triggers Horizon warning banner
  app.advance(12000);
  assert.match(app.get("player-loading").textContent, /^Horizon warning: VidFast is taking longer/);
  assert.equal(app.get("player-loading").classList.contains("is-warning"), true);

  // MEDIA_DATA sync does not clear timeout banner or claim video playback
  app.message({ type: "MEDIA_DATA", data: { t550: { id: 550 } } }, "https://vidfast.vc");
  assert.match(app.get("command-status").textContent, /sync heartbeat received/);
  assert.equal(app.get("player-loading").hidden, false);

  // Status 404 reports stream error
  app.message({ event: "status", data: 404 }, "https://vidfast.vc");
  assert.match(app.get("player-loading").textContent, /status 404/);
  assert.equal(app.get("player-loading").classList.contains("is-warning"), true);

  // A provider play report after a stream error does not prove recovery.
  app.message({ type: "PLAYER_EVENT", data: { event: "play", currentTime: 0, duration: 100 } }, "https://vidfast.vc");
  assert.equal(app.get("player-loading").hidden, false);
  assert.match(app.get("screen-reader-status").textContent, /after a stream error/);
});

test("user-controlled Stop / Unload action frees VidFast iframe and focuses provider-choice", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/movie/550");
  app.key("ArrowDown");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "provider-choice");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "unload-provider");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.match(app.get("command-status").textContent, /unloaded/);
  assert.equal(app.document.activeElement.id, "provider-choice");
});

test("VidFast diagnostic selector reloads only with documented autoPlay and resets", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("Enter");
  assert.equal(app.state(), "DIAGNOSTICS_OPEN");
  assert.equal(app.get("vidfast-compat-controls").hidden, false);
  assert.equal(app.get("compat-controls").hidden, true);
  assert.match(app.get("diag-vidfast-mode").textContent, /Baseline/);
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "vidfast-autoplay");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/movie/550?autoPlay=true");
  assert.match(app.get("diag-vidfast-mode").textContent, /Explicit autoPlay=true/);
  app.get("player-frame").fire("load");
  assert.match(app.get("diag-frame-events").textContent, /iframe load/);
  app.message({ type: "MEDIA_DATA", data: { t550: { id: 550 } } }, "https://vidfast.vc");
  app.message({ event: "status", data: 500 }, "https://vidfast.vc");
  assert.match(app.get("diag-assessment").textContent, /stream status 500; autoplay cause is unestablished/);
  assert.equal(app.get("player-loading").hidden, false);
  app.key("ArrowRight"); app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/movie/550");
  assert.equal(app.get("diag-frame-events").textContent, "none observed");
  assert.match(app.get("diag-vidfast-mode").textContent, /Baseline/);
  assert.equal(app.posted.length, 0, "selector never sends postMessage Play");
});

test("temporary diagnostic panel is D-pad accessible and keeps Back and playback intact", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "diagnostics-open");
  app.key("Enter");
  assert.equal(app.state(), "DIAGNOSTICS_OPEN");
  assert.equal(app.document.activeElement.id, "diagnostics-close");
  assert.equal(app.get("diagnostics-panel").hidden, false);
  assert.match(app.get("diag-user-agent").textContent, /Mock Vizio Test/);
  assert.match(app.get("diag-media-source").textContent, /MSE fMP4 AVC\/AAC yes/);
  assert.match(app.get("diag-permissions").textContent, /autoplay; fullscreen; picture-in-picture/);
  app.message({ type: "PLAYER_EVENT", data: { event: "play", currentTime: 0, duration: 100 } }, "https://wrong.test");
  assert.equal(app.get("diag-events").textContent, "none received");
  app.message({ type: "PLAYER_EVENT", data: { event: "play", currentTime: 0, duration: 100 } }, "https://vidfast.vc");
  assert.match(app.get("diag-events").textContent, /play/);
  app.advance(3000);
  assert.match(app.get("diag-elapsed").textContent, /3s since iframe launch/);
  app.key("Backspace");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("diagnostics-panel").hidden, true);
  assert.equal(app.document.activeElement.id, "diagnostics-open");
  app.key("Backspace");
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
});

test("TV diagnostics are reachable without changing episode or sending Pico commands", () => {
  const sent = [];
  const app = setup({ adapter: { send(command) { sent.push(command); return Promise.resolve({ accepted: true }); } } });
  const original = app.get("player-frame").src;
  app.key("ArrowDown"); app.get("diagnostics-open").focus();
  assert.equal(app.document.activeElement.id, "diagnostics-open");
  app.key("Enter");
  assert.equal(app.state(), "DIAGNOSTICS_OPEN");
  assert.equal(app.get("player-frame").src, original);
  assert.deepEqual(sent, []);
  app.key("Backspace");
  assert.equal(app.document.activeElement.id, "diagnostics-open");
});

test("CineSrc is excluded from the experiment and never initializes", () => {
  const movieApp = setup({ search: "?type=movie&id=550&provider=cinesrc" });
  assert.equal(movieApp.get("player-frame").src, "https://yapgrid.com/embed/movie/550");
  assert.equal(movieApp.get("provider-choice").textContent, "Provider: YapGrid");

  const tvApp = setup({ search: "?showId=1396&season=1&episode=2&provider=cinesrc" });
  assert.match(tvApp.get("player-frame").src, /yapgrid\.com/);
  assert.equal(tvApp.get("provider-choice").textContent, "Provider: YapGrid");
});

test("iframe events and rejected direct-frame messages are distinct from VidFast events", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("Enter");
  app.get("player-frame").fire("load");
  assert.match(app.get("diag-frame-events").textContent, /iframe load/);
  assert.equal(app.get("diag-events").textContent, "none received");
  app.message({ type: "PLAYER_EVENT", data: { event: "play" } }, "https://wrong.test");
  app.message({ type: "unknown" }, "https://vidfast.vc");
  assert.equal(app.get("diag-events").textContent, "none received");
  assert.equal(app.get("diag-message-checks").textContent,
    "Direct-frame ignored: origin 1; envelope 1 (last: unknown)");
  app.message({ type: "PLAYER_EVENT", data: { event: "play", currentTime: 10, duration: 100 } }, "https://vidfast.vc");
  assert.match(app.get("diag-events").textContent, /play/);
  app.get("player-frame").fire("error");
  assert.match(app.get("diag-frame-events").textContent, /iframe load.*iframe error/);
  assert.doesNotMatch(app.get("diag-events").textContent, /iframe error/);
});

test("YapGrid diagnostics expose no CineSrc compatibility controls or URL changes", () => {
  const app = setup({ search: "?type=movie&id=550" });
  const original = app.get("player-frame").src;
  app.key("ArrowDown"); app.get("diagnostics-open").focus(); app.key("Enter");
  assert.equal(app.get("compat-controls").hidden, true);
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "diagnostics-close");
  assert.equal(app.get("player-frame").src, original);
  assert.equal(app.get("player-frame").sourceChanges, 1);
});

test("legacy VidFast route returns to YapGrid then enters VidBolt", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidfast" });
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/movie/550");
  app.key("ArrowDown"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "provider-choice");
  chooseProvider(app, "YapGrid");
  assert.equal(app.get("player-frame").src, "https://yapgrid.com/embed/movie/550");
  assert.equal(app.get("provider-choice").textContent, "Provider: YapGrid");
  app.key("ArrowDown"); app.get("provider-choice").focus();
  assert.equal(app.document.activeElement.id, "provider-choice");
  chooseProvider(app, "VidBolt");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.equal(app.get("provider-choice").textContent, "Provider: VidBolt");
});

test("VidLink D-pad variants unload old frames and reset session diagnostics", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidlink" });
  assert.equal(app.get("player-frame").src, "https://vidlink.pro/movie/550?player=default&autoplay=false");
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "diagnostics-open");
  app.key("Enter");
  assert.equal(app.get("vidlink-compat-controls").hidden, false);
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "vidlink-default-off");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "vidlink-default-on");
  app.message({ type: "MEDIA_DATA", data: { 550: {} } }, "https://vidlink.pro");
  assert.match(app.get("diag-events").textContent, /media_data/);
  const frameBefore = app.get("player-frame");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidlink.pro/movie/550?player=default&autoplay=true");
  assert.notEqual(app.get("player-frame"), frameBefore, "new iframe prevents stale source acceptance");
  assert.equal(app.get("diag-events").textContent, "none received");
  app.key("ArrowRight"); app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidlink.pro/movie/550?player=jw&autoplay=true");
  app.key("ArrowLeft"); app.key("ArrowLeft"); app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidlink.pro/movie/550?player=default&autoplay=false");
  app.key("Backspace");
  assert.equal(app.document.activeElement.id, "diagnostics-open");
  app.key("ArrowUp");
  assert.equal(app.document.activeElement.id, "unload-provider");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "about:blank");
});

test("VidLink rejects other provider messages and keeps errors visible after a play report", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidlink" });
  app.message({ type: "PLAYER_EVENT", data: { event: "play" } }, "https://vidfast.vc");
  assert.equal(app.get("player-loading").hidden, false);
  app.message({ type: "PLAYER_EVENT", data: { event: "error", error: "network_failure" } }, "https://vidlink.pro");
  assert.match(app.get("player-loading").textContent, /reports an error/);
  app.message({ type: "PLAYER_EVENT", data: { event: "play" } }, "https://vidlink.pro");
  assert.equal(app.get("player-loading").hidden, false);
  assert.match(app.get("screen-reader-status").textContent, /after an error/);
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "unload-provider");
  app.key("Enter");
  app.message({ type: "PLAYER_EVENT", data: { event: "play" } }, "https://vidlink.pro");
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.equal(app.get("player-loading").hidden, false);
});

test("default VidLink input trial focuses iframe, preserves URL, and automatically restores Stop / Unload", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidlink" });
  const url = app.get("player-frame").src;
  app.get("player-frame").fire("load");
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("Enter");
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "vidlink-focus-default");
  app.key("Enter");
  assert.equal(app.state(), "NATIVE_FOCUS");
  assert.equal(app.document.activeElement.id, "player-frame");
  assert.equal(app.get("player-frame").tabIndex, 0);
  assert.equal(app.get("player-shell").classList.contains("native-focus-trial"), true);
  assert.equal(app.key("Enter").delivered, false, "child-frame keys do not reach parent fixture");
  assert.equal(app.get("player-frame").src, url, "trial never reloads working provider");
  app.advance(12000);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "unload-provider");
  assert.equal(app.get("player-frame").tabIndex, -1);
  assert.equal(app.get("player-shell").classList.contains("native-focus-trial"), false);
  assert.equal(app.get("player-frame").src, url);
  app.key("ArrowDown"); app.key("Enter");
  assert.match(app.get("vidlink-focus-status").textContent, /iframe element focused; parent keys 0; return timeout/);
});

test("default VidLink input trial needs iframe load and parent Back can end it early", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidlink" });
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("Enter");
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight");
  app.key("Enter");
  assert.equal(app.state(), "DIAGNOSTICS_OPEN");
  assert.match(app.get("vidlink-compat-status").textContent, /Wait for iframe load/);
  app.get("player-frame").fire("load");
  app.key("Enter");
  assert.equal(app.state(), "NATIVE_FOCUS");
  assert.equal(app.parentKey("ArrowRight").prevented, false, "parent does not swallow keys during trial");
  const result = app.parentKey("Backspace");
  assert.equal(result.prevented, true);
  assert.equal(app.document.activeElement.id, "unload-provider");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.advance(12000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN", "normal idle behavior resumes; trial timeout stays cleared");
  assert.equal(app.document.activeElement.id, "remote-capture");
});

test("JWPlayer comparison keeps its working autoplay URL and hides default-player input trial", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidlink" });
  app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("ArrowDown"); app.key("Enter");
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("ArrowRight"); app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidlink.pro/movie/550?player=jw&autoplay=true");
  assert.equal(app.get("vidlink-focus-default").hidden, true);
  assert.equal(app.get("vidlink-focus-default").tabIndex, -1);
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "vidlink-default-off");
});

test("VidRift requests state and sends documented controls without involving the Pico bridge", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidrift" });
  assert.equal(app.get("player-frame").src, "https://embed.vidrift.net/embed/movie/550");
  assert.equal(app.get("player-frame").getAttribute("referrerpolicy"), "strict-origin-when-cross-origin");
  app.key("ArrowDown");
  app.get("diagnostics-open").click();
  assert.match(app.get("diag-permissions").textContent, /referrer: strict-origin-when-cross-origin/);
  app.get("diagnostics-close").click();
  assert.equal(app.get("player-frame").getAttribute("sandbox"), null);
  assert.equal(app.get("experimental-controls").hidden, false);
  assert.equal(app.get("play-pause").hidden, true);
  app.get("player-frame").fire("load");
  assert.equal(app.posted.length, 1);
  assert.equal(app.posted[0].origin, "https://embed.vidrift.net");
  assert.equal(app.posted[0].data.type, "vidrift:get-state");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "experiment-play");
  app.key("Enter");
  assert.deepEqual(app.posted.map(item => item.data.type), ["vidrift:get-state", "vidrift:play"],
    "Play sends no automatic Pause");
  app.get("experiment-skip").click();
  assert.equal(app.posted.at(-1).data.type, "vidrift:skip", "relative Skip remains diagnostic only");
  const beforeSeek = app.posted.length;
  app.get("experiment-pause").click();
  app.get("experiment-back").click();
  app.get("experiment-forward").click();
  app.get("experiment-volume").click();
  app.get("experiment-unmute").click();
  assert.deepEqual(app.posted.map(item => JSON.stringify(item.data)), [
    '{"type":"vidrift:get-state"}', '{"type":"vidrift:play"}', '{"type":"vidrift:skip","seconds":10}', '{"type":"vidrift:pause"}',
    '{"type":"vidrift:get-state"}',
    '{"type":"vidrift:set","volume":0.5}', '{"type":"vidrift:set","muted":false}'
  ]);
  assert.equal(beforeSeek, 3);
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: false,
    currentTime: 12, duration: 120, volume: 0.14999999999999997, muted: true,
    server: "vela", source: "0", audios: [{}], subtitles: [{}],
    servers: [{ value: "vela", state: "ready" }, { value: "nova", state: "failed" }] },
    "https://embed.vidrift.net");
  assert.match(app.get("provider-telemetry").textContent, /volume 15% muted; server vela, source 0; audio 1/);
  app.get("experiment-forward").click();
  assert.equal(JSON.stringify(app.posted.at(-1)),
    '{"data":{"type":"vidrift:resume","currentTime":22},"origin":"https://embed.vidrift.net"}');
  const pendingCount = app.posted.length;
  app.get("experiment-back").click();
  assert.equal(app.posted.length, pendingCount + 1, "a second seek requests state instead of stacking");
  assert.equal(app.posted.at(-1).data.type, "vidrift:get-state");
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 22, duration: 120, volume: 0.15, muted: false, server: "vela", source: "0",
    servers: [{ value: "vela", state: "ready" }, { value: "nova", state: "failed" }] }, "https://embed.vidrift.net");
  app.get("experiment-back").click();
  assert.equal(app.posted.at(-1).data.currentTime, 12);
  app.message({ type: "vidrift:command-error",
    command: "vidrift:set", field: "muted", reason: "click-required" }, "https://embed.vidrift.net");
  assert.match(app.get("command-status").textContent, /click-required/);
  assert.match(app.get("command-status").textContent, /Try Focus player and press OK/);
  app.message({ type: "vidrift:ui-hidden", tmdbId: 550 }, "https://embed.vidrift.net");
  assert.match(app.get("command-status").textContent, /click-required/,
    "unrelated UI telemetry cannot mask a command error");
  app.get("diagnostics-open").click();
  assert.match(app.get("diag-message-checks").textContent, /accepted 3; rejected 1; last identity:missing-mediaType vidrift.ui-hidden/);
  assert.match(app.get("diag-events").textContent, /command-error vidrift:set muted click-required/);
  assert.match(app.get("diag-sources").textContent, /server vela; source 0; options vela ready, nova failed/);
  app.message({ type: "vidrift:command-error", command: "play", reason: "click-required" },
    "https://embed.vidrift.net");
  assert.match(app.get("command-status").textContent, /refused play: click-required/);
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 12, duration: 120, volume: 0.5, muted: false }, "https://embed.vidrift.net");
  assert.match(app.get("provider-telemetry").textContent, /volume 50% unmuted/,
    "volume success is based on a subsequent reported state");
});

test("VidRift iframe focus trial is bounded and restores Stop / Unload without reloading", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidrift" });
  const url = app.get("player-frame").src;
  app.get("player-frame").fire("load");
  app.key("ArrowDown");
  app.get("experiment-focus").click();
  assert.equal(app.state(), "NATIVE_FOCUS");
  assert.equal(app.document.activeElement.id, "player-frame");
  assert.equal(app.get("player-shell").classList.contains("native-focus-trial"), true);
  app.advance(12000);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "unload-provider");
  assert.equal(app.get("player-frame").src, url);
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "about:blank");
});

test("VidRift seeks only from fresh reported positions and keeps paused state separate", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidrift" });
  app.get("player-frame").fire("load");
  app.key("ArrowDown");
  app.get("experiment-forward").click();
  assert.deepEqual(app.posted.map(item => item.data.type), ["vidrift:get-state", "vidrift:get-state"]);
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 95, duration: 100, volume: 0.15, muted: false }, "https://embed.vidrift.net");
  app.advance(9000);
  app.key("ArrowDown");
  app.get("experiment-forward").click();
  assert.equal(app.posted.at(-1).data.type, "vidrift:get-state", "paused stale position requests a snapshot");
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 96, duration: 100, volume: 0.15, muted: false }, "https://embed.vidrift.net");
  app.get("experiment-forward").click();
  assert.equal(app.posted.at(-1).data.currentTime, 100, "seek clamps to duration");
  assert.equal(app.posted.at(-1).data.type, "vidrift:resume");
  assert.match(app.get("provider-telemetry").textContent, /time 96s/);
  const pendingCount = app.posted.length;
  app.get("experiment-back").click();
  assert.equal(app.posted.length, pendingCount + 1, "pending seek requests state, not another seek");
  assert.equal(app.posted.at(-1).data.type, "vidrift:get-state");
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 100, duration: 100, volume: 0.15, muted: false }, "https://embed.vidrift.net");
  app.get("experiment-back").click();
  assert.equal(app.posted.at(-1).data.currentTime, 90);
});

test("VidRift seek timeout retries only after a fresh provider state", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidrift" });
  app.get("player-frame").fire("load");
  app.key("ArrowDown");
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 40, duration: 100, volume: 0.15, muted: false }, "https://embed.vidrift.net");
  app.get("experiment-forward").click();
  assert.equal(app.posted.at(-1).data.currentTime, 50);
  app.advance(16000);
  app.key("ArrowDown");
  app.get("experiment-forward").click();
  assert.equal(app.posted.at(-1).data.type, "vidrift:get-state");
  app.message({ type: "vidrift:state", tmdbId: 550, mediaType: "movie", paused: true,
    currentTime: 43, duration: 100, volume: 0.15, muted: false }, "https://embed.vidrift.net");
  app.get("experiment-forward").click();
  assert.equal(app.posted.at(-1).data.currentTime, 53, "retry uses reported, not assumed, position");
});

test("VidBolt seeks only from recent validated timeupdate and autoplay toggle reloads", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt" });
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.match(app.get("player-frame").getAttribute("allow"), /encrypted-media/);
  assert.equal(app.get("player-frame").getAttribute("referrerpolicy"), "no-referrer");
  assert.equal(app.get("experiment-unmute").hidden, true);
  app.get("player-frame").fire("load");
  app.key("ArrowDown");
  app.get("forward").click();
  assert.equal(app.posted.length, 0);
  assert.equal(app.get("command-status").textContent, "");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.get("forward").click();
  assert.equal(app.posted.length, 1);
  assert.equal(JSON.stringify(app.posted[0].data), '{"type":"volume","volume":1}');
  assert.equal(app.get("command-status").textContent, "");
  app.message({ type: "timeupdate", time: 8 }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.get("rewind").click();
  app.get("forward").click();
  assert.equal(app.posted.length, 2, "uncertain seek is not stacked on stale position");
  app.message({ type: "timeupdate", time: 0 }, "https://vidbolt.xyz");
  app.get("forward").click();
  assert.deepEqual(app.posted.map(item => JSON.stringify(item.data)), [
    '{"type":"volume","volume":1}', '{"type":"seek","time":0}', '{"type":"seek","time":10}'
  ]);
  app.advance(16000);
  app.key("ArrowDown");
  app.get("forward").click();
  assert.equal(app.posted.length, 3, "stale position is not used for seeking");
  app.get("diagnostics-open").click();
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "vidbolt-autoplay-toggle");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550");
  assert.equal(app.get("diag-events").textContent, "none received");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
});

function boltApp(search = "?type=movie&id=550&provider=vidbolt") {
  return setup({ search });
}
function boltProgress(app, first, second) {
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: first }, "https://vidbolt.xyz");
  app.advance(1000);
  app.message({ type: "timeupdate", time: second }, "https://vidbolt.xyz");
}
function boltDiagnostics(app) {
  if (app.state() !== "DIAGNOSTICS_OPEN") {
    if (app.state() === "PLAYBACK_HIDDEN") app.key("ArrowDown");
    app.get("diagnostics-open").click();
  }
  assert.equal(app.state(), "DIAGNOSTICS_OPEN");
  return app.get("diag-vidbolt-session").textContent;
}

function progressStorage(initial = []) {
  let value = JSON.stringify({ version: 1, items: initial });
  return { getItem() { return value; }, setItem(_key, next) { value = String(next); },
    read() { return JSON.parse(value); } };
}

test("VidBolt saves only confirmed progress by movie and exact episode identity", () => {
  const saved = progressStorage();
  const movie = setup({ search: "?type=movie&id=550&provider=vidbolt", progressStorage: saved });
  movie.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  movie.message({ type: "play" }, "https://vidbolt.xyz");
  movie.message({ type: "timeupdate", time: 20 }, "https://vidbolt.xyz");
  assert.equal(saved.read().items.length, 0, "one initial position does not establish actual progress");
  movie.advance(1000);
  movie.message({ type: "timeupdate", time: 21 }, "https://vidbolt.xyz");
  let items = saved.read().items;
  assert.equal(items[0].identity, "movie:550");
  assert.equal(items[0].position, 21);
  assert.equal(items[0].duration, 100);
  movie.message({ type: "pause" }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].position, 21, "pause flushes the latest confirmed point");

  const episode = setup({ search: "?showId=1396&season=1&episode=4&provider=vidbolt", progressStorage: saved });
  episode.message({ type: "durationchange", duration: 200 }, "https://vidbolt.xyz");
  episode.message({ type: "play" }, "https://vidbolt.xyz");
  episode.message({ type: "timeupdate", time: 30 }, "https://vidbolt.xyz");
  episode.advance(1000);
  episode.message({ type: "timeupdate", time: 31 }, "https://vidbolt.xyz");
  items = saved.read().items;
  assert.deepEqual(items.map(item => item.identity).sort(), ["movie:550", "tv:1396:1:4"]);
});

test("VidBolt resume waits for ready, rewinds ten seconds, and confirms the absolute seek", () => {
  const saved = progressStorage([{ identity: "movie:550", position: 50, duration: 100,
    updatedAt: 1700000000000, provider: "vidbolt", completed: false }]);
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&resume=50&duration=100&resumeUpdated=1700000000000",
    progressStorage: saved });
  assert.equal(app.posted.length, 0, "no command is sent before provider readiness");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.deepEqual(JSON.parse(JSON.stringify(app.posted.map(entry => entry.data))), [
    { type: "volume", volume: 1 }, { type: "seek", time: 40 }
  ]);
  app.message({ type: "timeupdate", time: 40, duration: 100 }, "https://vidbolt.xyz");
  assert.equal(app.get("command-status").textContent, "");
  assert.equal(saved.read().items[0].position, 50, "the contextual rewind does not replace the saved place");
});

test("Watch return flushes the newest confirmed absolute episode position after a second session", () => {
  const saved = progressStorage([{ identity: "tv:1396:1:4", position: 300, duration: 1800,
    updatedAt: 1700000000000, provider: "vidbolt", completed: false }]);
  const app = setup({ search: "?showId=1396&season=1&episode=4&provider=vidbolt&from=search&handoff=session_abc123",
    progressStorage: saved });
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.at(-1).data.time, 290, "Resume uses the ten-second context rewind");
  app.message({ type: "timeupdate", time: 290, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.advance(6000);
  app.message({ type: "timeupdate", time: 899, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 900, duration: 1800 }, "https://vidbolt.xyz");
  app.key("ArrowDown");
  app.get("watch-exit").click();
  const returned = new URL(app.navigation.at(-1));
  assert.equal(Number(returned.searchParams.get("position")), 900);
  assert.equal(saved.read().items[0].position, 900, "exit flushes the latest confirmed point");
  assert.equal(returned.searchParams.get("episode"), "4");
});

test("exit flushing does not undo an already confirmed completion", () => {
  const saved = progressStorage([{ identity: "movie:550", position: 96, duration: 100,
    updatedAt: 1700000000000, provider: "vidbolt", completed: true }]);
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search&handoff=session_abc123",
    progressStorage: saved });
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 30, duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 31, duration: 100 }, "https://vidbolt.xyz");
  app.get("watch-exit").click();
  assert.equal(saved.read().items[0].completed, true);
  assert.equal(saved.read().items[0].position, 96);
});

test("manual Recover during pending resume restores the saved place exactly once without the recap rewind", () => {
  const saved = progressStorage([{ identity: "movie:550", position: 50, duration: 100,
    updatedAt: 1700000000000, provider: "vidbolt", completed: false }]);
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt", progressStorage: saved });
  const firstFrame = app.get("player-frame");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.at(-1).data.time, 40);
  app.key("ArrowDown"); app.get("recover-provider").click();
  assert.notEqual(app.get("player-frame"), firstFrame);
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.at(-1).data.time, 50);
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 2,
    "one initial resume seek and one exact recovery seek are issued");
});

test("VidBolt Start Over clears the old position and does not seek it again", () => {
  const saved = progressStorage([{ identity: "movie:550", position: 65, duration: 100,
    updatedAt: 1700000000000, provider: "vidbolt", completed: false }]);
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&startOver=1", progressStorage: saved });
  assert.equal(saved.read().items.length, 0);
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.deepEqual(JSON.parse(JSON.stringify(app.posted.map(entry => entry.data))), [{ type: "volume", volume: 1 }]);
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 0 }, "https://vidbolt.xyz");
  assert.equal(saved.read().items.length, 0);
});

test("VidBolt startup position zero never overwrites a saved resume point", () => {
  const saved = progressStorage([{ identity: "movie:550", position: 65, duration: 100,
    updatedAt: 1700000000000, provider: "vidbolt", completed: false }]);
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt", progressStorage: saved });
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 0 }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].position, 65);
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.at(-1).data.time, 55);
  assert.equal(saved.read().items[0].position, 65);
});

test("VidBolt completion requires ended or natural confirmed progress; a seek preview is never completion", () => {
  const saved = progressStorage();
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt", progressStorage: saved });
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 85 }, "https://vidbolt.xyz");
  app.get("forward").click();
  assert.equal(app.posted.at(-1).data.time, 95, JSON.stringify({ status: app.get("command-status").textContent,
    state: app.state(), posted: app.posted.map(entry => entry.data), position: app.get("timeline-current").textContent }));
  app.message({ type: "timeupdate", time: 95 }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].completed, false, "confirmed seek position is still not completion");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].completed, true, "provider ended signal marks the history record complete");
});

test("a 22-second VidBolt timeline cannot complete an episode or erase its saved partial point", () => {
  const saved = progressStorage([{ identity: "tv:1396:1:4", position: 420, duration: 1800,
    updatedAt: 1700000000000, provider: "vidbolt", completed: false }]);
  const app = setup({ search: "?showId=1396&season=1&episode=4&provider=vidbolt", progressStorage: saved });
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 10, duration: 22 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 21, duration: 22 }, "https://vidbolt.xyz");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].completed, false);
  assert.equal(saved.read().items[0].position, 420);
  assert.equal(saved.read().items[0].duration, 1800);
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 421, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 422, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].completed, true, "the later credible content end still completes");
});

test("an ambiguous short first timeline stays partial until a credible timeline completes", () => {
  const saved = progressStorage();
  const app = setup({ search: "?showId=1396&season=1&episode=4&provider=vidbolt", progressStorage: saved });
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 10, duration: 22 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 21, duration: 22 }, "https://vidbolt.xyz");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].completed, false);
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 10, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 11, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 1710, duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 1711, duration: 1800 }, "https://vidbolt.xyz");
  assert.equal(saved.read().items[0].completed, true, "credible 95% progress still completes");
});

test("VidBolt initializes internal volume once after ready, or after play if ready was missed", () => {
  for (const order of [["ready", "play"], ["play", "ready"]]) {
    const app = boltApp();
    const oldFrame = app.get("player-frame");
    for (const type of order) app.message({ type }, "https://vidbolt.xyz");
    app.message({ type: "timeupdate", time: 1 }, "https://vidbolt.xyz");
    app.message({ type: "timeupdate", time: 2 }, "https://vidbolt.xyz");
    assert.equal(app.posted.length, 1);
    assert.equal(JSON.stringify(app.posted[0].data), '{"type":"volume","volume":1}');
    assert.equal(app.posted[0].origin, "https://vidbolt.xyz");
    const report = boltDiagnostics(app);
    assert.match(report, /volume 100% command sent .*no provider acknowledgement/);
    assert.match(report, /last advance 0s ago/);
  }
});

test("VidBolt hides manual Volume and does not repeat automatic initialization", () => {
  const app = boltApp();
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.get("player-frame").fire("load");
  app.key("ArrowDown");
  assert.equal(app.get("experimental-controls").hidden, true);
  assert.equal(app.get("play-pause").hidden, false);
  app.get("experiment-volume").click();
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 1 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 2 }, "https://vidbolt.xyz");
  assert.deepEqual(app.posted.map(item => JSON.stringify(item.data)), [
    '{"type":"volume","volume":1}'
  ]);
});

test("VidBolt retries volume only when the first postMessage throws", () => {
  const app = boltApp();
  const frame = app.get("player-frame");
  const send = frame.contentWindow.postMessage;
  let attempts = 0;
  frame.contentWindow.postMessage = function (data, origin) {
    attempts += 1;
    if (attempts === 1) throw new Error("transport unavailable");
    send(data, origin);
  };
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.length, 0);
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 1 }, "https://vidbolt.xyz");
  assert.equal(attempts, 2);
  assert.equal(app.posted.length, 1);
  assert.equal(JSON.stringify(app.posted[0].data), '{"type":"volume","volume":1}');
});

test("VidBolt first actual progress initializes volume if ready and play were both missed", () => {
  const app = boltApp();
  app.message({ type: "timeupdate", time: 1 }, "https://vidbolt.xyz");
  assert.equal(app.posted.length, 0);
  app.message({ type: "timeupdate", time: 2 }, "https://vidbolt.xyz");
  assert.equal(JSON.stringify(app.posted[0].data), '{"type":"volume","volume":1}');
  app.message({ type: "timeupdate", time: 3 }, "https://vidbolt.xyz");
  assert.equal(app.posted.length, 1);
});

test("VidBolt accumulates small forward steps without mistaking duplicate positions for progress", () => {
  const app = boltApp();
  app.message({ type: "timeupdate", time: 10 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 10.1 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 10.2 }, "https://vidbolt.xyz");
  assert.match(boltDiagnostics(app), /last advance none/);
  app.message({ type: "timeupdate", time: 10.3 }, "https://vidbolt.xyz");
  assert.match(app.get("diag-vidbolt-session").textContent, /last confirmed 10.3s; last advance 0s ago/);
  app.message({ type: "timeupdate", time: 10.3 }, "https://vidbolt.xyz");
  const oldFrame = app.get("player-frame");
  app.advance(45000);
  assert.equal(app.get("player-frame"), oldFrame);
  assert.match(boltDiagnostics(app), /suspected-playback-stall: position stopped advancing/);
  assert.match(app.get("diag-vidbolt-session").textContent, /recovery 0 total/);
});

test("VidBolt startup requires advancing time, and repeated positions flag a suspected stall", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 0 }, "https://vidbolt.xyz");
  app.advance(50000);
  app.message({ type: "timeupdate", time: 0 }, "https://vidbolt.xyz");
  assert.doesNotMatch(boltDiagnostics(app), /watchdog suspected stalled/);
  const firstFrame = app.get("player-frame");
  app.advance(10000);
  assert.equal(app.get("player-frame"), firstFrame);
  assert.match(boltDiagnostics(app), /suspected-startup-stall: ready\/play reported; position not advancing/);
  assert.equal(app.get("player-loading").hidden, true);
  app.message({ type: "timeupdate", time: 1 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 2 }, "https://vidbolt.xyz");
  assert.match(boltDiagnostics(app), /watchdog progressing/);
  assert.match(app.get("diag-vidbolt-session").textContent, /progress resumed; suspicion cleared/);
});

test("VidBolt sustained or resumed position advancement prevents automatic recovery", () => {
  const app = boltApp();
  boltProgress(app, 0, 1);
  const active = app.get("player-frame");
  for (let position = 2; position <= 5; position++) {
    app.advance(30000);
    app.message({ type: "timeupdate", time: position }, "https://vidbolt.xyz");
  }
  assert.equal(app.get("player-frame"), active);
  assert.match(boltDiagnostics(app), /recovery 0 total, 0\/1 automatic/);
  app.advance(40000);
  app.message({ type: "timeupdate", time: 6 }, "https://vidbolt.xyz");
  assert.equal(app.get("player-frame"), active);
  assert.match(app.get("diag-vidbolt-session").textContent, /watchdog progressing/);
});

test("VidBolt watchdog excludes pause, ended, and seek transition, then resumes monitoring", () => {
  const app = boltApp();
  boltProgress(app, 20, 21);
  app.message({ type: "pause" }, "https://vidbolt.xyz");
  app.advance(90000);
  assert.doesNotMatch(app.get("player-loading").textContent, /suspected-/);
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.advance(40000);
  assert.doesNotMatch(app.get("player-loading").textContent, /suspected-/);
  app.get("player-frame").fire("load");
  app.message({ type: "timeupdate", time: 21.5 }, "https://vidbolt.xyz");
  app.key("ArrowDown");
  app.get("experiment-forward").click();
  app.advance(25000);
  assert.doesNotMatch(app.get("player-loading").textContent, /suspected-/);
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  app.advance(90000);
  assert.doesNotMatch(app.get("player-loading").textContent, /suspected-/);
});

test("VidBolt Auto Recover defaults on, but only an active iframe error triggers it", () => {
  const app = boltApp();
  const initialFrame = app.get("player-frame");
  boltDiagnostics(app);
  assert.match(app.get("vidbolt-auto-recover").textContent, /ON/);
  app.get("vidbolt-auto-recover").click();
  assert.match(app.get("vidbolt-auto-recover").textContent, /OFF/);
  app.advance(60000);
  assert.equal(app.get("player-frame"), initialFrame);
  assert.match(boltDiagnostics(app), /suspected-startup-stall/);
  assert.equal(app.get("player-loading").hidden, true);
  initialFrame.fire("error");
  assert.equal(app.get("player-frame"), initialFrame);
  assert.match(boltDiagnostics(app), /skipped: Auto Recover OFF/);
  app.get("vidbolt-auto-recover").click();
  assert.match(app.get("vidbolt-auto-recover").textContent, /ON/);
  initialFrame.fire("error");
  const recoveryFrame = app.get("player-frame");
  assert.notEqual(recoveryFrame, initialFrame);
  assert.equal(recoveryFrame.src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.match(boltDiagnostics(app), /1\/1 automatic; last iframe-error; iframe load not observed/);
  app.advance(65000);
  assert.equal(app.get("player-frame"), recoveryFrame);
  assert.match(boltDiagnostics(app), /result no advancing position after recovery/);
  assert.equal(app.get("player-loading").hidden, true);
});

test("VidBolt playback stall stays diagnostic, then iframe error recovers once with position", () => {
  const app = boltApp();
  boltProgress(app, 4, 5);
  boltDiagnostics(app);
  assert.match(app.get("vidbolt-auto-recover").textContent, /ON/);
  const oldFrame = app.get("player-frame");
  app.advance(50000);
  assert.equal(app.get("player-frame"), oldFrame);
  assert.match(boltDiagnostics(app), /suspected-playback-stall/);
  oldFrame.fire("error");
  assert.notEqual(app.get("player-frame"), oldFrame);
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.at(-1).data.type, "seek");
  assert.equal(app.posted.at(-1).data.time, 5);
  assert.match(app.get("diag-vidbolt-session").textContent,
    /1\/1 automatic; last iframe-error; position stopped advancing; resume 5s/);
  app.advance(60000);
  assert.match(boltDiagnostics(app), /result no advancing position after recovery/);
  assert.match(app.get("diag-vidbolt-session").textContent, /1\/1 automatic/);
  const replacement = app.get("player-frame");
  replacement.fire("error");
  assert.equal(app.get("player-frame"), replacement);
  assert.match(boltDiagnostics(app), /skipped: automatic recovery limit reached/);
});

test("VidBolt shows the exact remaining stall time and never reloads on missing progress alone", () => {
  const app = boltApp();
  boltProgress(app, 4, 5);
  const frame = app.get("player-frame");
  app.advance(35000);
  assert.match(boltDiagnostics(app), /watchdog progressing; progress threshold in 10s/);
  app.advance(14000);
  assert.equal(app.get("player-frame"), frame);
  assert.match(app.get("diag-vidbolt-session").textContent,
    /watchdog suspected stalled \(suspected-playback-stall: position stopped advancing\)/);
  assert.match(app.get("diag-vidbolt-session").textContent, /recovery 0 total/);
  assert.equal(app.get("player-loading").hidden, true);
});

test("VidBolt short initial advance to 6.31s remains ambiguous until fresh progress resumes", () => {
  const app = boltApp();
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 5.9 }, "https://vidbolt.xyz");
  app.advance(1000);
  app.message({ type: "timeupdate", time: 6.31 }, "https://vidbolt.xyz");
  const frame = app.get("player-frame");
  app.advance(50000);
  app.message({ type: "timeupdate", time: 6.31 }, "https://vidbolt.xyz");
  assert.match(boltDiagnostics(app), /suspected-playback-stall/);
  assert.equal(app.get("player-frame"), frame);
  assert.match(app.get("diag-vidbolt-session").textContent, /recovery 0 total/);
  app.message({ type: "timeupdate", time: 6.7 }, "https://vidbolt.xyz");
  assert.match(app.get("diag-vidbolt-session").textContent, /watchdog progressing/);
  assert.equal(app.get("player-frame"), frame);
});

test("VidBolt iframe errors skip automatic recovery when paused, seeking or ended", () => {
  for (const mode of ["pause", "seek", "ended"]) {
    const app = boltApp();
    const frame = app.get("player-frame");
    frame.fire("load");
    app.message({ type: "ready" }, "https://vidbolt.xyz");
    app.message({ type: "timeupdate", time: 20 }, "https://vidbolt.xyz");
    if (mode === "pause") app.message({ type: "pause" }, "https://vidbolt.xyz");
    if (mode === "ended") app.message({ type: "ended" }, "https://vidbolt.xyz");
    if (mode === "seek") {
      app.key("ArrowDown");
      app.get("forward").click();
    }
    frame.fire("error");
    assert.equal(app.get("player-frame"), frame, mode);
    if (app.state() === "PLAYBACK_HIDDEN") app.key("ArrowDown");
    app.get("diagnostics-open").click();
    assert.match(app.get("diag-vidbolt-session").textContent, /active iframe error; skipped:/);
    assert.equal(app.get("player-loading").hidden, true);
    app.key("Backspace");
    app.get("recover-provider").click();
    assert.notEqual(app.get("player-frame"), frame, mode);
  }
});

test("obsolete iframe load and messages cannot affect automatic recovery generation", () => {
  const app = boltApp();
  const oldFrame = app.get("player-frame");
  oldFrame.fire("error");
  const active = app.get("player-frame");
  assert.notEqual(active, oldFrame);
  assert.equal(oldFrame.src, "about:blank");
  oldFrame.fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz", oldFrame.contentWindow);
  app.message({ type: "timeupdate", time: 999 }, "https://vidbolt.xyz", oldFrame.contentWindow);
  assert.equal(app.posted.length, 0);
  assert.match(boltDiagnostics(app), /Session 2 .*iframe loads 0, last none; parent URL assignments 1/);
  assert.match(app.get("diag-vidbolt-session").textContent, /result awaiting position advance/);
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.length, 1);
  assert.equal(JSON.stringify(app.posted[0].data), '{"type":"volume","volume":1}');
});

test("VidBolt startup diagnostics distinguish loaded-but-never-ready from media progression", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.advance(55000);
  assert.match(boltDiagnostics(app), /suspected-startup-stall: iframe loaded; no ready or play/);
  assert.match(app.get("diag-vidbolt-session").textContent, /recovery 0 total/);
  assert.match(app.get("diag-vidbolt-session").textContent, /volume 100% not sent/);
});

test("VidBolt manual recovery restores only confirmed same-title position and rejects old iframe", () => {
  const app = boltApp();
  const oldFrame = app.get("player-frame");
  boltProgress(app, 10, 11.5);
  const sentBeforeRecovery = app.posted.length;
  app.get("recover-provider").focus();
  assert.equal(app.document.activeElement.id, "recover-provider");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  assert.equal(oldFrame.src, "about:blank");
  app.message({ type: "ready" }, "https://vidbolt.xyz", oldFrame.contentWindow);
  assert.equal(app.posted.length, sentBeforeRecovery);
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(JSON.stringify(app.posted.at(-2).data), '{"type":"volume","volume":1}');
  assert.deepEqual(JSON.parse(JSON.stringify(app.posted.at(-1).data)), { type: "seek", time: 11.5 });
  app.get("diagnostics-open").click();
  app.get("vidbolt-stop").click();
  assert.equal(app.get("player-frame").src, "about:blank");
  app.advance(120000);
  assert.doesNotMatch(app.get("player-loading").textContent, /suspected-/);
});

test("VidBolt episode identity and provider switches never reuse another position", () => {
  const episode = boltApp("?showId=1396&season=1&episode=2&provider=vidbolt");
  boltProgress(episode, 34, 35);
  episode.get("recover-provider").focus(); episode.key("Enter");
  assert.equal(episode.get("player-frame").src, "https://vidbolt.xyz/tv/1396/1/2?autoPlay=true");
  episode.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(episode.posted.at(-1).data.time, 35);
  const next = boltApp("?showId=1396&season=1&episode=3&provider=vidbolt");
  assert.equal(next.get("player-frame").src, "https://vidbolt.xyz/tv/1396/1/3?autoPlay=true");
  const old = next.get("player-frame");
  next.key("ArrowDown"); chooseProvider(next, "Vidy");
  assert.equal(next.get("provider-choice").textContent, "Provider: Vidy");
  assert.notEqual(next.get("player-frame"), old);
});

test("VidBolt play/pause uses validated state, preserves focus, and bounds pending presses", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.key("ArrowDown");
  const button = app.get("play-pause");
  const label = app.get("play-pause-label");
  assert.equal(app.document.activeElement, button);
  assert.equal(label.textContent, "Play / Pause");
  assert.match(button.getAttribute("aria-label"), /state unknown/);
  app.key("Enter");
  assert.equal(app.posted.at(-1).data.type, "play");
  app.key("Enter");
  assert.equal(app.posted.filter(item => item.data.type === "play").length, 1);
  app.message({ type: "pause" }, "https://vidbolt.xyz"); // Late opposite event is ignored while Play is pending.
  assert.match(label.textContent, /Play…/);
  app.message({ type: "play" }, "https://vidbolt.xyz");
  assert.equal(label.textContent, "Pause");
  assert.equal(app.document.activeElement, button);
  app.advance(800);
  app.key("Enter");
  assert.equal(app.posted.at(-1).data.type, "pause");
  app.key("Enter");
  assert.equal(app.posted.filter(item => item.data.type === "pause").length, 1);
  app.message({ type: "pause" }, "https://vidbolt.xyz");
  assert.equal(label.textContent, "Play");
  assert.equal(app.document.activeElement, button);
});

test("VidBolt missing play/pause response returns to unknown without contradictory command", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.get("play-pause").focus();
  app.key("Enter");
  assert.equal(app.posted.at(-1).data.type, "pause");
  app.advance(3000);
  assert.equal(app.get("play-pause-label").textContent, "Play / Pause");
  assert.match(app.get("play-pause").getAttribute("aria-label"), /state unknown/);
  app.key("Enter");
  assert.equal(app.posted.at(-1).data.type, "play");
});

test("VidBolt unconfirmed user Pause does not trigger automatic recovery", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  boltProgress(app, 20, 21);
  app.get("play-pause").focus();
  app.key("Enter");
  const active = app.get("player-frame");
  app.advance(70000);
  assert.equal(app.get("player-frame"), active);
  assert.match(boltDiagnostics(app), /state pause requested, unconfirmed/);
});

test("VidBolt shared seek buttons send one clamped absolute 10s or 10m seek", () => {
  for (const [direction, repeats, expected] of [
    ["ArrowLeft", 0, 110], ["ArrowRight", 0, 130],
    ["ArrowLeft", 5, 0], ["ArrowRight", 5, 700],
  ]) {
    const app = boltApp();
    app.get("player-frame").fire("load");
    app.message({ type: "ready" }, "https://vidbolt.xyz");
    app.message({ type: "durationchange", duration: 700 }, "https://vidbolt.xyz");
    app.message({ type: "timeupdate", time: 120 }, "https://vidbolt.xyz");
    app.key("ArrowDown"); app.key(direction);
    for (let i = 0; i < repeats; i++) app.key(direction, true);
    assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
    app.key("Enter");
    assert.equal(JSON.stringify(app.posted.at(-1).data), '{"type":"seek","time":' + expected + '}');
    assert.equal(app.posted.filter(item => item.data.type === "seek").length, 1);
  }
});

test("VidBolt shared seek lock expires only after a fresh reported position", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 120 }, "https://vidbolt.xyz");
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("Enter");
  assert.equal(JSON.stringify(app.posted.at(-1).data), '{"type":"seek","time":130}');
  app.advance(20000);
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("Enter");
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 1);
  app.message({ type: "timeupdate", time: 120 }, "https://vidbolt.xyz");
  app.key("Enter");
  assert.equal(JSON.stringify(app.posted.at(-1).data), '{"type":"seek","time":130}');
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 2);
});

test("VidBolt Left/Right use YapGrid levels and OK commits one absolute seek", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 900 }, "https://vidbolt.xyz");
  app.key("ArrowDown");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "rewind");
  app.key("ArrowLeft");
  assert.equal(app.get("rewind").getAttribute("aria-label"), "Rewind 30s");
  for (const label of ["1m", "2m", "5m", "10m"]) {
    app.key("ArrowLeft", true);
    assert.equal(app.get("rewind-label").textContent, "−" + label);
  }
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
  app.keyup("ArrowLeft");
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
  app.key("Enter");
  assert.equal(JSON.stringify(app.posted.at(-1).data), '{"type":"seek","time":300}');
  app.key("Enter", true);
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 1);
});

test("VidBolt inward Left/Right reduces the jump then returns to Play/Pause at 10 seconds", () => {
  const app = boltApp();
  app.key("ArrowDown"); app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "rewind");
  app.key("ArrowLeft"); app.key("ArrowLeft");
  assert.equal(app.get("rewind-label").textContent, "−1m");
  app.key("ArrowRight");
  assert.equal(app.get("rewind-label").textContent, "−30s");
  app.key("ArrowRight");
  assert.equal(app.get("rewind-label").textContent, "−10s");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "play-pause");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "forward");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
});

test("VidBolt repeat selection needs OK and resets on Back, stale position and iframe replacement", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 100 }, "https://vidbolt.xyz");
  app.key("ArrowDown"); app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "forward");
  app.key("ArrowRight", true); app.key("ArrowRight", true);
  assert.equal(app.get("forward-label").textContent, "+1m");
  app.blur(); app.advance(1000); app.keyup("ArrowRight");
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
  app.get("play-pause").focus();
  assert.equal(app.document.activeElement.id, "play-pause");
  app.get("forward").focus(); app.key("ArrowRight");
  app.key("Backspace");
  assert.equal(app.get("forward-label").textContent, "+10s");
  app.advance(16000);
  app.key("ArrowDown"); app.key("ArrowRight");
  app.key("Enter");
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
  assert.equal(app.get("command-status").textContent, "");
  app.get("recover-provider").click();
  app.advance(1000);
  assert.equal(app.posted.filter(item => item.data.type === "seek").length, 0);
});

test("VidBolt diagnostics separate repeated iframe load events from parent URL assignments", () => {
  const app = boltApp();
  const active = app.get("player-frame");
  app.advance(1000); active.fire("load");
  app.advance(10000); active.fire("load");
  assert.equal(app.get("player-frame"), active);
  const report = boltDiagnostics(app);
  assert.match(report, /iframe loads 2, last \+11\.0s; parent URL assignments 1/);
  assert.match(app.get("diag-frame-events").textContent, /\+1s iframe load.*\+11s iframe load/);
  assert.match(report, /watchdog initializing; progress threshold in 44s/);
});

test("VidBolt has no second playback row or native-focus button in the main bar", () => {
  const app = boltApp();
  const frame = app.get("player-frame");
  frame.fire("load");
  app.key("ArrowDown");
  assert.equal(app.get("experimental-controls").hidden, true);
  assert.equal(app.get("experiment-focus").hidden, true);
  assert.equal(app.get("play-pause").hidden, false);
  assert.equal(app.get("rewind").hidden, false);
  assert.equal(app.get("forward").hidden, false);
  app.get("experiment-focus").click();
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "play-pause");
  assert.equal(app.get("player-frame"), frame);
  assert.doesNotMatch(html, /id="experiment-(?:back|forward)-fast"/);
});

test("VidBolt native CC trial lives in Diagnostics and returns to a visible focus target", () => {
  const app = boltApp();
  const frame = app.get("player-frame");
  frame.fire("load");
  app.key("ArrowDown"); app.get("diagnostics-open").click();
  app.key("ArrowDown");
  for (let i = 0; i < 3; i++) app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "vidbolt-native-focus");
  app.key("Enter");
  assert.equal(app.state(), "NATIVE_FOCUS");
  assert.equal(app.document.activeElement, frame);
  app.advance(30000);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "diagnostics-open");
  assert.equal(app.get("player-frame"), frame);
});

test("VidBolt native CC trial accepts parent Back without leaving focus trapped", () => {
  const app = boltApp();
  app.get("player-frame").fire("load");
  app.key("ArrowDown"); app.get("diagnostics-open").click();
  app.get("vidbolt-native-focus").click();
  assert.equal(app.state(), "NATIVE_FOCUS");
  assert.equal(app.parentKey("Backspace").prevented, true);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.document.activeElement.id, "diagnostics-open");
});

test("VidBolt passively counts validated mobile subtitle rows without applying a track", () => {
  const app = boltApp();
  const frame = app.get("player-frame");
  const panel = { type: "mobile-panel", options: [
    { option: "subtitles", group: "Subtitles", value: "0", label: "English" },
    { option: "subtitles", group: "Subtitles", value: "-1", label: "Off" },
  ] };
  app.message(panel, "https://other.test");
  app.message(panel, "https://vidbolt.xyz", {});
  assert.match(boltDiagnostics(app), /mobile-panel messages 0, subtitle rows 0/);
  app.message(panel, "https://vidbolt.xyz", frame.contentWindow);
  assert.match(app.get("diag-vidbolt-session").textContent,
    /mobile-panel messages 1, subtitle rows 2, English rows 1, Off rows 1/);
  assert.equal(app.posted.length, 0);
});

test("VidBolt Auto Recover opt-out survives manual reload and provider switching", () => {
  const app = boltApp();
  boltDiagnostics(app);
  app.get("vidbolt-auto-recover").click();
  assert.match(app.get("vidbolt-auto-recover").textContent, /OFF/);
  app.key("Backspace");
  app.get("recover-provider").click();
  app.advance(60000);
  assert.match(boltDiagnostics(app), /watchdog recovery failed.*progress threshold reached/);
  app.key("Backspace");
  app.key("ArrowDown");
  app.get("provider-choice").focus(); chooseProvider(app, "Vidy");
  assert.equal(app.get("provider-choice").textContent, "Provider: Vidy");
  app.key("ArrowDown");
  app.get("provider-choice").focus(); chooseProvider(app, "VidBolt");
  assert.equal(app.get("provider-choice").textContent, "Provider: VidBolt");
  boltDiagnostics(app);
  assert.match(app.get("vidbolt-auto-recover").textContent, /OFF/);
});

test("provider switch rejects stale messages and VidBolt Stop / Unload stays reachable in diagnostics", () => {
  const app = setup({ search: "?type=movie&id=550" });
  const oldFrame = app.get("player-frame");
  app.key("ArrowDown"); app.get("provider-choice").focus();
  assert.equal(app.document.activeElement.id, "provider-choice");
  chooseProvider(app, "VidBolt");
  assert.equal(app.get("player-frame").src, "https://vidbolt.xyz/movie/550?autoPlay=true");
  app.message({ type: "ready" }, "https://vidbolt.xyz", oldFrame.contentWindow);
  assert.equal(app.posted.length, 0);
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  assert.equal(app.posted.length, 1);
  app.key("ArrowDown"); app.get("diagnostics-open").click();
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "vidbolt-stop");
  app.key("Enter");
  assert.equal(app.get("player-frame").src, "about:blank");
});

test("TV VidFast selection retains TMDB episode and provider through episode navigation", async () => {
  const app = setup({ search: "?showId=1396&season=1&episode=2&provider=vidfast&name=Breaking%20Bad" });
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/tv/1396/1/2");
  app.key("ArrowDown");
  app.key("ArrowDown");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "provider-choice");
  app.key("ArrowUp");
  app.key("ArrowUp");
  app.key("ArrowRight");
  assert.equal(app.document.activeElement.id, "forward");
  app.message({ type: "PLAYER_EVENT", data: { event: "timeupdate", currentTime: 30, duration: 1800 } }, "https://vidfast.vc");
  assert.match(app.get("provider-telemetry").textContent, /VidFast reports 30s/);
  assert.equal(app.get("player-frame").src, "https://vidfast.vc/tv/1396/1/2");
  const target = { showId: 1396, season: 1, episode: 3 };
  const episodes = catalog();
  assert.equal(episodes.pageUrl(target, "off", false, null, true, "Breaking Bad", null, "vidfast"),
    "player-overlay.html?season=1&episode=3&sub=off&showId=1396&from=search&name=Breaking%20Bad&provider=vidfast");
  await flush();
});

test("search-launched real-show player uses the same full-size seek batch path", async () => {
  for (const direction of ["forward", "rewind"]) {
    const sent = [];
    const app = setup({ search: "?showId=1396&season=1&episode=2&sub=off&from=search&name=Breaking%20Bad",
      adapter: {
        open: () => Promise.resolve(), ready: () => Promise.resolve(), close() {}, send() {},
        sendBatch(command, count) { sent.push([command, count]); return Promise.resolve({ id: "search-seek" }); },
        batchStatus() { return Promise.resolve({ id: "search-seek", state: "complete",
          code: "keylist_acknowledged", acknowledged: 60 }); },
      } });
    await startBatch(app, direction, 5);
    assert.match(app.get("player-frame").src, /\/embed\/tv\/1396\/1\/2\?sub_url=/);
    assert.deepEqual(sent, [[direction === "forward" ? "seek_forward" : "seek_backward", 60]]);
    assert.equal(app.document.activeElement.id, direction);
    assert.match(app.get("command-status").textContent, /KEYLIST request acknowledged for 60 inputs/);
  }
});

test("dynamic metadata resolves same-season and cross-season episodes without episode counts", () => {
  const episodes = catalog();
  const rows = [
    { season: 11, number: 6, title: "Earlier season finale" },
    { season: 13, number: 1, title: "The Ring" },
    { season: 13, number: 2, title: "The Coon" },
    { season: 13, number: 3, title: "Margaritaville" },
    { season: 14, number: 1, title: "New season" },
  ];
  const target = (season, number, direction) =>
    episodes.resolveFromRows(rows, episodes.episode(season, number), direction);
  assert.equal(target(13, 2, 1).target.episode, 3);
  assert.equal(target(13, 3, 1).target.season, 14);
  assert.equal(target(14, 1, -1).target.episode, 3);
  assert.equal(target(13, 1, -1).target.season, 11); // Skip absent Season 12.
  assert.equal(target(13, 2, -1).target.episode, 1);
  assert.equal(target(14, 1, 1).kind, "none_known");
  assert.equal(target(13, 4, 1).kind, "unknown");
  assert.equal(target(13, 1, -1).providerAvailability, "unknown");
});

test("metadata filters future and nonregular entries and rejects a mismatched show index", () => {
  const episodes = catalog();
  const sentinel = { season: 13, number: 2, name: "The Coon", type: "regular", airdate: "2009-03-18" };
  const normalized = episodes.normalize([sentinel,
    { season: 13, number: 3, name: "Future", type: "regular", airdate: "2999-01-01" },
    { season: 13, number: 4, name: "Special", type: "significant_special", airdate: "2010-01-01" },
  ], "2026-10-26");
  assert.equal(normalized.length, 1);
  assert.throws(() => episodes.normalize([{ ...sentinel, name: "Wrong show" }], "2026-10-26"),
    /episode_index_mismatch/);
  assert.throws(() => episodes.normalize([sentinel, sentinel], "2026-10-26"),
    /ambiguous_episode_metadata/);
});

test("metadata resolver caches verified listings and keeps HTTP failure and timeout unknown", async () => {
  const episodes = catalog();
  const rows = [
    { season: 13, number: 2, name: "The Coon", type: "regular", airdate: "2009-03-18" },
    { season: 13, number: 3, name: "Margaritaville", type: "regular", airdate: "2009-03-25" },
  ];
  let fetches = 0;
  const saved = new Map();
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const realClock = { setTimeout, clearTimeout };
  const resolver = episodes.createResolver({ storage, clock: realClock, today: "2026-10-26", fetch: async () => {
    fetches += 1;
    return { ok: true, json: async () => rows };
  } });
  const current = episodes.episode(13, 2);
  assert.equal((await resolver.resolve(current, 1)).target.episode, 3);
  assert.equal((await resolver.resolve(current, -1)).kind, "none_known");
  assert.equal(fetches, 1);
  const cached = episodes.createResolver({ storage, clock: realClock, today: "2026-10-26", fetch: async () => {
    throw Error("cache was not used");
  } });
  assert.equal((await cached.resolve(current, 1)).kind, "catalogued");
  const unavailable = episodes.createResolver({ storage: {}, clock: realClock, fetch: async () => ({ ok: false }) });
  assert.equal((await unavailable.resolve(current, 1)).kind, "unknown");
  let expire;
  const clock = { setTimeout(callback) { expire = callback; return 1; }, clearTimeout() {} };
  const slow = episodes.createResolver({ storage: {}, clock, fetch: () => new Promise(() => {}) });
  const outcome = slow.resolve(current, 1);
  await flush();
  expire();
  assert.equal((await outcome).reason, "timeout");
});

test("Cyberpunk original TVDB identity retains Season 2 numbering and rejects the separate sequel", async () => {
  const episodes = catalog();
  const rows = Array.from({ length: 10 }, (_, i) => ({ season: 1, number: i + 1,
    name: "Original " + (i + 1), type: "regular", airdate: "2022-09-13" })).concat(
    Array.from({ length: 10 }, (_, i) => ({ season: 2, number: i + 1,
      name: ["Last Chance for a Slow Dance", "Give Me Another Day", "0 + 2 = 1"][i]
        || "Sequel " + (i + 1), type: "regular", airdate: "2026-10-20" })));
  const urls = [];
  const resolver = episodes.createResolver({ showId: 105248, tvdbId: 384541,
    today: "2026-10-29", storage: {}, clock: { setTimeout, clearTimeout },
    fetch: async url => { urls.push(url);
      return { ok: true, json: async () => url.includes("lookup")
        ? { id: 48945, externals: { thetvdb: 384541 } } : rows }; } });
  const current = { showId: 105248, season: 2, episode: 2 };
  assert.deepEqual(JSON.parse(JSON.stringify((await resolver.resolve(current, 1)).target)),
    { showId: 105248, season: 2, episode: 3, title: "0 + 2 = 1" });
  assert.equal((await resolver.resolve({ ...current, episode: 3 }, -1)).target.episode, 2);
  assert.equal((await resolver.resolve({ ...current, episode: 10 }, 1)).kind, "none_known");
  assert.equal((await resolver.resolve({ ...current, season: 1, episode: 10 }, 1)).target.season, 2);
  assert.deepEqual(urls, ["https://api.tvmaze.com/lookup/shows?thetvdb=384541",
    "https://api.tvmaze.com/shows/48945/episodes"]);
  assert.match(episodes.pageUrl(current, "off", false, null, true, "Cyberpunk", 384541), /tvdb=384541$/);
  const wrong = episodes.createResolver({ showId: 105248, tvdbId: 384541,
    storage: {}, clock: { setTimeout, clearTimeout }, fetch: async () => ({ ok: true,
      json: async () => ({ id: 88337, externals: { thetvdb: null } }) }) });
  assert.equal((await wrong.resolve(current, 1)).kind, "unknown");
});

test("remote reaches Previous, Next, Subtitles, Episode List and keeps playback controls reachable", () => {
  const app = setup();
  app.key("ArrowUp");
  const reached = new Set([app.document.activeElement.id]);
  app.key("ArrowLeft"); reached.add(app.document.activeElement.id); // Rewind
  app.key("ArrowDown"); reached.add(app.document.activeElement.id); // Previous
  app.key("ArrowRight"); reached.add(app.document.activeElement.id); // List
  app.key("ArrowRight"); reached.add(app.document.activeElement.id); // Next
  app.key("ArrowRight"); app.key("ArrowRight"); app.key("ArrowRight");
  reached.add(app.document.activeElement.id); // Subtitles
  app.key("ArrowUp");
  reached.add(app.document.activeElement.id);
  assert.deepEqual([...reached].sort(), ["episodes", "next-episode", "play-pause",
    "previous-episode", "rewind", "subtitles"].sort());
  assert.deepEqual(app.navigation, []);
});

test("Previous and Next navigate on one press, once, with subtitle mode", async () => {
  const previous = setup({ search: "?season=13&episode=2&sub=off" });
  previous.key("ArrowUp"); previous.key("ArrowLeft"); previous.key("ArrowDown");
  assert.equal(previous.document.activeElement.id, "previous-episode");
  previous.key("Enter"); previous.key("Enter"); previous.key("Enter", true);
  await flush();
  assert.deepEqual(previous.navigation, ["player-overlay.html?season=13&episode=1&sub=off&episodeTrail=13%3A2"]);

  const next = setup({ search: "?season=13&episode=2&sub=off" });
  next.key("ArrowUp"); next.key("ArrowRight"); next.key("ArrowDown");
  assert.equal(next.document.activeElement.id, "next-episode");
  next.key("Enter");
  await flush();
  assert.deepEqual(next.navigation, ["player-overlay.html?season=13&episode=3&sub=off&episodeTrail=13%3A2"]);
  const loaded = setup({ search: "?season=13&episode=3&sub=off" });
  await flush();
  assert.match(loaded.get("player-frame").src, /\/2190\/13\/3\?sub_url=/);
  assert.match(loaded.get("episode-caption").textContent, /Margaritaville/);
  assert.equal(loaded.get("subtitle-mode").textContent, "OFF");
});

test("moving focus or hiding controls cancels a pending episode change", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off" });
  app.key("ArrowUp"); app.key("ArrowRight"); app.key("ArrowDown");
  app.key("Enter"); app.key("ArrowLeft");
  await flush();
  assert.deepEqual(app.navigation, []);
  app.key("ArrowRight"); app.key("Enter"); app.key("Escape");
  await flush();
  assert.deepEqual(app.navigation, []);
});

test("VidFast episode transition keeps the selected provider and TMDB show ID", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidfast" });
  app.key("ArrowUp"); app.key("ArrowRight"); app.key("ArrowDown"); app.key("Enter");
  await flush();
  assert.deepEqual(app.navigation, ["player-overlay.html?season=13&episode=3&sub=off&provider=vidfast&episodeTrail=13%3A2"]);
  const loaded = setup({ search: "?season=13&episode=3&sub=off&provider=vidfast" });
  assert.equal(loaded.get("player-frame").src,
    "https://vidfast.vc/tv/2190/13/3");
});

test("VidFast subtitle button does not claim an unverified provider setting", () => {
  const app = setup({ search: "?season=13&episode=2&provider=vidfast" });
  app.key("ArrowUp"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "subtitles");
  app.key("Enter");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("player-frame").sourceChanges, 1);
  assert.match(app.get("command-status").textContent, /no tested VidFast subtitle selection/);
});

test("switching provider retains the TVmaze metadata link and updates its provider credit", () => {
  assert.match(html, /id="metadata-credit"[^>]*>Episode metadata: <a href="https:\/\/www\.tvmaze\.com/);
  const app = setup();
  assert.equal(app.get("metadata-provider-credit").textContent, "YapGrid playback availability is unverified");
  app.key("ArrowDown"); app.get("provider-choice").focus(); chooseProvider(app, "VidBolt");
  assert.equal(app.get("metadata-provider-credit").textContent, "VidBolt playback availability is unverified");
});

test("episode controls cross season boundaries and unknown metadata never navigates", async () => {
  const episodes = catalog();
  const rows = [
    { season: 13, number: 14, title: "Season finale" },
    { season: 14, number: 1, title: "New season" },
  ];
  const resolver = { current: item => Promise.resolve(item),
    resolve: (item, direction) => Promise.resolve(episodes.resolveFromRows(rows, item, direction)) };
  const next = setup({ search: "?season=13&episode=14&sub=off", episodeResolver: resolver });
  next.key("ArrowUp"); next.key("ArrowRight"); next.key("ArrowDown"); next.key("Enter");
  await flush();
  assert.deepEqual(next.navigation, ["player-overlay.html?season=14&episode=1&sub=off&episodeTrail=13%3A14"]);

  const previous = setup({ search: "?season=14&episode=1&sub=on", episodeResolver: resolver });
  previous.key("ArrowUp"); previous.key("ArrowLeft"); previous.key("ArrowDown"); previous.key("Enter");
  await flush();
  assert.deepEqual(previous.navigation, ["player-overlay.html?season=13&episode=14&sub=on&episodeTrail=14%3A1"]);

  const unknown = setup({ episodeResolver: { current: () => Promise.resolve(null),
    resolve: () => Promise.resolve({ kind: "unknown", reason: "timeout" }) } });
  unknown.key("ArrowUp"); unknown.key("ArrowRight"); unknown.key("ArrowDown"); unknown.key("Enter");
  await flush();
  assert.match(unknown.get("command-status").textContent, /unavailable\. Press OK to retry/);
  unknown.key("Enter");
  await flush();
  assert.deepEqual(unknown.navigation, []);
});

test("metadata boundaries cannot launch unlisted episodes or autoplay", async () => {
  const first = setup({ search: "?season=13&episode=1&sub=on" });
  await flush();
  first.key("ArrowUp"); first.key("ArrowLeft"); first.key("ArrowDown"); first.key("Enter");
  await flush();
  assert.equal(first.get("previous-episode").attributes["aria-disabled"], "true");
  assert.deepEqual(first.navigation, []);
  assert.match(first.get("command-status").textContent, /first episode/);
  const final = setup({ search: "?season=13&episode=14&sub=off&testEnd=1" });
  await flush();
  final.key("ArrowUp"); final.key("ArrowRight"); final.key("ArrowDown"); final.key("Enter");
  await flush();
  assert.equal(final.get("next-episode").attributes["aria-disabled"], "true");
  assert.equal(final.get("manual-end").hidden, true);
  assert.equal(final.get("up-next").hidden, true);
  assert.deepEqual(final.navigation, []);
});

test("manual next episode prompt has no countdown or automatic navigation", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(app.get("up-next").hidden, false);
  assert.equal(app.document.activeElement.id, "up-next-play");
  assert.equal(app.get("up-next-identity").textContent, "S13 E3");
  assert.equal(app.get("up-next-name").textContent, "Margaritaville");
  assert.equal((html.match(/id="up-next-play"/g) || []).length, 1);
  assert.doesNotMatch(html, /up-next-art|up-next-cancel|up-next-availability/);
  assert.doesNotMatch(html, /up-next-countdown|Playing next episode in/);
  app.advance(30000);
  assert.deepEqual(app.navigation, []);
  app.key("Enter");
  assert.match(app.navigation[0], /season=13&episode=3/);
  app.get("up-next-play").click();
  assert.equal(app.navigation.length, 1);
});

test("validated VidBolt position at 95 percent triggers Up Next even after a seek", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 50 }, "https://vidbolt.xyz");
  app.key("ArrowDown"); app.key("ArrowRight"); app.key("Enter");
  assert.equal(app.get("up-next").hidden, true, "seek preview alone is not playback position");
  app.message({ type: "timeupdate", time: 95 }, "https://vidbolt.xyz");
  await flush();
  assert.equal(app.get("up-next").hidden, false);
  assert.equal(app.document.activeElement.id, "forward", "active seek interaction keeps focus");
  assert.equal(app.navigation.length, 0);
});

test("95 percent fallback waits for valid duration and ended can trigger while seek is pending", async () => {
  const missing = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  missing.get("player-frame").fire("load");
  missing.message({ type: "timeupdate", time: 500 }, "https://vidbolt.xyz");
  await flush();
  assert.equal(missing.get("up-next").hidden, true);

  const ended = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  ended.get("player-frame").fire("load");
  ended.key("ArrowDown"); ended.key("ArrowRight"); ended.key("Enter");
  ended.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(ended.get("up-next").hidden, false);
  assert.equal(ended.document.activeElement.id, "forward", "ended does not steal focus from seek preview");
});

test("active seek can navigate to Up Next, and the compact title truncates", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 40 }, "https://vidbolt.xyz");
  app.key("ArrowDown"); app.key("ArrowRight");
  app.message({ type: "timeupdate", time: 96 }, "https://vidbolt.xyz");
  await flush();
  assert.equal(app.get("up-next").hidden, false);
  assert.equal(app.document.activeElement.id, "forward");
  app.key("ArrowDown");
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "up-next-play");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "episodes");
  assert.equal(app.get("up-next").hidden, false);
  app.key("Backspace");
  assert.equal(app.get("up-next").hidden, true);
  assert.match(css, /\.up-next\s*\{[^}]*width:\s*max-content/);
  assert.match(css, /\.up-next\s*\{[^}]*max-width:\s*min\(336px/);
  assert.match(css, /\.up-next-name-viewport[^}]*overflow:\s*hidden/);
  assert.match(css, /prefers-reduced-motion:\s*reduce[^}]*animation:\s*none/s);
});

test("Next Episode remains independent while the five-second control overlay hides", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt", desktop: true });
  app.get("player-frame").fire("load");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 96 }, "https://vidbolt.xyz");
  await flush();
  assert.equal(app.get("up-next").hidden, false);
  assert.equal(app.document.activeElement.id, "up-next-play");
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("overlay").classList.contains("is-visible"), false);
  assert.equal(app.get("up-next").hidden, false);
  assert.equal(app.document.activeElement.id, "up-next-play");
  app.key("Enter");
  assert.equal(app.navigation.length, 1);
  assert.match(app.navigation[0], /season=13&episode=3/);
});

test("main-control focus returns to Next when the five-second hide transition runs", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 96 }, "https://vidbolt.xyz");
  await flush();
  assert.equal(app.document.activeElement.id, "up-next-play");
  app.key("ArrowLeft");
  assert.equal(app.document.activeElement.id, "rewind");
  app.advance(5000);
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  assert.equal(app.get("rewind").tabIndex, -1);
  assert.equal(app.document.activeElement.id, "up-next-play");
  app.key("Enter");
  assert.equal(app.navigation.length, 1);
  assert.match(app.navigation[0], /season=13&episode=3/);
});

test("focus restoration waits for an active seek or diagnostics interaction", async () => {
  const seeking = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  seeking.get("player-frame").fire("load");
  seeking.message({ type: "play" }, "https://vidbolt.xyz");
  seeking.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  seeking.message({ type: "timeupdate", time: 40 }, "https://vidbolt.xyz");
  seeking.key("ArrowLeft"); seeking.key("Enter");
  seeking.message({ type: "timeupdate", time: 96 }, "https://vidbolt.xyz");
  await flush();
  assert.equal(seeking.document.activeElement.id, "rewind");
  seeking.advance(5000);
  assert.equal(seeking.state(), "CONTROLS_VISIBLE", "pending seek keeps the controls interaction intact");
  assert.equal(seeking.document.activeElement.id, "rewind");

  const menu = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  menu.get("player-frame").fire("load");
  menu.message({ type: "ready" }, "https://vidbolt.xyz");
  menu.message({ type: "play" }, "https://vidbolt.xyz");
  menu.get("diagnostics-open").click();
  const menuFocus = menu.document.activeElement.id;
  menu.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(menu.get("up-next").hidden, false);
  assert.equal(menu.document.activeElement.id, menuFocus);
});

test("Next icon stays vertically centered across short and overflowing titles", () => {
  assert.match(css, /\.up-next\s*\{[^}]*display:\s*flex[^}]*align-items:\s*center/s);
  assert.match(css, /\.up-next-copy\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.up-next #up-next-play\s*\{[^}]*align-self:\s*center[^}]*margin:\s*0/);
  assert.match(css, /\.up-next-name-viewport\.is-overflowing \.up-next-name\s*\{[^}]*animation:/);
  assert.doesNotMatch(css, /\.up-next #up-next-play\s*\{[^}]*margin-top:/);
});

test("Next Episode is a player-root sibling and uses stable bottom-right viewport anchoring", () => {
  assert.match(html, /<\/section>\s*<section id="up-next"/);
  assert.match(css, /\.player-shell\s*\{[^}]*position:\s*relative/);
  assert.match(css, /\.up-next\s*\{[^}]*position:\s*absolute/);
  assert.match(css, /\.up-next\s*\{[^}]*right:\s*clamp\(24px/);
  assert.match(css, /\.up-next\s*\{[^}]*bottom:\s*clamp\(24px/);
  assert.doesNotMatch(css, /\.up-next\s*\{[^}]*position:\s*fixed/);
});

test("short Up Next titles stay still while measured long titles receive a bounded marquee", async () => {
  const short = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  short.get("up-next-name").scrollWidth = 60;
  short.get("up-next-name-viewport").clientWidth = 60;
  short.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(short.get("up-next-name-viewport").classList.contains("is-overflowing"), false);

  const long = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  long.get("up-next-name").scrollWidth = 420;
  long.get("up-next-name-viewport").clientWidth = 190;
  long.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(long.get("up-next-name-viewport").classList.contains("is-overflowing"), true);
  assert.match(css, /\.up-next-name-viewport\.is-overflowing \.up-next-name\s*\{[^}]*animation:/);
  assert.match(css, /up-next-name-marquee[\s\S]*translateX\(var\(--up-next-overflow/);
});

test("Next Episode dismissal returns focus and never reopens during that player session", async () => {
  const app = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  app.key("Backspace");
  assert.equal(app.get("up-next").hidden, true);
  assert.equal(app.get("up-next-play").tabIndex, -1);
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  app.message({ type: "durationchange", duration: 100 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 20 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 96 }, "https://vidbolt.xyz");
  app.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(app.get("up-next").hidden, true);
  assert.notEqual(app.document.activeElement.id, "up-next-play");
  assert.deepEqual(app.navigation, []);
});

test("unvalidated end signals are ignored and card cleanup has no lingering timers", () => {
  const app = setup({ search: "?testEnd=1" });
  app.message({ type: "ended" });
  assert.equal(app.state(), "PLAYBACK_HIDDEN");
  app.key("ArrowUp");
  app.message({ type: "ended" });
  assert.equal(app.get("up-next").hidden, true);
  app.get("manual-end").click();
  app.get("next-episode").click();
  assert.deepEqual(app.navigation, []);
  app.pagehide();
  app.advance(20000);
  assert.deepEqual(app.navigation, []);
  assert.equal(app.timers.size, 0);

  const regular = setup();
  assert.equal(regular.get("manual-end").hidden, true);
  regular.key("ArrowUp"); regular.key("ArrowDown"); regular.key("ArrowDown");
  assert.notEqual(regular.document.activeElement.id, "manual-end");
});

test("Episode List placeholder returns to the same episode and subtitle mode", () => {
  const nodes = {
    "return-player": { href: "", focused: false, focus() { this.focused = true; } },
    "return-episode": { textContent: "" },
  };
  let keydown;
  const navigation = [];
  const window = {
    location: { search: "?season=13&episode=3&sub=off&testEnd=1", origin: previewOrigin,
      replace(path) { navigation.push(path); } },
    document: { getElementById(id) { return nodes[id]; },
      addEventListener(name, handler) { if (name === "keydown") keydown = handler; } },
  };
  runInNewContext(catalogScript, { window });
  runInNewContext(listScript, { window });
  assert.match(listHtml, /Episode List/);
  assert.equal(nodes["return-player"].href,
    "player-overlay.html?season=13&episode=3&sub=off&testEnd=1");
  assert.equal(nodes["return-player"].focused, true);
  assert.match(nodes["return-episode"].textContent, /Season 13 · Episode 3/);
  keydown({ key: "Backspace", preventDefault() {} });
  assert.deepEqual(navigation, [nodes["return-player"].href]);
});

test("Episode List preserves a manually chosen VidFast provider", () => {
  const nodes = {
    "return-player": { href: "", focus() {} },
    "return-episode": { textContent: "" },
  };
  const window = {
    location: { search: "?season=13&episode=3&sub=off&provider=vidfast", origin: previewOrigin },
    document: { getElementById(id) { return nodes[id]; }, addEventListener() {} },
  };
  runInNewContext(catalogScript, { window });
  runInNewContext(listScript, { window });
  assert.equal(nodes["return-player"].href,
    "player-overlay.html?season=13&episode=3&sub=off&provider=vidfast");
});

test("Horizon subtitle menu keeps the selected episode without reloading YapGrid", () => {
  const app = setup({ search: "?season=13&episode=3&sub=off" });
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  assert.equal(app.get("independent-subtitle-menu").hidden, false);
  assert.equal(app.get("player-frame").sourceChanges, 1);
  assert.deepEqual(app.navigation, []);
  app.key("Backspace");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
});

test("a seek that lands on an earlier keyframe still counts as arrived, so controls are not locked for the 20 s grace", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt" });
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 1500 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 100 }, "https://vidbolt.xyz");
  app.key("ArrowDown");
  app.get("forward").click();
  const seeks = () => app.posted.filter(item => item.data.type === "seek");
  assert.equal(seeks().length, 1);
  assert.equal(seeks()[0].data.time, 110);
  app.get("forward").click();
  assert.equal(seeks().length, 1, "a second press is dropped while the first seek is unconfirmed");
  app.message({ type: "timeupdate", time: 104.5 }, "https://vidbolt.xyz"); // HLS landed 5.5 s before the target
  app.get("forward").click();
  assert.equal(seeks().length, 2, "arrival was recognised, so Forward works again");
});

test("a pre-roll ending does not offer the next episode", async () => {
  const preroll = setup({ search: "?season=13&episode=2&sub=off&provider=vidbolt" });
  preroll.get("player-frame").fire("load");
  preroll.message({ type: "ready" }, "https://vidbolt.xyz");
  preroll.message({ type: "durationchange", duration: 30 }, "https://vidbolt.xyz");
  preroll.message({ type: "play" }, "https://vidbolt.xyz");
  preroll.message({ type: "ended" }, "https://vidbolt.xyz");
  await flush();
  assert.equal(preroll.get("up-next").hidden, true);
});

test("timeline track anchors playhead with relative positioning context and negative margins", () => {
  assert.match(css, /\.timeline-track \{[^}]*position: relative;/);
  assert.match(css, /#timeline-fill \{[^}]*position: absolute;[^}]*top: 0;[^}]*left: 0;/);
  assert.match(css, /#timeline-playhead \{[^}]*position: absolute;[^}]*top: 50%;[^}]*left: 0;/);
  assert.match(css, /#timeline-playhead \{[^}]*margin-top: -9px;[^}]*margin-left: -9px;/);
  assert.doesNotMatch(css, /#timeline-playhead \{[^}]*transform: translate/);
});

test("timeline updates style properties at 0, 50, 100 percent, freezes on pause, and clears on stale or unload", () => {
  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  const timeline = app.get("playback-timeline");
  const fill = app.get("timeline-fill");
  const playhead = app.get("timeline-playhead");
  app.key("ArrowUp"); // Hidden overlays are not redrawn on every report; they flush when shown.

  // 0%
  app.message({ type: "durationchange", duration: 200 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 0 }, "https://vidbolt.xyz");
  assert.equal(timeline.hidden, false);
  assert.equal(fill.style.width, "0.00%");
  assert.equal(playhead.style.left, "0.00%");
  assert.equal(fill.getAttribute("style"), null, "CSP-safe CSSOM updates avoid inline style attributes");
  assert.equal(playhead.getAttribute("style"), null);

  // 50%
  app.message({ type: "timeupdate", time: 100 }, "https://vidbolt.xyz");
  assert.equal(fill.style.width, "50.00%");
  assert.equal(playhead.style.left, "50.00%");

  // 100%
  app.message({ type: "timeupdate", time: 200 }, "https://vidbolt.xyz");
  assert.equal(fill.style.width, "100.00%");
  assert.equal(playhead.style.left, "100.00%");

  // Pause freezes playhead without expiring as stale
  app.message({ type: "pause" }, "https://vidbolt.xyz");
  app.advance(20000);
  app.key("ArrowUp");
  assert.equal(timeline.hidden, false, "paused playback preserves timeline visibility");
  assert.equal(playhead.style.left, "100.00%");

  // Resumed play expires after 16s without fresh position
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.advance(16000);
  app.key("ArrowUp");
  assert.equal(timeline.hidden, true, "stale playing playback hides timeline");
  assert.equal(fill.style.width, "0%");
  assert.equal(playhead.style.left, "0%");

  // Combined timeupdate with duration updates timeline without separate durationchange
  app.message({ type: "timeupdate", time: 60, duration: 300 }, "https://vidbolt.xyz");
  assert.equal(timeline.hidden, false);
  assert.equal(app.get("timeline-current").textContent, "1:00");
  assert.equal(app.get("timeline-duration").textContent, "5:00");
  assert.equal(fill.style.width, "20.00%");
  assert.equal(playhead.style.left, "20.00%");

  // Switching provider unloads and clears timeline
  app.get("provider-choice").focus();
  chooseProvider(app, "Vidy");
  assert.equal(timeline.hidden, true);
  assert.equal(fill.style.width, "0%");
  assert.equal(playhead.style.left, "0%");
});

test("secondary controls render self-contained inline SVG icons without visible overlapping labels", () => {
  for (const id of ["previous-episode", "episodes", "next-episode", "provider-choice",
    "recover-provider", "subtitles", "audio-language", "diagnostics-open", "watch-fullscreen", "watch-exit"]) {
    const pattern = new RegExp('id="' + id + '"[^>]*>[\\s\\S]*?<svg[^>]*aria-hidden="true"[\\s\\S]*?<\\/svg>[\\s\\S]*?<span class="action-label"');
    assert.match(html, pattern, id + " must have inline SVG and hidden action-label");
  }
  assert.match(css, /\.action-row button \{[^}]*font-size: 0;[^}]*line-height: 0;[^}]*overflow: hidden;/);
  assert.match(css, /\.action-row button \{[^}]*border-radius: 50%;/);
  assert.match(css, /\.action-row button::before \{ content: none !important; \}/);
  assert.match(css, /\.action-label \{ position: absolute; width: 1px; height: 1px;/);
  assert.match(css, /\.action-row button:focus[^{]*\{ outline: 2px solid/);
});

test("Audio language menu supports D-pad selection, persists preference, and relaunches VidBolt", () => {
  const sessionStorageMap = new Map();
  const mockSessionStorage = {
    getItem(k) { return sessionStorageMap.get(k) || null; },
    setItem(k, v) { sessionStorageMap.set(k, String(v)); },
    removeItem(k) { sessionStorageMap.delete(k); },
  };
  const app = setup({
    search: "?showId=1396&season=1&episode=2&from=search&provider=vidbolt",
    subtitleSessionStorage: mockSessionStorage,
  });
  // Initially, button label is Default
  assert.equal(app.get("audio-language-mode").textContent, "Default");
  assert.equal(app.get("audio-language-menu").hidden, true);

  // Focus audio-language button
  app.key("ArrowUp");
  app.get("audio-language").focus();
  assert.equal(app.document.activeElement.id, "audio-language");

  // Press OK to open menu
  app.key("Enter");
  assert.equal(app.state(), "SUBMENU_OPEN");
  assert.equal(app.get("audio-language-menu").hidden, false);
  assert.equal(app.document.activeElement.id, "audio-lang-auto");
  assert.equal(app.get("audio-lang-auto").getAttribute("aria-pressed"), "true");
  const initialLoads = app.get("player-frame").sourceChanges;
  app.key("Enter");
  assert.equal(app.get("audio-language-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "audio-language");
  assert.equal(app.get("player-frame").sourceChanges, initialLoads,
    "choosing the active language closes the menu without reloading playback");
  app.key("Enter");

  // ArrowDown to English
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "audio-lang-en");

  // ArrowDown to Japanese
  app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "audio-lang-ja");

  // Simulate established playback position
  app.get("player-frame").fire("load");
  app.message({ type: "ready" }, "https://vidbolt.xyz");
  app.message({ type: "durationchange", duration: 1800 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 450 }, "https://vidbolt.xyz");

  // Press OK to select Japanese
  app.key("Enter");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("audio-language-menu").hidden, true);
  assert.equal(app.document.activeElement.id, "audio-language");
  assert.equal(app.get("audio-language-mode").textContent, "Japanese");
  assert.equal(app.get("audio-lang-ja").getAttribute("aria-pressed"), "true");
  assert.equal(app.get("audio-lang-auto").getAttribute("aria-pressed"), "false");

  // Check URL of new frame has audio=ja
  assert.match(app.get("player-frame").src, /vidbolt\.xyz\/tv\/1396\/1\/2\?autoPlay=true&audio=ja/);

  // No routine technical status message shown on audio preference change
  assert.equal(app.get("command-status").textContent, "");

  // Independent subtitles remain OFF
  assert.equal(app.get("subtitle-mode").textContent, "OFF");
});

test("Audio language selection preserves movie identity and timestamp on relaunch", () => {
  const sessionStorageMap = new Map();
  const mockSessionStorage = {
    getItem(k) { return sessionStorageMap.get(k) || null; },
    setItem(k, v) { sessionStorageMap.set(k, String(v)); },
    removeItem(k) { sessionStorageMap.delete(k); },
  };
  const app = setup({
    search: "?type=movie&id=550&from=search&provider=vidbolt",
    subtitleSessionStorage: mockSessionStorage,
  });
  app.key("ArrowDown");
  app.get("audio-language").focus();
  app.key("Enter");
  assert.equal(app.state(), "SUBMENU_OPEN");

  // ArrowDown down to German
  app.key("ArrowDown"); // en
  app.key("ArrowDown"); // ja
  app.key("ArrowDown"); // de
  assert.equal(app.document.activeElement.id, "audio-lang-de");

  // Select German
  app.key("Enter");
  assert.equal(app.get("audio-language-mode").textContent, "German");
  assert.match(app.get("player-frame").src, /vidbolt\.xyz\/movie\/550\?autoPlay=true&audio=de/);
  assert.equal(app.get("command-status").textContent, "");

  // Back closes without changing if open
  app.key("Enter"); // re-open
  assert.equal(app.state(), "SUBMENU_OPEN");
  app.key("Backspace");
  assert.equal(app.state(), "CONTROLS_VISIBLE");
  assert.equal(app.get("audio-language-mode").textContent, "German");
});

test("Phase 5H: VidZen uses a stacked-server icon distinct from Language and lineup is VidBolt, Vidy, VidZen, YapGrid", () => {
  const serverBtn = html.match(/id="vidzen-server"[\s\S]*?<\/button>/)[0];
  const langBtn = html.match(/id="audio-language"[\s\S]*?<\/button>/)[0];
  assert.match(serverBtn, /<rect[^>]*y="3"[\s\S]*<rect[^>]*y="10"[\s\S]*<rect[^>]*y="17"/);
  assert.doesNotMatch(serverBtn, /<circle cx="12" cy="12" r="9"/);
  assert.match(langBtn, /<circle cx="12" cy="12" r="10"/);

  const app = setup({ search: "?type=movie&id=550&from=search&provider=vidbolt" });
  app.key("ArrowDown");
  app.get("provider-choice").click();
  const labels = app.get("provider-options").children.map(button => button.textContent);
  assert.equal(labels.length, 4);
  assert.match(labels[0], /VidBolt/);
  assert.match(labels[1], /Vidy/);
  assert.match(labels[2], /VidZen/);
  assert.match(labels[3], /YapGrid/);
});

test("Phase 5H: Horizon subtitles work on Vidy and VidZen and report YapGrid sync limitation", async () => {
  const subtitleFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      release: "Fight.Club.1999",
      text: "1\n00:01:00,000 --> 00:01:05,000\nFirst rule.\n",
    }),
  });

  for (const provider of ["vidy", "vidzen"]) {
    const app = setup({
      search: `?type=movie&id=550&from=search&provider=${provider}`,
      subtitleFetch,
    });
    assert.equal(app.get("subtitles").disabled, false, provider);
    assert.equal(app.get("subtitle-mode").textContent, "OFF", provider);
    app.key("ArrowDown");
    app.get("subtitles").focus();
    app.key("Enter");
    assert.equal(app.get("independent-subtitle-menu").hidden, false, provider);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(app.get("independent-subtitle-status").textContent, /English available/, provider);
    app.key("ArrowDown");
    app.key("Enter");
    assert.equal(app.get("subtitle-mode").textContent, "EN", provider);

    if (provider === "vidy") {
      app.message(JSON.stringify({
        type: "PLAYER_EVENT",
        data: { event: "timeupdate", currentTime: 62, duration: 7200, id: "550", mediaType: "movie" },
      }), "https://www.vidy.st");
    } else {
      app.message({ type: "vidzen:status", currentTime: 62, duration: 7200, paused: false }, "https://vidzen.fun");
    }
    assert.equal(app.get("horizon-caption-text").textContent, "First rule.", provider);

    if (provider === "vidy") {
      app.message(JSON.stringify({
        type: "PLAYER_EVENT",
        data: { event: "timeupdate", currentTime: 10, duration: 7200, id: "550", mediaType: "movie" },
      }), "https://www.vidy.st");
    } else {
      app.message({ type: "vidzen:status", currentTime: 10, duration: 7200, paused: true }, "https://vidzen.fun");
    }
    assert.equal(app.get("horizon-caption-text").textContent, "", provider);
  }

  const yap = setup({ search: "?type=movie&id=550&from=search&provider=yapgrid", subtitleFetch });
  assert.equal(yap.get("subtitles").disabled, false);
  yap.key("ArrowDown");
  yap.get("subtitles").click();
  assert.equal(yap.get("independent-subtitle-menu").hidden, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(yap.get("independent-subtitle-status").textContent, /YapGrid cannot report playback time for subtitle sync/);
  assert.equal(yap.get("independent-subtitle-offset").hidden, true);
  assert.equal(yap.get("horizon-caption-text").textContent, "");
});

test("Phase 5H: manual Next Episode works across Vidy, VidZen, and YapGrid without autoplay", async () => {
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const savedVidy = progressStorage();
  const vidy = setup({
    search: "?showId=2190&season=13&episode=1&provider=vidy",
    progressStorage: savedVidy,
  });
  const oldVidyFrame = vidy.get("player-frame");
  // Short ad must not trigger Up Next
  vidy.message(JSON.stringify({
    type: "PLAYER_EVENT",
    data: { event: "timeupdate", currentTime: 19, duration: 20, id: "2190", mediaType: "tv", season: 13, episode: 1 },
  }), "https://www.vidy.st");
  await flush();
  assert.equal(vidy.get("up-next").hidden, true);
  // Verified >= 95% episode timeupdate triggers manual Next Episode
  vidy.message(JSON.stringify({
    type: "PLAYER_EVENT",
    data: { event: "timeupdate", currentTime: 1150, duration: 1200, id: "2190", mediaType: "tv", season: 13, episode: 1 },
  }), "https://www.vidy.st");
  await flush();
  assert.equal(vidy.get("up-next").hidden, false);
  assert.equal(vidy.get("up-next-identity").textContent, "S13 E2");
  assert.deepEqual(vidy.navigation, [], "never auto-advances");
  vidy.key("Enter");
  assert.deepEqual(vidy.navigation, ["player-overlay.html?season=13&episode=2&sub=off&provider=vidy&episodeTrail=13%3A1"]);
  // Stale old frame ignored
  vidy.message(JSON.stringify({
    type: "PLAYER_EVENT",
    data: { event: "ended", currentTime: 1200, duration: 1200, id: "2190", mediaType: "tv", season: 13, episode: 1 },
  }), "https://www.vidy.st", oldVidyFrame.contentWindow);

  const savedZen = progressStorage();
  const zen = setup({
    search: "?showId=2190&season=13&episode=2&provider=vidzen",
    progressStorage: savedZen,
  });
  zen.message({ type: "vidzen", event: "ended", currentTime: 1200, duration: 1200 }, "https://vidzen.fun");
  await flush();
  assert.equal(zen.get("up-next").hidden, false);
  assert.equal(zen.get("up-next-identity").textContent, "S13 E3");
  assert.equal(savedZen.read().items[0].completed, true);
  zen.key("Enter");
  assert.deepEqual(zen.navigation, ["player-overlay.html?season=13&episode=3&sub=off&provider=vidzen&episodeTrail=13%3A2"]);

  const yap = setup({ search: "?showId=2190&season=13&episode=2&provider=yapgrid&testEnd=1" });
  yap.key("ArrowDown");
  yap.get("manual-end").click();
  await flush();
  assert.equal(yap.get("up-next").hidden, false);
  assert.equal(yap.get("up-next-identity").textContent, "S13 E3");
  yap.key("Enter");
  assert.deepEqual(yap.navigation, ["player-overlay.html?season=13&episode=3&sub=off&testEnd=1&episodeTrail=13%3A2"]);

  const movie = setup({ search: "?type=movie&id=550&from=search&provider=vidzen" });
  movie.message({ type: "vidzen", event: "ended", currentTime: 7200, duration: 7200 }, "https://vidzen.fun");
  await flush();
  assert.equal(movie.get("up-next").hidden, true, "movies never show Next Episode");
});

test("Video Lab: ArrowDown from active control bar focuses Retry directly and falls back when unavailable", () => {
  for (const search of ["?type=movie&id=550&provider=vidbolt&from=search", "?showId=2190&season=13&episode=2&provider=vidbolt&from=search"]) {
    const app = setup({ search });
    app.key("ArrowDown");
    assert.equal(app.document.activeElement.id, "play-pause", search);
    app.key("ArrowDown");
    assert.equal(app.document.activeElement.id, "recover-provider", search);
    const oldFrame = app.get("player-frame");
    app.key("Enter");
    assert.notEqual(app.get("player-frame"), oldFrame, "OK triggers Retry");
    app.key("ArrowUp");
    assert.ok(["rewind", "play-pause", "forward"].includes(app.document.activeElement.id), "ArrowUp returns to playback row");
    app.key("Backspace");
    assert.equal(app.state(), "PLAYBACK_HIDDEN", "Back hides controls");
  }

  const fallback = setup({ search: "?showId=2190&season=13&episode=2&provider=vidbolt&from=search" });
  fallback.get("recover-provider").hidden = true;
  fallback.key("ArrowDown");
  assert.equal(fallback.document.activeElement.id, "play-pause");
  fallback.key("ArrowDown");
  assert.notEqual(fallback.document.activeElement.id, "recover-provider", "hidden Retry is not focused");
  assert.equal(fallback.get(fallback.document.activeElement.id).hidden, false, "falls back to valid visible control");
});

test("timeline drag previews without seeking, ignores playback reports, and seeks once on release", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", desktop: true });
  const track = app.get("timeline-track");
  const handlers = {};
  app.get("player-frame").fire("load");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 100, duration: 2000 }, "https://vidbolt.xyz");
  app.get("player-shell").click();
  track.getBoundingClientRect = () => ({ left: 0, width: 200 });
  const seeks = () => app.posted.filter(m => m.data.type === "seek");
  // The harness only passes a target to element handlers, so the press is dispatched through the captured listener.
  track.press({ pointerId: 1, button: 0, clientX: 50, preventDefault() {} });
  app.document.fire("pointermove", { pointerId: 1, clientX: 100 });
  app.message({ type: "timeupdate", time: 101, duration: 2000 }, "https://vidbolt.xyz");
  assert.equal(app.get("timeline-playhead").style.left, "50.00%");
  assert.equal(app.get("timeline-playhead").getAttribute("data-scrub"), "16:40");
  assert.equal(seeks().length, 0);
  app.document.fire("pointercancel", { pointerId: 1 });
  assert.equal(app.get("timeline-playhead").getAttribute("data-scrub"), "");
  assert.equal(seeks().length, 0);
  track.press({ pointerId: 2, button: 0, clientX: 50, preventDefault() {} });
  app.document.fire("pointerup", { pointerId: 2, clientX: 900 });
  app.document.fire("pointerup", { pointerId: 2, clientX: 900 });
  assert.equal(seeks().length, 1);
  assert.match(JSON.stringify(seeks()[0].data), /2000/);
});

test("a player restored after pagehide reloads instead of staying dead", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", desktop: true });
  app.pageshow(true);
  app.pagehide();
  app.pageshow(false);
  assert.deepEqual(app.navigation, []);
  app.pageshow(true);
  assert.deepEqual(app.navigation, ["reload"]);
});

test("iOS playback uses the ambient audio session and restores auto on exit; others are untouched", () => {
  for (const [userAgent, during, end] of [["iPhone", "ambient", "auto"], ["Android", undefined, undefined]]) {
    const audioSession = {};
    const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", audioSession, userAgent });
    assert.equal(audioSession.type, during, userAgent);
    app.pagehide();
    assert.equal(audioSession.type, end, userAgent);
  }
  const desktop = {};
  setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", audioSession: desktop, userAgent: "Macintosh", desktop: true, coarse: false });
  assert.equal(desktop.type, undefined);
});

test("touch Vidy waits for a tap inside its frame and hands control back once it plays", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidy&from=search", audioSession: {} });
  const shell = app.get("player-shell");
  assert.equal(shell.classList.contains("tap-to-start"), true);
  app.get("player-frame").fire("load");
  const send = (event, currentTime) => app.message({ type: "PLAYER_EVENT", data: { event, currentTime,
    duration: 7200, id: 550, mediaType: "movie" } }, "https://www.vidy.st");
  // A blocked autoplay reports play and then pause without the clock ever moving: the frame stays tappable.
  send("play", 0); send("pause", 0);
  assert.equal(shell.classList.contains("tap-to-start"), true);
  send("play", 0); send("timeupdate", 0);
  assert.equal(shell.classList.contains("tap-to-start"), true);
  send("timeupdate", 1);
  assert.equal(shell.classList.contains("tap-to-start"), false);
});

test("touch strm.cx takes a tap in its sandboxed frame until the picture moves; MegaPlay stays untouchable", async () => {
  const open = async failing => {
    const app = setup({ search: attackOnTitan, anime: animeFetch([], failing), progressStorage: keyedStorage(),
      audioSession: {} });
    await settle();
    return app;
  };
  const tappable = app => app.get("player-shell").classList.contains("tap-to-start");
  assert.equal(tappable(await open([])), false, "KoToTV plays in Horizon's own video element");

  const app = await open(["kototv"]);
  assert.match(surfaceOf(app).src, /strm\.cx/);
  assert.equal(tappable(app), true);
  surfaceOf(app).contentWindow = { postMessage() {} };
  surfaceOf(app).fire("load");
  const tick = currentTime => app.ports.at(-1).onmessage({ data: { protocol: "strmcx/v1", type: "event",
    event: "strmcx-time-update", payload: { currentTime, duration: 1420 } } });
  tick(0);
  assert.equal(tappable(app), true);
  tick(1);
  assert.equal(tappable(app), false);

  const mega = await open(["kototv"]);
  for (let attempt = 0; attempt < 3; attempt++) { mega.advance(12000); await settle(); }
  assert.match(surfaceOf(mega).src, /megaplay\.buzz/);
  assert.equal(tappable(mega), false, "its unsandboxed ad script must never receive a click");
});

test("touch VidBolt that stops advancing after the app returns shows a Reload prompt", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", audioSession: {} });
  app.get("player-frame").fire("load");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 100, duration: 2000 }, "https://vidbolt.xyz");
  app.advance(1000);
  app.message({ type: "timeupdate", time: 101, duration: 2000 }, "https://vidbolt.xyz");
  app.advance(500);
  app.document.hidden = true; app.document.fire("visibilitychange");
  app.document.hidden = false; app.document.fire("visibilitychange");
  app.advance(9000);
  assert.match(app.get("player-loading").textContent, /Tap Reload/);
  assert.equal(app.document.activeElement.id, "recover-provider");
});

const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate); };
const shard = number => JSON.parse(readFileSync(new URL(`../video-lab/anime-map/${number}.json`, import.meta.url), "utf8"));
function animeFetch(lookups, failing = []) {
  return async url => {
    const json = (status, body) => ({ ok: status === 200, status, json: async () => body, text: async () => "" });
    if (url.startsWith("anime-map/")) return json(200, shard(Number(url.slice(10).split(".")[0])));
    if (!url.startsWith("api/anime-source")) return json(404, {});
    const query = new URL(url, previewOrigin).searchParams;
    lookups.push(Object.fromEntries(query));
    return failing.includes(query.get("provider")) ? json(404, { code: "episode_unavailable" })
      : json(200, { url: "https://player.kototv.to/m.m3u8", subtitles: [], intro: null });
  };
}
function keyedStorage(values = {}) {
  return { values, getItem: key => values[key] ?? null, setItem: (key, value) => { values[key] = String(value); } };
}
const attackOnTitan = "?showId=1429&season=1&episode=1&from=search&provider=vidbolt&name=Attack%20on%20Titan";
const surfaceOf = app => app.get("anime-surface").children[0];
const menuTexts = app => app.get("provider-options").children.map(row => row.textContent);

test("anime titles start on KoToTV and pick providers from Anime and General tabs", async () => {
  const lookups = [];
  const app = setup({ search: attackOnTitan, anime: animeFetch(lookups), progressStorage: keyedStorage(),
    desktop: true });
  await settle();
  assert.deepEqual(lookups[0], { provider: "kototv", mal: "16498", episode: "1", track: "sub", title: "Attack on Titan" });
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.equal(app.get("anime-surface").hidden, false);
  assert.equal(surfaceOf(app).src, "https://player.kototv.to/m.m3u8");
  const names = () => menuTexts(app).map(text => text.replace(/\s*✓/, ""));
  const selected = name => app.get("provider-tab-" + name).attributes["aria-selected"];
  app.key("Enter");
  app.get("provider-choice").click();
  assert.equal(app.get("provider-menu").classList.contains("has-tabs"), true);
  assert.deepEqual(names(), ["KoToTV", "strm.cx", "MegaPlay"]);
  assert.match(menuTexts(app)[0], /✓/);
  assert.equal(selected("anime"), "true");
  app.key("ArrowRight");
  assert.equal(selected("general"), "true");
  assert.ok(names().includes("VidBolt"));
  assert.equal(names().includes("KoToTV"), false);
  app.key("ArrowLeft");
  assert.deepEqual(names(), ["KoToTV", "strm.cx", "MegaPlay"]);
  app.get("provider-tab-general").click();
  app.get("provider-options").children.find(button => button.textContent.startsWith("VidBolt")).click();
  assert.equal(app.get("provider-menu").hidden, true);
  assert.match(app.get("player-frame").src, /vidbolt\.xyz\/tv\/1429\/1\/1/);
  assert.equal(app.get("anime-surface").hidden, true);
});

test("non-anime titles keep their general provider and menu", async () => {
  const lookups = [];
  const app = setup({ search: "?showId=2190&season=13&episode=2&from=search&provider=vidbolt",
    anime: animeFetch(lookups), desktop: true });
  await settle();
  assert.equal(lookups.length, 0);
  assert.match(app.get("player-frame").src, /vidbolt\.xyz/);
  app.get("provider-choice").click();
  assert.equal(menuTexts(app).length, 4);
  assert.equal(menuTexts(app).some(text => /Anime|KoToTV|MegaPlay/.test(text)), false);
  assert.equal(app.get("provider-menu").classList.contains("has-tabs"), false);
});

test("a failing anime provider hands over only to other anime providers", async () => {
  const app = setup({ search: attackOnTitan, anime: animeFetch([], ["kototv"]), progressStorage: keyedStorage() });
  await settle();
  assert.match(surfaceOf(app).src, /^https:\/\/strm\.cx\/stream\/mal\/16498\/1\/sub/);
  assert.equal(surfaceOf(app).attributes.sandbox, "allow-scripts allow-same-origin allow-presentation");
  for (let attempt = 0; attempt < 3; attempt++) { app.advance(12000); await settle(); }
  assert.equal(surfaceOf(app).src, "https://megaplay.buzz/stream/mal/16498/1/sub");
  app.advance(25000);
  await settle();
  assert.equal(app.get("anime-surface").children.length, 0);
  assert.equal(app.get("player-frame").src, "about:blank");
  assert.match(app.get("player-loading").textContent, /No anime provider could play this/);
});

test("anime progress is saved, resumed, and audio is remembered apart from the general preference", async () => {
  const storage = keyedStorage();
  const lookups = [];
  const app = setup({ search: attackOnTitan, anime: animeFetch(lookups, ["kototv", "strm"]),
    progressStorage: storage, desktop: true });
  await settle();
  app.advance(36000);
  await settle();
  const frame = surfaceOf(app);
  assert.match(frame.src, /megaplay/);
  const report = time => app.message({ channel: "megacloud", event: "time", time, duration: 1440 },
    "https://megaplay.buzz", frame.contentWindow);
  report(300);
  app.advance(1000);
  report(301);
  await settle();
  report(302);
  const saved = JSON.parse(storage.values["horizon-video-lab-progress-v1"]).items[0];
  assert.equal(saved.identity, "tv:1429:1:1");
  assert.equal(saved.provider, "megaplay");
  assert.equal(saved.position, 302);

  app.key("Enter");
  app.get("audio-language").click();
  assert.equal(app.get("audio-lang-auto").hidden, true);
  assert.equal(app.get("audio-lang-de").hidden, true);
  app.get("audio-lang-en").click();
  await settle();
  assert.equal(storage.values.horizon_anime_audio_v1, "en");
  assert.match(surfaceOf(app).src, /\/dub$/);
  assert.equal(storage.values.horizon_audio_pref, undefined);

  const again = setup({ search: attackOnTitan, anime: animeFetch(lookups), progressStorage: storage });
  await settle();
  assert.equal(lookups.at(-1).track, "dub");
  assert.equal(surfaceOf(again).src, "https://player.kototv.to/m.m3u8");
});

test("an episode missing from a mapped season plays on the general provider instead", async () => {
  const lookups = [];
  const app = setup({ search: "?showId=1429&season=1&episode=999&from=search&provider=vidbolt",
    anime: animeFetch(lookups), progressStorage: keyedStorage(), desktop: true });
  await settle();
  assert.equal(lookups.length, 0);
  assert.match(app.get("player-frame").src, /vidbolt\.xyz\/tv\/1429\/1\/999/);
  assert.equal(app.get("player-frame").hidden, false);
  assert.equal(app.get("anime-surface").hidden, true);
  app.get("provider-choice").click();
  assert.equal(menuTexts(app).some(text => /Anime|KoToTV/.test(text)), false);
});

test("anime episode order comes from AniBridge when Watch's list is unavailable", async () => {
  const app = setup({ search: "?showId=62715&season=1&episode=80&from=search&name=Dragon%20Ball%20Super",
    anime: animeFetch([]), progressStorage: keyedStorage(), episodeResolver: null, desktop: true });
  await settle();
  app.key("Enter");
  app.get("next-episode").click();
  await settle();
  assert.match(app.navigation.at(-1) || "", /episode=81&.*showId=62715/);
});

test("anime captions default on over KoToTV, stay off over an embed that draws its own, and are saved apart", async () => {
  const asked = [];
  const srt = "1\n00:00:01,000 --> 00:00:09,000\nHello";
  const subtitleFetch = async url => {
    asked.push(url);
    if (url.includes("list=1")) return { ok: true, json: async () => ({ sources: ["tsukihime", "opensubtitles"] }) };
    if (url.includes("source=opensubtitles"))
      return { ok: false, json: async () => ({ code: "subtitle_unavailable" }) };
    return { ok: true, json: async () => (
      { text: srt, source: "TsukiHime", release: "SubsPlease", ref: url.includes("not=") ? "t2,h2" : "t1,h1" }) };
  };
  const open = async (storage, search = attackOnTitan) => {
    const app = setup({ search, anime: animeFetch([]), progressStorage: storage, subtitleFetch });
    await settle();
    return app;
  };
  const storage = keyedStorage();
  const app = await open(storage);
  assert.equal(app.get("subtitle-mode").textContent, "EN", "Japanese audio needs captions");
  assert.match(app.get("independent-subtitle-status").textContent, /TsukiHime · SubsPlease/);
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await settle();
  const chip = id => app.get("independent-source-" + id);
  const shown = () => ["auto", "embedded", "tsukihime", "subdl", "subvault", "opensubtitles"].filter(id => !chip(id).hidden);
  assert.deepEqual(shown(), ["auto", "tsukihime", "opensubtitles"], "only what applies to this title");
  assert.equal(chip("auto").attributes["aria-pressed"], "true");
  assert.equal(chip("tsukihime").attributes["data-active"], "true", "the source on screen is marked");
  // Down from English reaches the chips past the timing row; Right moves along them.
  app.key("ArrowDown"); app.key("ArrowDown");
  assert.equal(app.document.activeElement.id, "independent-source-auto");
  app.key("Enter");
  await settle();
  assert.match(asked.at(-1), /not=t1%2Ch1/, "the source already showing offers another version");
  app.key("ArrowRight"); app.key("Enter");
  await settle();
  assert.match(asked.at(-1), /source=tsukihime/);
  assert.equal(chip("tsukihime").attributes["aria-pressed"], "true");
  app.key("ArrowRight"); app.key("Enter");
  await settle();
  assert.match(app.get("independent-subtitle-status").textContent, /^OpenSubtitles had nothing to show\. English/);
  assert.equal(chip("auto").attributes["aria-pressed"], "true", "falls back to Automatic");
  assert.equal(app.get("subtitle-mode").textContent, "EN");
  app.key("ArrowUp");
  assert.equal(app.document.activeElement.id, "independent-subtitle-offset");
  app.get("independent-subtitle-off").click();
  assert.deepEqual(JSON.parse(storage.values.horizon_anime_subtitles_v1),
    { sub: false, dub: false, source: "opensubtitles" });
  assert.equal((await open(storage)).get("subtitle-mode").textContent, "OFF");

  const general = await open(storage, "?showId=2190&season=15&episode=7&provider=vidbolt");
  assert.equal(general.get("subtitle-mode").textContent, "OFF");
  general.key("ArrowUp"); general.get("subtitles").focus(); general.key("Enter");
  await settle();
  general.get("independent-subtitle-english").click();
  assert.equal(general.get("subtitle-mode").textContent, "EN");
  assert.equal(JSON.parse(storage.values.horizon_anime_subtitles_v1).sub, false, "general choice leaves anime alone");

  const choice = { getItem: key => key === "horizon_anime_provider_v1" ? JSON.stringify({ "tv:1429": "strm" }) : null,
    setItem() {}, removeItem() {} };
  const saved = keyedStorage({ horizon_anime_audio_v1: "en", horizon_anime_subtitles_v1: '{"sub":true,"dub":true}' });
  const embed = setup({ search: attackOnTitan, anime: animeFetch([]), progressStorage: saved,
    subtitleFetch, subtitleSessionStorage: choice });
  await settle();
  assert.equal(embed.get("subtitle-mode").textContent, "OFF", "embeds draw captions on dubs too");
  embed.key("ArrowUp"); embed.get("subtitles").focus(); embed.key("Enter");
  await settle();
  embed.get("independent-subtitle-off").click();
  assert.equal(saved.values.horizon_anime_subtitles_v1, '{"sub":true,"dub":true}');
  assert.match(embed.get("independent-subtitle-status").textContent, /^Embedded · strm\.cx/);
  assert.equal(embed.get("independent-source-embedded").attributes["aria-pressed"], "true");
});

test("touch VidBolt keeps a stalled start tappable, offers manual recovery and reports clock evidence only", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search&name=PrivateTitle", audioSession: {} });
  const frame = app.get("player-frame");
  const waiting = () => app.get("player-shell").classList.contains("tap-to-start");
  const send = (type, time) => app.message({ type, time, duration: 3600, token: "private-cookie" }, "https://vidbolt.xyz");
  frame.fire("load");
  send("ready"); send("play"); send("timeupdate", 0);
  app.advance(11000);
  assert.ok(waiting());
  assert.match(app.get("player-loading").textContent, /No playback progress/);
  app.get("diagnostics-open").click();
  assert.match(app.get("diag-phone").textContent, /Play without confirmed progress/);
  app.get("diagnostics-close").click();
  send("timeupdate", 1);
  assert.ok(!waiting());
  app.get("phone-symptom").value = "Black with sound";
  app.get("diagnostics-open").click();
  assert.match(app.get("diag-phone").textContent, /Black with sound · Clock advanced recently/);
  app.advance(12000);
  send("timeupdate", 1);
  assert.match(app.get("diag-phone").textContent, /Clock stopped reporting progress/);
  assert.doesNotMatch(app.get("diag-phone").textContent, /PrivateTitle|private-cookie|https:|movie:550/);
  assert.equal(app.get("player-frame"), frame);
  app.get("retry-phone").click();
  assert.notEqual(app.get("player-frame"), frame);
  assert.ok(waiting());
});

test("a pause before the first advancing timestamp leaves direct touch enabled", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", audioSession: {} });
  for (const type of ["play", "pause", "timeupdate", "timeupdate"])
    app.message({ type, time: 1, duration: 3600 }, "https://vidbolt.xyz");
  app.advance(15000);
  assert.ok(app.get("player-shell").classList.contains("tap-to-start"));
  assert.equal(app.get("player-loading").hidden, true);
  app.get("watch-exit").click();
  assert.equal(app.navigation.length, 1);
});

test("Unload during an unconfirmed seek is final: the abandoned seek cannot report a failure later", () => {
  const app = setup({ search: "?type=movie&id=550&provider=vidy", progressStorage: progressStorage() });
  app.get("player-frame").fire("load");
  app.message(JSON.stringify({ type: "PLAYER_EVENT", data: { event: "timeupdate", currentTime: 100,
    duration: 7200, id: "550", mediaType: "movie" } }), "https://www.vidy.st");
  app.key("ArrowDown");
  app.get("forward").click();
  app.get("unload-provider").click();
  const unloaded = app.get("player-loading").textContent;
  assert.match(unloaded, /player unloaded/);
  app.advance(30000);
  assert.equal(app.get("player-loading").textContent, unloaded);
  assert.equal(app.get("player-frame").src, "about:blank");
});

test("a phone without element fullscreen shows no dead Fullscreen button", () => {
  const open = options => setup({ search: "?type=movie&id=550&provider=vidbolt&from=search", ...options })
    .get("watch-fullscreen");
  assert.equal(open({ audioSession: {}, fullscreenOutcome: "unsupported" }).hidden, true);
  assert.equal(open({ audioSession: {} }).hidden, false);
  assert.equal(open({ desktop: true, fullscreenOutcome: "unsupported" }).disabled, true, "desktop keeps the explanation");
});

test("Android televisions keep the remote interface in the player; Android phones get touch", () => {
  const touch = (userAgent, maxTouchPoints) => setup({ search: "?type=movie&id=550&provider=vidbolt&from=search",
    audioSession: {}, userAgent, maxTouchPoints }).get("player-shell").classList.contains("watch-touch");
  assert.equal(touch("Mozilla/5.0 (Linux; Android 12; SHIELD Android TV)", 0), false);
  assert.equal(touch("Mozilla/5.0 (Linux; Android 12; Mi Box)", 0), false);
  assert.equal(touch("Mozilla/5.0 (Linux; Android 11; Google TV)", 1), false);
  assert.equal(touch("Mozilla/5.0 (Linux; Android 14; Pixel 9)", 5), true);
});

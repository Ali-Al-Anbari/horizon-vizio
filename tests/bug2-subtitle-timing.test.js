import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const independentScript = readFileSync(new URL("../video-lab/independent-subtitles.js", import.meta.url), "utf8");
const overlayScript = readFileSync(new URL("../video-lab/player-overlay.js", import.meta.url), "utf8");
const providersScript = readFileSync(new URL("../video-lab/playback-providers.js", import.meta.url), "utf8");
const episodesScript = readFileSync(new URL("../video-lab/episode-catalog.js", import.meta.url), "utf8");
const diagnosticsScript = readFileSync(new URL("../video-lab/player-diagnostics.js", import.meta.url), "utf8");
const focusLeaseScript = readFileSync(new URL("../video-lab/focus-lease.js", import.meta.url), "utf8");

function loadIndependent(hostname = "localhost") {
  const win = { location: { hostname } };
  runInNewContext(independentScript, { window: win, URLSearchParams });
  return win.HorizonIndependentSubtitles;
}

function fmt(sec) {
  const whole = Math.floor(sec);
  const ms = Math.round((sec - whole) * 1000);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function createOverlay({ search, subtitleText, progressStorage }) {
  const ids = ["player-frame", "player-loading", "remote-capture", "overlay", "seek-preview",
    "playback-timeline", "timeline-current", "timeline-duration", "timeline-fill", "timeline-playhead",
    "provider-indicator", "rewind", "rewind-label", "play-pause", "play-pause-label", "forward", "forward-label",
    "subtitles", "vidzen-server", "vidzen-server-label", "vidzen-server-menu", "vidzen-server-options",
    "episodes", "previous-episode", "next-episode", "manual-end", "show-title", "metadata-credit",
    "metadata-provider-credit", "episode-caption", "up-next", "up-next-title", "up-next-identity",
    "up-next-separator", "up-next-name-viewport", "up-next-name", "up-next-play",
    "provider-choice", "unload-provider", "diagnostics-open", "recover-provider", "watch-exit",
    "watch-fullscreen", "audio-language", "audio-language-mode", "audio-language-menu", "audio-language-status",
    "audio-lang-auto", "audio-lang-en", "audio-lang-ja", "audio-lang-de",
    "horizon-caption-text", "independent-subtitle-menu", "independent-subtitle-status",
    "independent-subtitle-off", "independent-subtitle-english", "independent-subtitle-offset",
    "independent-subtitle-setup", "independent-source-auto", "independent-source-embedded", "independent-source-tsukihime",
    "independent-source-subdl", "independent-source-subvault", "independent-source-opensubtitles", "subtitle-menu", "menu-title", "menu-description", "menu-cancel", "menu-change",
    "provider-menu", "provider-options", "command-status", "screen-reader-status", "provider-telemetry",
    "diagnostics-panel", "diagnostics-close", "diag-experimental", "compat-controls", "diag-variant",
    "compat-quality", "compat-autoplay", "compat-play", "compat-reset", "compat-status",
    "vidfast-compat-controls", "vidfast-autoplay", "vidfast-reset", "vidfast-compat-status",
    "vidlink-compat-controls", "vidlink-default-off", "vidlink-default-on", "vidlink-jw-on",
    "vidlink-focus-default", "vidlink-compat-status", "vidbolt-compat-controls", "vidbolt-autoplay-toggle",
    "vidbolt-auto-recover", "vidbolt-stop", "vidbolt-native-focus", "vidbolt-compat-status",
    "experimental-controls", "experiment-play", "experiment-pause", "experiment-back", "experiment-forward",
    "experiment-volume", "experiment-unmute", "experiment-focus", "experiment-skip",
    "player-shell", "control-mask-top", "control-mask-bottom", "diag-user-agent", "diag-media-source"];

  const elements = new Map();
  let activeElement = null;
  const docListeners = new Map();
  const winListeners = new Map();
  const posted = [];
  let nowMs = 1000;
  let timerId = 1;
  const timers = new Map();

  function makeEl(id) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      id,
      hidden: ["subtitle-menu", "independent-subtitle-menu", "audio-language-menu", "provider-menu",
        "vidzen-server-menu", "vidzen-server", "horizon-caption-text", "up-next", "manual-end",
        "playback-timeline", "diagnostics-panel", "compat-controls", "vidfast-compat-controls",
        "vidlink-compat-controls", "vidbolt-compat-controls", "experimental-controls"].includes(id),
      disabled: false,
      textContent: "",
      tabIndex: -1,
      src: "",
      title: "",
      children: [],
      style: {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, v); },
        getPropertyValue(k) { return this._props.get(k) || ""; },
        removeProperty(k) { this._props.delete(k); },
      },
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
        toggle(c, f) { if (f === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); } else if (f) classes.add(c); else classes.delete(c); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); if (k === "src") el.src = ""; },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener(type, fn) { if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(f => f !== fn)); },
      focus() {
        activeElement = el;
        (listeners.get("focus") || []).forEach(fn => fn({ target: el }));
      },
      click() {
        (listeners.get("click") || []).forEach(fn => fn({ target: el }));
      },
      fire(type, ev = {}) {
        (listeners.get(type) || []).forEach(fn => fn({ target: el, ...ev }));
      },
      contains(other) { return other === el || el.children.includes(other); },
      replaceChildren(...nodes) { el.children = nodes; },
      appendChild(node) { el.children.push(node); return node; },
      removeChild(node) { el.children = el.children.filter(c => c !== node); },
      cloneNode() {
        const clone = makeEl(id);
        clone.contentWindow = { postMessage(data, origin) { posted.push({ data, origin }); } };
        return clone;
      },
      parentNode: null,
    };
    if (id === "player-frame") {
      el.contentWindow = { postMessage(data, origin) { posted.push({ data, origin }); } };
      el.parentNode = {
        replaceChild(next) {
          next.parentNode = el.parentNode;
          elements.set("player-frame", next);
        },
      };
    }
    return el;
  }

  ids.forEach(id => elements.set(id, makeEl(id)));
  const doc = {
    hidden: false,
    get activeElement() { return activeElement; },
    getElementById: id => elements.get(id) || makeEl(id),
    createElement: tag => makeEl(tag + "-" + Math.random()),
    addEventListener(type, fn) { if (!docListeners.has(type)) docListeners.set(type, []); docListeners.get(type).push(fn); },
    removeEventListener(type, fn) { if (docListeners.has(type)) docListeners.set(type, docListeners.get(type).filter(f => f !== fn)); },
  };
  const storageMap = new Map();
  const storage = progressStorage || {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: k => storageMap.delete(k),
  };
  const sessionMap = new Map();
  const sessionStorage = {
    getItem: k => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: k => sessionMap.delete(k),
  };
  const clock = {
    performance: { now: () => nowMs },
    localStorage: storage,
    sessionStorage,
    setTimeout(fn, delay) { const id = timerId++; timers.set(id, { fn, at: nowMs + (delay || 0) }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); },
    removeEventListener(type, fn) { if (winListeners.has(type)) winListeners.set(type, winListeners.get(type).filter(f => f !== fn)); },
    fetch: async () => ({ ok: false, status: 404, json: async () => ({ code: "subtitle_unavailable" }) }),
    document: { referrer: "" },
  };
  const nav = { origin: "https://horizon-video-lab-preview.ali-al-anbari.workers.dev", search, href: "https://horizon-video-lab-preview.ali-al-anbari.workers.dev/player-overlay.html" + search, replace() {} };
  const sandbox = {
    window: null,
    URL,
    URLSearchParams,
    AbortController,
    navigator: { userAgent: "Mozilla/5.0 Vizio SmartCast Chrome/79.0" },
    localStorage: storage,
    sessionStorage,
  };
  sandbox.window = sandbox;
  runInNewContext(episodesScript, sandbox);
  runInNewContext(providersScript, sandbox);
  runInNewContext(diagnosticsScript, sandbox);
  runInNewContext(focusLeaseScript, sandbox);
  runInNewContext(independentScript, sandbox);
  runInNewContext(overlayScript, sandbox);

  const player = sandbox.HorizonPlayerOverlay.createPlayer(doc, nav, clock, {
    progressStorage: storage,
    subtitleFetch: async () => ({ ok: true, json: async () => ({ text: subtitleText, release: "Test Fixture" }) }),
  });

  return {
    player,
    get: id => elements.get(id),
    posted,
    storage,
    key(key, repeat = false) {
      let prevented = false;
      const ev = { key, repeat, defaultPrevented: false, preventDefault() { prevented = true; this.defaultPrevented = true; }, stopPropagation() {} };
      (docListeners.get("keydown") || []).forEach(fn => fn(ev));
      return prevented;
    },
    message(data, origin) {
      const frame = elements.get("player-frame");
      (winListeners.get("message") || []).forEach(fn => fn({ data, origin, source: frame.contentWindow }));
    },
    advance(ms) {
      nowMs += ms;
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.at <= nowMs) { timers.delete(id); entry.fn(); }
      }
    },
  };
}

test("Bug 2 Repro 1: Vidy virtual pause preserves playback clock so timing adjustments update rendered subtitles while paused", async () => {
  const srt = [
    "1\n00:01:55,000 --> 00:01:57,000\nLine at 115s",
    "2\n00:01:58,000 --> 00:02:00,000\nLine at 118s",
    "3\n00:02:00,000 --> 00:02:02,000\nLine at 120s",
    "4\n00:02:05,000 --> 00:02:07,000\nLine at 125s",
  ].join("\n\n");
  const app = createOverlay({ search: "?type=movie&id=550&from=search&provider=vidy", subtitleText: srt });
  app.key("ArrowUp");
  app.get("subtitles").focus();
  app.key("Enter");
  await new Promise(r => setImmediate(r));
  app.key("ArrowDown");
  app.key("Enter");
  app.message(JSON.stringify({
    type: "PLAYER_EVENT",
    data: { event: "timeupdate", currentTime: 120.5, duration: 7200, id: "550", mediaType: "movie" },
  }), "https://www.vidy.st");
  assert.equal(app.get("horizon-caption-text").textContent, "Line at 120s");

  // Pause on Vidy (virtual pause)
  app.get("play-pause").click();
  // Open subtitle menu -> Timing -> shift +5.0s (10 steps right) -> effective lookup = 120.5 - 5.0 = 115.5 -> Line at 115s
  app.get("subtitles").click();
  app.key("ArrowDown");
  for (let i = 0; i < 10; i++) app.key("ArrowRight");
  assert.match(app.get("independent-subtitle-offset").textContent, /\+5\.0s/);
  assert.equal(app.get("horizon-caption-text").textContent, "Line at 115s",
    "Vidy virtual pause must still reevaluate and render shifted cue at +5.0s");
  assert.equal(app.get("horizon-caption-text").hidden, false);
});

test("Bug 2 Repro 2: VidZen pause event without duration does not wipe subtitle clock when adjusting timing while paused", async () => {
  const srt = [
    "1\n00:01:55,000 --> 00:01:57,000\nEarlier cue 115s",
    "2\n00:02:00,000 --> 00:02:02,000\nCurrent cue 120s",
  ].join("\n\n");
  const app = createOverlay({ search: "?type=movie&id=550&from=search&provider=vidzen", subtitleText: srt });
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await new Promise(r => setImmediate(r));
  app.key("ArrowDown"); app.key("Enter");
  app.message({ type: "vidzen:status", currentTime: 120.5, duration: 7200, paused: false }, "https://vidzen.fun");
  assert.equal(app.get("horizon-caption-text").textContent, "Current cue 120s");

  // Provider emits pause with currentTime but omitted duration (common on iframe embeds)
  app.message({ type: "vidzen", event: "pause", currentTime: 120.5 }, "https://vidzen.fun");
  app.get("subtitles").click();
  app.key("ArrowDown");
  for (let i = 0; i < 10; i++) app.key("ArrowRight");
  assert.equal(app.get("horizon-caption-text").textContent, "Earlier cue 115s",
    "pause without duration must not wipe lastTime and freeze subtitle timing adjustments");
});

test("Bug 2 Repro 3: VidBolt seek landing on HLS keyframe 3.5s from requested target restores captions & timing immediately", async () => {
  const srt = [
    "1\n00:02:58,000 --> 00:03:00,000\nCue 178s",
    "2\n00:03:03,000 --> 00:03:05,000\nCue 183s",
  ].join("\n\n");
  const app = createOverlay({ search: "?type=movie&id=550&from=search&provider=vidbolt", subtitleText: srt });
  app.get("player-frame").fire("load");
  app.key("ArrowUp"); app.get("subtitles").focus(); app.key("Enter");
  await new Promise(r => setImmediate(r));
  app.key("ArrowDown"); app.key("Enter");
  app.message({ type: "play" }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 170.0, duration: 7200 }, "https://vidbolt.xyz");
  app.message({ type: "timeupdate", time: 170.5, duration: 7200 }, "https://vidbolt.xyz");
  // Seek forward +10s -> target = 180.5s
  app.get("forward").click();
  // HLS keyframe lands at 183.5s (3.0s from 180.5s, > old 2.0s threshold)
  app.message({ type: "timeupdate", time: 183.5, duration: 7200 }, "https://vidbolt.xyz");
  assert.equal(app.get("horizon-caption-text").textContent, "Cue 183s",
    "HLS keyframe landing >2s from seek target must still confirm seek and render subtitles");
  // Shift +5.0s -> 183.5 - 5.0 = 178.5 -> Cue 178s
  app.get("subtitles").click();
  app.key("ArrowDown");
  for (let i = 0; i < 10; i++) app.key("ArrowRight");
  assert.equal(app.get("horizon-caption-text").textContent, "Cue 178s");
});

test("Bug 2 Repro 4: parser accepts 1-digit fractional and whole-second WebVTT timestamps and freezes cues", () => {
  const mod = loadIndependent();
  const vtt = "WEBVTT\n\n00:00:10.5 --> 00:00:12.5\nHalf second\n\n00:00:15 --> 00:00:17\nWhole second\n";
  const cues = mod.parse(vtt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].start, 10.5);
  assert.equal(cues[0].end, 12.5);
  assert.equal(cues[1].start, 15);
  assert.equal(cues[1].end, 17);
  assert.equal(Object.isFrozen(cues[0]), true, "parsed cue timestamps must be immutable");
});

test("Bug 2 Repro 5: caption element uses dir=auto for Arabic RTL and English LTR rendering", async () => {
  const mod = loadIndependent();
  const attrs = new Map();
  const caption = { textContent: "", hidden: true, setAttribute(k, v) { attrs.set(k, v); } };
  const arabicSrt = "1\n00:00:10,000 --> 00:00:12,000\nمرحباً بالعالم!\n\n2\n00:00:15,000 --> 00:00:17,000\nترجمة عربية دقيقة\n";
  const track = mod.create({ caption, fetch: async () => ({ ok: true, json: async () => ({ text: arabicSrt }) }) });
  track.setTarget({ type: "movie", id: 900 });
  await track.load();
  track.setEnabled(true);
  track.update(10.5, true);
  assert.equal(caption.textContent, "مرحباً بالعالم!");
  assert.equal(attrs.get("dir"), "auto", "caption container must set dir=auto for Arabic RTL support");
  // Shift -5.0s (advance 5s) -> at 10.5s, lookup 15.5s -> second Arabic cue
  for (let i = 0; i < 10; i++) track.adjust(-1);
  assert.equal(caption.textContent, "ترجمة عربية دقيقة");
});

test("Bug 2 Edge Cases: full offset matrix (0s, ±0.5s, ±1s, ±2s, ±3s, ±5s, ±10s, ±60s), +2s->+5s delta, playback speed, boundaries near 0, overlaps, rapid adjustments", async () => {
  const mod = loadIndependent();
  const caption = { textContent: "", hidden: true };

  // Build deterministic fixture with cue every 1s around 100s, plus cue near 0 and overlapping cues
  const lines = ["WEBVTT", ""];
  lines.push(`${fmt(0.5)} --> ${fmt(2.5)}\nNear zero cue`);
  lines.push(`${fmt(10)} --> ${fmt(16)}\nLong overlapping cue`);
  lines.push(`${fmt(12)} --> ${fmt(14)}\nShort nested cue`);
  lines.push(`${fmt(100)} --> ${fmt(100.4)}\nAnchor 100s`);
  lines.push(`${fmt(200)} --> ${fmt(202)}\nDelta anchor 200s`);
  for (const off of [-60, -10, -5, -3, -2, -1, -0.5, 0.5, 1, 2, 3, 5, 10, 60]) {
    const start = 100 - off;
    if (start >= 30 && start !== 100) {
      lines.push(`${fmt(start)} --> ${fmt(start + 0.4)}\nCue for offset ${off}`);
    }
  }
  const vtt = lines.join("\n\n");
  const track = mod.create({ caption, fetch: async () => ({ ok: true, json: async () => ({ text: vtt }) }) });
  track.setTarget({ type: "movie", id: 777 });
  await track.load();
  track.setEnabled(true);

  const setSteps = targetOffset => {
    const deltaSteps = Math.round((targetOffset - track.state().offset) * 2);
    const dir = Math.sign(deltaSteps);
    for (let i = 0; i < Math.abs(deltaSteps); i++) track.adjust(dir);
    assert.equal(track.state().offset, targetOffset);
  };

  // Explicit +2s -> +5s verification: Delta anchor [200..202] must appear at [202..204] under +2s and [205..207] under +5s
  setSteps(2);
  track.update(202.5, true);
  assert.equal(caption.textContent, "Delta anchor 200s");
  track.update(205.5, true);
  assert.equal(caption.textContent, "");

  setSteps(5);
  track.update(202.5, true);
  assert.equal(caption.textContent, "", "moving +2s -> +5s must NOT keep cue at 202.5s");
  track.update(205.5, true);
  assert.equal(caption.textContent, "Delta anchor 200s", "moving +2s -> +5s produces full additional +3s shift");

  // Explicit -2s -> -5s verification: Delta anchor [200..202] must appear at [198..200] under -2s and [195..197] under -5s
  setSteps(-2);
  track.update(198.5, true);
  assert.equal(caption.textContent, "Delta anchor 200s");
  track.update(195.5, true);
  assert.equal(caption.textContent, "");

  setSteps(-5);
  track.update(198.5, true);
  assert.equal(caption.textContent, "", "moving -2s -> -5s must NOT keep cue at 198.5s");
  track.update(195.5, true);
  assert.equal(caption.textContent, "Delta anchor 200s", "moving -2s -> -5s produces full additional -3s shift");

  // Full offset matrix at playbackTime = 100.1s
  track.update(100.1, true);
  for (const off of [-60, -10, -5, -3, -2, -1, -0.5, 0, 0.5, 1, 2, 3, 5, 10, 60]) {
    setSteps(off);
    assert.equal(caption.textContent, off === 0 ? "Anchor 100s" : `Cue for offset ${off}`, `offset ${off}s`);
  }

  // Positive -> negative switch & reset to 0
  setSteps(10);
  assert.equal(caption.textContent, "Cue for offset 10");
  setSteps(-10);
  assert.equal(caption.textContent, "Cue for offset -10");
  track.resetOffset();
  assert.equal(track.state().offset, 0);
  assert.equal(caption.textContent, "Anchor 100s");

  // Cues near 0 and cues shifted before 0
  setSteps(5); // Near zero cue [0.5, 2.5] shifts to [5.5, 7.5]
  track.update(1.0, true);
  assert.equal(caption.textContent, "");
  track.update(6.0, true);
  assert.equal(caption.textContent, "Near zero cue");
  setSteps(-1); // Near zero cue [0.5, 2.5] shifts to [-0.5, 1.5]
  track.update(0.0, true);
  assert.equal(caption.textContent, "Near zero cue");
  track.update(1.6, true);
  assert.equal(caption.textContent, "");
  setSteps(-5); // Shifted completely before 0: [-4.5, -2.5]
  track.update(0.0, true);
  assert.equal(caption.textContent, "");

  // Overlapping cues under +5s offset: [10..16] -> [15..21], [12..14] -> [17..19]
  setSteps(5);
  track.update(16.0, true);
  assert.equal(caption.textContent, "Long overlapping cue");
  track.update(18.0, true);
  assert.equal(caption.textContent, "Long overlapping cue\nShort nested cue");
  track.update(20.0, true);
  assert.equal(caption.textContent, "Long overlapping cue");
  track.update(21.1, true);
  assert.equal(caption.textContent, "");

  // Simulated playback speed changes (0.5x, 1.5x, 2.0x) with +5s offset on Delta anchor [200..202] -> [205..207]
  for (const speed of [0.5, 1.5, 2.0]) {
    let t = 204.0;
    let seenStart = null, seenEnd = null;
    for (let step = 0; step < 80; step++) {
      t = Number((t + 0.1 * speed).toFixed(3));
      track.update(t, true);
      if (caption.textContent === "Delta anchor 200s") {
        if (seenStart === null) seenStart = t;
        seenEnd = t;
      }
    }
    assert.ok(seenStart >= 205.0 && seenStart < 205.3, `speed ${speed}x start at ${seenStart}`);
    assert.ok(seenEnd >= 206.7 && seenEnd < 207.0, `speed ${speed}x end at ${seenEnd}`);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../video-lab/player-diagnostics.js", import.meta.url), "utf8");

function fixture({ mse = true, hls = "", mp4 = "probably" } = {}) {
  const attributes = { allow: "autoplay; fullscreen; picture-in-picture", allowfullscreen: "",
    referrerpolicy: "no-referrer" };
  const frame = { contentWindow: {}, getAttribute(name) { return Object.hasOwn(attributes, name) ? attributes[name] : null; },
    setAttribute(name, value) { attributes[name] = value; } };
  const host = { navigator: { userAgent: "Vizio test agent" },
    getComputedStyle() { return { pointerEvents: "none" }; } };
  if (mse) host.MediaSource = { isTypeSupported(type) { return mse !== "no-codec" && type.startsWith("video/mp4"); } };
  const doc = { createElement() { return { canPlayType(type) {
    if (type.includes("mpegurl") || type.includes("mpegURL")) return hls;
    return mp4;
  } }; } };
  let time = 0;
  const clock = { performance: { now() { return time; } } };
  runInNewContext(script, { window: host });
  return { diagnostics: host.HorizonPlayerDiagnostics.create(host, doc, frame, clock),
    frame, advance(ms) { time += ms; } };
}

test("diagnostics report browser media probes and iframe permissions without network access", () => {
  const app = fixture();
  app.diagnostics.reset("vidbolt");
  const data = app.diagnostics.snapshot();
  assert.equal(data.userAgent, "Vizio test agent");
  assert.match(data.mediaSource, /MediaSource|present; MSE fMP4 AVC\/AAC yes/);
  assert.match(data.mediaSource, /MSE TS AVC\/AAC no/);
  assert.match(data.nativeHls, /Apple HLS no/);
  assert.match(data.html5, /MP4 AVC\/AAC probably/);
  assert.match(data.permissions, /autoplay; fullscreen; picture-in-picture/);
  assert.match(data.permissions, /fullscreen: yes; sandbox: absent; referrer: no-referrer; pointer events: none/);
  assert.match(data.elapsed, /0s since iframe launch/);
  app.advance(25000);
  assert.match(app.diagnostics.snapshot().elapsed, /25s since iframe launch/);
});

test("a missing MediaSource is reported rather than guessed at", () => {
  const app = fixture({ mse: false, hls: "maybe" });
  app.diagnostics.reset("vidbolt");
  const data = app.diagnostics.snapshot();
  assert.match(data.mediaSource, /^absent/);
  assert.equal(data.nativeHls, "Apple HLS maybe; x-mpegURL maybe");
});

test("the event log stays bounded and ignores other providers' messages", () => {
  const app = fixture();
  app.diagnostics.reset("vidbolt");
  app.diagnostics.record({ type: "lab:play" });
  assert.equal(app.diagnostics.snapshot().events, "none received");
  for (let i = 0; i < 10; i++) {
    app.diagnostics.record({ type: "vidbolt:play" });
    app.diagnostics.record({ type: "vidbolt:pause" });
  }
  assert.equal(app.diagnostics.snapshot().events.split(" | ").length, 6);
  app.diagnostics.reset("vidbolt");
  assert.equal(app.diagnostics.snapshot().events, "none received");
});

test("iframe load and error are logged separately from provider messages", () => {
  const app = fixture();
  app.diagnostics.reset("vidbolt");
  app.advance(1000);
  app.diagnostics.recordFrame("load");
  app.advance(2000);
  app.diagnostics.recordFrame("error");
  app.diagnostics.recordRejected("origin");
  app.diagnostics.recordRejected("envelope", { data: { type: "unrecognized_action" } });
  const data = app.diagnostics.snapshot();
  assert.equal(data.frameEvents, "+1s iframe load | +3s iframe error");
  assert.equal(data.events, "none received");
  assert.equal(data.messageChecks, "Direct-frame ignored: origin 1; envelope 1 (last: unrecognized_action)");
  app.diagnostics.recordRejected("envelope", { data: { type: "https://media.test/x?token=secret" } });
  assert.match(app.diagnostics.snapshot().messageChecks, /envelope 2 \(last: \(redacted\)\)/);
  app.diagnostics.reset("vidbolt");
  assert.equal(app.diagnostics.snapshot().frameEvents, "none observed");
  assert.equal(app.diagnostics.snapshot().messageChecks, "Direct-frame ignored: origin 0; envelope 0");
});

test("VidBolt diagnostics record commands and signals without claiming playback", () => {
  const app = fixture();
  app.diagnostics.reset("vidbolt");
  app.diagnostics.record({ type: "vidbolt:ready" });
  app.diagnostics.recordCommand("seek");
  app.diagnostics.record({ type: "vidbolt:timeupdate", currentTime: 10 });
  assert.match(app.diagnostics.snapshot().events, /ready.*sent seek.*timeupdate/);
  assert.match(app.diagnostics.snapshot().assessment, /playback and sound remain unverified/);
});

test("a source that reports no events says so instead of naming another provider", () => {
  const app = fixture();
  app.diagnostics.reset("yapgrid");
  app.diagnostics.record({ type: "vidbolt:play" });
  const data = app.diagnostics.snapshot();
  assert.equal(data.events, "none received");
  assert.match(data.assessment, /No provider events are collected/);
  assert.equal(data.elapsed, "Not tracked for this source");
});

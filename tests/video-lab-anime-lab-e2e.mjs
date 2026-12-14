// Live check of the anime lab against the real providers (needs network; results vary with them).
//   node tests/video-lab-anime-lab-e2e.mjs [kototv strm megaplay]
//   ANIME_EXTENDED=1 node tests/video-lab-anime-lab-e2e.mjs   # one full episode per provider
// Playback is judged from the real <video> element (inside the provider frame for embeds),
// not from the lab's own status text. Spoken language is NOT verified here.
import { chromium } from "playwright-core";
import { startAnimeLab } from "../experiments/run-anime-lab.mjs";

const providers = process.argv.slice(2).length ? process.argv.slice(2) : ["kototv", "strm", "megaplay"];
const lab = await startAnimeLab({ port: 0 });
const browser = await chromium.launch({ channel: "chrome",
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });

async function element(page) {
  for (const frame of page.frames()) {
    const found = await frame.evaluate(() => {
      const find = root => root.querySelector("video")
        || [...root.querySelectorAll("*")].map(e => e.shadowRoot && find(e.shadowRoot)).find(Boolean);
      const v = find(document);
      return v && { t: v.currentTime, duration: v.duration, paused: v.paused, muted: v.muted,
        width: v.videoWidth, frames: v.getVideoPlaybackQuality().totalVideoFrames,
        dropped: v.getVideoPlaybackQuality().droppedVideoFrames, at: performance.timeOrigin + performance.now() };
    }).catch(() => null);
    if (found) return found;
  }
  return null;
}

async function open(provider) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const seen = { popups: 0, errors: [], hosts: new Set(), playlists: [] };
  context.on("page", other => { seen.popups += 1; other.close().catch(() => {}); });
  context.on("request", request => {
    const url = new URL(request.url());
    if (url.protocol !== "blob:" && url.hostname !== "127.0.0.1") seen.hosts.add(url.hostname);
    if (/\.m3u8/.test(url.pathname)) seen.playlists.push(url.pathname);
  });
  page.on("pageerror", error => seen.errors.push(error.message));
  await page.goto(lab.origin + "/anime-lab.html");
  await page.selectOption("#provider", provider);
  const state = () => page.evaluate(() => window.horizonAnimeLab());
  const started = async () => {
    await page.waitForFunction(() => window.horizonAnimeLab()?.started
      || document.getElementById("status").className === "is-error", null, { timeout: 50000 });
    if (!(await state())?.started) throw Error(await page.textContent("#status"));
  };
  const pick = async (title, season, episode, audio) => {
    await page.selectOption("#title", { label: title });
    if (season) { await page.selectOption("#season", String(season)); await page.fill("#episode", String(episode)); }
    await page.selectOption("#audio", audio);
    await page.click("#load");
    await started();
  };
  return { context, page, seen, state, started, pick };
}

const wait = ms => new Promise(done => setTimeout(done, ms));
const round = value => Math.round(value * 100) / 100;

async function playing(page) {
  const a = await element(page);
  await wait(3000);
  const b = await element(page);
  return { ok: !!a && !!b && !b.paused && b.t - a.t > 2 && b.frames > a.frames && b.width > 0,
    advanced: a && b && round(b.t - a.t), width: b?.width, muted: b?.muted, duration: b && round(b.duration) };
}

// Position error against where the video should be once the seek lands, read from the element.
async function seek(page, state, delta) {
  const before = await element(page);
  const clickedAt = before.at;
  await page.click(delta > 0 ? "#forward10" : "#back10");
  let after;
  for (let i = 0; i < 60; i += 1) {
    await wait(200);
    after = await element(page);
    if (Math.abs(after.t - (before.t + delta)) < 8 && !(await state()).seekPending) break;
  }
  const played = before.paused ? 0 : (after.at - clickedAt) / 1000;
  // Zero is exact; a little buffering during the seek makes the value negative, not wrong.
  const error = after.t - (before.t + delta);
  return { delta, error: round(error), ok: error <= 2 && error >= -Math.max(2, played) };
}

// `offset`: how far the same scene sits in the other file, measured from video frames.
async function switchAudio(run, offset = 0) {
  const { page, started } = run;
  const before = await element(page);
  const wasPlaying = !before.paused;
  const playlists = run.seen.playlists.length;
  await page.click("#language");
  await started();
  await wait(1500);
  const after = await element(page);
  const played = wasPlaying ? (after.at - before.at) / 1000 : 0;
  const delta = after.t - before.t - offset;
  return { from: round(before.t), to: round(after.t), playlistsChanged: run.seen.playlists.slice(playlists).some(
    path => !run.seen.playlists.slice(0, playlists).includes(path)),
  keptPaused: wasPlaying ? undefined : after.paused, ok: delta >= -3 && delta <= played + 3 };
}

async function full(provider) {
  const run = await open(provider), { page, seen, state, pick } = run;
  const result = { provider };
  const step = async (name, work) => {
    try { result[name] = await work(); } catch (error) { result[name] = { ok: false, error: error.message.split("\n")[0] }; }
  };
  await step("resume", async () => {
    await page.evaluate(() => localStorage.setItem("horizon-video-lab-anime-progress-v1",
      JSON.stringify([{ key: "tv:209867:1:1", position: 240, duration: 1560, completed: false }])));
    await pick("Frieren", 1, 1, "sub");
    const at = await element(page);
    return { ok: at.t >= 237 && at.t <= 250, at: round(at.t), startupSeconds: round((await state()).startupMs / 1000) };
  });
  await step("playback", () => playing(page));
  await step("pause", async () => {
    await page.click("#playpause");
    await wait(1500);
    const a = await element(page);
    await wait(2500);
    const b = await element(page);
    const frozen = a.paused && Math.abs(b.t - a.t) < 0.05;
    await page.click("#playpause");
    return { ok: frozen && (await playing(page)).ok, frozen };
  });
  await step("seeks", async () => {
    const all = [];
    for (const delta of [10, 10, -10, 10, -10, -10]) all.push(await seek(page, state, delta));
    // Three presses before the first lands must add up.
    const before = await element(page);
    for (let i = 0; i < 3; i += 1) await page.click("#forward10");
    await wait(5000);
    const after = await element(page);
    const error = after.t - before.t - 30 - (after.at - before.at) / 1000;
    all.push({ delta: "3x+10", error: round(error), ok: error <= 2 && error >= -5 });
    return { ok: all.every(s => s.ok), worst: Math.max(...all.map(s => Math.abs(s.error))), all };
  });
  await step("toEnglish", () => switchAudio(run));
  await step("englishPlayback", () => playing(page));
  await step("toJapanesePaused", async () => {
    await page.click("#playpause");
    await wait(1500);
    return switchAudio(run);
  });
  await step("episodes", async () => {
    await page.click("#next");
    await run.started();
    const next = await page.textContent("#mapping");
    const nextPlaying = (await playing(page)).ok;
    await page.click("#previous");
    await run.started();
    const back = await page.textContent("#mapping");
    return { ok: / ep 2 /.test(next) && / ep 1 /.test(back) && nextPlaying, next, back };
  });
  await step("splitCour", async () => {
    await pick("Attack on Titan", 4, 17, "sub");
    const mapping = await page.textContent("#mapping");
    // This episode's English file starts 22 s later than the Japanese one.
    const sub = await playing(page), jump = await seek(page, state, 10), swap = await switchAudio(run, 22);
    const dub = await playing(page);
    return { ok: /MAL 48583 ep 1 /.test(mapping) && sub.ok && jump.ok && swap.ok && dub.ok,
      mapping, sub, dub, seek: jump.error, switched: swap, subDuration: sub.duration, dubDuration: dub.duration };
  });
  await step("movie", async () => {
    await pick("Akira (movie)", 0, 0, "sub");
    const sub = await playing(page), jump = await seek(page, state, 10), swap = await switchAudio(run);
    const dub = await playing(page);
    return { ok: sub.ok && jump.ok && swap.ok && dub.ok, seek: jump.error, switched: swap,
      subDuration: sub.duration, dubDuration: dub.duration };
  });
  result.popups = seen.popups;
  result.pageErrors = seen.errors;
  result.hosts = [...seen.hosts].sort();
  await run.context.close();
  return result;
}

async function extended(provider) {
  const run = await open(provider), { page, state } = run;
  await run.pick("Frieren", 1, 1, "sub");
  const first = await element(page);
  let previous = first, frozen = 0;
  const limit = Date.now() + 40 * 60000;
  while (Date.now() < limit && previous.t < first.duration - 20) {
    await wait(10000);
    const now = await element(page);
    if (!now || now.t - previous.t < 5) {
      frozen += 1;
      console.log(JSON.stringify({ provider, frozenAt: previous.t, sample: now }));
      if (frozen >= 12) break;
      if (now) previous = now;
    } else previous = now;
  }
  const result = { provider, watchedSeconds: round(previous.t - first.t), ofDuration: round(first.duration),
    wallSeconds: round((previous.at - first.at) / 1000), slowSamples: frozen, stalls: (await state()).stalls,
    decoded: previous.frames, dropped: previous.dropped, popups: run.seen.popups, error: (await state()).error };
  await run.context.close();
  return result;
}

if (process.env.ANIME_EXTENDED) {
  await Promise.all(providers.map(async provider => console.log(JSON.stringify(
    await extended(provider).catch(error => ({ provider, error: error.message.split("\n")[0] }))))));
} else {
  for (const provider of providers) console.log(JSON.stringify(await full(provider)));
}
await browser.close();
await lab.close();

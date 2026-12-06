import test from "node:test";
import assert from "node:assert/strict";
import { labRoute } from "../cloud/watch-lab-route.js";

const WATCH = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
function lab(reply = () => new Response("ok")) {
  const seen = [];
  return { seen, env: { VIDEO_LAB: { fetch: async request => { seen.push(request); return reply(request); } } } };
}

test("lab route forwards static player files and rewrites asset redirects into /lab", async () => {
  const { seen, env } = lab(() => new Response(null, { status: 307, headers: { Location: "/player-overlay?type=movie" } }));
  const response = await labRoute(new Request(WATCH + "/lab/player-overlay.html?type=movie",
    { headers: { Cookie: "watch_private=1" } }), env);
  assert.equal(seen[0].url, "https://horizon-video-lab-preview.ali-al-anbari.workers.dev/player-overlay.html?type=movie");
  assert.equal(seen[0].headers.get("cookie"), null, "Watch cookies never reach Video Lab");
  assert.equal(response.headers.get("location"), "/lab/player-overlay?type=movie");
});

test("lab route only exposes the subtitle and pairing API, with Watch's own origin check", async () => {
  const { seen, env } = lab();
  assert.equal((await labRoute(new Request(WATCH + "/lab/api/owner/approve", { method: "POST" }), env)).status, 404);
  assert.equal((await labRoute(new Request(WATCH + "/lab/api/player/open", { method: "POST" }), env)).status, 404);
  assert.equal((await labRoute(new Request(WATCH + "/lab/media/x.mp4"), env)).status, 404);
  assert.equal((await labRoute(new Request(WATCH + "/lab/player-overlay.html", { method: "POST" }), env)).status, 404);
  const foreign = await labRoute(new Request(WATCH + "/lab/api/pair/start",
    { method: "POST", headers: { Origin: "https://evil.example" } }), env);
  assert.equal(foreign.status, 403);
  assert.equal(seen.length, 0);
  await labRoute(new Request(WATCH + "/lab/api/pair/start", { method: "POST", headers: { Origin: WATCH } }), env);
  assert.equal(seen[0].headers.get("origin"), "https://horizon-video-lab-preview.ali-al-anbari.workers.dev");
});

test("lab pairing cookies are renamed on the Watch host and never cached", async () => {
  const { seen, env } = lab(() => {
    const headers = new Headers({ "Content-Type": "application/json" });
    headers.append("Set-Cookie", "__Host-horizon_session=abc; Path=/; HttpOnly; Secure; SameSite=Strict");
    headers.append("Set-Cookie", "other=1; Path=/");
    return new Response("{}", { headers });
  });
  const response = await labRoute(new Request(WATCH + "/lab/api/subtitles?type=movie&tmdb_id=1", { headers: {
    Cookie: "__Host-horizon_session=watch-own; __Host-horizon_lab_session=lab-own" } }), env);
  assert.equal(seen[0].headers.get("cookie"), "__Host-horizon_session=lab-own");
  assert.deepEqual(response.headers.getSetCookie(), ["__Host-horizon_lab_session=abc; Path=/; HttpOnly; Secure; SameSite=Strict"]);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("mobile Watch launches the same-origin player and reads English without rewriting the stored library", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const stored = JSON.stringify({ version: 1, mode: "arabic" });
  const storage = { getItem: () => stored, setItem: () => { throw new Error("must not write"); } };
  function load(mobile) {
    const root = { location: { origin: WATCH }, HorizonWatchMobile: { enabled: mobile } };
    runInNewContext(readFileSync(new URL("../universal-search/history-sections.js", import.meta.url), "utf8"), { window: root });
    runInNewContext(readFileSync(new URL("../universal-search/core.js", import.meta.url), "utf8"), { window: root });
    return root;
  }
  const phone = load(true), desktop = load(false);
  assert.match(phone.HorizonSearchCore.moviePlayerUrl(45745, "Sintel"), new RegExp("^" + WATCH + "/lab/player-overlay\\.html\\?type=movie&id=45745&"));
  assert.match(phone.HorizonSearchCore.tvPlayerUrl(2190, 1, 2, "off"), new RegExp("^" + WATCH + "/lab/player-overlay\\.html\\?season=1&episode=2&"));
  assert.match(desktop.HorizonSearchCore.moviePlayerUrl(45745, "Sintel"), /^https:\/\/horizon-video-lab-preview\.ali-al-anbari\.workers\.dev\/player-overlay\.html/);
  assert.equal(phone.HorizonSearchCore.readLibraryPref(storage), "standard");
  assert.equal(phone.HorizonHistorySections.activeSection(storage), "english");
  assert.equal(desktop.HorizonSearchCore.readLibraryPref(storage), "arabic");
  assert.equal(desktop.HorizonHistorySections.activeSection(storage), "arabic");
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = file => readFileSync(new URL("../universal-search/" + file, import.meta.url), "utf8");

test("Watch serves scripts with inaccessible cache storage and leaves other caches and player requests alone", async () => {
  const handlers = {}, deleted = [], origin = "https://watch.test";
  const self = { location: { origin }, clients: { claim() {} }, addEventListener(name, fn) { handlers[name] = fn; } };
  const caches = {
    keys: async () => ["horizon-watch-m1", "other-app"],
    delete: async key => deleted.push(key),
    match: async () => { throw Error("unavailable"); }
  };
  runInNewContext(source("sw.js"), { self, caches, URL, fetch: async () => new Response("fresh") });
  let pending;
  handlers.activate({ waitUntil(value) { pending = value; } });
  await pending;
  assert.deepEqual(deleted, ["horizon-watch-m1"]);
  for (const path of ["/api/test.js", "/lab/player.js", "/mobile.js?v=test"]) {
    let response;
    handlers.fetch({ request: new Request(origin + path), respondWith(value) { response = value; }, waitUntil() {} });
    if (path.startsWith("/mobile")) assert.equal(await (await response).text(), "fresh");
    else assert.equal(response, undefined);
  }
});

test("an uncached static file fails as a network error while offline", async () => {
  const handlers = {}, origin = "https://watch.test";
  const self = { location: { origin }, addEventListener(name, fn) { handlers[name] = fn; } };
  runInNewContext(source("sw.js"), { self, caches: { match: async () => undefined }, URL, Response,
    fetch: async () => { throw Error("offline"); } });
  let response;
  handlers.fetch({ request: new Request(origin + "/fonts/a.woff2"), respondWith(value) { response = value; }, waitUntil() {} });
  assert.equal((await response).type, "error");
});

test("device check distinguishes blocked storage, captive HTML and unpaired sessions without exposing response data", async () => {
  const report = {};
  const window = { get localStorage() { throw Error("secret"); } };
  runInNewContext(source("check.js"), {
    document: { getElementById: () => report, createElement: () => ({ canPlayType: () => "maybe" }) },
    window, navigator: { standalone: true, onLine: true }, AbortController, setTimeout, clearTimeout,
    fetch: async path => path.endsWith("/session")
      ? Response.json({ code: "not_authorized", token: "secret" }, { status: 401 })
      : new Response("<html>secret</html>")
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(report.textContent, /Local  blocked/);
  assert.match(report.textContent, /Video Lab  unpaired/);
  assert.match(report.textContent, /Catalog  invalid response/);
  assert.doesNotMatch(report.textContent, /secret|checking/);
});

test("mobile pairing verifies the issued cookie before offering a return to playback", async () => {
  const elements = {};
  let poll;
  const context = {
    document: { getElementById: id => elements[id] ||= {
      hidden: id === "continue", addEventListener(action, handler) { this[action] = handler; }, focus() {}
    } },
    location: { pathname: "/lab/player-setup.html" },
    window: { addEventListener() {} },
    setTimeout(handler) { poll = handler; },
    fetch: async path => path.endsWith("session")
      ? Response.json({ code: "not_authorized" }, { status: 401 })
      : Response.json(path.endsWith("start") ? { code: "TEST" } : { state: "paired" })
  };
  runInNewContext(source("../video-lab/player-setup.js"), context);
  elements.start.click();
  await new Promise(resolve => setImmediate(resolve));
  poll();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.status.textContent, /cookie is missing/);
  assert.equal(elements.continue.hidden, true);
  assert.equal(elements.code.textContent, "");
});

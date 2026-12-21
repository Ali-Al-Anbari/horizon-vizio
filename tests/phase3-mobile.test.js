import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = file => readFileSync(new URL("../universal-search/" + file, import.meta.url), "utf8");
const origin = "https://watch.test";

function serviceWorker(network) {
  const handlers = {}, stored = new Map(), work = [];
  const cache = { put: async (request, response) => { stored.set(request.url, await response.text()); }, addAll: async () => {} };
  const caches = { open: async () => cache, keys: async () => [], delete: async () => true,
    match: async request => stored.has(request.url) ? new Response(stored.get(request.url)) : undefined };
  runInNewContext(source("sw.js"), {
    self: { location: { origin }, clients: { claim() {} }, addEventListener(name, fn) { handlers[name] = fn; } },
    caches, URL, fetch: async request => network(request),
  });
  return { stored, async get(path) {
    let response;
    handlers.fetch({ request: new Request(origin + path), respondWith(value) { response = value; },
      waitUntil(value) { work.push(value); } });
    const text = await (await response).text();
    while (work.length) await work.shift();
    return text;
  } };
}
function served(body, headers = {}) {
  return Object.defineProperty(new Response(body, { headers }), "type", { value: "basic" });
}

test("a versioned file that changed without a new version reaches an installed phone on the next launch", async () => {
  let body = "old";
  const worker = serviceWorker(() => served(body));
  assert.equal(await worker.get("/core.js?v=1"), "old");
  body = "new";
  assert.equal(await worker.get("/core.js?v=1"), "old", "cached copy answers at once");
  assert.equal(await worker.get("/core.js?v=1"), "new");
});

test("a cached versioned file still loads when the network is gone", async () => {
  let online = true;
  const worker = serviceWorker(() => { if (!online) throw TypeError("offline"); return served("kept"); });
  await worker.get("/core.js?v=1");
  online = false;
  assert.equal(await worker.get("/core.js?v=1"), "kept");
});

test("responses marked no-store are never written to the phone's cache", async () => {
  const worker = serviceWorker(() => served("admin", { "Cache-Control": "no-store" }));
  await worker.get("/owner.js");
  assert.equal(worker.stored.size, 0);
});

function detect(userAgent, { coarse = false, touch = 0 } = {}) {
  const window = { location: { search: "", protocol: "http:", hostname: "test" },
    navigator: { userAgent, maxTouchPoints: touch },
    matchMedia: query => ({ matches: coarse && query === "(pointer: coarse)" }),
    document: { documentElement: { classList: { add() {} } }, readyState: "loading", addEventListener() {} },
    addEventListener() {}, setTimeout, clearTimeout };
  runInNewContext(source("mobile.js"), { window });
  return window.HorizonWatchMobile.enabled;
}

test("Android televisions keep the TV interface while phones and tablets get the touch one", () => {
  const linux = model => `Mozilla/5.0 (Linux; Android 12; ${model}) AppleWebKit/537.36 Chrome/128.0 Safari/537.36`;
  for (const model of ["SHIELD Android TV", "Chromecast", "Mi Box"]) assert.equal(detect(linux(model)), false, model);
  assert.equal(detect("Mozilla/5.0 (Linux; Android 11; Google TV) Chrome/128.0", { coarse: true, touch: 1 }), false);
  assert.equal(detect(linux("Pixel 9"), { coarse: true, touch: 5 }), true);
  assert.equal(detect(linux("SM-X710"), { coarse: false, touch: 5 }), true, "tablet with a mouse attached");
  assert.equal(detect("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1", { coarse: true, touch: 5 }), true);
});

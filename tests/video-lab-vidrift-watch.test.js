import assert from "node:assert/strict";
import { test } from "node:test";
import { vidriftResolver, vidriftSource } from "../video-lab-vidrift-api.js";

const origin = "https://video-lab.example";
const resolver = "https://resolver.example/api/vidrift-native/resolve";
const available = "/api/vidrift-native/availability";
const ticket = "/api/vidrift-native/ticket";
const env = {
  VIDRIFT_NATIVE_ENABLED: true,
  VIDRIFT_NATIVE_RESOLVER_URL: resolver,
  VIDRIFT_NATIVE_RESOLVER_TOKEN: "local-test-only",
};

function handle(request, env) {
  return vidriftSource(request, env, new URL(request.url), vidriftResolver(env),
    async input => Boolean(input.headers.get("Cookie")));
}

function request(path, { paired = true, id = "45745", originHeader = origin } = {}) {
  const headers = paired ? { Cookie: "__Host-horizon_session=" + "a".repeat(64) } : {};
  if (path !== ticket) return new Request(origin + path, { headers });
  return new Request(origin + path, {
    method: "POST",
    headers: { ...headers, Origin: originHeader, "X-Horizon-Action": "vidrift-native", "Content-Type": "application/json" },
    body: JSON.stringify({ id, delivery: "direct" }),
  });
}

test("Watch VidRift is disabled by default, requires a configured resolver and authenticates availability", async () => {
  assert.equal((await handle(request(available), {})).status, 404);
  assert.equal((await handle(request(available), { ...env, VIDRIFT_NATIVE_RESOLVER_URL: "" })).status, 404);
  assert.equal((await handle(request(available, { paired: false }), env)).status, 401);
  assert.equal((await handle(request(available), env)).status, 200);
});

test("Watch VidRift rejects other origins, unpaired requests and assets outside the pilot", async () => {
  assert.equal((await handle(request(ticket, { originHeader: "https://elsewhere.example" }), env)).status, 403);
  assert.equal((await handle(request(ticket, { paired: false }), env)).status, 401);
  assert.equal((await handle(request(ticket, { id: "99" }), env)).status, 400);
});

test("Watch VidRift calls only the configured resolver and validates its descriptor", async t => {
  const movie = { source: "https://o1.saltmeadow.link/sample", delivery: "direct", duration: 889.092 };
  let reply = Response.json(movie);
  const fetchMock = t.mock.method(globalThis, "fetch", async () => reply);
  const result = await handle(request(ticket), env);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), movie);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url.href, resolver);
  assert.equal(options.redirect, "manual");
  assert.equal(options.headers.Authorization, "Bearer local-test-only");
  assert.deepEqual(JSON.parse(options.body), { id: "45745", delivery: "direct" });
  for (const data of [{ ...movie, duration: 85 }, { ...movie, source: "https://other.example/sample" }]) {
    reply = Response.json(data);
    const response = await handle(request(ticket), env);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {});
  }
  reply = new Response(null, { status: 302, headers: { Location: "https://other.example" } });
  assert.equal((await handle(request(ticket), env)).status, 502);
});

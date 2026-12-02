import { browserWriteAllowed } from "./cloud/browser-preview-auth.js";
import { smallJson } from "./cloud/api.js";

export function vidriftResolver(env) {
  if (String(env.VIDRIFT_NATIVE_ENABLED) !== "true" || !env.VIDRIFT_NATIVE_RESOLVER_TOKEN) return null;
  try {
    const url = new URL(env.VIDRIFT_NATIVE_RESOLVER_URL);
    if (url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search) return url;
  } catch {}
  return null;
}

export async function vidriftSource(request, env, url, resolver, authorize) {
  const json = (status, body = {}) => Response.json(body, { status, headers: {
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
  } });
  const availability = url.pathname === "/api/vidrift-native/availability";
  if (!resolver || url.search || request.method !== (availability ? "GET" : "POST")) return json(404);
  if (!availability && !browserWriteAllowed(request, url.origin, "vidrift-native")) return json(403);
  if (!await authorize(request, env)) return json(401);
  if (availability) return json(200);
  let input;
  try { input = await smallJson(request); } catch { return json(400); }
  if (input?.id !== "45745" || input.delivery !== "direct" || input.previous != null) return json(400);
  try {
    const reply = await fetch(resolver, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(30000),
      headers: { Authorization: "Bearer " + env.VIDRIFT_NATIVE_RESOLVER_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ id: "45745", delivery: "direct" }),
    });
    if (!reply.ok) {
      await reply.body?.cancel();
      return json(502);
    }
    const data = await smallJson(reply, 8192);
    const source = new URL(data.source);
    if (source.origin !== "https://o1.saltmeadow.link" || source.username || source.password || source.hash
      || data.delivery !== "direct" || !Number.isFinite(data.duration) || Math.abs(data.duration - 889.092) > 2)
      return json(502);
    return json(200, { source: source.href, duration: data.duration, delivery: "direct" });
  } catch { return json(502); }
}

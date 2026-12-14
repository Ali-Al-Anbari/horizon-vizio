const LAB_ORIGIN = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const LAB_API = new Set(["/api/subtitles", "/api/anime-source", "/api/pair/start", "/api/pair/status", "/api/pair/session", "/api/pair/rotate"]);
// Video Lab pairing cookies are renamed on this host so they never collide with Watch's own pairing cookies.
const LAB_COOKIES = [["__Host-horizon_session", "__Host-horizon_lab_session"], ["__Host-horizon_pending", "__Host-horizon_lab_pending"]];

// Same-origin player for the installed phone app: /lab/* is the existing Video Lab worker (service binding),
// limited to its static player files and the subtitle, anime-source and pairing endpoints the player calls.
export async function labRoute(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.slice(4) || "/";
  const api = path.startsWith("/api/") || path.startsWith("/media/");
  if (!env.VIDEO_LAB) return new Response("Not found", { status: 404 });
  if (api ? !LAB_API.has(path) : request.method !== "GET" && request.method !== "HEAD")
    return new Response("Not found", { status: 404 });
  const headers = new Headers(request.headers);
  if (request.method !== "GET" && request.method !== "HEAD") {
    // Same CSRF rule Video Lab applies on its own origin, checked here against this origin.
    if (request.headers.get("origin") !== url.origin) return new Response(JSON.stringify({ code: "invalid_origin" }),
      { status: 403, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    headers.set("Origin", LAB_ORIGIN);
  }
  const jar = new Map((request.headers.get("cookie") || "").split(/;\s*/).map((part) => {
    const at = part.indexOf("="); return [part.slice(0, at), part.slice(at + 1)];
  }));
  const cookies = LAB_COOKIES.filter(([, local]) => jar.get(local)).map(([lab, local]) => `${lab}=${jar.get(local)}`);
  if (cookies.length) headers.set("Cookie", cookies.join("; ")); else headers.delete("Cookie");
  const upstream = await env.VIDEO_LAB.fetch(new Request(LAB_ORIGIN + path + url.search, {
    method: request.method, headers, body: request.body, redirect: "manual" }));
  const response = new Response(upstream.body, upstream);
  const location = response.headers.get("location");
  if (location && location.startsWith("/")) response.headers.set("Location", "/lab" + location);
  const setCookies = upstream.headers.getSetCookie ? upstream.headers.getSetCookie() : [];
  if (setCookies.length) {
    response.headers.delete("Set-Cookie");
    for (const cookie of setCookies) {
      const pair = LAB_COOKIES.find(([lab]) => cookie.startsWith(lab + "="));
      if (pair) response.headers.append("Set-Cookie", pair[1] + cookie.slice(pair[0].length));
    }
  }
  if (api) response.headers.set("Cache-Control", "no-store");
  return response;
}

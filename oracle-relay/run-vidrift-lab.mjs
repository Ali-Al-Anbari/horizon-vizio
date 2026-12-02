import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHardenedRelay } from "./relay-service.mjs";
import { createVidRiftLabProvider, readVidRiftDescriptor, VIDRIFT_ASSET, VIDRIFT_HEADERS } from "./vidrift-lab-provider.mjs";
import { resolveVidRiftDirect, VIDRIFT_DIRECT_ORIGIN } from "./vidrift-lab-direct.mjs";

const PAGE = "/vidrift-native-lab.html?id=45745";
const WATCH_PAGE = "/player-overlay.html?type=movie&id=45745&from=search&provider=vidbolt&name=Sintel";
const ASSETS = new Set(["vidrift-native-lab.html", "vidrift-native-lab.js", "vidrift-native-lab.css",
  "independent-subtitles.js", "video-lab.css", "video-lab.js", "index.html", "player-overlay.html", "player-overlay.css", "player-overlay.js",
  "focus-lease.js", "player-bridge-client.js", "episode-catalog.js", "playback-providers.js",
  "player-diagnostics.js", "checkpoint-sync.js", "vidrift-watch-source.js"]);

export async function startVidRiftLab({ port = 8797, descriptorPath, hosts = [], subtitlePath, fixture, direct = false, resolverToken } = {}) {
  const issuer = randomBytes(32).toString("hex");
  const sources = fixture ? fixture.hosts : hosts;
  let resolutionError = "ticket_unavailable";
  const { server, stats } = createHardenedRelay({
    caBundlePath: "/etc/ssl/cert.pem",
    issuerSecret: issuer,
    ticketSigningSecret: randomBytes(32).toString("hex"),
    pairedDeviceHashes: "",
    allowlist: {},
    akwamProxyPermitted: false,
    mp4plus: { enabled: false, relayPermitted: false },
    myseed: { enabled: false, relayPermitted: false },
    vidriftLab(agent) {
      const provider = createVidRiftLabProvider({ agent, hosts: sources, fixtureDuration: fixture?.duration,
        loadDescriptor: fixture?.loadDescriptor || (() => readVidRiftDescriptor(descriptorPath)) });
      return {
        ...provider, headers: { "User-Agent": "Horizon Watch", ...VIDRIFT_HEADERS },
        async getPlaybackSource(id, options) {
          try { return await provider.getPlaybackSource(id, options); }
          catch (error) {
            resolutionError = /^(approval_required|invalid_descriptor|invalid_media|upstream_unreachable|upstream_http_\d{3})$/.test(error.message)
              ? error.message : "ticket_unavailable";
            throw error;
          }
        }
      };
    }
  });
  const relayHandler = server.listeners("request")[0];
  server.removeListener("request", relayHandler);
  let origin;
  let directLookup;
  function json(res, status, data, timing) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer", ...(timing ? { "Server-Timing": timing } : {}) });
    res.end(JSON.stringify(data));
  }
  server.on("request", async (req, res) => {
    if (req.headers.host !== new URL(origin).host) return json(res, 403, { error: "invalid_lab_host" });
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return json(res, 403, { error: "invalid_lab_host" });
    if (url.pathname === "/api/vidrift-native/availability" && req.method === "GET") {
      return json(res, direct ? 200 : 404, {});
    }
    const serviceRequest = url.pathname === "/api/vidrift-native/resolve";
    if ((serviceRequest || url.pathname === "/api/vidrift-native/ticket") && req.method === "POST") {
      if (serviceRequest) {
        if (!direct || !resolverToken || url.search) return json(res, 404, {});
        const expected = Buffer.from("Bearer " + resolverToken);
        const given = Buffer.from(req.headers.authorization || "");
        if (expected.length !== given.length || !timingSafeEqual(expected, given)) return json(res, 401, {});
      } else if (req.headers.origin !== origin || (req.headers["x-horizon-lab"] !== "vidrift-native"
        && req.headers["x-horizon-action"] !== "vidrift-native")) {
        return json(res, 403, { error: "invalid_lab_origin" });
      }
      try {
        let text = "";
        for await (const chunk of req) {
          text += chunk;
          if (text.length > 4096) return json(res, 413, { error: "invalid_lab_request" });
        }
        const data = JSON.parse(text);
        if (data.id !== "45745" || data.previous != null && (typeof data.previous !== "string"
          || !/^[A-Za-z0-9_.-]{1,3000}$/.test(data.previous))) return json(res, 400, { error: "invalid_lab_request" });
        if (serviceRequest && data.delivery !== "direct") return json(res, 400, {});
        if (data.delivery === "direct") {
          if (!direct || data.previous != null) return json(res, 403, { error: "direct_not_enabled" });
          const started = performance.now();
          const elapsed = () => Math.round(performance.now() - started);
          directLookup ||= resolveVidRiftDirect().finally(() => { directLookup = null; });
          try {
            const source = await directLookup;
            return json(res, 200, source, "vidrift;dur=" + elapsed());
          } catch (error) {
            const stage = ["browser", "document", "title", "media"].includes(error.stage) ? error.stage : "unknown";
            return json(res, 502, { error: "direct_source_unavailable" }, "vidrift;dur=" + elapsed() + ";desc=" + stage);
          }
        }
        const endpoint = new URL("/ticket", origin);
        endpoint.searchParams.set("id", VIDRIFT_ASSET);
        if (data.previous) endpoint.searchParams.set("prev", data.previous);
        resolutionError = "ticket_unavailable";
        const response = await fetch(endpoint, { method: "POST", redirect: "manual",
          headers: { Authorization: "Bearer " + issuer }, signal: AbortSignal.timeout(14000) });
        if (!response.ok) return json(res, response.status, { error: resolutionError });
        const body = await response.json();
        return json(res, 200, { source: body.relayPath, ticket: body.ticket, duration: body.duration, fixture: !!fixture });
      } catch { return json(res, 502, { error: "ticket_unavailable" }); }
    }
    if (req.method === "GET" && url.pathname === "/api/subtitles") {
      if (url.searchParams.get("type") !== "movie" || url.searchParams.get("tmdb_id") !== "45745") {
        return json(res, 404, { code: "subtitle_unavailable" });
      }
      try {
        const text = fixture?.subtitle ?? (subtitlePath ? await readFile(subtitlePath, "utf8") : "");
        if (text.length && text.length <= 750000) return json(res, 200, { text, release: "Local Sintel subtitle track" });
      } catch { /* Optional local track. */ }
      return json(res, 404, { code: "subtitle_unavailable" });
    }
    const name = url.pathname.slice(1);
    if (req.method === "GET" && ASSETS.has(name)) {
      try {
        let content = await readFile(new URL("../video-lab/" + name, import.meta.url));
        const standaloneDirect = direct && name === "vidrift-native-lab.html" && url.searchParams.get("delivery") === "direct";
        const directPage = standaloneDirect || direct && name === "player-overlay.html";
        if (standaloneDirect) {
          content = content.toString("utf8").replace("media-src 'self';", "media-src 'self' " + VIDRIFT_DIRECT_ORIGIN + ";");
        }
        res.writeHead(200, { "Content-Type": name.endsWith(".html") ? "text/html; charset=utf-8"
          : name.endsWith(".css") ? "text/css" : "text/javascript",
        "Referrer-Policy": directPage ? "strict-origin-when-cross-origin" : "no-referrer", "Cache-Control": "no-store" });
        return res.end(content);
      } catch { return json(res, 404, { error: "missing_lab_asset" }); }
    }
    return relayHandler(req, res);
  });
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", done);
  });
  origin = "http://127.0.0.1:" + server.address().port;
  return { server, stats, origin, watchPage: origin + WATCH_PAGE, page: origin + PAGE + (direct ? "&delivery=direct" : "") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { page, watchPage } = await startVidRiftLab({ port: Number(process.env.VIDRIFT_LAB_PORT || 8797), descriptorPath: process.env.VIDRIFT_LAB_DESCRIPTOR,
    hosts: (process.env.VIDRIFT_LAB_APPROVED_HOSTS || "").split(",").map(host => host.trim().toLowerCase()).filter(Boolean),
    subtitlePath: process.env.VIDRIFT_LAB_SUBTITLE_FILE, resolverToken: process.env.VIDRIFT_NATIVE_RESOLVER_TOKEN,
    direct: process.env.VIDRIFT_LAB_DIRECT === "1" });
  console.log("VidRift Native MP4 Video Lab is listening locally at " + page);
  if (process.env.VIDRIFT_LAB_DIRECT === "1") console.log("Watch player: " + watchPage);
}

import media from "./video-lab-media-worker.js";
import { playerApi, pairedSessionAuthorized, LaunchQueue, PlayerBridge } from "./video-lab-player-api.js";
import { vidriftResolver, vidriftSource } from "./video-lab-vidrift-api.js";
import { subtitleApi } from "./video-lab-subtitles-api.js";

export { LaunchQueue, PlayerBridge };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/api/vidrift-native/availability" || path === "/api/vidrift-native/ticket")
      return vidriftSource(request, env, url, vidriftResolver(env), pairedSessionAuthorized);
    if (path === "/player-overlay.html" || path === "/player-overlay") {
      const asset = await env.ASSETS.fetch(request);
      if (!asset.ok || !vidriftResolver(env) || url.searchParams.get("id") !== "45745"
        || url.searchParams.get("type") !== "movie" || url.searchParams.get("from") !== "search") return asset;
      const response = new Response(asset.body, asset);
      response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
      return response;
    }
    if (path === "/api/subtitles") return subtitleApi(request, env,
      await pairedSessionAuthorized(request, env));
    if (path.startsWith("/api/")) return playerApi(request, env);
    return media.fetch(request, env);
  },
};

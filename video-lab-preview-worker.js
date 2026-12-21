import media from "./video-lab-media-worker.js";
import { playerApi, pairedSessionAuthorized, LaunchQueue, PlayerBridge } from "./video-lab-player-api.js";
import { subtitleApi } from "./video-lab-subtitles-api.js";
import { animeApi } from "./video-lab-anime-api.js";

export { LaunchQueue, PlayerBridge };

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === "/api/subtitles") return subtitleApi(request, env,
      await pairedSessionAuthorized(request, env), undefined, globalThis.caches?.default, ctx);
    if (path === "/api/anime-source") return animeApi(request,
      await pairedSessionAuthorized(request, env), undefined, globalThis.caches?.default, ctx);
    if (path.startsWith("/api/")) return playerApi(request, env);
    return media.fetch(request, env);
  },
};

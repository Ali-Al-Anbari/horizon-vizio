import worker from "./universal-search-worker.js";
import ownerHtml from "./frontend/owner.html";
import ownerCss from "./frontend/owner.css";
import ownerJs from "./frontend/owner.js";
import { LaunchQueue as BaseLaunchQueue } from "./cloud/bridge-worker.js";
import { newerCheckpoints, watchCheckpointApi } from "./cloud/watch-checkpoint-api.js";
import { readCheckpoints, sweepCheckpoints, writeCheckpoints } from "./cloud/watch-checkpoint-store.js";
import { labRoute } from "./cloud/watch-lab-route.js";

export class LaunchQueue extends BaseLaunchQueue {
  async writePlaybackCheckpoints(key, items, now, source) {
    const next = writeCheckpoints(this.ctx.storage, key, items, now, newerCheckpoints, undefined, source);
    const alarm = await this.ctx.storage.getAlarm();
    if (next && (alarm === null || next < alarm)) await this.ctx.storage.setAlarm(next);
  }

  readCheckpointBatches(keys, now) {
    return readCheckpoints(this.ctx.storage, keys, now);
  }

  async alarm() {
    const next = sweepCheckpoints(this.ctx.storage, Date.now());
    if (next === undefined) return super.alarm();
    if (next) await this.ctx.storage.setAlarm(next);
  }
}

const html = [ownerHtml, "text/html; charset=utf-8"];
const OWNER_ASSETS = new Map([
  ["/owner", html],
  ["/owner.html", html],
  ["/owner.css", [ownerCss, "text/css; charset=utf-8"]],
  ["/owner.js", [ownerJs, "application/javascript; charset=utf-8"]],
]);

export default {
  fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/lab/")) return labRoute(request, env);
    if (path === "/api/playback-checkpoints/write" || path === "/api/playback-checkpoints/read")
      return watchCheckpointApi(request, env);
    const ownerAsset = OWNER_ASSETS.get(path);
    if (ownerAsset && (request.method === "GET" || request.method === "HEAD")) {
      return new Response(request.method === "HEAD" ? null : ownerAsset[0], { headers: {
        "Content-Type": ownerAsset[1],
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      } });
    }
    return worker.fetch(request, env, ctx);
  },
};

import worker from "./universal-search-worker.js";
import ownerHtml from "./frontend/owner.html";
import ownerCss from "./frontend/owner.css";
import ownerJs from "./frontend/owner.js";
import { LaunchQueue as BaseLaunchQueue } from "./cloud/bridge-worker.js";
import { newerCheckpoints, watchCheckpointApi } from "./cloud/watch-checkpoint-api.js";
import { labRoute } from "./cloud/watch-lab-route.js";

export class LaunchQueue extends BaseLaunchQueue {
  checkpointTable() {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS playback_checkpoints (key TEXT PRIMARY KEY, expires INTEGER, items TEXT)");
    return sql;
  }

  async writePlaybackCheckpoints(key, items, now) {
    const sql = this.checkpointTable();
    const saved = this.ctx.storage.transactionSync(() => {
      sql.exec("DELETE FROM playback_checkpoints WHERE expires <= ?", now);
      const row = sql.exec("SELECT items FROM playback_checkpoints WHERE key = ?", key).toArray()[0];
      if (!row && sql.exec("SELECT COUNT(*) AS count FROM playback_checkpoints").one().count >= 256) return false;
      const before = row ? JSON.parse(row.items) : [];
      const merged = newerCheckpoints(before, items);
      const encoded = JSON.stringify(merged);
      if (!row || row.items !== encoded) {
        sql.exec("INSERT OR REPLACE INTO playback_checkpoints VALUES (?, ?, ?)", key, now + 7 * 86400000, encoded);
      }
      return true;
    });
    if (saved) {
      const next = sql.exec("SELECT MIN(expires) AS expires FROM playback_checkpoints").one().expires;
      const alarm = await this.ctx.storage.getAlarm();
      if (next && (alarm === null || next < alarm)) await this.ctx.storage.setAlarm(next);
    }
    return saved;
  }

  readPlaybackCheckpoints(key, now) {
    const row = this.checkpointTable().exec(
      "SELECT items FROM playback_checkpoints WHERE key = ? AND expires > ?", key, now).toArray()[0];
    return row ? JSON.parse(row.items) : [];
  }

  async alarm() {
    const sql = this.ctx.storage.sql;
    if (!sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'playback_checkpoints'").toArray().length)
      return super.alarm();
    sql.exec("DELETE FROM playback_checkpoints WHERE expires <= ?", Date.now());
    const next = sql.exec("SELECT MIN(expires) AS expires FROM playback_checkpoints").one().expires;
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

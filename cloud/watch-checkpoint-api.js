import { browserWriteAllowed } from "./browser-preview-auth.js";
import { smallJson } from "./api.js";

const WATCH = "https://horizon-universal-search-preview.ali-al-anbari.workers.dev";
const PLAYER = "https://horizon-video-lab-preview.ali-al-anbari.workers.dev";
const PATH = "/api/playback-checkpoints/";
const ACTION = "playback-checkpoint";
const DAY = 86400000;
// One object holds every row, so a Watch read is one Durable Object request instead of one per title.
const STORE = "playback-checkpoints:all";

function scope(value) {
  return typeof value === "string" && /^(movie|tv):[1-9]\d{0,8}$/.test(value);
}

function checkpoint(value, asset, now) {
  if (!value || typeof value !== "object"
    || !["vidbolt", "vidy", "vidzen", "stellar", "kototv", "strm", "megaplay"].includes(value.provider)
    || !Number.isFinite(value.position) || value.position <= 0 || value.position > value.duration
    || !Number.isFinite(value.duration) || value.duration < (asset.startsWith("tv:") ? 600 : 1200)
    || value.duration > 10000000 || !Number.isSafeInteger(value.updatedAt)
    || value.updatedAt < now - DAY || value.updatedAt > now + 60000
    || typeof value.completed !== "boolean") return null;
  const tv = asset.startsWith("tv:");
  if (typeof value.identity !== "string" || (tv
    ? !value.identity.startsWith(asset + ":") || !/^[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(value.identity.slice(asset.length + 1))
    : value.identity !== asset)) return null;
  const { identity, position, duration, updatedAt, provider, completed } = value;
  const activityAt = Number.isSafeInteger(value.activityAt) && value.activityAt >= now - DAY
    && value.activityAt <= updatedAt ? value.activityAt : null;
  const episodeTitle = tv && typeof value.episodeTitle === "string" ? value.episodeTitle.slice(0, 160) : "";
  return { identity, position, duration, updatedAt, provider, completed,
    ...(activityAt ? { activityAt } : {}), ...(episodeTitle ? { episodeTitle } : {}) };
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function rowKey(access) {
  if (!access || !scope(access.asset) || typeof access.token !== "string" || !/^[a-f0-9]{32}$/.test(access.token)) return null;
  return sha256(access.token + ":" + access.asset);
}

// 16 bits of the caller's network (IPv4 address or IPv6 /64): enough to tell a flood from everyone
// else, too few to identify anyone.
async function networkBucket(request) {
  let network = request.headers.get("CF-Connecting-IP") || "local";
  if (network.includes(":")) {
    const [head, tail] = network.split("::").map(part => part ? part.split(":") : []);
    const gap = tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
    network = [...head, ...gap, ...(tail || [])].slice(0, 4).join(":");
  }
  return (await sha256("checkpoint-network:" + network)).slice(0, 4);
}

// Reuses the Watch SQLite namespace, isolated by name from the pairing/queue object.
function object(env, name) {
  return env.LAUNCH_QUEUE.get(env.LAUNCH_QUEUE.idFromName(name));
}

export async function watchCheckpointApi(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const write = url.pathname === PATH + "write";
  if (!write && url.pathname !== PATH + "read") return null;
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff", Vary: "Origin" };
  const json = (status, body) => Response.json(body, { status, headers });
  if (url.origin !== WATCH) return json(404, {});
  const source = request.headers.get("Origin");
  if (write && source === PLAYER) headers["Access-Control-Allow-Origin"] = PLAYER;
  if (write && request.method === "OPTIONS" && source === PLAYER) {
    headers["Access-Control-Allow-Methods"] = "POST";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-Horizon-Action";
    headers["Access-Control-Max-Age"] = "3600";
    return new Response(null, { status: 204, headers });
  }
  // Phones play through same-origin /lab/, so their writes carry the Watch origin.
  const allowedOrigin = write && source !== WATCH ? PLAYER : WATCH;
  if (request.method !== "POST" || !browserWriteAllowed(request, allowedOrigin, ACTION)) return json(403, {});
  if (!env.LAUNCH_QUEUE) return json(503, {});
  let data;
  try { data = await smallJson(request, 12000); } catch { return json(400, {}); }
  try {
    if (write) {
      const key = await rowKey(data);
      if (!key || !Array.isArray(data.items) || !data.items.length || data.items.length > 16) return json(400, {});
      // Keep the usable records: the player drops whatever it sent, so one bad record must not sink the rest.
      const items = data.items.map(item => checkpoint(item, data.asset, now)).filter(Boolean);
      if (!items.length) return json(400, {});
      await object(env, STORE).writePlaybackCheckpoints(key, items, now, await networkBucket(request));
      return json(200, {});
    }
    if (!Array.isArray(data) || data.length > 16) return json(400, {});
    const keys = await Promise.all(data.map(rowKey));
    if (keys.some(key => !key)) return json(400, {});
    if (!keys.length) return json(200, { batches: [] });
    const batches = await object(env, STORE).readCheckpointBatches(keys, now);
    // Before the single store, rows were sharded by the first byte of their key. Tokens issued then
    // (no `v`) are read there too; they expire within 7 days, after which this does nothing.
    await Promise.all(keys.map(async (key, i) => {
      if (data[i].v === 2) return;
      const [previous] = await object(env, "playback-checkpoints:" + key.slice(0, 2)).readCheckpointBatches([key], now);
      if (previous.length) batches[i] = newerCheckpoints(previous, batches[i]);
    }));
    return json(200, { batches });
  } catch {
    return json(503, {});
  }
}

export function newerCheckpoints(previous, incoming) {
  const records = new Map(previous.map(item => [item.identity, item]));
  for (const item of incoming) {
    const prior = records.get(item.identity);
    if (!prior || item.updatedAt > prior.updatedAt) records.set(item.identity, item);
  }
  return [...records.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 16);
}

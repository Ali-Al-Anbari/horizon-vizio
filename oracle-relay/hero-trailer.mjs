import { spawn } from "node:child_process";
import https from "node:https";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { publicLookup, safeUrl } from "./catalog.mjs";

const MEDIA_HOST = /^(?:[a-z0-9-]+\.)+googlevideo\.com$/i;
const TRAILER_ID = /^[A-Za-z0-9_-]{11}$/;
const RANGE = /^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/;
const TRANSIENT_TRANSPORT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ETIMEDOUT"]);

export function createTrailerResolver(python) {
  const script = fileURLToPath(new URL("./hero-trailer-worker.py", import.meta.url));
  const cache = new Map();
  let worker;
  let queue = Promise.resolve();

  function stop(child = worker?.child) {
    if (!child) return;
    if (worker?.child === child) worker = undefined;
    if (child.pid) {
      // Terminate the worker and its Node challenge subprocess together.
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
    }
  }

  function resolve(id, signal) {
    const operation = queue.then(async () => {
      signal.throwIfAborted();
      const saved = cache.get(id);
      if (saved && saved.expiresAt > Date.now() + 60_000) return saved;
      cache.delete(id);
      if (!worker) {
        const child = spawn(python, ["-u", script], { detached: true, stdio: ["pipe", "pipe", "ignore"] });
        const lines = createInterface({ input: child.stdout });
        child.on("error", () => lines.close());
        child.stdin.on("error", () => lines.close());
        child.once("close", () => { if (worker?.child === child) worker = undefined; });
        worker = { child, output: lines[Symbol.asyncIterator]() };
      }
      const { child, output } = worker;
      const abort = () => stop(child);
      signal.addEventListener("abort", abort, { once: true });
      try {
        child.stdin.write(`${JSON.stringify(id)}\n`);
        const { value, done } = await output.next();
        signal.throwIfAborted();
        if (done) throw new Error("resolver_exited");
        const reply = JSON.parse(value);
        if (reply.id !== id || typeof reply.url !== "string") throw new Error("trailer_unavailable");
        const url = safeUrl(reply.url, MEDIA_HOST);
        const expiresAt = Number(url.searchParams.get("expire")) * 1000;
        const availableAt = Number(reply.availableAt) * 1000;
        if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() + 60_000 || !Number.isFinite(availableAt)
          || availableAt + 60_000 >= expiresAt || availableAt > Date.now() + 8000) throw new Error("invalid_trailer_availability");
        const descriptor = { url, expiresAt, availableAt };
        if (cache.size >= 128) cache.delete(cache.keys().next().value);
        cache.set(id, descriptor);
        return descriptor;
      } finally { signal.removeEventListener("abort", abort); }
    });
    queue = operation.catch(() => {});
    return operation;
  }

  return { resolve, close: () => stop(), invalidate(id, descriptor) { if (cache.get(id) === descriptor) cache.delete(id); } };
}

export function createHeroTrailerRoute({ resolver, agent, validRange, recordChunk, sendJson }) {
  let active = 0;

  async function getMedia(url, method, range, signal, redirects = 0) {
    const upstream = await new Promise((resolve, reject) => {
      const request = https.request(url, { method, agent, lookup: publicLookup, signal,
        headers: { Range: range, "Accept-Encoding": "identity" } }, resolve);
      request.once("error", reject);
      request.setTimeout(12000, () => request.destroy(Object.assign(new Error("trailer_stream_timeout"), { code: "ETIMEDOUT" })));
      request.end();
    });
    if ([301, 302, 303, 307, 308].includes(upstream.statusCode)) {
      const location = upstream.headers.location;
      upstream.destroy();
      if (!location || redirects >= 3) throw new Error("invalid_media_redirect");
      return getMedia(safeUrl(location, MEDIA_HOST, url), method, range, signal, redirects + 1);
    }
    return upstream;
  }

  return async function serveTrailer(req, res, id) {
    if (!TRAILER_ID.test(id)) return sendJson(req, res, 404, { error: "trailer_not_found" });
    if (!["GET", "HEAD"].includes(req.method)) return sendJson(req, res, 405, { error: "method_not_allowed" });
    const range = req.headers.range || "bytes=0-";
    if (!RANGE.test(range)) return sendJson(req, res, 416, { error: "invalid_range" });
    if (active >= 3 || !recordChunk(0)) return sendJson(req, res, 503, { error: "trailer_limit" });
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    const preparation = AbortSignal.any([abort.signal, AbortSignal.timeout(20000)]);
    active += 1;
    try {
      let descriptor;
      async function open() {
        descriptor = await resolver.resolve(id, preparation);
        await wait(Math.max(0, descriptor.availableAt - Date.now()), undefined, { signal: preparation });
        preparation.throwIfAborted();
        return getMedia(descriptor.url, req.method, range, abort.signal);
      }
      let upstream;
      try { upstream = await open(); }
      catch (error) {
        if (!descriptor || preparation.aborted || !TRANSIENT_TRANSPORT.has(error.code)) throw error;
        resolver.invalidate(id, descriptor);
        upstream = await open();
      }
      const { statusCode, headers } = upstream;
      if (statusCode === 416 && /^bytes \*\/\d+$/.test(headers["content-range"] || "")) {
        upstream.destroy();
        res.writeHead(416, { "Content-Range": headers["content-range"], "Cache-Control": "no-store" });
        return res.end();
      }
      if (statusCode !== 206 || String(headers["content-type"]).split(";")[0].trim() !== "video/mp4"
        || headers["content-encoding"] || !validRange(range, headers)) {
        upstream.destroy();
        resolver.invalidate(id, descriptor);
        throw new Error("invalid_media_response");
      }
      const out = { "Content-Type": "video/mp4", "Cache-Control": "no-store", "X-Accel-Buffering": "no",
        "Accept-Ranges": "bytes", "Content-Range": headers["content-range"] };
      if (headers["content-length"]) out["Content-Length"] = headers["content-length"];
      res.writeHead(206, out);
      if (req.method === "HEAD") { upstream.destroy(); return res.end(); }
      await pipeline(upstream, async function* (source) {
        for await (const chunk of source) {
          if (!recordChunk(chunk.length)) throw new Error("daily_egress_cap_reached");
          yield chunk;
        }
      }, res, { signal: abort.signal });
    } catch {
      if (!res.destroyed && !res.headersSent) sendJson(req, res, 502, { error: "trailer_unavailable" });
      else if (!res.destroyed) res.destroy();
    } finally { active -= 1; }
  };
}

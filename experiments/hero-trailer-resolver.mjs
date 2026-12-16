import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const REFRESH_MARGIN_MS = 60_000;

export function createTrailerResolver(binary = "yt-dlp") {
  const cache = new Map();

  return async function resolveTrailer(id, signal) {
    signal.throwIfAborted();
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("Invalid YouTube video ID");

    const cached = cache.get(id);
    if (cached && cached.expiresAt > Date.now() + REFRESH_MARGIN_MS) return cached;
    cache.delete(id);

    const { stdout } = await exec(binary, [
      "--ignore-config", "--no-playlist", "--js-runtimes", "node", "--skip-download",
      "--socket-timeout", "5", "--retries", "0", "--extractor-retries", "0",
      "--extractor-args", "youtube:skip=hls,dash", "--check-formats",
      "--format", "b[ext=mp4][protocol=https][vcodec^=avc1][acodec^=mp4a]",
      "--print", "%(url)j", "--", `https://www.youtube.com/watch?v=${id}`
    ], { signal, timeout: 10_000 });
    signal.throwIfAborted();

    const url = new URL(JSON.parse(stdout.trim()));
    if (url.protocol !== "https:" || !url.hostname.endsWith(".googlevideo.com") || url.username || url.password || url.port) {
      throw new Error("Unexpected YouTube media URL");
    }
    const expiresAt = Number(url.searchParams.get("expire")) * 1000;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() + REFRESH_MARGIN_MS) {
      throw new Error("Missing or short-lived YouTube media URL");
    }

    const media = { url: url.href, expiresAt };
    if (cache.size >= 128) cache.delete(cache.keys().next().value);
    cache.set(id, media);
    return media;
  };
}

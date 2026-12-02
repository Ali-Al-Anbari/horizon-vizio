import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { requestUpstream, safeUrl } from "./catalog.mjs";
import { inspectMp4Header } from "./mp4plus-provider.mjs";
import { createPlaybackProvider } from "./playback-provider.mjs";

export const VIDRIFT_ASSET = "movie-45745";
export const VIDRIFT_HEADERS = Object.freeze({ Accept: "video/mp4", "Accept-Encoding": "identity" });
const PREFIX_BYTES = 768 * 1024;

export async function readVidRiftDescriptor(path) {
  if (!path) throw new Error("approval_required");
  const file = await open(path, "r").catch(() => { throw new Error("invalid_descriptor"); });
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8192 || (stat.mode & 0o077)) throw new Error("invalid_descriptor");
    const bytes = Buffer.alloc(8193);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== stat.size) throw new Error("invalid_descriptor");
    return JSON.parse(bytes.toString("utf8", 0, bytesRead));
  } catch { throw new Error("invalid_descriptor"); }
  finally { await file.close(); }
}

export function createVidRiftLabProvider({ hosts = [], loadDescriptor, agent, fixtureDuration }) {
  if (hosts.length > 4 || hosts.some(host => !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host))) {
    throw new Error("invalid_descriptor");
  }
  const mediaHosts = hosts.length ? new RegExp("^(?:" + hosts.map(host => host.replaceAll(".", "\\.")).join("|") + ")$") : /(?!)/;

  const provider = createPlaybackProvider({
    enabled: true, relayPermitted: true, mediaHosts,
    async resolveSources(assetId, options) {
      if (assetId !== VIDRIFT_ASSET) throw new Error("invalid_descriptor");
      const descriptor = await loadDescriptor(assetId, options);
      if (descriptor?.assetId !== assetId || descriptor.format !== "mp4" || typeof descriptor.url !== "string"
        || descriptor.url.length > 4096 || descriptor.expiresAtMs != null
          && (!Number.isSafeInteger(descriptor.expiresAtMs) || descriptor.expiresAtMs <= Date.now())) {
        throw new Error("invalid_descriptor");
      }
      let url;
      try { url = safeUrl(descriptor.url, mediaHosts); }
      catch { throw new Error("invalid_descriptor"); }
      const signal = AbortSignal.timeout(12000);
      async function probe(start, end, expectedTotal, expectedEtag) {
        let result;
        try {
          result = await requestUpstream(url, { agent, range: `bytes=${start}-${end}`,
            maxBytes: end - start + 1, headers: VIDRIFT_HEADERS, signal });
        } catch { throw new Error("upstream_unreachable"); }
        if (result.status !== 206) throw new Error("upstream_http_" + result.status);
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(result.headers["content-range"] || "");
        const total = Number(match?.[3]);
        const mime = String(result.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        const etag = result.headers.etag;
        if (!match || Number(match[1]) !== start || Number(match[2]) !== end || !Number.isSafeInteger(total)
          || total <= end || expectedTotal != null && total !== expectedTotal
          || expectedEtag && etag !== expectedEtag || result.bytes?.length !== end - start + 1
          || result.headers["content-encoding"] || !["video/mp4", "application/octet-stream"].includes(mime)) {
          throw new Error("invalid_media");
        }
        return { bytes: result.bytes, total, etag: typeof etag === "string" && etag.startsWith('"') ? etag : null };
      }
      const { bytes, total, etag } = await probe(0, PREFIX_BYTES - 1);
      const info = inspectMp4Header(bytes);
      const expectedDuration = fixtureDuration ?? 889.092;
      if (bytes.toString("ascii", 4, 8) !== "ftyp" || !info || Math.abs(info.duration - expectedDuration) > 2) {
        throw new Error("invalid_media");
      }
      // Accept the observed front-moov layout, with one complete media data box.
      let moov, complete = false;
      for (let offset = 0, count = 0; offset + 8 <= bytes.length && count < 16; count++) {
        const size = bytes.readUInt32BE(offset);
        const name = bytes.toString("ascii", offset + 4, offset + 8);
        if (size < 8 || offset + size > total || name === "moof") break;
        if (name === "mdat") {
          complete = !!moov && offset + size === total;
          break;
        }
        if (offset + size > bytes.length) break;
        if (name === "moov") moov = bytes.subarray(offset + 8, offset + size);
        offset += size;
      }
      if (!complete) throw new Error("invalid_media");
      for (let offset = 0; offset < moov.length;) {
        if (offset + 8 > moov.length) throw new Error("invalid_media");
        const size = moov.readUInt32BE(offset);
        if (size < 8 || offset + size > moov.length || moov.toString("ascii", offset + 4, offset + 8) === "mvex") {
          throw new Error("invalid_media");
        }
        offset += size;
      }
      const middle = Math.floor(total / 2);
      const sample = await probe(middle, middle + 63, total, etag);
      const tail = await probe(total - 64, total - 1, total, etag);
      const fingerprint = createHash("sha256").update(String(total)).update(moov).update(sample.bytes).update(tail.bytes).digest("hex");
      if (descriptor.expiresAtMs != null && descriptor.expiresAtMs <= Date.now()) throw new Error("invalid_descriptor");
      return { assetId, work: "vidrift:movie-45745", expiresAtMs: descriptor.expiresAtMs ?? null,
        duration: info.duration,
        sources: [{ key: fingerprint, url: url.href, format: "mp4", verified: true, totalBytes: total }] };
    }
  });
  return { ...provider, mediaHosts };
}

import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

// One anonymous session and dispatcher for the benchmark. No per-video URL cache.
export async function createYouTubeJsResolver(dependencies = ".", mode = "youtubejs") {
  const require = createRequire(resolve(dependencies, "package.json"));
  const started = performance.now();
  const { Innertube, Platform } = await import(pathToFileURL(require.resolve("youtubei.js")));
  const { Agent } = require("undici");
  const dispatcher = new Agent({ allowH2: true });
  try {
    // v18.3.0 appends the call with n/sig arguments and a return statement to output.
    Platform.shim.eval = data => runInNewContext(`(function () { ${data.output}\n})()`, Object.create(null), { timeout: 500 });
    const youtube = await Innertube.create({
      fast_fail: true,
      ...(mode === "raw" && { generate_session_locally: true, retrieve_innertube_config: false, retrieve_player: false }),
      fetch: async (input, options) => {
        const response = await fetch(input, { ...options, dispatcher, signal: AbortSignal.timeout(6000) });
        if (response.ok && new URL(response.url).pathname.endsWith("/player")) {
          const player = await response.clone().json();
          const preRoll = player.adPlacements?.some(placement =>
            placement.adPlacementRenderer?.config?.adPlacementConfig?.kind === "AD_PLACEMENT_KIND_START")
            || player.adSlots?.some(slot => slot.adSlotRenderer?.adSlotMetadata?.triggerEvent === "SLOT_TRIGGER_EVENT_BEFORE_CONTENT");
          if (preRoll) {
            throw new Error("Player returned a pre-roll requirement this lab cannot honor");
          }
        }
        return response;
      }
    });
    console.log(JSON.stringify({ resolver: mode, initMs: Math.round(performance.now() - started) }));

    return {
      close: () => dispatcher.destroy(),
      async resolveTrailer(id, signal) {
        signal.throwIfAborted();
        const start = performance.now();
        try {
          let format;
          let client;
          let media;
          for (client of mode === "raw" ? ["ANDROID_VR"] : mode === "hls" ? ["IOS"] : ["ANDROID_VR", "IOS", "WEB_EMBEDDED", "WEB"]) {
            // The raw arm makes one player POST using the library's normal session transport.
            const raw = mode === "raw" ? (await youtube.actions.execute("/player", { videoId: id, client })).data : null;
            const info = raw ? { playability_status: raw.playabilityStatus, streaming_data: raw.streamingData }
              : await youtube.getBasicInfo(id, { client });
            const status = info.playability_status?.status;
            if (status !== "OK") throw new Error(`${client} playability status: ${status || "missing"}`);
            if (mode === "hls") {
              media = info.streaming_data?.hls_manifest_url;
              break;
            }
            format = info.streaming_data?.formats?.find(format => format.itag === 18
              && /^video\/mp4\b.*avc1.*mp4a/i.test(format.mime_type || format.mimeType || ""));
            if (format) break;
          }
          if (mode === "raw") {
            if (!format?.url || new URL(format.url).searchParams.has("n")) throw new Error("No directly usable plaintext MP4");
            media = format.url;
          } else if (mode === "hls") {
            if (!media) throw new Error("iOS player response offered no HLS manifest");
          } else {
            if (!format) throw Object.assign(new Error("No combined H.264/AAC MP4 from the tested clients"), { code: "NO_COMPATIBLE_FORMAT" });
            media = await format.decipher(youtube.session.player);
            if (process.env.TRAILER_DIAGNOSE_HTTP === "1") {
              const input = new URL(format.url || new URLSearchParams(format.signature_cipher || format.cipher).get("url"));
              const output = new URL(media);
              const keys = [...new Set([...input.searchParams.keys(), ...output.searchParams.keys()])];
              const changed = keys.filter(key => input.searchParams.getAll(key).join("\n") !== output.searchParams.getAll(key).join("\n"));
              const signed = [input.searchParams.get("sparams"), input.searchParams.get("lsparams")].filter(Boolean).join(",").split(",");
              console.log(JSON.stringify({ id, advertisedMime: format.mime_type, width: format.width, height: format.height,
                ciphered: !!(format.signature_cipher || format.cipher), nPresent: input.searchParams.has("n"),
                nError: output.searchParams.get("n")?.startsWith("enhanced_except_") ?? false,
                changed, signedFieldsChanged: changed.filter(key => signed.includes(key)) }));
            }
          }
          signal.throwIfAborted();
          const resolveMs = performance.now() - start;
          const url = new URL(media);
          const expiresAt = Number(url.searchParams.get("expire") || url.pathname.match(/\/expire\/(\d+)/)?.[1]) * 1000;
          if (url.protocol !== "https:" || !url.hostname.endsWith(".googlevideo.com") || url.username || url.password
            || url.port || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() + 60_000) {
            throw new Error("Invalid or short-lived media URL");
          }
          console.log(JSON.stringify({ id, client, candidateMs: +resolveMs.toFixed(1), urlCheckMs: +(performance.now() - start - resolveMs).toFixed(3) }));
          return { url: url.href, expiresAt, hls: mode === "hls" };
        } catch (error) {
          console.log(JSON.stringify({ id, attemptMs: Math.round(performance.now() - start), failure: error.message.replace(/https?:\/\/\S+/g, "[URL]") }));
          throw error;
        }
      }
    };
  } catch (error) {
    await dispatcher.destroy();
    throw error;
  }
}

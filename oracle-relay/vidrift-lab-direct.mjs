import { safeUrl } from "./catalog.mjs";

export const VIDRIFT_DIRECT_ORIGIN = "https://o1.saltmeadow.link";
const HOST = /^o1\.saltmeadow\.link$/;
const SINTEL_DURATION = 889.092;
const SINTEL_BYTES = 323114819;

// Observe the known, approved rendition selected by VidRift's ordinary
// player. The receiving player verifies its own metadata before playback.
export async function resolveVidRiftDirect() {
  let stage = "browser";
  let browser;
  try {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: false });
    stage = "document";
    const media = page.waitForResponse(async item => {
      const headers = item.headers();
      const range = /^bytes 0-(\d+)\/(\d+)$/.exec(headers["content-range"] || "");
      if (item.status() !== 206 || item.request().resourceType() !== "media"
        || new URL(item.url()).origin !== VIDRIFT_DIRECT_ORIGIN
        || !/^video\/mp4(?:;|$)/i.test(headers["content-type"] || "")
        || !range || Number(range[2]) !== SINTEL_BYTES || Number(range[1]) >= SINTEL_BYTES) return false;
      return page.evaluate(src => Array.from(document.querySelectorAll("video"))
        .some(video => !video.error && video.currentSrc === src), item.url()).catch(() => false);
    }, { timeout: 22000 });
    media.catch(() => {});
    const document = await page.goto("https://embed.vidrift.net/embed/movie/45745?download=1&autoplay=0", {
      waitUntil: "domcontentloaded", timeout: 15000
    });
    if (!document?.ok()) throw new Error("direct_source_unavailable");
    stage = "title";
    await page.getByText("Sintel", { exact: true }).first().waitFor({ state: "attached", timeout: 9000 });
    stage = "media";
    const source = safeUrl((await media).url(), HOST);
    if (!source) throw new Error("direct_source_unavailable");
    return { source: source.href, duration: SINTEL_DURATION, delivery: "direct" };
  } catch {
    // Only fixed stage names reach the local diagnostics.
    const error = new Error("direct_source_unavailable");
    error.stage = stage;
    throw error;
  } finally {
    await browser?.close();
  }
}

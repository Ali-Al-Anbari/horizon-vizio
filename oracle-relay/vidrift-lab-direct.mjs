import { safeUrl } from "./catalog.mjs";

export const VIDRIFT_DIRECT_ORIGIN = "https://o1.saltmeadow.link";
const HOST = /^o1\.saltmeadow\.link$/;
const SINTEL_DURATION = 889.092;

// Observe only the approved Sintel media requested by VidRift's ordinary
// player. The native lab receives the URL, with no browser session data.
export async function resolveVidRiftDirect() {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: false });
    const response = page.waitForResponse(item => {
      const headers = item.headers();
      return HOST.test(new URL(item.url()).hostname)
        && item.request().resourceType() === "media" && item.status() === 206
        && /^video\/mp4(?:;|$)/i.test(headers["content-type"] || "")
        && /^bytes 0-\d+\/\d+$/.test(headers["content-range"] || "");
    }, { timeout: 22000 });
    // Navigation can fail before the response wait is joined.
    response.catch(() => {});
    const document = await page.goto("https://embed.vidrift.net/embed/movie/45745?download=1&autoplay=0", {
      waitUntil: "domcontentloaded", timeout: 15000
    });
    if (!document?.ok()) throw new Error("direct_source_unavailable");
    await page.getByText("Sintel", { exact: true }).first().waitFor({ state: "attached", timeout: 9000 });
    const media = await response;
    const source = safeUrl(media.url(), HOST);
    const duration = await page.waitForFunction(({ src, expected }) => {
      const video = window.document.querySelector("video");
      return video?.readyState >= 1 && video.currentSrc === src && Math.abs(video.duration - expected) <= 2
        ? video.duration : false;
    }, { src: source.href, expected: SINTEL_DURATION }, { timeout: 12000 }).then(value => value.jsonValue());
    return { source: source.href, duration, delivery: "direct" };
  } finally {
    await browser.close();
  }
}

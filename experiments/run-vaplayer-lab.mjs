import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const hostname = "vaplayer.localhost";
const staticFiles = new Set(["vaplayer-lab.html", "vaplayer-lab.js", "vaplayer-lab.css",
  "embed-lab.css", "player-overlay.css", "independent-subtitles.js"]);
const types = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css" };
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; "
  + "frame-src https://vaplayer.ru; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export async function startVAplayerLab({ enabled = false, port = 8801, subtitleDir } = {}) {
  let origin;
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("Permissions-Policy", 'fullscreen=(self "https://vaplayer.ru"), camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), autoplay=()');
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.host !== new URL(origin).host || req.method !== "GET") {
      res.writeHead(403);
      return res.end();
    }
    try {
      const url = new URL(req.url, origin);
      if (url.origin !== origin) throw new Error("not_found");
      if (url.pathname === "/api/subtitles" && enabled && subtitleDir && url.searchParams.get("type") === "movie") {
        const id = url.searchParams.get("tmdb_id");
        if (!["45745", "10378"].includes(id)) throw new Error("not_found");
        const path = join(subtitleDir, id + ".vtt");
        if ((await stat(path)).size > 750000) throw new Error("not_found");
        const text = await readFile(path, "utf8");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ text }));
      }
      if (url.pathname === "/" || url.pathname === "/index.html") {
        res.writeHead(200, { "Content-Type": types.html });
        return res.end('<!doctype html><html lang="en"><title>Isolated Video Lab</title>'
          + '<h1>Isolated Video Lab</h1><ul>'
          + '<li><a href="/vaplayer-lab.html?type=movie&amp;id=45745">Sintel</a></li>'
          + '<li><a href="/vaplayer-lab.html?type=movie&amp;id=10378">Big Buck Bunny</a></li></ul></html>');
      }
      const name = url.pathname.slice(1);
      if (!staticFiles.has(name)) throw new Error("not_found");
      let data = await readFile(new URL("../video-lab/" + name, import.meta.url), "utf8");
      if (name === "vaplayer-lab.html" && enabled) data = data.replace('<main>', '<main data-embed-mode="unsandboxed">');
      res.writeHead(200, { "Content-Type": types[name.split(".").pop()] });
      return res.end(data);
    } catch {
      res.writeHead(404);
      return res.end();
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  origin = "http://" + hostname + ":" + server.address().port;
  return { origin, close() { return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lab = await startVAplayerLab({ enabled: process.env.VAPLAYER_UNSANDBOXED === "1",
    port: Number(process.env.VAPLAYER_PORT || 8801), subtitleDir: process.env.VAPLAYER_SUBTITLE_DIR });
  console.log(lab.origin + "/vaplayer-lab.html?type=movie&id=45745");
}

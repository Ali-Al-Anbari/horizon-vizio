// Local anime lab: node experiments/run-anime-lab.mjs  (SUBDL_API_KEY and TMDB_TOKEN add their subtitle sources)
// Serves video-lab/ on loopback only, with the same lookup code the Video Lab worker uses.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { animeApi } from "../video-lab-anime-api.js";
import { subtitleApi } from "../video-lab-subtitles-api.js";

const root = fileURLToPath(new URL("../video-lab/", import.meta.url));
const types = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css",
  json: "application/json", mp4: "video/mp4" };

const ASSETS = { fetch: async request =>
  new Response(await readFile(resolve(root, "." + new URL(request.url).pathname))) };

export async function startAnimeLab({ port = 8802 } = {}) {
  const server = createServer(async (req, res) => {
    try {
      const host = "127.0.0.1:" + server.address().port;
      if (req.headers.host !== host) { res.writeHead(403); return res.end(); }
      const url = new URL(req.url, "http://" + host);
      if (url.pathname.startsWith("/api/")) {
        const request = new Request(url, { method: req.method });
        const answer = url.pathname === "/api/anime-source" ? await animeApi(request, true)
          : url.pathname === "/api/subtitles"
            ? await subtitleApi(request, { ASSETS, SUBDL_API_KEY: process.env.SUBDL_API_KEY,
              TMDB_TOKEN: process.env.TMDB_TOKEN }, true)
            : new Response("{}", { status: 404 });
        res.writeHead(answer.status, Object.fromEntries(answer.headers));
        return res.end(Buffer.from(await answer.arrayBuffer()));
      }
      const file = resolve(root, "." + (url.pathname === "/" ? "/anime-lab.html" : url.pathname));
      if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw Error("outside");
      const data = await readFile(file);
      res.writeHead(200, { "Content-Type": types[file.split(".").pop()] || "application/octet-stream",
        "Cache-Control": "no-store" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
  return { origin: "http://127.0.0.1:" + server.address().port,
    close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log((await startAnimeLab()).origin + "/anime-lab.html");
}

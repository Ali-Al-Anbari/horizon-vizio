// Runs the older browser suites, which attach to a Chrome over CDP, each with its own browser and a
// loopback static server. Run: node --test tests/cdp-suites-e2e.mjs
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const files = async (request, response) => {
  let path = normalize(decodeURIComponent(new URL(request.url, "http://localhost").pathname));
  if (path.endsWith("/")) path += "index.html";
  try {
    const body = await readFile(join(root, path));
    response.writeHead(200, { "Content-Type": types[extname(path)] || "application/octet-stream" }).end(body);
  } catch { response.writeHead(404).end(); }
};
const listen = (target, port = 0) => new Promise((resolve, reject) => {
  target.on("error", reject);
  target.listen(port, "127.0.0.1", () => resolve(target.address().port));
});

async function freePort() {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise(resolve => probe.close(resolve));
  return port;
}

for (const suite of ["horizon-integration", "universal-search", "watch-circular", "watch-hero-debounce",
  "watch-phase3c7", "watch-phase3c8", "watch-phase3c9"]) {
  test(suite, { timeout: 180000 }, async t => {
    const server = createServer(files);
    // Home opens the local Watch, not the deployed one, only from port 4173.
    const origin = "http://127.0.0.1:" + await listen(server, suite === "horizon-integration" ? 4173 : 0);
    const port = await freePort();
    const browser = await chromium.launchPersistentContext("", { channel: "chrome",
      viewport: { width: 1920, height: 1080 }, args: ["--remote-debugging-port=" + port] });
    try {
      const child = spawn(process.execPath, [join(root, "tests", suite + "-e2e.mjs")], { signal: t.signal,
        env: { ...process.env, HORIZON_CDP_PORT: String(port), HORIZON_LOCAL_ORIGIN: origin,
          HORIZON_SEARCH_URL: origin + "/universal-search/index.html?mock=1" } });
      let output = "";
      child.stdout.on("data", chunk => { output += chunk; });
      child.stderr.on("data", chunk => { output += chunk; });
      const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
      if (code !== 0) throw Error(suite + " exited " + code + "\n" + output.slice(-3000));
    } finally { await browser.close(); server.closeAllConnections(); server.close(); }
  });
}

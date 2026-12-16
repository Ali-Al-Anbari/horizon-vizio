import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export async function createPersistentResolver() {
  const worker = fileURLToPath(new URL("./yt-dlp-trailer-worker.py", import.meta.url));
  const child = spawn(process.env.TRAILER_YTDLP_PYTHON || "python3", ["-u", worker], { stdio: ["pipe", "pipe", "inherit"] });
  const exited = once(child, "close");
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let busy = false;

  async function read() {
    const { value, done } = await Promise.race([output.next(), exited.then(() => ({ done: true }))]);
    if (done) throw new Error("The yt-dlp worker exited");
    return JSON.parse(value);
  }

  try {
    console.log(JSON.stringify({ resolver: "persistent-ytdlp", ...await read() }));
  } catch (error) {
    child.kill();
    throw error;
  }

  return {
    async close() { child.kill(); await exited; },
    async resolveTrailer(id, signal) {
      signal.throwIfAborted();
      if (busy) throw new Error("The lab resolver is busy");
      busy = true;
      try {
        child.stdin.write(`${JSON.stringify(id)}\n`);
        const { url, expiresAt, hls, ...metrics } = await read();
        console.log(JSON.stringify({ id, ...metrics }));
        signal.throwIfAborted();
        if (!url) throw new Error(metrics.failure || "No media URL from yt-dlp");
        return { url, expiresAt, hls };
      } finally { busy = false; }
    }
  };
}

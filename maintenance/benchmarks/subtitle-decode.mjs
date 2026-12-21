// Reproducible benchmark: CPU spent turning a TsukiHime .xz ASS attachment into WebVTT.
//   node maintenance/benchmarks/subtitle-decode.mjs [runs=15]
// Node on the development machine, not the Workers runtime: compare builds, not absolute limits.
// SUBTITLE_ROOT points at a copy of the repo root (video-lab-xz.js, video-lab-subtitle-ass.js) to
// compare against an older commit. Needs python3 (its lzma module writes the .xz fixtures).
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runs = Number(process.argv[2]) || 15;
const root = pathToFileURL((process.env.SUBTITLE_ROOT
  || fileURLToPath(new URL("../../", import.meta.url))).replace(/\/?$/, "/"));
const { unxz } = await import(new URL("video-lab-xz.js", root));
const { assToVtt } = await import(new URL("video-lab-subtitle-ass.js", root));

let seed = 7;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const WORDS = ("the of and to in you that it he was for on are with his they at be this have from or one had "
  + "word but not what all were we when your can said there use an each which she do how their if wait here "
  + "never again really sorry please thank look come back night time").split(" ");
const stamp = s => "0:" + String(Math.floor(s / 60) % 60).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0") + ".00";
function ass(bytes) {
  let text = "[Script Info]\nTitle: bench\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
  for (let i = 0; text.length < bytes; i++) {
    const words = Array.from({ length: 4 + random(9) }, () => WORDS[random(WORDS.length)]).join(" ");
    const style = ["Default", "Default", "Main", "Signs", "Top"][random(5)];
    const tags = style === "Signs" ? "{\\pos(" + random(1280) + "," + random(720) + ")}" : random(4) ? "" : "{\\i1\\blur" + random(9) + "}";
    text += "Dialogue: " + random(2) + "," + stamp(i % 1400) + "," + stamp(i % 1400 + 3) + "," + style + ",,0,0,0,," + tags + words + "\n";
  }
  return text;
}
// The input goes through a file: a large stdin pipe to the system python3 has stalled on macOS.
const scratch = mkdtempSync(join(tmpdir(), "horizon-subtitle-bench-"));
const xz = text => {
  const file = join(scratch, "in.ass");
  writeFileSync(file, text);
  return new Uint8Array(execFileSync("python3", ["-c", "import lzma,sys; sys.stdout.buffer.write(lzma.compress(open(sys.argv[1],'rb').read()))", file],
    { maxBuffer: 16 * 1024 * 1024, timeout: 60000 }));
};
const median = values => values.sort((a, b) => a - b)[values.length >> 1];
function time(fn) {
  const samples = [];
  for (let i = 0; i < runs; i++) { const at = performance.now(); fn(); samples.push(performance.now() - at); }
  return Math.round(median(samples) * 100) / 100;
}

const results = {};
for (const [label, size] of [["40KB", 40e3], ["200KB", 200e3], ["1MB", 1e6], ["2.5MB", 2.5e6]]) {
  const source = ass(size), packed = xz(source);
  const decoded = new TextDecoder().decode(unxz(packed, 4 * 1024 * 1024));
  if (decoded !== source) throw Error("decoder mismatch at " + label);
  results[label] = { xzBytes: packed.length,
    unxzMs: time(() => unxz(packed, 4 * 1024 * 1024)),
    assToVttMs: time(() => assToVtt(decoded)),
    bufferBytesHeld: unxz(packed, 4 * 1024 * 1024).buffer.byteLength };
}
rmSync(scratch, { recursive: true });
console.log(JSON.stringify(results, null, 2));

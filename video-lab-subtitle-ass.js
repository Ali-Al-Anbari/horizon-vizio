// ASS/SSA → compact WebVTT. Keeps dialogue (overlaps included) and on-screen translations; drops
// vector drawings, karaoke, OP/ED lyrics and the per-frame copies that motion-tracked signs produce.
const SONG_STYLE = /(^|[\s_.-])(op|ed)\d*($|[\s_.-])|^(op|ed)[\s_-]?(en|eng|jp|jpn|rom)|opening|ending|karaoke|kara\b|kfx|romaji|kanji|lyric|song/i;
const DIALOGUE_STYLE = /default|main|dialog|italic|flashback|narrat|thought|overlap|alt|top/i;
const SIGN_STYLE = /sign|title|screen|board|caption|type ?set/i;

function seconds(value) {
  const m = /^\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)\s*$/.exec(value || "");
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
}

function stamp(value) {
  const ms = Math.round(value * 1000);
  const two = n => String(n).padStart(2, "0");
  return two(Math.floor(ms / 3600000)) + ":" + two(Math.floor(ms / 60000) % 60) + ":"
    + two(Math.floor(ms / 1000) % 60) + "." + String(ms % 1000).padStart(3, "0");
}

export function assToVtt(text) {
  let fields = null, events = false;
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith("[")) { events = /^\[events\]/i.test(line); continue; }
    if (!events) continue;
    if (line.startsWith("Format:")) {
      fields = line.slice(7).split(",").map(name => name.trim().toLowerCase());
    } else if (line.startsWith("Dialogue:") && fields) {
      const parts = line.slice(9).split(",");
      const row = {};
      fields.forEach((name, i) => {
        row[name] = i === fields.length - 1 ? parts.slice(i).join(",") : (parts[i] || "").trim();
      });
      const raw = row.text || "", style = (row.style || "").replace(/^\*/, "");
      if (/\\p[1-9]/.test(raw) || /\\[kK][fo]?\d/.test(raw) || SONG_STYLE.test(style)
          || /^(fx|karaoke)/i.test(row.effect || "")) continue;
      const plain = raw.replace(/\{[^}]*\}/g, "").replace(/\\[Nn]/g, "\n").replace(/\\h/g, " ")
        .split("\n").map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
      const start = seconds(row.start), end = seconds(row.end);
      if (plain.length < 2 && !/^[\p{L}\p{N}?!]$/u.test(plain)) continue;
      if (plain.length > 300 || !(end > start)) continue;
      // Title "decoding" effects are drawn with cipher fonts and read as noise without them.
      if (/^(?=\S*\d)(?=\S*[a-z])(?=\S*[A-Z])\S{8,}$/.test(plain)) continue;
      const sign = SIGN_STYLE.test(style) || (/\\(pos|move)\s*\(/.test(raw) && !DIALOGUE_STYLE.test(style));
      rows.push({ start, end, sign, text: sign ? "[" + plain.replace(/\n/g, " ") + "]" : plain });
    }
  }
  rows.sort((a, b) => a.start - b.start || Number(a.sign) - Number(b.sign));
  const merged = [], last = new Map();
  for (const row of rows) {
    const previous = last.get(row.text);
    if (previous && row.start <= previous.end + 0.15) previous.end = Math.max(previous.end, row.end);
    else { merged.push(row); last.set(row.text, row); }
  }
  // Signs still shorter than this after merging are animation frames nobody can read. Signs that
  // appear and leave together are one piece of on-screen text.
  const kept = [], signs = new Map();
  for (const row of merged) {
    if (!row.sign) { kept.push(row); continue; }
    if (row.end - row.start < 0.4) continue;
    const key = row.start + " " + row.end, block = signs.get(key);
    if (!block) { signs.set(key, row); kept.push(row); }
    else if (block.text.length + row.text.length < 300) block.text = block.text.slice(0, -1) + " " + row.text.slice(1);
  }
  kept.length = Math.min(kept.length, 5000);
  return {
    dialogue: kept.filter(row => !row.sign).length,
    vtt: "WEBVTT\n\n" + kept.map(row => stamp(row.start) + " --> " + stamp(row.end) + "\n" + row.text)
      .join("\n\n") + "\n",
  };
}

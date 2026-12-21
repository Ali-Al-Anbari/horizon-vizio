// Keyless subtitle sources beside SubDL. Each find(ctx) returns null when it cannot apply to this
// title, otherwise a ranked list of candidates: load(seen) → { ref, release, text } or null.
import { unxz } from "./video-lab-xz.js";
import { assToVtt } from "./video-lab-subtitle-ass.js";

const TSUKI = "https://api.tsukihime.org/v1";
const SUBVAULT = "https://api.subvault.tv";
const MAX_PACKED = 2 * 1024 * 1024;
const MAX_ASS = 4 * 1024 * 1024;
const CAM = /\b(cam|camrip|hdcam|hdts|telesync|ts|telecine|workprint)\b/i;
const SCREENER = /\b(screener|dvdscr|scr)\b/i;
const NOT_THE_EPISODE = /\b(mini anime|mini|trailer|preview|pv|ncop|nced|recap|ova|menu)\b|marumaru/i;
const PARTIAL_TRACK = /sign|song|forced|commentary|lyric/i;

const words = text => String(text || "").replace(/[._]+/g, " ");

// Node decodes "windows-1252" as Latin-1 and the Workers runtime does not, so the 0x80-0x9F block
// is mapped here; on the Workers runtime nothing is left to replace.
const CP1252 = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f"
  + "\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

// Subtitle files arrive as UTF-8, UTF-16 (with or without a byte order mark) or Windows-1252.
export function decodeSubtitle(bytes) {
  const marked = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
  const bare = bytes.length > 3 && !bytes[1] && !bytes[3] ? "utf-16le"
    : bytes.length > 3 && !bytes[0] && !bytes[2] ? "utf-16be" : "";
  if (marked || bare) return new TextDecoder(marked || bare).decode(bytes);
  const text = new TextDecoder("utf-8").decode(bytes);
  const bad = text.split("\ufffd").length - 1;
  // A few damaged bytes in a UTF-8 file are no reason to reread all of it as Windows-1252.
  if (!bad || bad <= (text.match(/[^\x00-\x7f\ufffd]/g) || []).length) return text;
  return new TextDecoder("windows-1252").decode(bytes).replace(/[\x80-\x9f]/g, c => CP1252[c.charCodeAt(0) - 0x80]);
}

// Retail and web releases share timing with what the players stream; camera copies never do, and a
// screener is only worth offering when nothing else exists.
export function releaseScore(name) {
  const text = words(name);
  if (CAM.test(text)) return -1;
  if (SCREENER.test(text)) return 0;
  const score = /web[- ]?dl|\b(amzn|nf|dsnp|hmax|atvp)\b/i.test(text) ? 40
    : /blu-?ray|bdrip|brrip|\bbd\b/i.test(text) ? 35
      : /web[- ]?rip|\bweb\b/i.test(text) ? 30 : /hdtv/i.test(text) ? 20 : 10;
  return /\b(sdh|hi|hearing)\b/i.test(text) ? score - 5 : score;
}

// Anime releases: official simulcast scripts first, then other web releases, discs and dubs last.
function animeScore(torrent, batch) {
  const name = torrent.name || "", group = torrent.group?.name || "";
  return (/subsplease/i.test(group) ? 50 : /erai/i.test(group) ? 45 : 0)
    + (/\b(CR|Crunchyroll|WEB-?DL|NF|AMZN|DSNP|HIDIVE)\b/i.test(words(name)) ? 20 : 0)
    - (/\b(BD|BluRay|BDRip)\b/i.test(words(name)) ? 10 : 0)
    - (/\bdub/i.test(name) ? 40 : 0) - (batch ? 10 : 0);
}

// The file for one episode inside a batch; bracketed tags are dropped so codecs never read as numbers.
export function episodeFile(files, episode) {
  const labelled = /\bS\d{1,2}E(\d+)|(?: - |\bE(?:p(?:isode)? ?)?)(\d+)(?:v\d)?(?= |$)/i;
  const usable = files.map(file => ({ file, name: words(String(file.filename || "").split("/").pop()
    .replace(/\.\w{2,4}$/, "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ")).trim() }))
    .filter(entry => !NOT_THE_EPISODE.test(entry.name));
  const numbers = usable.map(entry => labelled.exec(entry.name));
  if (numbers.some(Boolean)) {
    const at = numbers.findIndex(m => m && Number(m[1] || m[2]) === episode);
    return at < 0 ? null : usable[at].file;
  }
  // No episode labels at all: accept a free-standing number.
  const bare = new RegExp("(?:^| )0*" + episode + "(?:v\\d)?(?= |$)");
  return usable.find(entry => bare.test(entry.name))?.file || null;
}

function englishTrack(file) {
  return (file.attachments || []).filter(a => a.type === 1 && /^en/i.test(a.info?.lang || "")
      && /^(ass|ssa|srt|subrip)$/i.test(a.info?.codec || "") && a.info?.cached !== 0
      && !PARTIAL_TRACK.test(a.info?.name || ""))
    .sort((a, b) => Number(/sdh|\bcc\b/i.test(a.info.name || "")) - Number(/sdh|\bcc\b/i.test(b.info.name || ""))
      || Number(b.info.default || 0) - Number(a.info.default || 0))[0];
}

async function tsukihime(ctx) {
  const { anime, target } = ctx;
  if (!anime) return null;
  const getJson = (cachePath, ttl, addr) => ctx.cachedJson ? ctx.cachedJson(cachePath, ttl, addr) : ctx.json(addr);
  let entry = null, episode = null;
  // AniList and MAL split some series differently: the episode number follows whichever answered.
  for (const [kind, id, number] of [["anilist", anime.anilistId, anime.anilistEpisode], ["mal", anime.malId, anime.malEpisode]]) {
    if (entry || !id) continue;
    try { entry = await getJson(`tsuki/anime/${kind}/${id}`, 86400, TSUKI + "/animes/" + kind + "/" + id); episode = number; }
    catch (error) { if (error.message !== "not_found") throw error; }
  }
  if (!Number.isSafeInteger(entry?.id)) return [];
  const usable = data => (data?.results || []).filter(t => t.state === "completed"
    && (t.sublangs || []).some(lang => /^en/i.test(lang)) && !NOT_THE_EPISODE.test(words(t.name)));
  let batch = false, list = [];
  try { list = usable(await getJson(`tsuki/ep/${entry.id}/${episode}`, 3600, TSUKI + "/animes/" + entry.id + "/episodes/" + episode)); }
  catch (error) { if (error.message !== "not_found") throw error; }
  if (!list.length) { // older series and films are only listed as whole releases
    batch = true;
    list = usable(await getJson(`tsuki/batch/${entry.id}`, 3600, TSUKI + "/animes/" + entry.id));
  }
  const groups = new Set();
  return list.map(torrent => ({ torrent, score: animeScore(torrent, batch) }))
    .sort((a, b) => b.score - a.score || b.torrent.id - a.torrent.id)
    .filter(({ torrent }) => {
      const group = torrent.group?.name || torrent.name;
      return !groups.has(group) && groups.add(group);
    })
    .slice(0, 8)
    .map(({ torrent }) => ({ async load(seen) {
      const detail = await getJson(`tsuki/torrent/${Number(torrent.id)}`, 86400, TSUKI + "/torrents/" + Number(torrent.id));
      const files = detail.files || [];
      // A lone file is the episode when TsukiHime listed it under that episode, or for a film.
      const file = files.length === 1 && (!batch || target.type === "movie") ? files[0]
        : episodeFile(files, episode);
      const track = file && englishTrack(file);
      // Releases repackaging one official script share the attachment, so "another" skips them.
      if (!track || !Number.isSafeInteger(track.id) || seen.has("t" + track.id)) return null;
      const hex = track.id.toString(16).toUpperCase().padStart(8, "0");
      const packed = await ctx.bytes("https://storage.tsukihime.org/" + (detail.animetosho ? "tosho/" : "")
        + "attach/" + hex + "/" + track.id + ".xz", MAX_PACKED);
      let text = decodeSubtitle(unxz(packed, MAX_ASS));
      if (/^(ass|ssa)$/i.test(track.info.codec)) {
        const converted = assToVtt(text);
        // A full episode has far more spoken lines than this; fewer means a signs-only track.
        if (converted.dialogue < (target.type === "movie" ? 100 : 40)) return null;
        text = converted.vtt;
      } else if ((text.match(/-->/g) || []).length < 40) return null;
      return { ref: "t" + track.id, release: String(torrent.group?.name || torrent.name).slice(0, 120), text };
    } }));
}

// A download-only candidate for sources that serve ready SRT files.
function direct(ctx, ref, release, url) {
  return { async load(seen) {
    if (seen.has(ref)) return null;
    const text = decodeSubtitle(await ctx.bytes(url, MAX_PACKED));
    return { ref, release: String(release).slice(0, 120), text };
  } };
}

async function subvault(ctx) {
  const { target } = ctx;
  if (target.type !== "tv") return null;
  const getJson = (cachePath, ttl, addr) => ctx.cachedJson ? ctx.cachedJson(cachePath, ttl, addr) : ctx.json(addr);
  const tvdb = ctx.tvdb || (await ctx.externalIds()).tvdb_id;
  if (!Number.isSafeInteger(tvdb) || tvdb < 1) return null;
  let shows;
  try { shows = (await getJson(`subvault/show/${tvdb}`, 86400, SUBVAULT + "/shows/external/tvdb/" + tvdb)).shows; }
  catch (error) { if (error.message === "not_found") return []; throw error; }
  // The TVDB id can come from the page URL, so the show must also carry this TMDB id.
  const show = (shows || []).find(s => s.tmdbId === target.id);
  if (!show || !/^[\w-]{1,40}$/.test(show.id)) return [];
  const found = await getJson(`subvault/ep/${show.id}/${target.season}/${target.episode}`, 3600,
    SUBVAULT + "/subtitles/get/" + show.id + "/" + target.season + "/" + target.episode + "/eng");
  return (found.matchingSubtitles || []).filter(row => row.completed
      && /^\/subtitles\/download\/[\w-]{1,40}$/.test(row.downloadUri))
    .map(row => ({ row, score: releaseScore(row.version) - (row.hearingImpaired ? 5 : 0)
      + (row.corrected ? 2 : 0) }))
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score || b.row.downloadCount - a.row.downloadCount)
    .slice(0, 8)
    .map(({ row }) => direct(ctx, "v" + String(row.subtitleId).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 30),
      row.version, SUBVAULT + row.downloadUri));
}

async function opensubtitles(ctx) {
  const { target } = ctx;
  const getJson = (cachePath, ttl, addr) => ctx.cachedJson ? ctx.cachedJson(cachePath, ttl, addr) : ctx.json(addr);
  const imdb = (await ctx.externalIds()).imdb_id;
  if (!/^tt\d{5,12}$/.test(imdb || "")) return null;
  let found;
  try {
    const suffix = target.type === "movie" ? "movie/" + imdb : "series/" + imdb + ":" + target.season + ":" + target.episode;
    found = await getJson(`os/${suffix}`, 3600, "https://opensubtitles-v3.strem.io/subtitles/" + suffix + ".json");
  } catch (error) { if (error.message === "not_found") return []; throw error; }
  return (found.subtitles || []).filter(row => row.lang === "eng"
      && /^https:\/\/[a-z0-9-]+\.strem\.io\//.test(row.url))
    .map(row => {
      const name = [row.releaseFormat, row.releaseOther, row.movieReleaseName, row.subtitleFileName].join(" ");
      return { row, score: /forced|foreign.parts/i.test(name) ? -1 : releaseScore(name) };
    })
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ row }) => direct(ctx, "o" + String(row.id).replace(/[^a-z0-9]/gi, "").slice(0, 30).toLowerCase(),
      row.movieReleaseName || row.subtitleFileName || "", row.url));
}

export const SOURCES = {
  tsukihime: { label: "TsukiHime", find: tsukihime },
  subvault: { label: "Subvault", find: subvault },
  opensubtitles: { label: "OpenSubtitles", find: opensubtitles },
};

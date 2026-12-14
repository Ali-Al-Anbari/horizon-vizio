# Horizon — Subtitle Provider Deep Research

**Date:** December 13–14, 2026  
**Scope:** Research only — no application files modified, no dependencies installed, no commits or deployments.  
**Target Architecture:** Horizon TV Streaming Client (`video-lab/independent-subtitles.js`, `video-lab/player-overlay.js`) + Cloudflare Worker Subtitle Proxy (`video-lab-subtitles-api.js`), targeting Vizio SmartCast TVs (Chromium ~72–108, MediaTek MT5586), LG webOS TVs (Chromium ~79–132), and desktop browsers.

---

## Executive Summary

Horizon currently relies solely on **SubDL** (`api.subdl.com/api/v1/subtitles`) for independent user-toggled subtitles. While SubDL performs well as a baseline TMDB-keyed API for mainstream Western movies and seasonal TV, it fails on long-running/split-cour anime, rejects `.ass`/`.ssa` tracks cleanly in Horizon's current Worker (`selectSubtitle()` requires `.srt`/`.vtt`), and lacks a free multi-provider fallback when SubDL misses a title, hits rate limits (`429`), or serves mismatched release timing.

Two independent live-validated investigations were conducted to select optimal **supplements** to Horizon's existing SubDL integration:

1. **Best Free General-Purpose Supplement (Movies & TV):**
   - **Recommended Primary TV Supplement:** **Subvault / Gestdown** (`https://api.subvault.tv` with `https://api.gestdown.info` mirror) — free, **keyless**, zero-registration REST JSON proxy over Addic7ed. Achieved **6/6 (100%) English subtitle hits** across recent, classic, bilingual, and non-English TV series, returning direct `.srt` downloads without `.zip` extraction or Cloudflare challenges, with verified `tmdbId` cross-checks on every match. **Limitation:** TV series only (zero movie support).
   - **Recommended Movie + Broad Fallback Supplement:** **OpenSubtitles v3 Stremio Gateway (`https://opensubtitles-v3.strem.io`)** paired with **SubSource (`https://api.subsource.net/api/v1`)** as an optional free-keyed fallback. `opensubtitles-v3.strem.io` is **keyless**, emits `Access-Control-Allow-Origin: *`, and delivers pre-transcoded UTF-8 `.srt` files (`subs5.strem.io`), hitting **11/12 (91.7%)** across the Movie+TV test suite (6/6 TV, 5/6 Movies). However, live testing uncovered a major truncation defect: **The Matrix (`tt0133093`) returned 26 non-English tracks (`eng: 0`)** due to array capping/ordering, and unscored array heads can surface CAM/TS releases first. Consequently, OpenSubtitles v3 works best as a tiered fallback behind SubDL (and Subvault for TV), paired with release-quality scoring (`WEB-DL`/`BluRay` > `HDTV`/`WEBRip` > `TS`/`CAM`).

2. **Best Free Anime-Specific Supplement (English Subs for Japanese Audio):**
   - **Recommended Primary Anime Provider:** **TsukiHime (`https://api.tsukihime.org/v1` + `https://storage.tsukihime.org`)**, mapped from Horizon's `tmdb_id` + `(season, episode)` via MIT-licensed **`anibridge-mappings` v3**. **Keyless** Swagger REST API supporting direct AniList, MAL, and AniDB ID lookups, SeaDex curated release matching (`/v1/seadex/{anilist}`), per-episode filtering, batch fallback (`/v1/animes/{aid}`), and pre-extracted per-track `.ass`/`.srt` attachments. Achieved **19/19 (100%) English subtitle coverage** across all 19 anime test cases (spanning 1988 classics, obscure arthouse, 1,100+ episode shōnen, split-cour series, 2024–2025 seasonal hits, and anime films).
   - **Recommended Secondary Anime Fallback:** **AnimeTosho NEW (`https://feed.animetosho.net/json` + `https://storage.animetosho.net`)** — keyless JSON feed exposing extracted `.ass.xz`/`.srt.xz` subtitle attachments when queried via AniDB `eid` or canonical title.

3. **Lightweight ASS/SSA Strategy (Zero Client WASM Overhead):**
   - Adopting `jassub` / `libass.wasm` (~2–4 MB WASM, canvas rasterization, and `SharedArrayBuffer` COOP/COEP headers) creates severe regressions on Vizio SmartCast (`MT5586`) RAM budgets and third-party HLS CORS streams.
   - Instead, **Worker-side `.ass`/`.ssa` normalization + a ~70-line pure-JS parser** handles anime `.ass` dialogue cleanly at `<35 ms` CPU cost while keeping TV browsers **100% WASM-free** and preserving Horizon's `caption.textContent` XSS invariant. Real-file benchmarking on `[keenoe] Sousou no Frieren - 01` exposed a critical hazard: raw `.ass` size hit **1,588,176 bytes** (>2× Horizon's `750 KB` cap) solely because of **8,003 karaoke/frame-by-frame motion-tracked sign lines**, leaving **261 spoken dialogue cues (~15 KB)**. Stripping `{\p1}` vector drawings and non-dialogue styles (`Signs`, `OP-*`, `ED-*`, `karaoke`, `fx`) in the Worker prevents `750 KB` rejections, eliminates 24fps typesetting flicker, and lets Horizon stack simultaneous speakers cleanly.

---

## 1. Horizon's Existing Subtitle Constraints (Verified Baseline)

Inspection of Horizon's subtitle pipeline (`video-lab-subtitles-api.js`, `video-lab/independent-subtitles.js`, `video-lab/player-overlay.js`, and `docs/VIDEO_LAB_INDEPENDENT_SUBTITLES.md`) establishes the exact integration contract any supplement must satisfy:

| Component | Verified Constraint / Limit | Impact on Provider Selection & Formats |
| :--- | :--- | :--- |
| Worker Proxy (`video-lab-subtitles-api.js`) | `MAX_DOWNLOAD = 2 * 1024 * 1024` (2 MB); `MAX_TEXT = 750 * 1024` (768,000 B) | Rejects unstripped anime `.ass` scripts exceeding 750 KB (e.g., *Frieren* 1.59 MB raw); requires Worker-side track stripping before passing text to the player. |
| Worker Format Filter | `selectSubtitle()` (L78) and `extractSubtitleZip()` (L146) require `srt` or `vtt`; L233 validates `\d\d:\d\d:\d{2}[,.]\d{2,3}` timestamps | `.ass`/`.ssa` files return `422 unsupported_subtitle` unless converted or explicitly parsed in the Worker/client. |
| Worker Compression | `extractSubtitleZip()` handles ZIP `store (0)` and `deflate-raw (8)` via Web `DecompressionStream` | **No native `.xz` (LZMA2), `.7z`, or `.rar` support** in `DecompressionStream`. `TsukiHime` & `AnimeTosho NEW` serve `.xz`-compressed tracks, requiring a small Worker-side XZ decompressor. |
| Worker Caching & Auth | `caches.default` (3600s TTL) + 16-entry in-memory Map; cookie session auth (`__Host-horizon_session`) | Effectively shields upstream APIs (`Subvault` 12h empty cache, `OpenSubtitles`, `TsukiHime`) from duplicate TV client requests; hides API keys if keyed fallbacks are added. |
| Client Parser (`independent-subtitles.js`) | `MAX_CUES = 12000`; `cleanText()` strips `{\[^}]*}` and `<[^>]*>`; `parse()` requires `-->` timestamps | Fails with `0` cues on raw `[Events] Dialogue:` `.ass` blocks unless Worker normalizes ASS → VTT/SRT or client adds an ASS parser branch. |
| Client Renderer | `caption.textContent = text`; `cueAt()` returns **only the single latest-starting active cue** | `textContent` guarantees zero XSS risk across Vizio/LG browsers, **but** single-cue `cueAt()` drops overlapping speakers common in anime (e.g., *Frieren*, *JJK S2*, *AoT*). |
| Timeline Safety | `<10m` TV / `<20m` movie episodes skip external subs to avoid baked-in ad-insertion offset drift; manual `0.5s` sync offset per asset (max 32 saved) | Supplements only activate for full-length episodes/movies and remain compatible with Horizon's `0.5s` manual nudge control. |

---

## 2. Investigation 1: Free General-Purpose Subtitle Providers (Movies & TV)

### 2.1 Candidate Ecosystem Survey
Evaluated active Bazarr (`morpheus65535/bazarr/custom_libs/subliminal_patch/providers/`), Stremio subtitle add-on ecosystems (`opensubtitles-v3.strem.io`, `SubMaker`, `SubHero`), and direct web databases (`FMHY`):

- **Keyless JSON APIs:** `Subvault` (`api.subvault.tv`) / `Gestdown` (`api.gestdown.info`), `OpenSubtitles v3 Stremio` (`opensubtitles-v3.strem.io`).
- **Free Keyed JSON APIs:** `SubSource` (`api.subsource.net/api/v1`), `Wyzie Subs` (`sub.wyzie.io`), `OpenSubtitles Official REST API` (`api.opensubtitles.com/api/v1`).
- **Keyless Web Scrapers:** `YIFY Subtitles` (`yifysubtitles.ch`), `Subf2m` (`subf2m.co`), `TVsubtitles` (`tvsubtitles.net`).
- **Unavailable / Defunct:** `Podnapisi` (`podnapisi.net` — DNS failed / unreachable), `Subscene` (shut down May 2024), `SubHero` (`subhero.onrender.com` — HTTP 404).

### 2.2 Live General Benchmark (12 Representative Movie & TV Titles)

All external IMDb and TVDB IDs were pre-verified via Cinemeta (`v3-cinemeta.strem.io`) and TVmaze (`api.tvmaze.com`) prior to querying. Every tested endpoint was probed live on December 14, 2026 UTC.

| Title | Type | IDs (`TMDB` / `IMDb` / `TVDB`) | `OpenSubtitles v3` (EN tracks / latency) | `Subvault` (`api.subvault.tv` EN / TMDB match) | `Gestdown` (`api.gestdown.info` EN) | `YIFY Subtitles` (HTML / ZIP result) |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **South Park** S15E07 | TV | `2190` / `tt0121955` / `75897` | **9** EN (`UTF-8`, 128ms) | **3** EN (`true`, 269ms) | **3** EN (132ms) | N/A (Movies only) |
| **Breaking Bad** S05E14 | TV | `1396` / `tt0903747` / `81189` | **10** EN (`ASCII`, 254ms) | **6** EN (`true`, 211ms) | **6** EN (432ms) | N/A |
| **Severance** S02E01 (2025) | TV | `95396` / `tt11280740` / `371980` | **3** EN (`UTF-8`, 282ms) | **3** EN (`true`, 245ms) | **3** EN (232ms) | N/A |
| **Shōgun** S01E01 (2024 bilingual) | TV | `126308` / `tt2788316` / `392573` | **10** EN (`UTF-8`, 256ms) | **7** EN (`true`, 184ms) | **7** EN (186ms) | N/A |
| **Dark** S01E01 (German TV) | TV | `70523` / `tt5753856` / `334824` | **3** EN (`UTF-8`, 246ms) | **1** EN (`true`, 288ms) | **1** EN (183ms) | N/A |
| **Twin Peaks** S01E01 (1990 classic) | TV | `1920` / `tt0098936` / `70533` | **6** EN (`ASCII`, 266ms) | **6** EN (`true`, 181ms) | **6** EN (169ms) | N/A |
| **The Matrix** (1999) | Movie | `603` / `tt0133093` | **0** EN (`total: 26` non-EN, 25ms) | Unsupported (TV only) | Unsupported | HTML `200` (79 EN) → **`.zip` `HTTP 403` CF Turnstile** |
| **Interstellar** (2014) | Movie | `157336` / `tt0816692` | **4** EN (`CP1252`→UTF-8, 27ms) | Unsupported | Unsupported | HTML `200` (113 EN) — `.zip` gated |
| **Parasite** (2019 Korean) | Movie | `496243` / `tt6751668` | **4** EN (`ASCII`, 27ms) | Unsupported | Unsupported | HTML `200` (218 EN) — `.zip` gated |
| **Oppenheimer** (2023) | Movie | `872585` / `tt15398776` | **6** EN (`UTF-8`, 34ms) | Unsupported | Unsupported | HTML `200` (24 EN) — `.zip` gated |
| **Casablanca** (1942 classic) | Movie | `289` / `tt0034583` | **3** EN (`CP1252`→UTF-8, 254ms) | Unsupported | Unsupported | HTML `200` (29 EN) — `.zip` gated |
| **Flow** (2024 animated, silent) | Movie | `823219` / `tt4772188` | **4** EN (`UTF-8`, 271ms) | Unsupported | Unsupported | HTML `200` (1 EN) — `.zip` gated |

**Live Download & File Integrity Verification:**
- **Subvault / Gestdown (`GET /subtitles/download/{uuid}`):** Returned `HTTP 200`, `Content-Type: text/srt`, valid UTF-8 `.srt` directly (`South.Park.S15E07.ASAP.en.srt`), zero ZIP overhead. Notice `api.subvault.tv` and `api.gestdown.info` returned identical show IDs (`5AYXi0lpQgzsreMxblC5iq`) and subtitle UUIDs (`04BoD2wYz1PiKSzKBR94p7`), confirming **Subvault** is Gestdown's active rebranded endpoint (matching Bazarr commit `e7154a3`, which migrated `gestdown.py` → `subvault.py`).
- **OpenSubtitles v3 Stremio (`https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/...`):**
  - *Dark S01E01:* `HTTP 200`, `34,967 B`, `479` cues (valid UTF-8 SRT).
  - *Parasite:* `HTTP 200`, `117,881 B`, `1,660` cues (valid UTF-8 SRT).
  - *Severance S02E01:* `HTTP 200`, `39,299 B`, `532` cues (valid UTF-8 SRT).
  - Download response emits `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=31536000`, `download-quota: 999999999`.

### 2.3 Key Technical Trade-Offs & Limitations Found

1. **Subvault / Gestdown Missing Direct TMDB Endpoint & Movies:**
   - Probing `/shows/external/tmdb/2190` returned `HTTP 404`, whereas `/shows/external/tvdb/{tvdbId}` and `/shows/search/{query}` succeeded `HTTP 200` and included `"tmdbId": 2190` in the payload. Since Horizon searches by `tmdb_id`, integration requires calling TMDB `/tv/{id}/external_ids` (already cacheable) to obtain `tvdb_id` before querying Subvault, or verifying `tmdbId` from `/shows/search/{title}`.
   - Both domains emit `cf-cache-status` (`public, max-age=7200`/`14400`), rate-limit upstream Addic7ed calls (`HTTP 423` / `429` + `Retry-After`), and do not serve movies (`HTTP 404` on `/shows/search/The%20Matrix`).

2. **OpenSubtitles v3 Stremio Array Truncation & Unranked Releases:**
   - On `tt0133093` (*The Matrix*), `opensubtitles-v3.strem.io` returned only 26 subtitles (`deu`, `hrv`, `ell`, `fin`, `fra`, `ita`, `pob`, `rus`, `spa`, `swe`, `dan`, `por`) with **zero `eng` tracks**, and neither `?language=eng` nor `/filename=...` altered the missing English result.
   - On *Interstellar*, the first English result in the JSON array was `Interstellar.2014.TS.XViD.AC3.MrSeeN-SiMPLE` (a CAM/Telesync encode whose timing drifts against BluRay/WEB streams). Horizon **must** rank `movieReleaseName` (`WEB-DL`/`BluRay`/`WEBRip` first, penalizing `CAM`/`TS`/`HDTS`/`SDH` unless requested) rather than picking `eng[0]`.

3. **Why Keyed & Scraped General Alternatives Rank Lower:**
   - **OpenSubtitles Official REST API (`api.opensubtitles.com/api/v1`):** Live header check confirmed `x-ratelimit-limit-second: 5`, `x-vip-user: false`. Free tier restricts downloads to **20 per 24h** (registered account) or **5 per 24h** (anonymous IP) — unusable for a shared Cloudflare Worker serving multiple TV households without VIP billing.
   - **SubSource (`api.subsource.net/api/v1`):** Clean IMDb/text two-step REST API (`/movies/search` → `/subtitles` → `/subtitles/{id}/download`), documented at **60 req/min, 1,800/hr, 7,200/day** per free `X-API-Key`. Suitable as an **optional keyed fallback** (specifically filling movie gaps like *The Matrix* where OpenSubtitles v3 misses `eng` and Subvault lacks movies), though `.zip`/`.rar` downloads and API key signup (behind Cloudflare Turnstile on `subsource.net`) make it secondary to keyless Subvault + OpenSubtitles v3.
   - **Wyzie Subs (`sub.wyzie.io`):** Tested `HTTP 401` without API key (`key=`); free keys require email + CAPTCHA, cap at **1,000 requests/day** (each search + download consumes quota), and only expose 4 sources (`charlie`, `oscar`, `quebec`, `xray`). Better avoided compared to direct SubDL + Subvault + OpenSubtitles v3.
   - **YIFY Subtitles (`yifysubtitles.ch`):** Rejected — listing pages return `200`, but `.zip` download URLs return `HTTP 403` with `cf-mitigated: challenge` (Cloudflare Turnstile).
   - **Subf2m (`subf2m.co`):** Rejected — HTML scraping of 400 KB–930 KB pages with fragile URL slugs (`/subtitles/dark-first-season` returned `404`, `/subtitles/breaking-bad-fifth-season` returned `200`).

### 2.4 General-Purpose Provider Ranking

| Rank | Provider | Role in Horizon | Auth / Cost | Movies | TV | Direct SRT (No ZIP) | Reliability Verdict |
| :---: | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| **1** | **SubDL** *(existing)* | Primary Movies & TV | Free API Key | Yes | Yes | No (`.zip`) | Keep as primary TMDB-first source |
| **2** | **Subvault** *(ex-Gestdown)* | **Primary TV Supplement** | **Keyless / Free** | No | **100%** (6/6) | **Yes** (`.srt`) | Strongest free TV fallback (`api.subvault.tv`, fallback `api.gestdown.info`) |
| **3** | **OpenSubtitles v3 Stremio** | **Primary Movie & TV Fallback** | **Keyless / Free** | **83%** (5/6) | **100%** (6/6) | **Yes** (UTF-8 `.srt`) | Strong broad net, requires release-name scoring + SubDL/SubSource fallback for `eng` omissions |
| **4** | **SubSource** | Optional Keyed Fallback | Free API Key (7,200/day) | Yes | Yes | No (`.zip`/`.rar`) | Good secondary key option if Worker key is provisioned |
| **5** | **Wyzie Subs** | Optional Keyed Aggregator | Free Key (1,000/day, CAPTCHA) | Yes | Yes | Varies | Redundant under free tier; low daily quota |
| **—** | **OpenSubtitles Official API** | Not recommended (free tier) | Free Key (20 DL/day) | Yes | Yes | Yes | 20 downloads/day breaks shared households |
| **—** | **YIFY Subtitles / Subf2m / Podnapisi** | Rejected | N/A | Blocked/Scraped | Scraped/Offline | No | CF `403` challenges (`YIFY`), brittle HTML (`Subf2m`), DNS down (`Podnapisi`) |

---

## 3. Investigation 2: Free Anime-Specific Subtitle Providers

### 3.1 Why General Providers Alone Fail on Anime
General TMDB/IMDb subtitle databases break repeatedly on Japanese anime:
- **Split-cour / multi-ID fragmentation:** TMDB maps *Attack on Titan Final Season* under Season 4 and *Bleach: Thousand-Year Blood War* under TMDB TV `30984` Season 2, whereas anime fansubs and AniList/MAL split them into separate series entries (`al: 116674`, `169755`).
- **Absolute vs. Seasonal numbering:** Long-running shōnen (*One Piece* Ep 1100, *Naruto Shippuden* Ep 500) missed OpenSubtitles v3 (`0` EN hits) despite ubiquitous fansub/Simulcast `.ass` releases.
- **Format rejection:** High-coverage anime ecosystems standardize on **`.ass`/`.ssa`**, which Horizon's current SubDL Worker rejects (`unsupported_subtitle`).

### 3.2 Live Anime Benchmark (19 Representative Cases Across 16 Series/Movies)

Tested **TsukiHime** (`api.tsukihime.org/v1`), **AnimeTosho NEW** (`feed.animetosho.net/json`), **OpenSubtitles v3 Stremio**, and **Kitsunekko** (`kitsunekko.net`, indexed 2,509 English directories) across classic, obscure, long-running, split-cour, recent 2024–2025, and movie titles.

| Anime Sample | AniList / Ep | `TsukiHime` Completed EN Releases (`episodes/{ep}` + Batch fallback) | Verified Extractable EN Tracks & Codecs | `AnimeTosho NEW` (`eid`/`aid:` or plain search EN hits) | `OpenSubtitles v3` EN Tracks | `Kitsunekko` EN Dir Coverage Status |
| :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| **One Piece** Ep 1 | `al:21` / Ep 1 | **14** EN (`30` total) | Verified (**ASS**) | **1** (`aid:`) | 3 | Hit (old packs/movies) |
| **One Piece** Ep 1100 | `al:21` / Ep 1100 | **17** EN (`19` total) | Verified (**ASS**) | **6** (`aid:`) | **0** | **Stale** (stops ~Ep 611 `.rar`) |
| **Naruto Shippuden** Ep 1 | `al:1735` / Ep 1 | **4** EN (`10` total) | Verified (**SRT**) | 0 (`aid:`) | 7 | Wrong folder match (`Boruto`) |
| **Naruto Shippuden** Ep 500 | `al:1735` / Ep 500 | **5** EN (`6` total) | Verified (**ASS**) | 0 (`aid:`) | **0** | Stale |
| **Dragon Ball Super** Ep 131 | `al:21175` / Ep 131 | **15** EN (`21` total) | Verified (**ASS**) | 0 (`aid:`) | 2 | Hit (`Dragon Ball Super`) |
| **Bleach TYBW Part 1** Ep 1 | `al:116674` / Ep 1 | **16** EN (`31` total) | Verified (**SRT**) | 0 (`aid:`) | 1 | Mixed (`Bleach`) |
| **Bleach TYBW Part 3** Ep 1 | `al:169755` / Ep 1 | **20** EN (`33` total) | Verified (**SRT**) | 0 (`aid:`) | 2 | Mixed (`Bleach`) |
| **Hunter × Hunter (2011)** Ep 135 | `al:11061` / Ep 135 | **5** EN (`14` total) | Verified (**ASS**) | 0 (`aid:`) | 2 | Hit (`1-148`) |
| **AoT Final Season Part 2** Ep 1 | `al:131681` / Ep 1 | **16** EN (`46` total) | Verified (**ASS**) | 0 (`aid:`) | 10 | Split across `Attack On Titan` / `Shingeki` |
| **Jujutsu Kaisen** S2 Ep 1 | `al:145064` / Ep 1 | **15** EN (`41` total) | Verified (**ASS**) | 0 (`aid:`) | 2 | Hit (`Jujutsu Kaisen`) |
| **Demon Slayer: Hashira Tr.** Ep 1 | `al:166240` / Ep 1 | **19** EN (`41` total) | Verified (**SRT**) | 0 (`aid:`) | 5 | Split (`Kimetsu no yaiba`) |
| **Solo Leveling** Ep 1 | `al:151807` / Ep 1 | **17** EN (`39` total) | Verified (**ASS**) | **36** (plain search) | 6 | **Partial** (only sporadic eps, `.zip`/`.srt`) |
| **Frieren** Ep 1 | `al:154587` / Ep 1 | **19** EN (`31` total) | Verified (**ASS**) | **56** (plain search) | 2 | Archive only (`.7z` packs) |
| **DAN DA DAN** Ep 1 | `al:171018` / Ep 1 | **20** EN (`44` total) | Verified (**ASS**) | **36** (plain search) | 4 | **Missing (`0` dirs)** |
| **Cowboy Bebop** Ep 1 (1998) | `al:1` / Ep 1 | **2** EN (`2` total) | Verified (**ASS**) | **38** (`aid:`) | 6 | Hit (`Cowboy Bebop`) |
| **Legend of the Galactic Heroes** Ep 1 (1988) | `al:820` / Batch | **12** EN (`45` total via `/animes/{aid}`) | Verified (**ASS**, 24/32-file batches) | **3** (plain search) | **0** | Hit (`Ginga Eiyuu Densetsu`) |
| **Kaiba** Ep 1 (2008 obscure) | `al:3701` / Batch | **17** EN (`28` total via `/animes/{aid}`) | Verified (**ASS**, 12-file BD batches) | **12** (plain search) | 1 | Archives only (`.rar`/`.zip`/`.7z`) |
| **Akira** (1988 Movie) | `al:47` / Movie | **11** EN (`70` total) | Verified (**ASS**) | N/A | 8 | Hit (`Akira`) |
| **Spirited Away** (2001 Movie) | `al:199` / Movie | **9** EN (`59` total) | Verified (**ASS**) | N/A | 4 | Hit (`Spirited Away`) |

> **Critical TsukiHime API Discovery:** Calling only `/v1/animes/{aid}/episodes/{ep}` returned `0` results for *Kaiba* and `0` EN results for *Legend of the Galactic Heroes* because older/classic series are predominantly indexed as multi-episode batch torrents (`episode_no: null`). Falling back to `/v1/animes/{aid}` (and SeaDex `/v1/seadex/{anilist}`) raised TsukiHime's verified hit rate from 17/19 to **19/19 (100%)**.

### 3.3 Provider Evaluations (Anime)

#### #1 TsukiHime (`https://api.tsukihime.org/v1`) — Recommended Primary Anime Supplement
- **API & Matching:** Keyless REST JSON API with native endpoints for `/v1/animes/anilist/{aid}`, `/v1/animes/mal/{mid}`, `/v1/animes/anidb/{aid}`, `/v1/animes/{aid}/episodes/{ep}`, `/v1/seadex/{anilist}`, and `/v1/torrents/{tid}`. Emits `Access-Control-Allow-Origin` and `Cache-Control: public, max-age=60, s-maxage=30`.
- **Verification of Direct Storage Download:** Live fetch of `[PacMan] Solo Leveling S01E1` (`aid: 190283`) from `https://storage.tsukihime.org/attach/0002E74B/...ass.xz` returned `HTTP 200`, `Content-Type: application/x-xz`, `9,524 B` (`39,014 B` uncompressed valid Crunchyroll UTF-8 `.ass`). Notice AnimeTosho-mirrored entries (`entry.animetosho === true`) resolve via `storage.tsukihime.org/tosho/attach/{HEX_ID}/{id}.xz`, while native entries use `/attach/{HEX_ID}/{id}.xz`.
- **Matching Accuracy Hazards Observed:**
  1. Mini-anime/ONA leakage: `[Piyoko] Sousou no Frieren - Marumaru no Mahou (Mini Anime) - 01` (`2,273 B`) appeared under Frieren `episodes/1`; release filtering must deprioritize mini-anime/specials and tracks `<5 KB`.
  2. Unflagged Signs & Songs tracks: `[YakuboEncodes] Cowboy Bebop` exposed a 3 KB lyric/sign `.ass` track without setting `info.forced = 1`. Horizon must inspect `info.name` (`!/\bsigns?\b|\bsongs?\b|\bforced\b/i`) and check `info.cached !== 0` and `attachment.type === 1`.
  3. **XZ Compression:** Every extracted subtitle track is `.xz`-compressed (`\xFD7zXZ\x00`), which Cloudflare Workers' native `DecompressionStream` cannot unpack directly.

#### #2 AnimeTosho NEW (`https://feed.animetosho.net/json`) — Recommended Secondary Anime Fallback
- **Background:** Classic `animetosho.org` halted ingestion in May 2026 and expired storage in October 2026 (`Sac-94/AniSubDl`). The active continuation mirror (`animetosho.net`) exposes a keyless JSON feed (`Access-Control-Allow-Origin: *`) backed by `storage.animetosho.net`.
- **Query Mechanics:** Plain `?t=search&q=aid:{id}` missed many titles where `?eid={anidb_episode_id}` (used by Bazarr's `animetosho_net.py`) or plain title queries (`Sousou no Frieren 01`, `Solo Leveling S01E01`) returned `45–75` releases with `36–56` verified English `.ass.xz` tracks on `/json?show=torrent&id={tid}`.
- **Role:** Excellent backup if `api.tsukihime.org` experiences downtime; shares the exact same `.xz` extraction constraint (`storage.animetosho.net/attachments/.../*.ass.xz`).

#### #3 OpenSubtitles v3 + SubDL (Overlap Fallback)
- Covers **16/19 (84.2%)** of tested anime via IMDb ID (`opensubtitles-v3.strem.io`), delivering **plain `.srt`** with zero `.xz` decompression needed. Best used as a tertiary fallback if an anime only needs basic dialogue or if TsukiHime lacks an entry, **not** as primary due to missing absolute episodes (*One Piece 1100*, *Naruto Shippuden 500*) and lack of AniList/AniDB split-cour precision.

#### Rejected / Unsuitable Anime Candidates
- **Jimaku.cc (`https://jimaku.cc/api`):** OpenAPI (`v3.1.0`) supports `anilist_id` and `tmdb:tv:id` directly, **but** requires a registered account API key (`Authorization` header), enforces a strict IP burst limit (`x-ratelimit-limit: 25`), and hosts **almost exclusively Japanese-language captions/transcripts** (`99%+` JA for immersion learners), not English subtitles.
- **Kitsunekko (`kitsunekko.net`):** Keyless HTML directory (`2,509` English folders), but lacks IDs, suffers trailing-space/Romaji inconsistency (`Solo leveling `, `Kimetsu no yaiba`), misses recent 2024–2026 shows (*DAN DA DAN*), stops at stale episodes (*One Piece* ~611), and bundles many packs in `.rar`/`.7z`.
- **Re:ANIME (`fernbucket.cc`) / HiAnime / AnimeKai Embedded Tracks:** Tightly coupled to specific upstream encodes/stream players rather than general episode-mapped subtitle catalogs.

---

## 4. TMDB / IMDb / AniList / MAL Matching & Anime Numbering Strategy

Horizon's subtitle API route (`/api/subtitles`) accepts `(type, tmdb_id, season, episode)`. To connect general and anime providers cleanly without reworking Horizon's UI contract:

1. **General Providers (`SubDL`, `Subvault`, `OpenSubtitles v3`):**
   - Look up `imdb_id` and `tvdb_id` via cached TMDB `/tv/{id}/external_ids` or `/movie/{id}/external_ids` in the Worker (3600s+ cache):
     - `SubDL` uses `tmdb_id` + `season` + `episode` directly.
     - `Subvault` uses `tvdb_id` → internal show ID → `/subtitles/get/{showId}/{season}/{episode}/eng`.
     - `OpenSubtitles v3` uses `imdb_id` (plus `:{season}:{episode}` for series).
2. **Anime Provider (`TsukiHime`):**
   - Resolve `(tmdb_id, season, episode)` → `{ anilist_id, anidb_id, mappedEpisode }` using **`anibridge/anibridge-mappings` v3** (`mappings.min.json`, MIT, ~9.37 MB compressed asset or pre-compiled KV/static lookup shard), as established in [ANIME_PROVIDER_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/ANIME_PROVIDER_RESEARCH.md).
   - Query `GET /v1/animes/anilist/{anilist_id}` (or `/anidb/{anidb_id}`), query `/v1/animes/{aid}/episodes/{mappedEpisode}`, and **fall back to batch releases** (`/v1/animes/{aid}`) when per-episode results lack cached English tracks, matching episode numbers against `files[].filename` (`S01E01`, `E01`, `- 01 `, `[01]`) — handling Season 0 OVAs, split cours (*Attack on Titan*, *Bleach TYBW*, *Demon Slayer*), and absolute episode numbers (*One Piece Ep 1100*) uniformly.

---

## 5. Lightweight ASS/SSA Compatibility (Zero Client WASM)

### 5.1 Why `jassub` / `libass.wasm` Should Be Avoided
Rendering full `.ass` vector graphics and custom fonts via `jassub` / `libass.wasm` introduces:
- Multi-megabyte WASM binary + font payloads on TVs with tight RAM limits (Vizio MT5586 Chromium 72–108).
- Mandatory `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` headers for `SharedArrayBuffer` worker threading, which break third-party HLS streams that omit `Cross-Origin-Resource-Policy: cross-origin`.
- Canvas compositing CPU/GPU overhead alongside 1080p hardware video decoding on SmartCast and LG webOS.

### 5.2 Empirical Benchmark on Real TsukiHime `.ass` Downloads

Three real English `.ass` files were downloaded live from `storage.tsukihime.org`, decompressed, and benchmarked against a **~70-line zero-WASM pure-JS ASS parser** (`scratch/test_ass_parser.mjs`):

| Sample Release | `.xz` Size | Raw `.ass` Size | Parse Time (2 passes, Node) | Style Breakdown | Cues (`dropSignStyles: false` vs `true`) | `{\p1}` Vector Drawings Dropped | Simultaneous Overlaps |
| :--- | ---: | ---: | ---: | :--- | :---: | :---: | :---: |
| **`[keenoe] Sousou no Frieren - 01`** (Fansub heavy typesetting) | 79,168 B | **1,588,176 B** ⚠️ | 65.36 ms (~33 ms/pass) | `5,251 Signs`, `2,752 OP/ED`, `249 Default`, `7 Italics`, `5 Top-Alt` | `7,816` vs **`261`** ✅ | `4` | `2,532` vs `5` |
| **`[Erai-raws] Jujutsu Kaisen S2 Ep 1`** | 8,948 B | 33,340 B | 2.25 ms (~1.1 ms/pass) | Dialogue + 18 sign lines | `276` vs **`261`** ✅ | `3` | `19` vs `4` |
| **`[LX] AoT Final Season Part 2 Ep 1`** | 6,044 B | 21,415 B | 1.21 ms (~0.6 ms/pass) | Dialogue (`Default`) | `197` vs **`197`** ✅ | `0` | `1` |
| **`[PacMan] Solo Leveling Ep 1`** (Crunchyroll WEB) | 9,524 B | 39,014 B | — | `Default`, `DefaultItalics`, `DefaultTop`, `Flashback`, `Narration`, `Signs` | — | — | — |

### 5.3 Crucial Engineering Findings for Horizon
1. **Motion-Tracked Signs Bloat & Flicker (`Frieren` Proof):**
   - `[keenoe] Sousou no Frieren - 01` contained 5,251 lines such as:
     `Dialogue: 2,0:01:29.94,0:01:29.98,Signs,,0,0,0,,{=8}{\fnHiroshige\an6\pos(1500,139)...}At the far northern edge of the continent,`
   - Because each 40 ms frame shifts `\pos(x,y)` by `~0.2px`, raw `.ass` explodes to **1.59 MB** (>2× Horizon's `750 KB` limit). Filtering `OP`/`ED`/`karaoke`/`fx` styles and coalescing consecutive identical motion-tracked `Signs` cues (or filtering frame-tracked signs) reduces the payload by **99%** (~15 KB) with zero visual flicker.
2. **Simultaneous Speaker Overlaps (`cueAt()` Limit):**
   - *Frieren* (`Top-Alt`: `Frieren` at `04:56.62–04:58.45` overlapping `Heiter` at `04:57.37–04:58.45`), *JJK S2* (`4` dialogue overlaps), and *AoT* (`1` overlap) confirm real anime episodes regularly show two simultaneous lines. Updating `cueAt()` in `video-lab/independent-subtitles.js` to return up to **2–3 active distinct cues joined by `\n`** fixes dropped lines with negligible cost (~10 lines of JS, still rendered via `caption.textContent`).
3. **Where XZ & ASS Processing Should Live:**
   - **Keep SmartCast/LG TV browsers 100% WASM-free and `.ass`-free** (optionally teaching `independent-subtitles.js` a tiny ASS parser as defense-in-depth): perform `.xz` decompression (`~52 KB` MIT `xz-decompress` WebAssembly/stream inside the **Cloudflare Worker**, never shipped to the TV!) + ASS → compact **WebVTT/SRT UTF-8** normalization inside `video-lab-subtitles-api.js`.
   - Returning clean normalized `.vtt`/`.srt` (<60 KB) from `/api/subtitles` requires **zero new dependencies on the TV client**, guarantees `<2 ms` parse latency on SmartCast, preserves existing `caption.textContent` XSS safety, and keeps Horizon's cache entries uniform across SubDL, Subvault, OpenSubtitles v3, and TsukiHime.

---

## 6. Proposed Supplemental Integration Architecture (For Future Implementation)

```
Player /api/subtitles?type={movie|tv}&tmdb_id={id}&season={s}&episode={e}
  │
  ├── Check Worker Cache (caches.default, 3600s TTL) & Validate Signed Origin/Session
  │
  ├── Branch A: Anime Detection (tmdb_id present in anibridge-mappings v3)
  │     1. TsukiHime API (/v1/animes/anilist/{al} -> /episodes/{ep} or batch /animes/{aid})
  │        └─ Download .ass.xz / .srt.xz -> Decompress in Worker -> Strip {\p1}/karaoke/motion-signs -> Emit clean UTF-8 VTT/SRT
  │     2. Fallback: AnimeTosho NEW (/json?show=torrent&id=...) -> same Worker normalizer
  │     3. Fallback: SubDL / OpenSubtitles v3 (for IMDb-indexed OVA/film coverage)
  │
  └── Branch B: General Movies & TV
        1. SubDL (existing primary TMDB source)
        2. Fallback (TV only): TMDB external_ids (tvdb_id) -> Subvault (api.subvault.tv / api.gestdown.info) -> direct .srt
        3. Fallback (Movies & TV): TMDB external_ids (imdb_id) -> OpenSubtitles v3 Stremio (score release names; avoid CAM/TS)
        4. Optional Keyed Fallback: SubSource (api.subsource.net/api/v1) when SUBSOURCE_API_KEY configured
```

---

## 7. Recommended Next Steps (Implementation Phase)

1. **Worker ASS/XZ Pipeline Prototype:** Test streaming/unpacking a `storage.tsukihime.org` `.ass.xz` file inside the Cloudflare Worker environment (`wrangler dev`) with `xz-decompress` (verifying Worker bundle budget <1 MB and <50 ms CPU limit), converting `[Events]` dialogue lines into compact WebVTT/SRT while dropping `{\p1}` drawings and karaoke/duplicate `\pos` frames.
2. **General Fallbacks Behind Feature Flags:** Wire `api.subvault.tv` (TV via cached TMDB `tvdb_id`) and `opensubtitles-v3.strem.io` (Movies/TV via cached TMDB `imdb_id` with BluRay/WEB-DL release-name ranking) behind SubDL misses/errors in `video-lab-subtitles-api.js`.
3. **Simultaneous Cue Stacking in `independent-subtitles.js`:** Update `cueAt()` to concatenate up to 2 active non-identical cues (`\n`) so overlapping anime speakers and dual-line dialogue are both legible inside `caption.textContent`.
4. **Physical Vizio & LG SmartCast Verification:** Validate subtitle toggle latency, overlap readability at 10-foot viewing distance, and seek/resume behavior across *Frieren Ep 1* (TsukiHime `.ass`→VTT), *One Piece Ep 1100* (absolute ep via `anibridge-mappings`), *Severance S02E01* (Subvault `.srt`), and *Parasite* (OpenSubtitles v3 `.srt`) on physical TV hardware.

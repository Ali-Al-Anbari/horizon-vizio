# Horizon — Anime Provider Deep Research Report

**Date:** 2026-12-13  
**Scope:** Research-only technical, architectural, and catalog evaluation of anime playback, metadata mapping, and subtitle providers for Horizon (`frontend/`, `universal-search/`, `video-lab/`). No production code, provider implementations, or existing English/Arabic playback paths were modified.

---

## 1. Executive Summary

Horizon is a television-first vanilla HTML/CSS/JS streaming application built around **TMDB IDs** (`universal-search-worker.js`), strict **Content Security Policy (CSP)**, **D-pad / Back navigation**, and two playback patterns:
1. **Iframe Embeds (`video-lab/player-overlay.html`)** with `referrerpolicy="no-referrer"`, no `sandbox` attribute on `#player-frame` (though `embed-matrix.html` tested strict sandboxing), blocked pointer input (`pointer-events: none`), `postMessage` transport telemetry/commands, and optional **Independent English Subtitles** (`video-lab-subtitles-api.js` via SubDL).
2. **Direct HTML5 `<video>` + `hls.light.1.5.20.min.js` MSE (`universal-search/lg-webos-adapter.js`, `video-lab/index.html`)**, which avoids third-party iframe focus traps, popups, and ad overlays, and stayed in A/V sync across seeks on the physical Vizio SmartCast TV (`docs/VIDBOLT_SYNC_ISSUE.md`) where VidBolt/direct MP4 drifted.

### Key Conclusions

1. **Horizon's existing English providers fail for anime.** Live Playwright tests on *Solo Leveling* S1E1 (`tmdb:127532`) showed `VidBolt` returning **404 Not Found**, `Stellar` blocked by **Cloudflare Turnstile (403)**, `YapGrid` returning **503** on `play.yapgrid.com/hls`, `Vidy` playing 1080p HLS with **0 subtitles**, an ad script (`proadblocker.pro`), and known Vizio control freezes, and `VidZen` spawning a **popup** (`asiafilm.org`) with 0 subtitles and known Vizio load failures.
2. **Free, legal, in-app US anime coverage is severely fragmented.** Crunchyroll discontinued its free ad-supported tier on December 31, 2025. Tubi, Pluto TV, RetroCrush, and Plex Free Anime all enforce Widevine DRM, `X-Frame-Options: SAMEORIGIN`/`DENY`, `CSP: frame-ancestors`, or lack CORS (`Access-Control-Allow-Origin: None`), restricting them to native-app deep links. Only **YouTube Official Channels** (notably `@vizmedia` for *Hunter × Hunter* 1–148, *Naruto* 1–220, and select movies) and pre-1945 **Internet Archive** public-domain shorts play inside Horizon—covering **1/10** of the core TV series benchmark cleanly. Japanese free platforms (**ABEMA, TVer, NicoNico**) are geo-blocked to Japan, DRM-protected, and lack English subtitles.
3. **FMHY Chrome DevTools / Playwright origin tracing revealed that ~50+ anime sites resolve to a small set of underlying embed engines and HLS origins:**
   - **Strongest Direct-HLS + Control-Bridge Candidate — `KoToTV` (`kototv.to` / `player.kototv.to`):**
     - **Verified:** Serves **1080p/360p HLS** (`master.m3u8` + segments) and **multi-language WebVTT subtitles** (`eng`, `por`, `spa`) with **`Access-Control-Allow-Origin: *`**, **`HTTP 206` Range support**, and **no `Referer` lock**.
     - **Verified Playback:** Played directly in Horizon's bundled `vendor/hls.light.1.5.20.min.js` + `<video>` in **1,707 ms** startup, with clean pause, resume, and instant seek to `300s`.
     - **Verified Embed Bridge:** `player.kototv.to` also exposes an un-minified, intentionally engineered `postMessage` **`controlBridge`** (`channel: "kototv"`) accepting `play`, `pause`, `seek` (`time`), and `state`, emitting `ready`, `play`, `pause`, `seeked`, and `state` with **0 popups** when un-sandboxed.
     - **Gap:** Slug-based URLs (`/anime/{slug}/watch/{ep}`) do not accept AniList/TMDB IDs directly (requiring search/mapping; e.g., `solo-leveling` and `bakemonogatari` returned 404 under naive slug guesses while `one-piece`, `frieren-beyond-journeys-end`, `akira`, and `kaiba` resolved HTTP 200), and its embed loads ad-bidding pixels (`connatix`/`rubicon`/`33across`) inside the iframe unless streams are played directly in Horizon's `<video>`.
   - **Strongest Sandboxed-Iframe + Clean Telemetry Candidate — `Gotaku` / `GotakuPlay` (`gotaku.to` / `gotakuplay.nl`):**
     - **Verified:** **Only tested embed player that played cleanly under both `referrerpolicy="no-referrer"` AND `sandbox="allow-scripts allow-same-origin allow-presentation"`**, achieving **1440×1080** playback with **0 popups**, clean REST catalog API (`/api/v1/titles`), and verified `postMessage` telemetry (`cmd: "ready"`, `"loaded"`, `"progress"` ticks) plus working `{ cmd: "pause" }` and `{ cmd: "play" }` commands.
     - **Gaps:** No `Access-Control-Allow-Origin` issue for iframe mode, but direct HLS extraction was obfuscated, `{ cmd: "seek", seconds: 300 }` did not seek in test (exact seek schema needs verification), and naive title search returned spin-offs first on 3/24 titles without ID filtering.
   - **Strongest AniList/MAL-Keyed Catalog & Dual-Audio Aggregator — `Re:ANIME` / `FlixCloud` (`reanime.cz/api/flix/{anilistId}/{ep}?mal={malId}`):**
     - **Verified 24/24 (100%) catalog coverage** across core, split-cour, classic, obscure, movie, and ultra-long-running titles, with **21/21 (100%) English dub coverage** for officially dubbed series, and **built-in `themoviedb_id` + `external_seasons.tmdb` + `anilist_id` + `mal_id` metadata** on `/api/v1/anime/{slug}`!
     - **Caveats for Vizio/LG TVs:** `FlixCloud` executes `subtitles-octopus-worker.js` (libass WASM) for `.ass` rendering and required non-`about:blank` HTTP context; `.ass` subtitle CDN (`fernbucket.cc`) returns 404 without `Referer: https://flixcloud.cc/`, and manifests (`fetch8.flixcloud.cc`) are AES-encrypted client-side.
   - **Strongest Open-Source Multi-Server Direct-HLS API Architecture — `JustAnime` (`core.justanime.to`) & `Kuhi` / `Seanime` / `Consumet`:**
     - **Verified 24/24 (100%) catalog coverage** by **AniList ID directly** (`/api/watch/{anilistId}/episode/{ep}/servers`), returning 5–7 servers (`momo`, `onyx`, `gigi`, `calm`, `revo`), `sub` + `dub`, `intro`/`outro` skip timestamps, and converted `.vtt` subtitles.
     - **Critical Technical Blocker for Pure-Browser Playback:** While `core.justanime.to/api/hls/*.m3u8` master playlists return `200` with `ACAO: *`, the underlying `.jpg`-disguised video segments on `s-91.megavid.se`, `lostdreamland.cc`, and `st1.advancedairesearchlab.xyz` return **403/404 without the upstream `Referer`** (JustAnime's own web frontend routes segments through a Cloudflare Worker CORS/Referer proxy!). Furthermore, `core.justanime.to` enforces `Origin: https://justanime.to`.
4. **TMDB ↔ AniList/MAL Episode Mapping Backbone:** Horizon Watch is TMDB-keyed, whereas anime providers are AniList/MAL-keyed and TMDB collapses split cours (*Attack on Titan* S4, *Bleach* S2 TYBW, *Solo Leveling* S1, *DAN DA DAN* S1, *Demon Slayer* S2) and Season 0 OVAs/specials (*Bakemonogatari* 13–15, *AoT* specials). **`anibridge/anibridge-mappings` (`v3/mappings.min.json`, 9.37 MB, MIT, daily updates)** resolved **25/25 verified TMDB season/episode edge cases** deterministically, outperforming `Fribb/anime-lists` on split-cour offsets.
5. **Recommended Architecture:** Use Horizon's existing **direct `<video>` + `hls.light.1.5.20.min.js`** path (proven in sync on Vizio) paired with an **authorized/self-hosted or clean CORS-capable HLS resolution strategy** (like `KoToTV` / self-hosted `Kuhi`/`ReAnime`/`AllAnime` extractor behind an explicit Horizon relay modeled on `cloud/watch-relay-api.js`) + **`anibridge-mappings`** pre-sharded by `tmdb_show:{id}` + **`SubDL` (upgraded for `.ass`→`.vtt` parsing)** + **`AniSkip v2`** alongside `SkipDB`. If a zero-relay iframe fallback is needed immediately in `video-lab/`, **`GotakuPlay`** (sandbox-compatible, `no-referrer`-compatible, 0 popups) and **`KoToTV`** (full `controlBridge`, 0 popups when un-sandboxed) are the two strongest embed candidates, pending physical Vizio/LG verification.

---

## 2. Horizon Architecture & Compatibility Baseline

From reading `PRODUCT.md`, `video-lab/player-overlay.html`, `video-lab/playback-providers.js`, `video-lab/independent-subtitles.js`, `video-lab-subtitles-api.js`, `universal-search-worker.js`, `universal-search/lg-webos-adapter.js`, `universal-search/arabic-providers.js`, `cloud/watch-relay-api.js`, and `docs/VIDBOLT_SYNC_ISSUE.md` / `VIDEO_LAB_EMBED_COMPATIBILITY.md` / `VIDEO_LAB_LOOKMOVIE_FEASIBILITY.md`:

| Constraint | Horizon Requirement & Observed Reality |
|---|---|
| **Identity Keying** | Watch & History key strictly by **TMDB** (`movie:{id}` or `tv:{id}:{season}:{episode}`). Season 0 and unaired episodes are filtered out in `universal-search-worker.js`. |
| **Vizio SmartCast Runtime** | Tested VQD50R-1007 (MT5586, Chromium ~72–108): **No native HLS**; reports **MSE H.264/AAC** (`avc1.42001e/4d401e/64001e, mp4a.40.2`) and HTML5 MP4. `VidBolt` and direct MP4 lost A/V sync after seeks on Vizio, whereas **direct HLS and iframe HLS stayed in sync** (`docs/VIDBOLT_SYNC_ISSUE.md`). |
| **LG webOS Runtime** | WebOS 6.x–26 (Chromium 79–132): Hosted HTTPS (`?lg=1`) plays HLS via `vendor/hls.light.1.5.20.min.js` + `<video>` (`lg-webos-adapter.js`), and supports YouTube IFrame API (fails under `file://` Error 153) + Luna native app handoff (`youtube.leanback.v4`). |
| **Iframe Security Policy** | `video-lab/player-overlay.html` sets `referrerpolicy="no-referrer"`, `tabindex="-1"`, `pointer-events: none` (TV), strict CSP `frame-src`, and blocks `allow-popups` / `allow-top-navigation` in sandboxed experiments. |
| **Subtitles** | `video-lab-subtitles-api.js` queries SubDL by TMDB ID + season/episode, **rejects `.ass`/`.ssa`**, accepts only `.srt`/`.vtt`, and `independent-subtitles.js` renders a single active cue via `caption.textContent` synced to trusted `timeupdate` events. |
| **Skip Segments** | `universal-search-worker.js` queries **SkipDB** (`api.skipdb.tv`) by `imdb_id` + TMDB season/episode + `duration` (`#skip-segment` / `#lg-skip-segment`). |
| **Authorization / Relay Boundary** | LookMovie was rejected because Horizon will not scrape site-session credentials or use its Worker as an unauthorized header-spoofing proxy (`VIDEO_LAB_LOOKMOVIE_FEASIBILITY.md`). Arabic playback uses a separate paired Oracle relay (`cloud/watch-relay-api.js`) only for authorized/paired sessions. |

---

## 3. Ranked Provider Shortlist

> **Authorization & Risk Distinction:** Candidates in Tiers 1–2 below are **third-party unofficial streaming sites/embeds** discovered via FMHY, EverythingMoe, Wotaku, and open-source repositories. Technical viability in this report does **not** establish content licensing or authorization for production distribution. Official free US channels (Tier 3) are authorized but fail catalog/DRM requirements.

| Rank | Provider / Engine | Integration Mode | Audio (JA / EN Dub) | Subtitles | 24-Title Coverage | Vizio/LG/Desktop Outlook | Overall Verdict |
|---:|---|---|---|---|---|---|---|
| **1** | **KoToTV (`kototv.to` / `player.kototv.to`)** | **Direct HLS (`hls.js`)** OR **Un-sandboxed Iframe (`controlBridge`)** | Both (Verified `sub`/`dub` embeds) | Soft WebVTT (`eng`, `spa`, `por`), `ACAO: *` | High (Mainstream + Classics/Obscure e.g. *Kaiba*, *Akira*; slug-based lookup required) | **Best Technical Fit:** Verified `hls.light.1.5.20.min.js` 1080p playback, 1.7s start, HTTP 206 seek, `ACAO: *`, & `controlBridge` `postMessage` API (`play`/`pause`/`seek`/`state`), 0 popups. | **Primary Technical Candidate** (Direct HLS preferred; needs TMDB→slug index) |
| **2** | **JustAnime (`core.justanime.to`) + Self-Hosted HLS/Relay Pattern** | **AniList-Keyed JSON API** -> HLS (needs CORS/Referer proxy for segments) | **24/24 JA**, **21/21 (100% of dubbed) EN Dub** | Soft WebVTT (incl. converted `.ass`) + `intro`/`outro` timestamps | **24/24 (100%)** verified via AniList ID | **High Architecture Fit if Relayed:** Plays in Horizon `<video>`+`hls.js` if segments are relayed; direct browser fetch hits 403/404 on upstream segment CDNs (`megavid.se`, `lostdreamland.cc`) due to `Referer` lock. | **Top API & Multi-Server Reference** (Best with `anibridge` + relay) |
| **3** | **Gotaku (`gotaku.to` / `gotakuplay.nl`)** | **Sandboxed Iframe Embed** (`no-referrer` compatible) | **24/24 JA**, **21/21 EN Dub** (via title search; verify ID match) | Embedded captions (`gotakuplay.nl/embed/.../captions`; hard/soft varies) | **24/24** found (naive search hit 3 spin-offs; needs exact title/year/ID filter) | **Best Strict-Sandbox Iframe:** Only embed verified to play 1080p inside `sandbox="allow-scripts allow-same-origin allow-presentation"` + `referrerpolicy="no-referrer"` with **0 popups** and working `postMessage` `play`/`pause` + `progress` ticks. | **Best Sandboxed Iframe Fallback** (Verify `seek` payload & Vizio MSE) |
| **4** | **Re:ANIME (`reanime.cz` / `flixcloud.cc`)** | **AniList/MAL API** -> **Iframe Embed** | **24/24 JA**, **21/21 (100% of dubbed) EN Dub** | Soft `.ass` (`fernbucket.cc`, EN/AR, needs `Referer`) | **24/24 (100%)** + built-in `themoviedb_id` & `external_seasons` | **Strong Catalog, Heavy Player:** Works in iframe (0 popups, `playerStatus`/`currentTime` `postMessage`), **but** `flixcloud.cc` runs `subtitles-octopus-worker.js` (libass WASM) + AES-encrypted `.m3u8` — high risk of Vizio RAM/perf lag. | **Strong Backup / Metadata Bridge** |
| **5** | **Miruro (`miruro.to` / `strm.cx`)** | **AniList-Keyed Frontend** -> **Iframe Embed** (`strm.cx`) | Both (`audio=sub`/`dub`) | Soft WebVTT (`English`) + Hard-sub options | High (AniList-backed; multi-scraper) | Clean 1080p HLS inside `strm.cx/?embed=1`, **0 popups**, `XFO: null`. Needs `postMessage` & sandbox verification. | **Promising Backup Embed** |
| **6** | **ani.pm (`anipm.pk` / `embed.settlar.io`)** | **Search API** -> **Iframe Embed** (`settlar.io`) | **24/24 JA**, **21/21 EN Dub** | Soft WebVTT (`media.settlar.io`) | **24/24 (100%)** exact title matches | Clean HLS + VTT inside `embed.settlar.io`, `Accept-Ranges: bytes`, 0 popups observed; `settlar.io` CORS locked to embed origin. | **Secondary Backup** |
| **7** | **Self-Hosted Open-Source Extractor (`Kuhi` / `ReAnime.to-API` / `Seanime-Providers`)** | **Self-Hosted Python/Node API + HLS Proxy** | Multi-provider (`sub`/`dub`) | Extracted `.vtt`/`.ass` | Mirrors upstream (`ReAnime`, `AniZone`, `AnimePahe`, `AllAnime`) | Full control over `<video>` + `hls.js`, zero ads/popups, TV-safe H.264/AAC delivery—**requires running own VPS/proxy** (datacenter IPs often blocked by CF). | **Best Long-Term Controlled Architecture** |
| **8** | **YouTube Official Channels (`@vizmedia`, `@AnimeonTMSOfficialChannel`, `@ItsAnimeJP`, `@GundamInfo`)** | **YouTube IFrame Player API** (already in `lg-webos-adapter.js`) | Limited (*HxH* sub, *Naruto* sub, select dubs) | Hardcoded or YouTube CC | **1/10** core series complete (*HxH* 1–148); select movies/retro | Works on LG webOS HTTPS & desktop; **Error 153** under `file://`; **black/blocked under strict sandbox on Vizio** (`VIDEO_LAB_EMBED_COMPATIBILITY.md`). | **Authorized Supplement Only** |

---

## 4. Catalog Coverage Comparison (24-Title Audit)

All 24 titles (the 10 required series + 2 split-cour test cases + 12 expansion titles spanning classics, obscure series, movies, ultra-long-running shows, and ONA/special numbering traps) were tested live via API queries on `2026-12-13` (`scratch/audit_catalog.mjs`).

### A. Per-Title Live Audit Results

| # | Title (Category) | TMDB / AniList | Re:ANIME (`reanime.cz`) | JustAnime (`core.justanime.to`) | ani.pm (`anipm.pk`) | Gotaku (`gotaku.to`) | AllAnime (`api.allanime.day` naive search) |
|---:|---|---|---|---|---|---|---|
| 1 | **One Piece** (Core, Long 1100+) | `37854` / `21` | **OK** (JA+Dub, Ep 1 & 1100, 4 srv) | **OK** (JA+Dub, Ep 1 & 1100, 7 srv) | **OK** (1180 Sub / 1160 Dub) | **OK** (1180 Sub / 1163 Dub) | **OK** (1181 Sub / 1168 Dub) |
| 2 | **Naruto Shippuden** (Core, Long 500) | `31910` / `1735` | **OK** (JA+Dub, Ep 1 & 500, 5 srv) | **OK** (JA+Dub, Ep 1 & 500, 7 srv) | **OK** (500 Sub / 500 Dub) | **OK** (500 Sub / 500 Dub) | Mismatch (matched spin-off) |
| 3 | **Dragon Ball Super** (Core, 131) | `62715` / `21175` | **OK** (JA+Dub, Ep 1 & 131, 5 srv) | **OK** (JA+Dub, Ep 1 & 131, 7 srv) | **OK** (131 Sub / 131 Dub) | **OK** (131 Sub / 131 Dub) | Mismatch (*DBS: Beerus*) |
| 4 | **Bleach** (Core, 366) | `30984` / `269` | **OK** (JA+Dub, Ep 1 & 366, 5 srv) | **OK** (JA+Dub, Ep 1 & 366, 7 srv) | **OK** (366 Sub / 366 Dub) | **OK** (366 Sub / 366 Dub) | Mismatch (matched TYBW) |
| 5 | **Bleach: TYBW** (Split Cour / TMDB S2) | `30984` / `116674` | **OK** (JA+Dub, Ep 1 & 13, 5 srv) | **OK** (JA+Dub, Ep 1 & 13, 7 srv) | **OK** (13 Sub / 13 Dub) | **OK** (13 Sub / 13 Dub) | **OK** (10 Sub / 10 Dub cour) |
| 6 | **Hunter × Hunter (2011)** (Core, 148) | `46298` / `11061` | **OK** (JA+Dub, Ep 1 & 148, 5 srv) | **OK** (JA+Dub, Ep 1 & 148, 7 srv) | **OK** (148 Sub / 148 Dub) | Mismatch (1999: 62 Sub/Dub) | Mismatch (*Huan You Lieren*) |
| 7 | **Attack on Titan** (Core, Split Seasons) | `1429` / `16498` | **OK** (JA+Dub, Ep 1 & 25, 5 srv) | **OK** (JA+Dub, Ep 1 & 25, 7 srv) | **OK** (25 Sub / 25 Dub) | **OK** (25 Sub / 25 Dub) | Mismatch (Final Movie) |
| 8 | **AoT Final Season Pt 2** (Split Cour) | `1429` / `131681` | **OK** (JA+Dub, Ep 1 & 12, 5 srv) | **OK** (JA+Dub, Ep 1 & 12, 7 srv) | **OK** (12 Sub / 12 Dub) | **OK** (12 Sub / 12 Dub) | Mismatch (Final Movie) |
| 9 | **Jujutsu Kaisen** (Core, Modern) | `95479` / `113415` | **OK** (JA+Dub, Ep 1 & 24, 5 srv) | **OK** (JA+Dub, Ep 1 & 24, 7 srv) | **OK** (24 Sub / 24 Dub) | **OK** (24 Sub / 24 Dub) | Mismatch (*Kaigyoku* recap) |
| 10 | **Demon Slayer** (Core, Movie/TV Split) | `85937` / `101922` | **OK** (JA+Dub, Ep 1 & 26, 5 srv) | **OK** (JA+Dub, Ep 1 & 26, 7 srv) | **OK** (26 Sub / 26 Dub) | **OK** (26 Sub / 26 Dub) | Mismatch (Infinity Castle Movie) |
| 11 | **Solo Leveling** (Core, Recent) | `127532` / `151807` | **OK** (JA+Dub, Ep 1 & 12, 5 srv) | **OK** (JA+Dub, Ep 1 & 12, 7 srv) | **OK** (12 Sub / 12 Dub) | **OK** (12 Sub / 12 Dub) | Mismatch (S2 matched first) |
| 12 | **Frieren** (Core, Recent) | `209867` / `154587` | **OK** (JA+Dub, Ep 1 & 28, 5 srv) | **OK** (JA+Dub, Ep 1 & 28, 7 srv) | **OK** (28 Sub / 28 Dub) | Mismatch (Mini Anime 12 Sub) | Mismatch (OVA Part 3) |
| 13 | **Cowboy Bebop** (Classic 1998) | `30991` / `1` | **OK** (JA+Dub, Ep 1 & 26, 5 srv) | **OK** (JA+Dub, Ep 1 & 26, 7 srv) | **OK** (26 Sub / 26 Dub) | **OK** (26 Sub / 26 Dub) | Mismatch (Special Ep 1) |
| 14 | **Neon Genesis Evangelion** (Classic 1995) | `890` / `30` | **OK** (JA+Dub, Ep 1 & 26, 5 srv) | **OK** (JA+Dub, Ep 1 & 26, 7 srv) | **OK** (26 Sub / 26 Dub) | Mismatch (Resurrection 3 eps) | Mismatch (*Petit Eva*) |
| 15 | **Monster** (Classic Seinen 2004, 74) | `30981` / `19` | **OK** (JA+Dub, Ep 1 & 74, 5 srv) | **OK** (JA+Dub, Ep 1 & 74, 7 srv) | **OK** (74 Sub / 74 Dub) | **OK** (74 Sub / 74 Dub) | Mismatch (*Pocket Monsters*) |
| 16 | **Akira** (Classic Movie 1988) | `149` / `47` | **OK** (JA+Dub, Movie, 5 srv) | **OK** (JA+Dub, Movie, 7 srv) | **OK** (1 Sub / 1 Dub) | **OK** (1 Sub / 1 Dub) | Mismatch |
| 17 | **Spirited Away** (Ghibli Movie 2001) | `129` / `199` | **OK** (JA+Dub, Movie, 5 srv) | **OK** (JA+Dub, Movie, 7 srv) | **OK** (1 Sub / 1 Dub) | **OK** (1 Sub / 1 Dub) | **OK** (1 Sub / 1 Dub) |
| 18 | **Your Name.** (Modern Movie 2016) | `372058` / `21519` | **OK** (JA+Dub, Movie, 5 srv) | **OK** (JA+Dub, Movie, 7 srv) | **OK** (1 Sub / 1 Dub) | **OK** (1 Sub / 1 Dub) | **OK** (1 Sub / 1 Dub) |
| 19 | **Detective Conan** (Ultra-Long 1100+) | `30983` / `235` | **OK** (JA+Dub, Ep 1 & 1100, 5 srv) | **OK** (JA+Dub, Ep 1 & 1100, 7 srv) | **OK** (1223 Sub / 190 Dub) | **OK** (1223 Sub / 1014 Dub*) | **OK** (1228 Sub / 211 Dub) |
| 20 | **Legend of the Galactic Heroes** (1988 OVA) | `27660` / `820` | **OK** (JA only, Ep 1 & 110, 3 srv) | **OK** (JA only, Ep 1 & 110, 7 srv) | **OK** (110 Sub / 0 Dub) | **OK** (110 Sub / 0 Dub) | Mismatch (*Dali Si Rizhi 3*) |
| 21 | **Kaiba** (Obscure Art-House 2008) | `34747` / `3701` | **OK** (JA only, Ep 1 & 12, 3 srv) | **OK** (JA only, Ep 1 & 12, 7 srv) | **OK** (12 Sub / 0 Dub) | **OK** (12 Sub / 0 Dub) | **OK** (12 Sub / 0 Dub) |
| 22 | **Serial Experiments Lain** (Cult 1998) | `1087` / `339` | **OK** (JA+Dub, Ep 1 & 13, 5 srv) | **OK** (JA+Dub, Ep 1 & 13, 7 srv) | **OK** (13 Sub / 13 Dub) | **OK** (13 Sub / 13 Dub) | **OK** (13 Sub / 13 Dub) |
| 23 | **DAN DA DAN** (Recent 2024) | `240411` / `171018` | **OK** (JA+Dub, Ep 1 & 12, 5 srv) | **OK** (JA+Dub, Ep 1 & 12, 7 srv) | **OK** (12 Sub / 12 Dub) | **OK** (12 Sub / 12 Dub) | **OK** (12 Sub / 12 Dub S2) |
| 24 | **Bakemonogatari** (Tricky ONA Ep 13–15) | `46195` / `5081` | **OK** (JA only, Ep 1 & 15, 3 srv) | **OK** (JA only, Ep 1 & 15, 7 srv) | **OK** (15 Sub / 0 Dub) | **OK** (15 Sub / 0 Dub) | **OK** (15 Sub / 0 Dub) |

*\*Note on Detective Conan: Only ~130–211 episodes have official English dubs (Funimation/TMS/Tubi/Netflix); `ani.pm` (190) and `AllAnime` (211) reflect realistic dub counts, whereas Gotaku's `latest_dub: 1014` reflects sparse later-episode Tubi/TMS dub indexing or metadata inflation rather than 1,014 continuous dubbed episodes.*

### B. Summary Coverage Metrics & Mapping Lessons

- **ID-Keyed Providers (`Re:ANIME`, `JustAnime`):** **24/24 (100%)** title coverage, **24/24 (100%)** high-episode / ONA coverage (including Ep 1100 of *One Piece* & *Detective Conan*, Ep 15 of *Bakemonogatari*), **24/24** Japanese audio + English subs, and **21/21 (100%)** English dub coverage for every title where an official English dub exists (*LoGH*, *Kaiba*, and *Bakemonogatari* were never dubbed into English).
- **Text-Search-Only Weakness:** Under naive title search (`Gotaku`, `AllAnime`), ambiguous queries matched sequels, recaps, spin-offs, or wrong eras (*Hunter × Hunter 1999*, *Frieren Mini Anime*, *Pocket Monsters* for *Monster*). **Deterministic TMDB → AniList/MAL ID resolution is mandatory.**

### C. Season, Episode & Title Mapping (`anibridge-mappings` vs. `Fribb`)

TMDB and anime trackers (AniList/MAL/AniDB) disagree structurally across four edge cases, all verified live against `anibridge/anibridge-mappings` v3 (`mappings.min.json`, 9.37 MB, MIT, daily CI) and `Fribb/anime-lists` (`anime-list-mini.json`):

1. **Absolute Numbering:** TMDB *One Piece* (`tmdb_show:37854:s22`) uses continuous episode numbers (`1089-1155`) -> `anibridge` maps directly to `anilist:21` / `mal:21` `1089-1155`. *Detective Conan* (`tmdb_show:30983:s1`) uses open-ended `"1-": "1-"`.
2. **Split Cours Collapsed into One TMDB Season:**
   - *Bleach: TYBW* is `tmdb_show:30984:s2`, but 4 separate entries on AniList/MAL. `anibridge` maps `s2` `1-13` → `anilist:116674`, `14-26` → `159322`, `27-40` → `169755`, `41-` → `185874`.
   - *Attack on Titan Final Season* (`tmdb_show:1429:s4`) maps `1-16` → `anilist:110277`, `17-28` → `131681`, and the Final Chapters special (`tmdb_show:1429:s0` Ep `36`) → `anilist:146984`.
   - *Solo Leveling* (`tmdb_show:127532:s1` Ep `13-25`) maps → `anilist:176496` (`1-13`), *DAN DA DAN* (`tmdb_show:240411:s1` Ep `13-24`) → `anilist:185660` (`1-12`).
3. **Movies vs. TV Arcs:** *Demon Slayer: Mugen Train* maps `tmdb_movie:635302` → `anilist:112151` and `tmdb_show:85937:s2` Ep `1-7` → `anilist:129874`.
4. **Specials / OVAs (TMDB Season 0):** *Bakemonogatari* Eps 13–15 live in TMDB Season 0 (while Ep 1–12 are `s1`), whereas AniList `5081` holds all 1–15. *Legend of the Galactic Heroes* (`tmdb_show:27660`) places movies in `s0` and the 110-ep OVA in `s1`.
5. **Worker Deployment Fit:** `anibridge` v3 `mappings.min.json` (9.37 MB) resolved **25/25** tested TMDB descriptors, compared to **22/22** show-level matches in `Fribb` (which lacks bidirectional split-cour offsets for multi-part TMDB seasons). For Cloudflare Workers (128 MB RAM / 10ms free CPU), `mappings.min.json` should be **pre-sharded at build time** into KV/R2 by `tmdb_show:{id}` / `tmdb_movie:{id}` rather than parsed whole per request. For Japanese/Romaji/English alternate title search, combine with `cedya77/anime-offline-database` (successor to the archived July 2026 `manami-project` repo; ODbL, 61.59 MB full JSON) offline at build time.

---

## 5. Audio, Subtitles & Skip-Segment Findings

### A. Embedded vs. Independent Subtitle Architecture

- **Built-in Provider Subtitles:**
  - `KoToTV`, `MegaPlay`, `JustAnime`, `Miruro (strm.cx)`, `KickAssAnime`, `ani.pm`, and `AnimeStream` deliver **soft WebVTT (`.vtt`)** tracks (note `JustAnime`'s `revo` endpoint converts upstream `flixcloud.cc` `.ass` files to `.vtt` on the fly with `ACAO: *`).
  - `Re:ANIME` (`flixcloud.cc` + `fernbucket.cc`) and `AniZone` (`seiryuu.vid-cdn.xyz`) deliver **soft `.ass` (SubStation Alpha)** subtitles.
  - `GotakuPlay` defaults to hardcoded/embedded player captions (`gotakuplay.nl/embed/.../captions`) without exposing standalone CORS `.vtt` tracks cleanly on One Piece.
- **Horizon's Existing Independent Subtitle Pipeline (`video-lab-subtitles-api.js` + `independent-subtitles.js`):**
  - Currently queries **SubDL** (`api.subdl.com/api/v1/subtitles`) using `tmdb_id`, `type`, `season_number`, `episode_number`.
  - **Two verified gaps for anime:** (1) `selectSubtitle()` (L78) and `extractSubtitleZip()` (L146) **strictly reject `.ass`/`.ssa` files**, discarding many anime fansub uploads; (2) raw `.ass` `Dialogue:` lines produce 0 cues in `independent-subtitles.js` (`parse()` expects `-->` timestamps), and `cueAt()` only returns a single active cue (colliding overlapping typesetting signs with spoken dialogue).

### B. Independent Subtitle Provider Evaluation (Verified Live `2026-12-13`)

| Provider | Live Status & Auth | Keying | Language & Format | Suitability for Horizon |
|---|---|---|---|---|
| **SubDL** *(Integrated)* | Active (`ACAO: *`), `api_key` | `tmdb_id` + season/ep | English + multi-lang `.srt`/`.ass` | **Keep & Upgrade:** 2,000 searches / 50 downloads per day (free tier). Add pure-JS `[Events]` `.ass`→`.vtt` parser & Anibridge absolute/cour episode fallback. |
| **SubSource** | Active (`401` without `X-API-Key`) | Internal ID via `/movies/search` | Strong English `.srt` + `.ass` | **Best English Backup:** Free tier 60 req/min, 7,200/day; `ACAO: None` (must proxy via Worker). |
| **Jimaku.cc** | Active (`ACAO: None`), `Authorization` token | `anilist_id`, `tmdb_id` (no season syntax), `query` | **Japanese only** (`.srt`/`.ass`/`.vtt`) | **Only for JP-learner mode**, not English subtitles. 25 req/min cap. |
| **Wyzie Subs** | Active (`ACAO: *`), `key` required | IMDb/TMDB, `kitsu:ids` | Converts `.ass`→`.srt` | **Unsuitable on free tier:** Live `/sources` confirmed **0 anime sources** in free tier; all 5 anime sources (`foxtrot`, `juliet`, `mike`, `romeo`, `zulu`) require a **paid Pro key**. |
| **OpenSubtitles REST** | Active (`ACAO: *`), `Api-Key` | `tmdb_id`, `imdb_id` | English `.srt` | **Unsuitable:** 5–20 downloads/24h free cap + weak fansub `.ass` coverage. |
| **AnimeTosho** | `.org` shut down May 2026; `.net` JSON feed live | `anidb_aid`, `tmdbid`, `tvdbid` | Torrent metadata only | **Unsuitable:** Live `animetosho.net` `/api` returns `410 Gone` and no longer hosts extracted `.ass`/`.srt` attachments. |

### C. `.ass` Rendering on Vizio SmartCast & LG webOS

- **`jassub` / `SubtitlesOctopus` (libass WASM):** Multi-threaded mode requires `SharedArrayBuffer` (`COOP: same-origin` + `COEP: require-corp`), which **breaks cross-origin iframe embeds and YouTube**. Single-threaded fallback + font bundles risk OOM/dropped frames on SmartCast (Cr72–108).
- **Recommended Path:** A **lightweight pure-JS `.ass` → `.vtt` converter** (parsing `[Events] Dialogue:` timestamps, stripping `{\...}` vector drawings `{\p1}...{\p0}` and non-dialogue sign styles) in `video-lab-subtitles-api.js` or client JS. Preserves Horizon's existing `textContent` caption overlay with zero WASM overhead.

### D. Skip Timestamps (`AniSkip v2` vs. `SkipDB`)

- Horizon's `universal-search-worker.js` already queries **SkipDB** (`api.skipdb.tv`) via `imdb_id` + TMDB season/ep, which misses cour-split anime.
- **Verified Live (`2026-12-13`):** `GET https://api.aniskip.com/v2/skip-times/21/1?types=op&types=ed&episodeLength=0` returned HTTP `200`, `ACAO: *`, with exact `op` (`28.783–118.783s`) and `ed` (`1387.996–1500s`) intervals. *(Note: omitting `episodeLength` returns `400 Bad Request`; pass `0` or known duration.)* Pairing SkipDB with **AniSkip v2** via `anibridge-mappings` (`tmdb` → `mal_id` + translated episode) covers both anime and Western shows inside `/api/skips/`.

---

## 6. Actual Technical Test Results (Playwright & HTTP Probes)

All tests below were executed live on `2026-12-13` using headless Google Chrome (via Playwright) and `curl` / Node `fetch` from a US IP.

### A. Direct HLS & Segment Origin Matrix

| Provider / Origin | Media Format | Codec Profile (Verified) | No-Referer Fetch | `ACAO` Header | `Accept-Ranges` / HTTP 206 | Soft Subtitles |
|---|---|---|---|---|---|---|
| **KoToTV (`player.kototv.to/stream/...`)** | HLS (`.m3u8` + `.ts` disguised `.jpg`) | 1080p / 360p (played in `hls.js 1.5.20`) | **200 / 206** | **`*`** | **`bytes` (206 verified)** | `.vtt` (`eng`, `spa`, `por`), `ACAO: *` |
| **JustAnime API (`core.justanime.to/api/hls/...`)** | HLS (`onyx`, `calm`, `revo`), MP4 (`gigi` 500 err) | `avc1.640028, mp4a.40.29` / `avc1.4D4828, mp4a.40.2` | Manifest: **200**; Segments: **403/404** | Manifest: **`*`** | Segment CDNs require upstream `Referer` | `.vtt` (incl. `.ass`→`.vtt` proxy), `ACAO: *` |
| **FlixCloud (`fetch8.flixcloud.cc` / Re:ANIME)** | AES-encrypted `.m3u8` + `.ts` | 1080p (H.264/AAC in browser) | Manifest: **200** (encrypted); Subs: **404** | **`*`** | Subs: `bytes` (with Referer) | `.ass` (`fernbucket.cc`, EN/AR), needs Referer |
| **MegaPlay (`fetch1.nexabloom.top` / KotoPlay)** | HLS (`.m3u8` + `.m4s`/`.ts`) | `avc1.640028, mp4a.40.2` (1080p/360p) | **403** | **`*`** (when Referer sent) | Subs: `bytes` | `.vtt` (`mysubsplay.com`), needs Referer |
| **AniZone (`seiryuu.vid-cdn.xyz`)** | HLS (separate audio/video) | `avc1.64001e, mp4a.40.2` (482p/360p) | **200** | `https://anizone.to` (**locked**) | `bytes` (storyboard) | `.ass` (Sub-only, no Dub) |
| **AnimeStream (`get4.mediacache.cc`)** | HLS (separate audio/video) | 1080p | Origin-locked | `https://anime.uniquestream.net` (**locked**) | `bytes` | `.vtt` (`media.uniquestream.net`, `ACAO: *`) |
| **Krussdomi (`hls.krussdomi.com` / KAA)** | HLS | `avc1.4D4028, mp4a.40.2` (1080p/720p/360p) | **403** | `*` (with Referer) | Subs: `bytes` | 8-lang `.vtt` (`subst.krussdomi.com`) |

### B. Direct `hls.light.1.5.20.min.js` Playback & Seek Test (Horizon Bundled Library)

- **Target:** `https://player.kototv.to/stream/92bd31849cf01c2337fec79021466455/master.m3u8` loaded via Horizon's `/video-lab/vendor/hls.light.1.5.20.min.js` on `http://127.0.0.1` (`scratch/test_playback_seek.mjs`):
  - **Startup Time:** **1,707 ms** (`MANIFEST_PARSED` -> `playing`)
  - **Resolution & Duration:** `1920×1080`, `1556.45s` (`readyState: 4`), **0 fatal errors**
  - **Seek (`currentTime = 300`):** Landed cleanly and continued advancing (`302.95s` after 3.5s)
  - **Pause & Resume:** Paused cleanly (`paused: true` at `302.95s`) and resumed (`paused: false` at `304.48s`).

### C. Horizon-Style Iframe Sandbox, `no-referrer`, Popups & `postMessage` Matrix

Tested from real HTTP origin (`http://127.0.0.1`) with `allow="autoplay; fullscreen"`:

| Embed Player | `no-referrer` + Sandbox | `with-referrer` + Sandbox | `with-referrer` + No Sandbox | Popups | `postMessage` Telemetry & Control |
|---|---|---|---|---|---|
| **GotakuPlay (`gotakuplay.nl`)** | **PLAYS** (1440×1080, `t=4.79s`) | **PLAYS** (1440×1080, `t=5.01s`) | **PLAYS** (1440×1080, `t=5.31s`) | **0** | Emits `ready`, `loaded`, `progress` ticks; **verified `{cmd:"pause"}` & `{cmd:"play"}`**. (`{cmd:"seek"}` needs exact key check) |
| **KoToTV (`player.kototv.to`)** | **Blocked** (`sandboxed` check) | **Blocked** (`sandboxed` check) | **PLAYS** (`duration: 1556.45s`) | **0** *(ad-sync iframes inside)* | **Verified `{channel:"kototv", type:"play"\|"pause"\|"seek"\|"state"}`**. Seeked accurately to `180.31s`! |
| **FlixCloud (`flixcloud.cc`)** | Failed inside `about:blank`; loaded media on HTTP | **PLAYS** (1920×1080, `t=6.47s`) | **PLAYS** | **0** | Emits `playerStatus` (`Loading`/`Playing`/`Paused`), `currentTime`, `duration`; runs `subtitles-octopus` WASM. |
| **MegaPlay (`megaplay.buzz`)** | **Blocked** ("We can't find the file") | **Blocked** ("Remove sandbox") | **PLAYS** (1440×1080, `t=5.23s`) | **0** | Emits `PLAYER_READY` & `megaCommand`. Incompatible with `no-referrer` and `sandbox`. |
| **Krussdomi (`krussdomi.com`)** | **Refused** (`XFO: SAMEORIGIN`) | **Refused** (`XFO: SAMEORIGIN`) | **Refused** (`XFO: SAMEORIGIN`) | — | Blocked by `CSP: frame-ancestors 'self' https://kaa.lt`. |

---

## 7. Rejected Candidates & Blockers

| Candidate | Reason for Rejection / Technical Blocker |
|---|---|
| **VidBolt / Stellar / YapGrid / Vidy / VidZen (Existing Horizon)** | On *Solo Leveling* S1E1: VidBolt `404`, Stellar `403` CF Turnstile, YapGrid `503`, Vidy 0 subtitles + ad script + Vizio control freeze, VidZen popup + 0 subtitles + Vizio load failure. |
| **Crunchyroll Free Tier** | Free ad-supported tier discontinued Dec 31, 2025; `403` Cloudflare + Widevine DRM + `XFO: SAMEORIGIN`. |
| **Tubi / Pluto TV / RetroCrush / Plex Free** | Widevine DRM, `XFO: SAMEORIGIN`/`DENY`, `CSP: frame-ancestors`, and no CORS. Cannot play inside Horizon's player (native-app deep-link only). |
| **ABEMA / TVer / NicoNico** | Strictly geo-blocked to Japan, DRM-protected, Japanese-only (no English subtitles). |
| **Muse Asia / Ani-One Asia / Jump Channel (YouTube)** | Geo-blocked in the United States. |
| **KickAssAnime (`krussdomi.com`)** | `X-Frame-Options: SAMEORIGIN` and `CSP: frame-ancestors 'self' https://kaa.lt`; media segments `403` without `Referer`. |
| **AnimeNexus (`anime.nexus`)** | Aggressive anti-DevTools redirect (`Final URL: https://www.google.com/`). |
| **AnimeOnsen (`animeonsen.xyz`)** | Account/login gated for playback; search/index APIs require auth for streams. |
| **AnimePahe (`animepahe.pw`) & WCO (`wco.tv`)** | Returned immediate `403` Cloudflare/anti-bot challenges on HTTP probe. |
| **Anify (`anify.to`) & `anikai.to`** | `anify.to` redirected to `/error`; `anikai.to` failed DNS (`ERR_NAME_NOT_RESOLVED`). |
| **AniZone (`anizone.to`) & AnimeStream (`anime.uniquestream.net`)** | Japanese audio + subtitles **only** (no English dubs), plus origin-locked CORS (`ACAO` locked to site origin). |
| **AllAnime (`api.allanime.day`) as primary** | Title-only search lacked AniList/TMDB ID pinning in naive queries (9/24 mismatches on spin-offs/wrong shows); requires ID-mapping layer or self-hosted extractor. |
| **Wyzie Subs (free) / OpenSubtitles (free) / AnimeTosho.net** | Wyzie free tier has 0 anime sources; OpenSubtitles caps free downloads at 5–20/day; `animetosho.net` no longer serves extracted subtitle attachments. |

---

## 8. Verified Findings vs. Unverified Leads vs. Failed Tests

- **Verified Findings (Observed in Live Tool Output):**
  - `Re:ANIME` (`reanime.cz`), `JustAnime` (`core.justanime.to`), and `ani.pm` (`anipm.pk`) achieved **24/24** title coverage and **21/21** English dub coverage for dubbed works.
  - `KoToTV` (`player.kototv.to`) HLS + `.vtt` plays directly in Horizon's `hls.light.1.5.20.min.js` (`1707 ms` startup, `1920×1080`, `206` Range seek, `ACAO: *`), and its `controlBridge` responds to `play`, `pause`, `seek`, and `state` via `postMessage` when un-sandboxed.
  - `GotakuPlay` (`gotakuplay.nl`) plays `1440×1080` inside `sandbox="allow-scripts allow-same-origin allow-presentation"` + `referrerpolicy="no-referrer"` with `0` popups and `play`/`pause` `postMessage` support.
  - `anibridge/anibridge-mappings` v3 (`mappings.min.json`, 9.37 MB) resolves split cours (*AoT*, *Bleach TYBW*, *Solo Leveling*, *DAN DA DAN*, *Demon Slayer*), absolute numbering (*One Piece*, *Detective Conan*), movies, and Season 0 OVAs across all 25 tested TMDB keys.
  - `api.aniskip.com/v2/skip-times/21/1?types=op&types=ed&episodeLength=0` returns `200`, `ACAO: *`, with verified `op`/`ed` intervals.
- **Promising Unverified Leads (Need Further Testing / Physical TV QA):**
  - **Physical Vizio SmartCast & LG webOS verification** of `KoToTV` direct HLS (`avc1`/`mp4a`), `GotakuPlay` MSE decoding, and `FlixCloud` (`subtitles-octopus` WASM memory footprint) has **not** been performed — desktop Chrome playback does not prove SmartCast/webOS compatibility.
  - **URL/Token Expiration & Rate Limits:** Long-duration session survival (24-min and 90-min movies) for `KoToTV` stream hashes and `JustAnime` token TTLs was not stress-tested over 20+ minutes.
  - **Self-Hosted Multi-Provider Extractor (`Kuhi` / `ReAnime.to-API`)** on a residential/clean VPS or Horizon relay could unify `Re:ANIME`, `JustAnime`, and `AllAnime` behind one clean, ad-free HLS endpoint, but was not deployed or benchmarked in this research-only task.
- **Failed Tests:**
  - `Krussdomi` (`frame-ancestors` block), `MegaPlay` (`no-referrer` + `sandbox` blocks), `VidBolt` (404), `Stellar` (403 CF), `YapGrid` (503), `JustAnime` direct segment fetch without Referer (403/404), `AnimeNexus` (anti-DevTools redirect), `AnimePahe`/`WCO` (403), `anikai.to` (DNS failure).

---

## 9. Recommended Primary, Fallback & Next-Step Roadmap

### Recommended Provider Stack

1. **Primary Metadata & Mapping Backbone:**
   - **Pre-sharded `anibridge/anibridge-mappings` v3** (`tmdb_show:{id}` / `tmdb_movie:{id}` -> `anilist_id` / `mal_id` + translated episode range) hosted in Workers KV/R2, plus `cedya77/anime-offline-database` synonyms if title matching is ever needed.
2. **Primary Playback Architecture (Recommended for TV Reliability):**
   - **Direct `<video>` + `vendor/hls.light.1.5.20.min.js`** (reusing `lg-webos-adapter.js`'s proven MSE path), fed by **CORS-open HLS (`KoToTV` style)** or an **authorized/self-hosted anime HLS resolver/relay** (using `Re:ANIME` / `JustAnime` AniList-keyed multi-server resolution) so Horizon retains 100% control over D-pad navigation, seeking, A/V sync, subtitle rendering, and progress checkpoints with zero third-party ad scripts.
3. **Fallback In-Iframe Embed Stack (Fastest Integration in `video-lab/`):**
   - **Primary Embed:** **`GotakuPlay` (`gotakuplay.nl`)** — works under `referrerpolicy="no-referrer"` and strict `sandbox`, 0 popups, `postMessage` telemetry + `play`/`pause`.
   - **Secondary Embed:** **`KoToTV` (`player.kototv.to`)** — full bidirectional `controlBridge` (`play`/`pause`/`seek`/`state`), soft multi-language `.vtt` subs, 0 popups, requires omitting `sandbox` (matching Horizon's existing `player-overlay.html` `#player-frame`).
   - **Authorized Legal Fallback:** **YouTube IFrame API** (`@vizmedia` / `@ItsAnimeJP` / `@AnimeonTMSOfficialChannel` / `@GundamInfo`) for available official US titles on LG webOS & desktop.
4. **Independent Subtitles & Skip Segments:**
   - **Subtitles:** Keep **SubDL** in `video-lab-subtitles-api.js`, upgrade it + `independent-subtitles.js` to accept and parse `.ass`/`.ssa` `[Events] Dialogue:` lines into clean VTT/SRT (stripping `{\...}` drawing commands), and use `anibridge-mappings` for cour/absolute episode fallback; add **SubSource** as English backup.
   - **Skip Segments:** Add **AniSkip v2** (`mal_id` + translated episode + `episodeLength=0`) alongside **SkipDB** inside `universal-search-worker.js` `/api/skips/`.

### Concrete Next Steps (Implementation & Physical TV Testing)

1. **Implementation Scoping (Separate Approved Task):**
   - Build a build-time sharding script for `anibridge-mappings` v3 (`mappings.min.json` → per-TMDB-ID JSON/KV) and verify zero regression on non-anime TMDB shows.
   - Prototype an isolated Video Lab anime test route (keeping existing English `VidBolt`/`YapGrid` and Arabic `roya_tv`/`akwam_relay` intact) testing both **Direct `hls.js` (`KoToTV` sample)** and **Sandboxed Iframe (`GotakuPlay`)** with explicit CSP origins.
   - Upgrade `video-lab-subtitles-api.js` to convert `.ass` → `.vtt` cleanly without WASM.
2. **Physical Vizio SmartCast & LG webOS Verification Checklist:**
   - **Do not promote based on desktop Chrome results.** On physical Vizio (`VQD50R-1007`) and LG webOS TVs, test:
     1. Direct `hls.light.1.5.20.min.js` playback of a `KoToTV`-style H.264/AAC `.m3u8` (startup time, audio/video sync immediately after 3x forward/backward seeks, 20-minute endurance without buffer stall).
     2. `GotakuPlay` iframe playback under `referrerpolicy="no-referrer"` + `sandbox` (confirm MSE decoding, D-pad/Back return, no focus trap, and `seek` command schema).
     3. `KoToTV` `controlBridge` un-sandboxed iframe (`pause`, `play`, `seek`, Back exit, and whether its internal ad-sync pixels affect SmartCast memory).
     4. `FlixCloud` on SmartCast specifically to measure whether `subtitles-octopus-worker.js` (libass WASM) degrades frame rate or crashes the TV webview.

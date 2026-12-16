# Horizon — Alternative Native Trailer Providers Research

**Date:** 2026-12-15  
**Scope:** Independent evaluation of non-YouTube trailer databases, hosting platforms, and APIs for free production use, broad Movie + TV coverage, direct native H.264/AAC MP4 or HLS playback, `<400 ms` URL retrieval, no mandatory embedded player/branding, and TMDB/IMDb ID matching. Research only; no code changes, commits, pushes, or deployments.

---

## 1. Executive Verdict

**Core Finding:** **No single third-party trailer provider satisfies all Horizon requirements simultaneously.** Across both English-language and Simplified Chinese developer ecosystems, free public APIs almost universally return **YouTube IDs** (e.g., TMDB, KinoCheck, Trakt, Simkl) or enforce **mandatory branded iframe players** (Dailymotion free tier), whereas providers that syndicate raw direct MP4/HLS streams at scale (**MovieGlu production**, **Internet Video Archive / IVA**, **VideoDetective**, **Fabric Origin / Fandango / Rotten Tomatoes**, **IMDb AWS Data Exchange**) require **paid commercial/B2B licensing** or explicitly prohibit unauthenticated scraping.

- **Only viable free, authorized non-YouTube direct MP4 supplement:** **Apple iTunes Search API (`itunes.apple.com/search` `previewUrl`)** — officially public without an API key, returns direct unencrypted H.264/AAC `.m4v`/`.mp4` or `.m3u8` streams on `video-ssl.itunes.apple.com` / `mzstatic.com` for both iTunes movies and TV shows, with no embedded player or branding. However, it fails **TMDB/IMDb ID lookup**, enforces a **~20 calls/min IP rate limit**, and covers only iTunes Store catalog titles.
- **Disqualified on Requirements (Explicitly Documented Below):**
  - **Trial/Paid Only:** MovieGlu (75-request / 1-country evaluation cap; mock-only sandbox; movie-only), IVA, VideoDetective, Fandango / Rotten Tomatoes / Fabric Origin, IMDb AWS Data Exchange.
  - **ToS / Scraping / Anti-Bot Blocked:** Unofficial IMDb GraphQL (`caching.graphql.imdb.com`), Douban (`vt1.doubanio.com` Referer-locked + deprecated v2 API), Mtime (`api-m.mtime.cn` deprecated/403), Maoyan (signed mobile API), Trailer Addict (legacy XML API unmaintained/broken), `uts-api.itunes.apple.com` / `hd-trailers.net` scrapers.
  - **Embed-Mandated on Free Tier:** Dailymotion (raw `stream_h264`/`stream_hls` requires paid Edge/Partner tier on owned videos; free tier mandates `geo.dailymotion.com` iframe + `player_id`).
  - **YouTube-ID-Only (Excluded per Constraint):** KinoCheck (`youtube_video_id`), TMDB (`/videos`), Trakt, Simkl, TheTVDB.

**Strategic Conclusion:** Because Horizon holds written authorization from YouTube ([youtubeVerbal.png](file:///Users/alialanbari/vizio-home-prototype/artifacts/youtubeVerbal.png)) for direct MP4 trailers and already proved sub-450 ms player resolution via [TRAILER_RESOLVER_COMPATIBILITY_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/TRAILER_RESOLVER_COMPATIBILITY_RESEARCH.md), **YouTube resolved via a fixed hybrid `YouTube.js` + persistent `yt-dlp` daemon remains vastly superior** in coverage, TMDB-keyed matching, and authorization clarity than any alternative provider investigated here. **Apple iTunes `previewUrl`** can be tested strictly as a narrow, zero-cost supplemental source for iTunes-listed titles if a YouTube-independent fallback is still desired.

---

## 2. English-Language Research Findings

Independent English searches across official API docs, GitHub repositories, Kodi/Plex/Jellyfin ecosystems, Reddit (`r/MediaServer`, `r/Addons4Kodi`, `r/learnprogramming`), and Stack Overflow established:

### 2.1 Prioritized Platforms
1. **IMDb (Official AWS Data Exchange vs. Unofficial `caching.graphql.imdb.com` / `imdb-video.media-imdb.com`):**
   - **Official Access:** IMDb's supported programmatic API is hosted on **AWS Data Exchange** (requires paid subscription, `x-api-key`, and AWS SigV4 signing) and focuses on metadata/ratings—not free public trailer video streaming.
   - **Unofficial Extraction (Documented in GitHub/Stack Overflow):** Community scripts query `graphql.prod.api.imdb.a2z.com` (`TitleVideoGallerySubPage`) or `caching.graphql.imdb.com` (`TitleVideos` persisted query) using `tt...` IMDb IDs, then parse Next.js `__NEXT_DATA__` / `videoPlaybackData.video.playbackURLs` from `https://www.imdb.com/video/vi.../` to obtain direct `.mp4` and `.m3u8` URLs on `imdb-video.media-imdb.com` (CloudFront).
   - **Access & Reliability Barriers:** Scraping internal GraphQL endpoints violates IMDb's Terms of Use. Endpoints sit behind **CloudFront + AWS WAF** (IP rate rules, JS/CAPTCHA challenges returning `403`/`429`). Signed CloudFront URLs (`Expires`, `Signature`, `Key-Pair-Id`) are short-lived and lack permissive CORS headers (breaking XHR/HLS.js in browsers without a server proxy, even if `<video src>` skips CORS preflight).
2. **Rotten Tomatoes & Fandango (and Vudu / Fandango at Home):**
   - **Access:** Neither Rotten Tomatoes nor Fandango offers a free public trailer API. Official data and video assets require commercial Fandango partner agreements or paid **Fabric Origin** enterprise subscriptions (`[DOCUMENTED - Fabric/RT]`).
   - **Technical Reality:** Public pages mix YouTube embeds, Comcast **ThePlatform** (`theplatform.com`), and **JW Player** (`jwplayer().setup`). Fandango at Home / Vudu free-with-ads streams use DASH/HLS with studio syndication controls; scraping violates ToS and lacks clean TV + ID-mapped direct MP4 delivery.
3. **MovieGlu (`movieglu.com`):**
   - **Access:** **Not free for production.** Free credentials are strictly limited to an **Evaluation API key** (**75 total requests**, **1 country** only) and a **Sandbox key** (up to 10,000 requests returning **static mock data only**) (`[DOCUMENTED - MovieGlu Docs]`). Production requires commercial pricing quotes.
   - **Technical Reality:** `GET trailers/?film_id=...` *does* return direct CDN `.mp4` URLs (`film_trailer` in `"high"`/`"med"` quality on CloudFront) and `GET filmDetails` exposes `imdb_title_id` (`tt...`, replacing deprecated `imdb_id`), **but MovieGlu covers theatrical cinema releases/showtimes only—no TV series coverage**.
4. **Dailymotion (`api.dailymotion.com` & `Dailymotion-Pro-Services/Stream-URL`):**
   - **Access & ToS:** Official API v2 (`https://api.dailymotion.com/v2/videos/{id}`) is free with OAuth2 for metadata/embeds, **but Dailymotion mandates their official Player SDK or `geo.dailymotion.com` iframe with a registered `player_id`** (displaying player UI/ads/branding). Programmatic raw stream retrieval (`POST /v2/videos/{id}/streams`, `stream_h264_url`, `stream_hls_url`) is restricted to **paid Edge/Partner accounts** for the partner's own videos (`[DOCUMENTED - Dailymotion Docs]`), supporting IP-locked short-TTL URLs or `no_expire`/`no_ip_lock` partner flags.
   - **Unofficial Extraction:** Scraping `/player/metadata/video/{id}` violates ToS, returns rotating tokened URLs, has no TMDB/IMDb ID mapping, and lacks comprehensive studio trailer coverage.
5. **Trailer Addict (`api.traileraddict.com`):**
   - **Status:** Legacy XML API (`api.traileraddict.com`) is unmaintained/deprecated; API key registration is unresponsive and uptime monitoring flags it as inactive (`[COMMUNITY FINDING]`).
   - **Technical Reality:** Movie-centric (poor TV coverage), does not officially serve raw `.mp4` URLs (embed-focused), and community scrapers break frequently.

### 2.2 Independently Discovered English Candidates
- **Apple iTunes Search API (`https://itunes.apple.com/search` & `/lookup`):**
  - Officially public, **free without an API key**, documented rate limit of **~20 calls/min per IP** (Enterprise Partner Feed available for larger catalogs).
  - Supports `entity=movie`, `entity=tvSeason`, `entity=tvEpisode`, returning `previewUrl` (unencrypted 30–90 s H.264/AAC `.m4v`/`.mp4` or `.m3u8` on Apple CDNs; FairPlay DRM applies only to full paid media).
  - **Gap:** Zero TMDB or IMDb ID indexing—requires fuzzy `term` (title + year) matching.
- **KinoCheck API (`https://api.kinocheck.com/`):**
  - Free (1,000 req/day default, free API key + free commercial scale-up), covers Movies + Shows, and indexes natively by `tmdb_id` and `imdb_id`. **Disqualified here** because its `Video` resource returns `youtube_video_id` rather than direct MP4/HLS streams.
- **Internet Video Archive (IVA) & VideoDetective (and Plex `metadata.provider.plex.tv`):**
  - Both IVA (`iva://api.internetvideoarchive.com/2.0/DataService/VideoAssets(...)`) and VideoDetective serve direct MP4/HLS Hollywood Movie+TV trailers—**but strictly under paid B2B enterprise contracts** (Plex's IVA integration requires Plex Pass / closed auth).
- **HD-Trailers.net / `Theryston/trailers-api` / Apple `uts-api.itunes.apple.com`:**
  - Unofficial scrapers (Apple replaced legacy `trailers.apple.com` static feeds with HLS on `uts-api`, requiring `ffmpeg` remuxing for MP4 and lacking ID lookup).
- **AlloCiné (Webedia) & Metacritic (GameSpot/CBS):**
  - AlloCiné requires Webedia developer approval and focuses on French-market audio/subtitles; Metacritic has no official trailer API (only community scrapers hitting GameSpot/CBS MP4 CDNs with sparse TV coverage).
- **Internet Archive (`archive.org`) & Wikimedia Commons & Vimeo:**
  - Archive.org and Wikimedia provide free, direct unbranded MP4s, but lack modern commercial film/TV catalogs. Vimeo API restricts progressive file links (`files`) to paid accounts' own uploaded videos.
- **TMDB / Trakt / Simkl / TheTVDB / JustWatch / FilmAffinity:**
  - Metadata/YouTube-key APIs only (or no public API / no direct video streams).

---

## 3. Simplified Chinese-Language Research Findings

Independent Simplified Chinese searches across GitHub Chinese repositories, Gitee, V2EX, 知乎 (Zhihu), CSDN, 博客园 (cnblogs), and Kodi/Emby/Jellyfin Chinese communities surfaced distinct platforms and caveats:

1. **豆瓣电影 (`api.douban.com` / `frodo.douban.com` / `vt1.doubanio.com`):**
   - Early Douban Movie API v2 (`api.douban.com/v2/movie/subject/{id}`, historically queried via legacy keys like `0b2bdeda43b5688921839c8ecb20399b` and documented in `shichunlei/-Api`) returned `trailers[].resource_url` pointing directly to `vt1.doubanio.com/.../*.mp4`.
   - **Current Reality (2024–2026 Chinese Dev Consensus):** Official v2 public access has been **shut down/heavily throttled**; developers now scrape web pages or reverse-engineer mobile **Frodo API** (`frodo.douban.com`, requiring app keys/UA). Worse, `vt1.doubanio.com` MP4 URLs embed **timestamped signatures** and enforce strict **`Referer: https://movie.douban.com/`** checks (`403 Forbidden` on direct `<video src>` playback from third-party origins without a reverse proxy), and trailers are mostly Chinese-subtitled/dubbed with China-centric CDN routing.
2. **时光网 (`api-m.mtime.cn`), 猫眼 (`MaoYanApi`), and 1905 (`m.1905.com`):**
   - Historically `https://api-m.mtime.cn/Movie/Video.api?movieId=...` returned direct `url` / `highUrl` `.mp4` trailers, and Maoyan returned `videoList` `.mp4`s on `pipi.cn`/`maoyan.com`. Chinese community status checks (2024–2026) confirm **`api-m.mtime.cn` is largely discontinued / returns `403`** (`X-MTime-Mobile-CheckValue` signature enforcement), while Maoyan enforces mobile signing/anti-scraping and lacks Western TV series coverage.
3. **Kodi `plugin.video.imdb.trailers` (`gujal00`) & Emby/Jellyfin `MetaTube` (`.strm` Pattern):**
   - Chinese HTPC threads (V2EX, 知乎) rely on **`gujal`'s `plugin.video.imdb.trailers`** (`action=play_id&imdb=tt...`) to resolve IMDb `playbackURLs` directly by IMDb ID without YouTube—confirming technical capability (`mp4`/HLS) while reinforcing that it operates as an **unofficial web/GraphQL scraper** subject to IMDb HTML/WAF churn.
   - Emby/Jellyfin users use **`MetaTube` (`jellyfin-plugin-metatube`)** to generate tiny `<100`-byte `.strm` redirect files pointing to non-YouTube MP4/HLS streams, validating that zero-proxy direct stream URLs work cleanly on TV players when the upstream CDN allows direct Range requests without `Referer` locks.
4. **Apple iTunes `previewUrl` (`itunes.apple.com/search`) in Chinese Blogs:**
   - CSDN and GitHub Chinese guides confirm `previewUrl` works without auth across regional storefronts (`country=US`/`CN`) returning direct `.m4v`/`.mp4` or `.m3u8` clips, while noting Apple's migration of full Apple TV+ streams to multi-track HLS (`devstreaming-cdn.apple.com`).

---

## 4. Candidate Comparison Matrix

| Provider | Free Prod Access | Movie + TV Coverage | Direct MP4 / HLS (No Iframe/Branding) | Retrieval `<400 ms` | Vizio H.264/AAC | TMDB / IMDb ID Match | Verdict |
|---|---|---|---|---|---|---|---|
| **Apple iTunes Search API (`previewUrl`)** | **Yes** (~20 req/min IP cap; free EPF) | **Moderate-High** (iTunes Store Movies + TV; misses platform exclusives) | **Yes** (`.m4v`/`.mp4` or `.m3u8`, unencrypted previews) | **~120–300 ms** `[ESTIMATED]` | **Yes** (H.264/AAC) | **No** (title + year search only) | **#1 Free Authorized Supplemental** |
| **Internet Archive / Wikimedia Commons** | **Yes** | **Very Low** (public domain / retro only) | **Yes** (`.mp4`) | **~150–350 ms** `[ESTIMATED]` | **Mixed** (often needs codec filter) | **No** | **#2 Authorized Niche Only** |
| **IMDb (Unofficial GraphQL `playbackURLs`)** | **No** (ToS prohibits scraping; official AWS API is paid) | **Highest** (Movies + TV) | **Yes** (`imdb-video.media-imdb.com` MP4/HLS) | **~150–450 ms** (1-hop) / **~400–800 ms** (2-hop) | **Yes** (MP4) | **Yes** (`tt...` native) | **Disqualified (ToS / AWS WAF `403`)** |
| **MovieGlu (`GET trailers`)** | **No** (75-req eval; mock sandbox; paid prod) | **Movies Only** (no TV) | **Yes** (CloudFront `.mp4`) | **<400 ms** `[ESTIMATED]` | **Yes** | **Yes** (`imdb_title_id`) | **Disqualified (Not Free / No TV)** |
| **Dailymotion (`api.dailymotion.com`)** | **No** (raw streams require paid Edge tier) | **Low-Moderate** (inconsistent) | **No on Free Tier** (iframe + `player_id` mandated) | N/A | N/A | **No** | **Disqualified (Embed Mandated / Paid Streams)** |
| **Douban / Mtime / Maoyan** | **No** (v2/mtime deprecated; Frodo/Maoyan unofficial) | **Moderate** (Chinese-subbed/theatrical bias) | **Broken Direct** (`vt1.doubanio.com` `Referer` lock -> `403`) | ~200–500 ms (if unblocked) | **Yes** (MP4) | Partial (Douban) | **Disqualified (Deprecated / `Referer` `403`)** |
| **Rotten Tomatoes / Fandango / IVA / VideoDetective** | **No** (paid enterprise B2B) | High (IVA/RT) | Enterprise-only | N/A | N/A | Enterprise-only | **Disqualified (Paid B2B Only)** |
| **Trailer Addict (`api.traileraddict.com`)** | **Deprecated / Dead** | **Poor TV** | **No** (broken/embed-centric) | Unreliable | N/A | Legacy IMDb | **Disqualified (Deprecated)** |
| **KinoCheck / TMDB / Trakt / Simkl** | **Yes** | **Highest** | **No** (`youtube_video_id` only) | `<200 ms` | N/A | **Yes** | **Excluded (YouTube IDs Only)** |

---

## 5. Ranked Candidates & Proof-of-Concept Testing Plans

Only **2 candidates** pass the *authorized free production + no mandatory embed + direct MP4/HLS* gate, and both carry serious coverage/ID-matching caveats. A 3rd candidate (**MovieGlu**) is included below solely if Horizon wishes to benchmark its paid B2B latency via its 75-request Evaluation key; **ToS-violating scrapers (IMDb GraphQL, Douban, Dailymotion unofficial)** are **not** recommended for production PoCs.

### Rank 1 (Supplemental Only): Apple iTunes Search API (`previewUrl`) + TMDB Title/Year Matcher
- **Why #1 Among Non-YouTube Free Sources:** Only officially public, zero-key, non-DRM direct MP4/M4V/HLS endpoint covering both commercial movies and TV seasons without branding or iframes.
- **Key Risks:**
  1. **No TMDB/IMDb ID index:** Matching by title + release year risks wrong-title trailers on remakes/homonyms.
  2. **20 req/min per-IP rate limit:** Requires caching resolved `{ titleId -> previewUrl }` and coalescing hero browsing requests (must not fire unthrottled on every D-pad move).
  3. **Catalog & duration limits:** Missing Netflix/Max/Apple TV+ exclusives not sold on iTunes Store; clips are 30–90 s previews.
- **Minimal PoC Testing Plan:**
  1. **Query Latency & Match Accuracy:** Test 20 Horizon Watch titles (10 movies, 10 TV series, including *Dune: Part Two*, *The Batman*, *The Last of Us*, *Severance*) against `https://itunes.apple.com/search?term=<title>&entity=movie|tvSeason&country=US&limit=5`. Measure HTTP RTT (`<400 ms` target), `previewUrl` presence rate, and title/year match accuracy against TMDB metadata.
  2. **Stream & Vizio Codec Check:** Fetch `previewUrl` headers (`HEAD` or `Range: bytes=0-511`) to confirm container (`.m4v`/`.mp4` vs `.m3u8`), `Access-Control-Allow-Origin`, `Referer` tolerance, and H.264 (`avc1`) + AAC (`mp4a`) decode in Chrome, WebKit, and Vizio `<video>` (note: `.m4v` plays natively as ISO-BMFF MP4 if unencrypted, which must be verified on physical Vizio SmartCast).
  3. **Expiration Check:** Re-test resolved `previewUrl`s after 1 h, 6 h, and 24 h to measure CDN URL TTL.

### Rank 2 (Archival / Public-Domain Niche): Internet Archive Metadata API (`archive.org`)
- **Why #2:** Completely free, no rate-limit wall comparable to Apple's 20/min, direct unbranded H.264/AAC `.mp4` downloads, zero expiration.
- **Key Risk:** Near-zero coverage of modern studio movies or contemporary TV series; useful only if Horizon adds a classic/public-domain collection.
- **Minimal PoC Testing Plan:** Query `https://archive.org/advancedsearch.php?q=mediatype:movies+AND+subject:trailers&output=json` + `/metadata/{identifier}` for 10 classic public-domain titles; verify `H.264` `.mp4` availability, resolution latency, and `<video>` playback in Chrome/WebKit.

### Rank 3 (Benchmark-Only / Commercial Licensing Check): MovieGlu Evaluation Key (`movieglu.com`)
- **Why Listed:** Explicitly prioritized in the prompt; returns direct CloudFront `.mp4` URLs and supports `imdb_title_id` lookup for movies—worth benchmarking **only** if Horizon ever considers paid theatrical-only licensing. Fails free-production and TV-coverage requirements.
- **Minimal PoC Testing Plan:** Register 1 Evaluation key (75-req limit, US region), run `GET filmShowTimes`/`filmDetails` + `GET trailers/?film_id=...` on 5 recent theatrical films, measure total lookup latency (`<400 ms` check), inspect CloudFront `.mp4` codec (`avc1`/`mp4a`) and URL expiration, and record exact commercial quote terms for Horizon's volume.

---

## 6. Direct Source Links

### English Sources
- Apple iTunes Search API (`itunes.apple.com/search`): https://itunes.apple.com/search
- MovieGlu Developer Portal: https://developer.movieglu.com/
- Dailymotion Developer Portal & Pro Stream-URL Reference: https://developers.dailymotion.com/ and https://github.com/Dailymotion-Pro-Services/Stream-URL
- KinoCheck API: https://api.kinocheck.com/
- IMDb Developer Portal (AWS Data Exchange): https://developer.imdb.com/
- Fabric Origin (Rotten Tomatoes / Fandango Data): https://www.fabricdata.com/
- TMDB API: https://developer.themoviedb.org/
- `Theryston/trailers-api`: https://github.com/Theryston/trailers-api
- `Gujal00` Kodi `plugin.video.imdb.trailers`: https://kodi.tv/
- HD-Trailers.net: https://www.hd-trailers.net/
- Internet Archive: https://archive.org/

### Simplified Chinese Sources
- `shichunlei/-Api` (豆瓣电影 / 时光网历史接口文档): https://github.com/shichunlei/-Api
- `maxlasting/movie-trailer-api-server` (Node.js 预告片服务): https://github.com/maxlasting/movie-trailer-api-server
- `xhconceit/MaoYanApi` (猫眼接口开源参考): https://github.com/xhconceit/MaoYanApi
- `alchaincyf/douban-movie-assistant` (豆瓣电影助手): https://github.com/alchaincyf/douban-movie-assistant
- `jellyfin-plugin-metatube` (`.strm` 非 YouTube 预告片方案，GitHub 搜索项目名 `jellyfin-plugin-metatube`)
- `Emby.Plugins.Douban` (豆瓣刮削插件，GitHub 搜索项目名 `Emby.Plugins.Douban`)
- Horizon Internal Context:
  - [youtubeVerbal.png](file:///Users/alialanbari/vizio-home-prototype/artifacts/youtubeVerbal.png)
  - [TRAILER_RESOLUTION_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/TRAILER_RESOLUTION_RESEARCH.md)
  - [TRAILER_RESOLVER_COMPATIBILITY_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/TRAILER_RESOLVER_COMPATIBILITY_RESEARCH.md)

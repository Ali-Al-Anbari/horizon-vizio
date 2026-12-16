# Horizon — Deep Research: Ultra-Fast YouTube Media Resolution

**Date:** 2026-12-15  
**Scope:** Research-only architectural, protocol, and latency investigation for Horizon hero trailer resolution targeting combined H.264/AAC MP4 playback on Vizio SmartCast TVs, Chrome, and WebKit. No production files, experiments, or repositories were modified.

---

## 1. Executive Summary & Root-Cause Diagnosis

Horizon's current baseline in [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs) and [run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs) achieves **~3.26 s warm playback** (dominated by an intentional **3,000 ms** dwell timer in `run-hero-trailer-lab.mjs`) but suffers **3.65–11.40 s cold playback** due to **3.15–3.44 s URL resolution**, **0.32–5.29 s URL validation**, and **0.75–0.82 s JavaScript challenge solving**.

Inspecting [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs#L18-L24) reveals that Horizon's cold bottleneck is almost entirely **self-inflicted process, AST-parsing, and synchronous-probing overhead**, not intrinsic YouTube API latency:

1. **Cold Subprocess Boot (`execFile("yt-dlp")`):** Every uncached title spawns a fresh Python interpreter and imports `yt_dlp` modules from scratch (~300–600 ms `[ESTIMATED]`).
2. **Synchronous `--check-formats` (`0.32–5.29 s` `[MEASURED - Horizon Benchmark]`):** Passing `--check-formats` forces `yt-dlp` to issue live HTTP probes to candidate `googlevideo.com` URLs synchronously before printing `%(url)j`, inflating cold tail latency up to 8.73 s combined resolution+validation.
3. **Cold Node.js AST Challenge Solving (`0.75–0.82 s` `[MEASURED - Horizon Benchmark]`):** Passing `--js-runtimes node` spawns a fresh Node process per resolution to parse YouTube's ~2.7 MB `base.js` using `yt-dlp-ejs` (`meriyah` parser + `astring` codegen) instead of reusing a persistent JS isolate or caching the compiled `n`/`sig` solver function keyed by player version hash.
4. **Sequential Multi-Client & HTML Scraping + Zero Connection Reuse:** `yt-dlp` fetches HTML/configs and queries multiple InnerTube clients sequentially over fresh DNS/TCP/TLS handshakes instead of reusing persistent HTTP/2 Keep-Alive connections to `POST /youtubei/v1/player`.

**Core Architectural Insight:** Because Horizon already enforces a **3,000 ms hero dwell** before `video.play()` ([run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs#L81)), reducing cold resolution + validation overhead by **≥80%** (from **3.47–8.73 s** down to **<700 ms**, ideally **150–450 ms**) places `mediaReady` and `<video preload="auto">` buffering completely *inside* the 3,000 ms dwell window—collapsing cold playback from **3.65–11.40 s** to **~3.26 s** (indistinguishable from warm cache).

**Two Critical Production Realities Uncovered During Research:**
1. **Cross-IP `ip=` Binding (`sparams`):** YouTube encodes the resolver's egress IP into `googlevideo.com` URLs (`ip=...` inside `sparams`). In loopback lab tests ([run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs)), the server and browser share an egress IP. In production, if Oracle Cloud VM (`129.213.139.127`) or a Cloudflare Worker resolves a URL and passes it to a Vizio TV on a residential ISP IP, `googlevideo.com` frequently rejects the TV's direct request with **HTTP 403 Forbidden** unless resolved from the same egress IP (LAN/client-adjacent) or relayed via Range proxy (e.g., Horizon's `$0` Oracle Always Free 10 TB/month egress capacity).
2. **Progressive H.264/AAC MP4 Reality (`itag 22` vs `itag 18`):** YouTube has deprecated/removed `itag 22` (720p progressive H.264/AAC MP4). **`itag 18` (360p H.264/AAC progressive MP4)** is the sole surviving combined MP4 format matching `b[ext=mp4][protocol=https][vcodec^=avc1][acodec^=mp4a]`, and YouTube increasingly gates or forces SABR streaming on certain clients (`android_vr`, `web`). For long-term reliability without sacrificing speed, combined MP4 (`itag 18`) should remain the primary zero-mux fast path, paired with a fallback strategy (multi-client fallback + optional H.264/AAC HLS via Horizon's existing `vendor/hls.light.1.5.20.min.js`).

---

## 2. Authorization Correspondence Review (`artifacts/youtubeVerbal.png`)

Inspection of [youtubeVerbal.png](file:///Users/alialanbari/vizio-home-prototype/artifacts/youtubeVerbal.png) shows an email addressed to `abdaliheb@gmail.com` signed *"Best regards, The YouTube Team"* stating:

> *"We officially give you permission to use our videos and mp4s to implement trailers into Horizon in any way you want."*

### Permitted vs. Unsupported / Unauthorized Access Boundaries

| Category | Classification | Technical & Operational Assessment |
|---|---|---|
| **Direct YouTube video & `googlevideo.com` MP4 usage for Horizon trailers** | **Permitted in Principle** (per `youtubeVerbal.png`) | Explicitly authorized by the correspondence for Horizon trailer implementation. Validates targeting `https://*.googlevideo.com` H.264/AAC MP4 streams directly for Horizon's unboxed `<video>` player. |
| **InnerTube (`youtubei/v1/player`) & `yt-dlp` / `YouTube.js` / `rustypipe` extraction** | **Permitted Intent, Technically Unwhitelisted** | `youtubeVerbal.png` is a cropped email screenshot with no provisioned YouTube Partner CMS feed, Data API stream endpoint, API whitelist token, or IP/BotGuard exemption. Automated YouTube edge systems still enforce `n`-parameter throttling, `signatureCipher`, PoToken/BotGuard, SABR rollouts, and datacenter IP rate limits. |
| **Self-hosted BotGuard / PoToken generation (`BgUtils` / `rustypipe-botguard`)** | **Technically Required on Datacenter IPs** | Needed to prevent automated `403` / *"Sign in to confirm you're not a bot"* rejections on Oracle/Cloudflare IPs until/unless formal technical API whitelisting is granted. |
| **Personal Google Account `cookies.txt` sharing in multi-user production** | **Unsupported / High Risk** | Exposes private Google credentials, risks account termination under automated traffic, and breaks when sessions rotate. Acceptable only for private local testing, never Horizon production. |
| **Third-party public Cobalt / Invidious / Piped / `yt-cipher` public endpoints** | **Unsupported / Unauthorized Dependency** | Relying on community-hosted free instances (`cobalt.tools`, `cipher.kikkia.dev`, public Piped/Invidious nodes) imposes traffic on third parties without SLA, hits shared rate limits (`10 req/s` on public `yt-cipher`), and fails closed. |
| **Widevine DRM circumvention / Paid scraping SaaS** | **Unauthorized / Out of Constraints** | Trailers are non-DRM; paid scraping APIs or residential proxy SaaS violate Horizon's `$0` free infrastructure constraint. |

---

## 3. English-Language Research Findings

The English-language research pass investigated GitHub repositories, PRs, issues, `dev.to` benchmarks, Reddit (`r/youtubedl`, `r/DataHoarder`), Hacker News, and streaming tooling ecosystems (`yt-dlp`, `LuanRT`, `ThetaDev`, `Lavalink`, `cobalt`, `Invidious`).

### 3.1 `yt-dlp` Bottlenecks & the EJS (`yt-dlp-ejs`) Architecture Shift
- **Why JS challenge solving now dominates cold latency:** Starting in late 2025, YouTube replaced simple obfuscation with complex `n`-parameter and signature (`sig`) transforms requiring full JS execution via `yt-dlp`'s **EJS (External JavaScript)** framework ([yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp), [yt-dlp/ejs](https://github.com/yt-dlp/ejs)).
- **The `meriyah` + `astring` AST bottleneck:** `yt-dlp/ejs` parses YouTube's ~2.7 MB `base.js` player script into an AST using `meriyah` and regenerates solver code with `astring`. In V8-based runtimes (**Deno**, **Node.js**), this completes in **~300–500 ms** (`[MEASURED - External Source]`, GitHub `yt-dlp` discussions), whereas naive **QuickJS** builds choke on large string concatenations in `astring` and can spike to tens of seconds.
- **CLI Spawn Penalty & Native Rust/SWC Breakthrough (`ahaoboy/ytdlp-ejs` & `ahaoboy/ytdlp-jsc`):** Developer `ahaoboy` replaced the JS `meriyah`/`astring` AST pass with **Rust + SWC** compiled into a <5 MB binary (`ytdlp-ejs`) and a zero-dependency Python plugin (`ytdlp-jsc`) embedding QuickJS (`rquickjs`). Measured relative runtime comparisons from `dev.to` / repo benchmarks (`[MEASURED - External Source]`):
  - `ytdlp-ejs` (SWC + embedded QuickJS): **1.00×** (fastest baseline)
  - Node.js: **~1.35× slower**
  - `ytdlp-jsc` (Python plugin wrapper): **~1.44× slower**
  - Bun: **~1.56× slower**
  - Deno: **~1.59× slower**
- **In-Process Caching:** `yt-dlp` persists extracted `youtube-sigfuncs.*` and `youtube-nsig.*` formulas to disk cache (`~/.cache/yt-dlp`) and memory when a `YoutubeDL` instance is reused. Spawning CLI subprocesses repeatedly pays Python startup + module import overhead every time; worse, `--check-formats` tests candidate streams synchronously over HTTP before returning output (`check_formats='selected'` restricts checks to matched formats, while `--no-check-formats` skips them completely).

### 3.2 Native InnerTube Libraries & Production Streaming Architectures
- **`LuanRT/YouTube.js` (`youtubei.js`) & `LuanRT/googlevideo`:** Full TypeScript InnerTube client using `fetch`/`undici` (HTTP/2 connection reuse) and `@bufbuild/protobuf`.
  - Reported method profiles (`[MEASURED - External Source]`, GitHub issues): `getBasicInfo()` completes in **~300–500 ms** (fetches player response without extra page/continuation calls), whereas `getInfo()` takes **~800 ms+**.
  - **Cloudflare Workers pitfall:** `UniversalCache(true)` in `YouTube.js` historically threw `TypeError: Invalid URL: innertube_session_data` on Cloudflare Workers because CF's Cache API requires valid URL keys; developers override cache with in-memory or Workers KV adapters.
- **`ThetaDev/rustypipe` & `rustypipe-botguard`:** Rust InnerTube client (moved to [Codeberg ThetaDev/rustypipe](https://codeberg.org/ThetaDev/rustypipe), mirror [TeamPiped/rustypipe](https://github.com/TeamPiped/rustypipe)) built on `tokio` + `reqwest`. To solve BotGuard without heavy latency, `rustypipe-botguard` runs a stripped-down embedded Deno/V8 + JSDOM environment and **saves/reloads V8 runtime snapshots** after initial BotGuard execution, cutting subsequent PO Token generation to sub-second latency.
- **`Brainicism/bgutil-ytdlp-pot-provider` (Node vs. Rust):** Built on [LuanRT/BgUtils](https://github.com/LuanRT/BgUtils). Originally a Node/Deno HTTP sidecar (`:4416`), later rewritten in **Rust** (`bgutil-ytdlp-pot-provider` crate using `rustypipe-botguard`). In HTTP server mode (`bgutil-pot-server`) with intelligent session/content-binding token caching, `/get_pot` reports **`0–few ms`** (`[MEASURED - External Source]`) on cache hits, avoiding per-request script spawn.
- **`lavalink-devs/youtube-source` & `kikkia/yt-cipher`:** Discord/Lavalink audio bots require sub-second cold stream resolution at scale. `youtube-source` iterates prioritized InnerTube clients (`MUSIC`, `ANDROID_VR`, `WEB`) and offloads `sig`/`n` deciphering to `kikkia/yt-cipher` (Deno/Bun/Node microservice caching player scripts by ID; a single instance handles **~10 req/s**, sufficient for **1,000+ concurrent players** `[MEASURED - External Source]`, with `IGNORE_SCRIPT_REGION=true` maximizing player-script cache hit rate).
- **Other Libraries Evaluated:**
  - **`kkdai/youtube` (Go):** Fast Go HTTP parsing (`net/http` connection reuse), good concurrency, but lags behind `yt-dlp`/`YouTube.js` on rapid cipher/SABR/PoT churn.
  - **`imputnet/cobalt`:** Multi-threaded `YouTube.js`/InnerTube backend; switched heavily toward HLS chunking and client rotation (`IOS`, `TV`, `VISIONOS`) to mitigate datacenter throttling/cutoff.
  - **`iv-org/invidious-companion`:** Replaced deprecated Python headless-browser `youtube-trusted-session-generator` with a `YouTube.js`-backed companion + Rust `inv_sig_helper`.
  - **`distubejs/ytdl-core`, `Tyrrrz/YoutubeExplode` (.NET), `NewPipeExtractor` (Java), `rusty_ytdl` (Rust):** All viable InnerTube/scraper libraries, but `ytdl-core` and `rusty_ytdl` suffer frequent upstream breakage windows when YouTube rotates `base.js` or enforces PoT/SABR.

### 3.3 InnerTube Client Landscape, `itag 18`/`22`, SABR & IP Binding
- **`itag 22` (720p MP4) is dead; `itag 18` (360p H.264/AAC MP4) is the only native progressive MP4 left** (`[OBSERVED - GitHub yt-dlp issues]`).
- **`ANDROID_VR` / `WEB_EMBEDDED` / `IOS` vs `WEB` / `TV`:** `ANDROID_VR` historically returned plaintext `url` fields (bypassing `signatureCipher` and `n`-challenge JS execution), though YouTube's 2025–2026 SABR-only A/B experiments increasingly gate `ANDROID_VR` or drop formats unless valid client context/PoTokens are present. `WEB_SAFARI` returns Apple-compatible H.264/AAC HLS manifests (`m3u8`).
- **`ip=` Parameter Binding:** `googlevideo.com` signs the client's requesting IP into `sparams`. Cross-IP playback (datacenter resolver -> residential TV) triggers **403 Forbidden**, and IPv4/IPv6 dual-stack shifts mid-flight cause the same 403 (`-4` mitigates dual-stack drift).

---

## 4. Chinese-Language Research Findings

The Chinese-language research pass searched exclusively in Simplified Chinese across V2EX, 知乎 (Zhihu), CSDN, 博客园 (cnblogs), 稀土掘金 (Juejin), 少数派 (sspai), Gitee, and Chinese-maintained GitHub repositories, uncovering distinct engineering patterns:

### 4.1 `curl_cffi` TLS/JA3 Fingerprint Impersonation + Persistent Session Pooling
- Chinese developer communities (CSDN, GitHub, 博客园) widely adopt **`curl_cffi`** (Python CFFI wrapper over `libcurl-impersonate`) over Python's standard `urllib`/`requests` or `httpx` when querying YouTube.
- **Why it matters:** Pure Python `httpx` (`httpcore`) and `aiohttp` expose Python's TLS JA3/JA4 and HTTP/2 frame fingerprints, triggering early Google/Cloudflare edge suspicion on VPS IPs. `curl_cffi`'s persistent `requests.Session()` maintains `libcurl` HTTP/2 Keep-Alive connection pools while impersonating Chrome TLS/HTTP2 fingerprints (`impersonate="chrome"`), avoiding repeated TCP/TLS handshakes and reducing datacenter 403s.

### 4.2 FastAPI Lifespan Singleton Pool + "按视频 ID 去重锁" (Per-ID Request Coalescing)
- Zhihu, V2EX, and CSDN backend guides for `yt-dlp` APIs reject `subprocess` invocation completely, instead pre-warming a long-lived `yt_dlp.YoutubeDL` singleton during FastAPI `lifespan` startup and dispatching blocking extraction via `run_in_threadpool` (with worker rotation/recycling to bound memory growth on small VPSes).
- **Crucial UI-triggered optimization from Chinese GitHub proxies:** High-concurrency proxy services implement an **in-flight deduplication lock keyed by `videoId`** ("按视频 ID 去重锁") plus **TTL extracted directly from the `googlevideo.com` `expire` query parameter**. During rapid TV D-pad hero browsing, duplicate or re-focused requests coalesce onto a single upstream resolution Promise (matching the pattern Horizon already uses in [oracle-relay/relay-service.mjs](file:///Users/alialanbari/vizio-home-prototype/oracle-relay/relay-service.mjs#L13) for Watch tickets!).

### 4.3 Embedded JS Engine Trade-offs in Go & Rust (`goja`, `v8go`, `rquickjs`) & Hidden WebView
- Chinese reverse-engineering analyses (少数派 sspai, CSDN, GitHub) detail how YouTube's modern `base.js` (Q-array obfuscation, custom VM dispatch, nested IIFEs) broke static regex extractors, forcing full JS execution in non-Python stacks:
  - **`goja` (Pure Go):** Zero CGO, trivial cross-compilation, but noticeably slower interpreting heavily obfuscated `base.js` loops and occasionally hits ES spec edge quirks.
  - **`v8go` (Go + CGO V8):** Near-native V8 JIT speed for `base.js`, at the cost of CGO build complexity and large binary size (tens of MB).
  - **`rquickjs` (Rust + QuickJS/QuickJS-NG):** Tiny memory footprint and near-instant VM boot; works reliably when paired with native Rust AST preprocessing (`ytdlp-ejs` / SWC) rather than pure-JS `astring` loops.
  - **Tauri / Hidden WebView Pattern (CSDN):** Chinese desktop YouTube clients (e.g., Tauri/Rust apps) sometimes evaluate `base.js` inside a hidden, persistent background WebView, letting the native browser engine execute `n`-parameter and signature transforms directly without maintaining custom AST parsers. *(Note: On Horizon, a Vizio TV browser cannot fetch cross-origin `base.js`/`youtubei` directly due to CORS, making server-side V8/QuickJS or a local companion necessary.)*

### 4.4 `suconghou/u2worker` (Cloudflare Workers + KV + Range Proxy) & `sts` Consistency
- **`suconghou/u2worker` ([GitHub](https://github.com/suconghou/u2worker)):** A well-known Chinese open-source single-file Cloudflare Worker project that extracts/resolves YouTube streams, caches direct URLs in **Cloudflare Workers KV** to slash TTFB, and streams `googlevideo.com` bytes using HTTP `Range` passthrough so clients can seek without buffering files in Worker RAM. It explicitly highlights CF Free tier CPU/request limits and Cloudflare datacenter IP 403 risk.
- **`signatureTimestamp` (`sts`) Alignment (Zhihu / GitHub):** Chinese InnerTube reverse-engineering notes emphasize that `POST /youtubei/v1/player` payloads must supply a `playbackContext.contentPlaybackContext.signatureTimestamp` (`sts`) matching the cached `base.js` player version; mismatched `sts` vs `base.js` triggers `403 Forbidden` even when `n` and `sig` are syntactically solved.

### 4.5 Smart TV `itag 18` Consensus & DNS/CDN Geo-Routing (V2EX)
- **TV Playback Consensus:** Across V2EX and GitHub TVBox/Kodi/IPTV threads, **`itag 18` (360p H.264 + AAC progressive MP4)** is consistently documented as the "秒开" (instant-start) golden direct-link format for constrained smart TVs and set-top boxes whose `<video>`/VideoView pipelines cannot mux separated DASH tracks on the fly.
- **DNS / CDN Routing Insight (V2EX):** V2EX latency diagnostics show that `googlevideo.com` CDN assignment depends heavily on the resolver's DNS egress and client IP geo-location. Slow/misrouted DoH or remote DNS on the resolver host can steer `googlevideo.com` redirects to distant continental PoPs, adding hundreds of milliseconds to first-byte video buffering.

---

## 5. Ranked Candidate Technologies & Architectures

All candidates respect Horizon's constraints: **$0 paid infrastructure**, **no video quality/reliability regression**, **Vizio H.264/AAC MP4 priority**, and **no reliance on caching/pre-resolving alone**.

### Rank 1: Persistent Node.js 22 Direct InnerTube (`YouTube.js` / Custom `undici` HTTP/2 Pool + Player-Version Solver Cache)
- **Architecture:** Long-lived Node.js 22 service (zero Python, co-hosted on Horizon's `$0` Oracle Always Free VM or local LAN companion) holding persistent HTTP/2 connections via `undici`, calling `POST /youtubei/v1/player` directly (`getBasicInfo` / minimal context), caching parsed `base.js` decipher+`n` functions in RAM keyed by player version ID + `sts`, coalescing concurrent requests by `videoId`, and skipping `--check-formats` (validating URL shape + `expire` + `itag 18` in `<1 ms`, with client `<video>` error fallback).
- **Why #1:** Matches Horizon's existing zero-extra-runtime Node 22 stack ([oracle-relay/relay-service.mjs](file:///Users/alialanbari/vizio-home-prototype/oracle-relay/relay-service.mjs#L2-L3)), cuts out Python, CLI spawning, HTML scraping, repeated AST parsing, and synchronous probing in one unified process.

### Rank 2: Hybrid Parallel "Fast-Client Race" + Persistent Fallback (`ANDROID_VR` / `WEB_EMBEDDED` Direct HTTP/2 -> `YouTube.js` / `yt-dlp` Daemon)
- **Architecture:** First fires a lightweight direct HTTP/2 `POST /youtubei/v1/player` with plaintext-eligible client contexts (e.g., `ANDROID_VR` or `WEB_EMBEDDED`), racing/falling back within ~250 ms to the Rank 1 persistent solver (`YouTube.js` or Rank 3 `yt-dlp` daemon) if `url` is absent, `signatureCipher`-encrypted, or SABR-gated.
- **Why #2:** Challenges the assumption that JS challenge execution is needed on *every* cold request. On plaintext responses, cold resolution collapses to **1 single HTTP/2 round-trip (~100–250 ms)** with **0 ms JS solver time**.

### Rank 3: Persistent Python `YoutubeDL` Daemon + `ytdlp-jsc` (or `yt-cipher`) + `--no-check-formats` + `bgutil-ytdlp-pot-provider-rs`
- **Architecture:** Replaces `execFile("yt-dlp")` in [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs) with a resident FastAPI/HTTP+Unix-socket Python worker holding a warmed `YoutubeDL` instance (`check_formats=False`, `youtube:player_skip=webpage,configs;skip=hls,dash,translated_subs`), pairing `ahaoboy/ytdlp-jsc` (Rust SWC + QuickJS plugin) or a persistent JS solver with `bgutil-ytdlp-pot-provider-rs` (`:4416` HTTP sidecar) for datacenter PoTokens.
- **Why #3:** Slightly slower cold path than direct InnerTube due to `yt-dlp`'s Python orchestration overhead, **but** leverages `yt-dlp`'s unmatched daily upstream patching against YouTube A/B changes. Lowest long-term maintenance risk.

### Rank 4: Native Rust Persistent Resolver (`rustypipe` + `rustypipe-botguard`)
- **Architecture:** Single compiled Rust binary (`tokio` + `reqwest` HTTP/2 pool + embedded V8 BotGuard snapshots). Handles InnerTube extraction, cipher/n-sig resolution, and PoToken generation in ~30–60 MB RSS (`[ESTIMATED]`)—ideal for Oracle's 1 GB RAM Always Free ceiling.
- **Why #4:** Best raw CPU/memory efficiency and built-in V8 snapshot BotGuard solver; ranked below Rank 1–3 only because Rust toolchain compilation and smaller contributor base vs `yt-dlp`/`YouTube.js` increase patch turnaround if YouTube alters InnerTube schemas.

### Rank 5: Split-Plane Edge-to-Oracle Hybrid (Cloudflare Worker Free Gateway + Oracle Relay Range/PoT/Cipher Backend)
- **Architecture:** Vizio TV queries a free Cloudflare Worker (100k req/day free tier) backed by Workers KV (`expire`-bounded TTL). Cache misses route to Oracle VM (running Rank 1/3 + `bgutil-ytdlp-pot-provider-rs`). Crucially, if the TV's residential IP encounters a `403` from `googlevideo.com` due to `ip=` `sparams` mismatch, the TV retries **once** through Oracle's existing Range proxy model (10 TB/month OCI Always Free egress, strictly allowlisted to `*.googlevideo.com` + trailer HMAC ticket).
- **Why #5:** Cannot run full 2.7 MB `base.js` AST parsing inside CF Free Tier's 10 ms CPU budget alone, so it ranks behind pure Oracle/local execution for raw resolution speed, **but** solves the production cross-IP `403` problem cleanly for remote TVs.

### Rank 6: Microservice Cipher Sidecar (`kikkia/yt-cipher` + Thin Go `kkdai/youtube` or `undici` Resolver)
- **Architecture:** Stateless Go (`net/http` HTTP/2) or Node resolver handles InnerTube network calls and delegates `n`/`sig` challenges to a resident Deno/Bun `yt-cipher` daemon over `127.0.0.1` (`IGNORE_SCRIPT_REGION=true`).
- **Why #6:** Battle-tested in Lavalink at 1,000+ concurrent streams, though adding an inter-process HTTP hop is unnecessary at Horizon's single-household/small-fleet trailer volume compared to in-process caching in Rank 1.

### Approaches Explicitly Ranked Lower / Not Recommended Standalone
- **Go `goja` / unoptimized standalone QuickJS without SWC:** Fails or stalls severely on modern `base.js` (`astring` string churn).
- **Headless Browser / Hidden WebView on Oracle VM:** Violates the 1 GB RAM OCI Always Free budget (~200–400 MB+ RAM per Chromium/WebKit instance).
- **Pure Client-Side Browser Fetch on Vizio SmartCast:** Blocked by Same-Origin Policy / CORS on `youtube.com/youtubei/v1/player` and `base.js` unless running inside a native SmartCast privileged app or paired LAN proxy.

---

## 6. Benchmark Evidence & Latency Reduction Analysis

### 6.1 Measured Baseline vs. Component Evidence

| Metric / Component | Value | Source & Classification |
|---|---|---|
| Horizon Cold URL Resolution | **3.15–3.44 s** | `[MEASURED - Horizon Benchmark]` (prompt + `hero-trailer-resolver.mjs` spawning `yt-dlp`) |
| Horizon URL Validation (`--check-formats`) | **0.32–5.29 s** | `[MEASURED - Horizon Benchmark]` |
| Horizon JS Challenge Solver (`--js-runtimes node`) | **0.75–0.82 s** | `[MEASURED - Horizon Benchmark]` |
| Horizon Cold Playback | **3.65–11.40 s** | `[MEASURED - Horizon Benchmark]` (`run-hero-trailer-lab.mjs`) |
| Horizon Warm Playback (incl. 3,000 ms dwell) | **~3.26 s** | `[MEASURED - Horizon Benchmark]` (~260 ms post-dwell decode/first frame) |
| `yt-dlp/ejs` (`meriyah`+`astring`) in Deno/Node | **~300–500 ms** | `[MEASURED - External Source]` (GitHub `yt-dlp` EJS benchmarks on ~2.7 MB `base.js`) |
| `ahaoboy/ytdlp-ejs` (Rust SWC + QJS) vs Deno/Node | **1.00×** vs **1.35×** (Node) / **1.59×** (Deno) | `[MEASURED - External Source]` (`ytdlp-ejs` benchmarks) |
| `YouTube.js` `getBasicInfo()` vs `getInfo()` | **~300–500 ms** vs **~800 ms+** | `[MEASURED - External Source]` (`LuanRT/YouTube.js` issues) |
| `bgutil-pot-server` (cached PO Token `/get_pot`) | **0–few ms** | `[MEASURED - External Source]` (`bgutil-ytdlp-pot-provider` server logs) |
| `kikkia/yt-cipher` throughput | **~10 req/s** (1,000+ active players) | `[MEASURED - External Source]` (`yt-cipher` docs) |

### 6.2 Estimated Cold Latency Breakdown & Reduction Math

Current cold resolution + validation total: **3.47–8.73 s** (`3.15–3.44 s` + `0.32–5.29 s`). An **80% reduction** requires **≤0.69–1.75 s**; our target is **<700 ms** (reliable sub-second resolution).

| Pipeline Stage | Current (`hero-trailer-resolver.mjs`) `[MEASURED]` | Rank 1: Persistent `YouTube.js` / `undici` `[ESTIMATED]` | Rank 2: Fast-Client Race (`ANDROID_VR` hit) `[ESTIMATED]` | Rank 3: Persistent `yt-dlp` + `ytdlp-jsc` `[ESTIMATED]` | Reasoning |
|---|---|---|---|---|---|
| Subprocess / Python / Module Boot | ~300–600 ms *(est. share of 3.15s)* | **0 ms** | **0 ms** | **0 ms** | Persistent daemon eliminates `execFile` & import init |
| DNS + TCP + TLS Handshake | ~150–300 ms *(est. share)* | **0–20 ms** | **0–20 ms** | **0–40 ms** | HTTP/2 Keep-Alive connection pool reuse |
| InnerTube / Webpage Fetch | ~1,300–1,900 ms | **120–280 ms** | **100–220 ms** | **250–450 ms** | Single `POST /youtubei/v1/player`; skips HTML & unused clients |
| JS Challenge (`n` / `sig`) | **750–820 ms** `[MEASURED]` | **1–5 ms** *(warm player)* / **250–400 ms** *(cold `base.js`)* | **0 ms** *(plaintext)* | **5–20 ms** *(cached `nsig`)* / **250–450 ms** *(cold SWC+QJS)* | Player `base.js` rotates only every few days; function cached in RAM |
| URL Validation | **320–5,290 ms** `[MEASURED]` | **0 ms** *(optimistic)* or **40–100 ms** *(1-byte Range)* | **0 ms** *(optimistic)* | **0 ms** *(optimistic)* or **40–100 ms** | Drops `--check-formats`; `<video>` validates on real client IP during 3s dwell |
| **Total Cold Resolution + Validation** | **3,470–8,730 ms** | **125–305 ms** *(warm player)* / **~550–700 ms** *(cold player)* | **100–240 ms** *(fast hit)* | **255–490 ms** *(warm player)* / **~550–950 ms** *(cold player)* | **88%–97% reduction** (exceeds 80% target; sub-second) |
| **Total Cold Playback (w/ 3,000 ms Dwell)** | **3,650–11,400 ms** | **~3,260 ms** | **~3,260 ms** | **~3,260 ms** | Resolution + `moov` preload finishes inside the 3,000 ms dwell |

---

## 7. Comparison Matrix

| Candidate | Cold Latency (Warm Player JS) `[ESTIMATED]` | Cold Latency (Cold Player JS) `[ESTIMATED]` | Infra Cost | Maintenance Burden | Vizio H.264/AAC MP4 Reliability | Cross-IP `403` Resilience |
|---|---|---|---|---|---|---|
| **Baseline (`execFile yt-dlp --check-formats`)** | 3.47–8.73 s `[MEASURED]` | 4.22–9.55 s `[MEASURED]` | $0 | Low (upstream `yt-dlp`) | High (same IP), Breaks cross-IP | Fails cross-IP |
| **1. Persistent Node 22 (`YouTube.js` + `undici`)** | **125–305 ms** | **550–700 ms** | **$0** (OCI/Local) | Medium (npm updates) | High (`itag 18` + HLS fallback) | Needs Range proxy or PoT for remote TV |
| **2. Parallel Fast-Client Race + Fallback** | **100–240 ms** | **500–700 ms** | **$0** (OCI/Local) | Medium | High (auto-fallback on SABR) | Same as #1 |
| **3. Persistent `yt-dlp` Daemon + `ytdlp-jsc` + `bgutil-pot-rs`** | **255–490 ms** | **550–950 ms** | **$0** (OCI/Local) | **Lowest** (`yt-dlp` updates) | **Highest** (handles A/B churn fastest) | PoT solves DC blocks; needs Range proxy if `ip=` enforced |
| **4. Rust (`rustypipe` + `rustypipe-botguard`)** | **90–250 ms** | **400–650 ms** | **$0** (OCI ~50MB RAM) | Medium-High | Medium-High (fewer maintainers) | Built-in V8 snapshot BotGuard |
| **5. CF Worker KV + Oracle Hybrid Relay** | **150–400 ms** *(miss)* / **20–60 ms** *(KV hit)* | **600–950 ms** | **$0** (CF Free + OCI Free) | Medium | **Highest** (solves cross-IP `403`) | **Best** (Range proxy fallback on Oracle) |
| **6. `yt-cipher` Sidecar + Go (`kkdai/youtube`)** | **180–380 ms** | **550–850 ms** | **$0** (OCI) | Medium-High | Medium (`kkdai` lags on SABR) | Needs PoT + Range proxy |

---

## 8. Proof-of-Concept (PoC) Testing Plans for the Top 5 Candidates

Every PoC reuses the exact 4-title test set (`Way9Dexny3w`, `mqqft2x_Aa4`, `uLtkt8BonwM`, `_UXKlYvLGJY`), Chrome + WebKit Playwright harness, and 3,000 ms dwell instrumentation from [run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs), **plus** a dedicated cross-IP test (Oracle VM resolver -> residential client) and `itag 18` availability check. Success criteria for all PoCs: **Cold `resolveMs` P95 < 800 ms (≥80% reduction)**, **Cold `firstFrame` ≤ 3,400 ms**, **0 media errors**, **0 video element leaks**.

### PoC 1: Persistent Node.js 22 `YouTube.js` + `undici` HTTP/2 Service
1. **Setup:** Run a persistent Node 22 HTTP server importing `youtubei.js` (`Innertube.create()` with in-memory player/session cache, **without** `UniversalCache`). Pre-warm `Innertube` at boot (downloads/caches `base.js` once).
2. **Request Path:** On `GET /trailers/:id`, coalesce concurrent requests via in-flight `Map<id, Promise>`, call `yt.getBasicInfo(id, { client: 'WEB' })` (or `ANDROID_VR` / `TV`), filter `streaming_data.formats` for `itag === 18` or `mime_type.includes('video/mp4') && has_audio && has_video`, call `format.decipher(yt.session.player)`, validate `https://*.googlevideo.com` + `expire > now + 60s` in memory (**no** `--check-formats`).
3. **Measure:** Log `bootMs`, `warmPlayerColdVideoMs` (requests 2–4), `coldPlayerMs` (request 1), `firstFrame`, `playToFrame`, and RSS memory over 50 sequential + 10 rapid-abort carousel switches.
4. **Validation Test:** Compare zero-probe optimistic playback vs a single `Range: bytes=0-0` probe via `undici` HTTP/2 pool.

### PoC 2: Parallel Fast-Client Race (`ANDROID_VR` / `WEB_EMBEDDED` Direct HTTP/2 + Fallback)
1. **Setup:** Zero-dependency Node 22 `http2` / `fetch` client holding a persistent connection to `https://www.youtube.com/youtubei/v1/player`.
2. **Request Path:** Race/prioritize a minimal `ANDROID_VR` JSON payload (`context.client`, `videoId`). Inspect `streamingData.formats` for an unencrypted `url` matching `itag === 18` (`mimeType` containing `avc1` and `mp4a`). If `url` is missing, `signatureCipher` is present, or `playabilityStatus.status !== "OK"`, immediately fall back to PoC 1 (`YouTube.js` deciphered stream).
3. **Measure:** Track `fastPathHitRate` (% of titles returning plaintext `itag 18` without JS solver), `fastPathResolveMs`, `fallbackResolveMs`, and whether YouTube throttles `ANDROID_VR` URLs during playback (`video.currentTime` / buffer stall check over 10 s).

### PoC 3: Persistent Python `YoutubeDL` Daemon + `ytdlp-jsc` + `bgutil-ytdlp-pot-provider-rs`
1. **Setup:** Run a resident FastAPI/Uvicorn (or stdlib `ThreadingHTTPServer`) Python worker keeping a singleton `yt_dlp.YoutubeDL` configured with:
   - `check_formats: False`
   - `skip_download: True`, `noplaylist: True`, `socket_timeout: 5`, `retries: 0`
   - `extractor_args: {'youtube': {'skip': ['hls', 'dash', 'translated_subs'], 'player_skip': ['webpage', 'configs']}}`
   - `format: '18/b[ext=mp4][protocol=https][vcodec^=avc1][acodec^=mp4a]'`
   Install `ytdlp-jsc` plugin (Rust SWC + QuickJS) and run `bgutil-pot-server` (Rust) on `127.0.0.1:4416`.
2. **Measure:** Compare baseline CLI (`hero-trailer-resolver.mjs`) vs persistent `YoutubeDL` + Node vs persistent `YoutubeDL` + `ytdlp-jsc`, both with and without `bgutil-pot-server`, on local Mac AND from Oracle VM (`129.213.139.127`). Record RSS growth over 200 requests to tune worker-recycle thresholds.

### PoC 4: Native Rust `rustypipe` + `rustypipe-botguard` Persistent Resolver
1. **Setup:** Compile a small Axum/Hyper Rust HTTP service using `rustypipe` + `rustypipe-botguard` (with snapshot persistence enabled on disk/tmpfs) and `reqwest` HTTP/2 pooling, deployed inside a 128 MB RAM systemd limit on Oracle Always Free.
2. **Measure:** Cold startup time, V8 snapshot BotGuard mint latency vs cached PoToken latency, cold `resolveMs` per trailer, and peak RSS on Oracle VM. Verify `itag 18` extraction success rate across 20 diverse movie/TV trailers (including age-gated and studio channels).

### PoC 5: Edge-to-Oracle Hybrid (CF Worker + Oracle Range Fallback)
1. **Setup:** Deploy resolver endpoint on Oracle VM (PoC 1 or PoC 3) + a thin Cloudflare Worker frontend caching `{ url, expiresAt }` in Workers KV (TTL = `min(expiresAt - 60s, 3600s)`). On the test client, implement **client-side single-retry recovery**: try direct `<video src="https://...googlevideo.com/...">` first; if `<video>` emits `error` (e.g., cross-IP `403` from `ip=` `sparams`) or stalls >1,500 ms before `loadedmetadata`, transparently switch `video.src` to an HMAC-ticketed Oracle Range relay endpoint (`/trailer-stream?ticket=...`, restricted strictly to `*.googlevideo.com` and trailer IDs).
2. **Measure:** End-to-end latency from a *separate* residential IP hitting Oracle/CF Worker: (a) whether direct `googlevideo.com` succeeds or throws `403` across IPs, (b) failover recovery time into Range relay, and (c) whether `firstFrame` still lands inside or near the 3,000 ms dwell.

---

## 9. Recommended Approach & Why

### Primary Recommendation: **Two-Tier Convergent Architecture (PoC 1 + PoC 3 Engine Parity + PoC 5 Cross-IP Safeguard)**

For Horizon's exact environment (Node 22 `oracle-relay`, `$0` OCI Always Free 1 GB RAM VM, Cloudflare Workers, and Vizio SmartCast TVs with a 3,000 ms hero dwell), the strongest architecture is:

1. **Immediate Fast Path (PoC 2 -> PoC 1 in Node.js 22):** Build the persistent trailer resolver directly inside Horizon's existing **Node.js 22** runtime using `undici` HTTP/2 Keep-Alive pooling + `LuanRT/YouTube.js` (`getBasicInfo` with in-memory player-version cache, optionally fronted by a 150 ms `ANDROID_VR` fast-client attempt) + **per-`videoId` in-flight coalescing**.
   - **Why:** Zero Python subprocesses, zero extra language runtimes on the 1 GB RAM Oracle VM, **~125–305 ms** estimated cold resolution (warm player JS), and native alignment with `oracle-relay/relay-service.mjs`.
2. **Eliminate Synchronous `--check-formats` (0 ms Validation Overhead):** Replace `yt-dlp --check-formats` (`0.32–5.29 s` waste) with `<1 ms` structural validation (`https://*.googlevideo.com`, `expire` TTL, `avc1`+`mp4a` `itag 18`) and **optimistic `<video preload="auto">` validation on the Vizio client during the 3,000 ms dwell**, with a single automatic retry/fallback on `error`.
3. **Reliability Backstop for Datacenter IPs & Cross-IP Playback (PoC 3 / PoC 5):**
   - Run **`bgutil-ytdlp-pot-provider-rs`** (Rust HTTP sidecar, `:4416`) on the Oracle VM if YouTube flags Oracle's ASN with BotGuard `403`s.
   - Keep a **persistent `YoutubeDL` + `ytdlp-jsc` fallback worker** ready (or swapped in if `YouTube.js` lags behind a breaking `base.js` change) so Horizon never suffers multi-day trailer outages.
   - Verify cross-IP `googlevideo.com` playback immediately during PoC 5: if YouTube's `ip=` `sparams` check rejects residential Vizio TVs playing Oracle-resolved URLs, route trailers seamlessly through Horizon's existing **HMAC-ticketed Range relay** (within OCI's free 10 TB/month egress) or resolve on a LAN/same-egress companion when available.
   - **Format Resilience:** Target `itag 18` (combined H.264/AAC progressive MP4) as Priority 1 for universal Vizio `<video>` compatibility; if YouTube drops `itag 18` on specific titles or enforces SABR-only, fall back cleanly to `web_safari` H.264/AAC HLS played via Horizon's already-bundled `vendor/hls.light.1.5.20.min.js` (proven in A/V sync on physical Vizio hardware in [ANIME_PROVIDER_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/ANIME_PROVIDER_RESEARCH.md#L12)).

---

## 10. Direct Source Links

### English Ecosystem Sources
- `yt-dlp/yt-dlp` (Official extractor, `--check-formats`, `player_client`, `player_skip`, EJS): https://github.com/yt-dlp/yt-dlp
- `yt-dlp/ejs` (External JS solver framework using `meriyah` + `astring`): https://github.com/yt-dlp/ejs
- `ahaoboy/ytdlp-ejs` (Rust SWC + QuickJS/Boa/Node/Deno/Bun benchmarked EJS solver): https://github.com/ahaoboy/ytdlp-ejs
- `ahaoboy/ytdlp-jsc` (Zero-external-runtime Python plugin for `yt-dlp` via Rust SWC + QuickJS): https://github.com/ahaoboy/ytdlp-jsc
- `LuanRT/YouTube.js` (`youtubei.js` InnerTube TypeScript library): https://github.com/LuanRT/YouTube.js
- `LuanRT/googlevideo` (`googlevideo.com` streaming / SABR / UMP research & library): https://github.com/LuanRT/googlevideo
- `LuanRT/BgUtils` (BotGuard / PoToken generation library): https://github.com/LuanRT/BgUtils
- `Brainicism/bgutil-ytdlp-pot-provider` (PoToken HTTP sidecar in Node/Rust): https://github.com/Brainicism/bgutil-ytdlp-pot-provider
- `ThetaDev/rustypipe` (Rust InnerTube client, Codeberg): https://codeberg.org/ThetaDev/rustypipe
- `TeamPiped/rustypipe` (GitHub mirror & `rustypipe-botguard` ecosystem): https://github.com/TeamPiped/rustypipe
- `kkdai/youtube` (Go YouTube extractor library): https://github.com/kkdai/youtube
- `imputnet/cobalt` (Multi-threaded media resolver / HLS tunneling): https://github.com/imputnet/cobalt
- `lavalink-devs/youtube-source` (Production Java InnerTube multi-client source): https://github.com/lavalink-devs/youtube-source
- `kikkia/yt-cipher` (Remote Deno/Bun/Node cipher solver microservice): https://github.com/kikkia/yt-cipher
- `iv-org/invidious-companion` (Invidious `YouTube.js` + Rust signature companion): https://github.com/iv-org/invidious-companion
- `TeamNewPipe/NewPipeExtractor` (Java/Android InnerTube & page parser): https://github.com/TeamNewPipe/NewPipeExtractor
- `distubejs/ytdl-core` (Active JS fork with PO token worker threads): https://github.com/distubejs/ytdl-core
- `Tyrrrz/YoutubeExplode` (.NET YouTube extractor): https://github.com/Tyrrrz/YoutubeExplode

### Chinese Ecosystem Sources
- `suconghou/u2worker` (Cloudflare Workers + KV + Range streaming proxy): https://github.com/suconghou/u2worker
- `fvadicamo/yt-dlp-api` (FastAPI async `yt-dlp` production API service): https://github.com/fvadicamo/yt-dlp-api
- `boul2gom/yt-dlp` (Rust wrapper using `yt-dlp` for metadata + `reqwest` parallel fetch + Moka/Redb/Redis cache): https://github.com/boul2gom/yt-dlp
- `curl_cffi` (`libcurl` TLS/JA3/HTTP2 browser impersonation + Session pooling): https://github.com/lexiforest/curl_cffi
- Horizon Internal Context & Correspondence:
  - [youtubeVerbal.png](file:///Users/alialanbari/vizio-home-prototype/artifacts/youtubeVerbal.png)
  - [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs)
  - [run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs)
  - [relay-service.mjs](file:///Users/alialanbari/vizio-home-prototype/oracle-relay/relay-service.mjs)
  - [ANIME_PROVIDER_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/ANIME_PROVIDER_RESEARCH.md)

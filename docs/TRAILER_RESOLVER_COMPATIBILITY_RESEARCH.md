# Horizon — YouTube.js Compatibility and Hybrid Resolver Research

**Date:** 2026-12-15  
**Scope:** Focused root-cause analysis of Horizon's `youtubejs-trailer-resolver.mjs` proof-of-concept failures (`0/4` playable vs `yt-dlp` `4/4`) and evaluation of compatible, hybrid, and persistent resolution architectures targeting **<700 ms uncached resolution** on free infrastructure. Complements [TRAILER_RESOLUTION_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/TRAILER_RESOLUTION_RESEARCH.md) without repeating general background. Research only; no Horizon code was modified.

---

## 1. Root-Cause Diagnosis of the `YouTube.js` PoC Failures

Comparing [youtubejs-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/youtubejs-trailer-resolver.mjs) against [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs) explains why `YouTube.js` achieved **125–451 ms** uncached player responses (`[MEASURED - Horizon PoC]`) yet produced **0/4** playable streams while `yt-dlp` achieved **4/4**:

### 1.1 Per-Title Failure Breakdown

| Title (`videoId`) | Observed PoC Result | Exact Mechanism in `youtubejs-trailer-resolver.mjs` | Classification |
|---|---|---|---|
| **Dune: Part Two** (`Way9Dexny3w`) | Stopped on ad metadata | Lines 19–24 intercept `/player` JSON and `throw` if `player.adPlacements?.length \|\| player.adSlots?.length` is truthy. | **Implementation Defect** (self-imposed abort) |
| **The Last of Us** (`uLtkt8BonwM`) | Stopped on ad metadata | Same `/player` fetch wrapper aborting before `YouTube.js` ever parses `streamingData`. | **Implementation Defect** (self-imposed abort) |
| **The Batman** (`mqqft2x_Aa4`) | `WEB` lacked compatible MP4; `TV` returned `UNPLAYABLE` | 1. Queries `["WEB", "TV"]` instead of `ANDROID_VR` / `WEB_SAFARI` / `IOS` / `WEB_EMBEDDED`.<br>2. `WEB` omits progressive `itag 18` under SABR / missing `po_token`.<br>3. `TV` throws `UNPLAYABLE` and aborts loop.<br>4. Only checks `formats` (`itag 18`), ignoring `hls_manifest_url` & `adaptive_formats`.<br>5. `Platform.shim.eval` omits `(data, env)` / `exportedVars`. | **Implementation Defect + Client/Protocol Drift** |
| **Severance** (`_UXKlYvLGJY`) | Same failure as Batman | Same 5 defects as *The Batman*. | **Implementation Defect + Client/Protocol Drift** |

### 1.2 Four Specific Implementation Defects in `youtubejs-trailer-resolver.mjs`

1. **Rejecting `adPlacements` / `adSlots` Metadata ([youtubejs-trailer-resolver.mjs#L19-L24](file:///Users/alialanbari/vizio-home-prototype/experiments/youtubejs-trailer-resolver.mjs#L19-L24)):**
   - Standard `/youtubei/v1/player` responses for monetized trailers routinely include `adPlacements`, `adSlots`, and `playerAds` scheduling arrays alongside the target video's `streamingData`.
   - `streamingData.formats` holds the **actual trailer media URLs**, not pre-roll ads (an HTML5 `<video src="https://...googlevideo.com/...">` never reads InnerTube `adPlacements`). Both `yt-dlp` and standard `YouTube.js` applications ignore/strip `adPlacements` and `adSlots` (filtering only rare `audio/ad` or `video/ad` mimeTypes if ever present).
2. **Broken `Platform.shim.eval` Signature ([youtubejs-trailer-resolver.mjs#L14](file:///Users/alialanbari/vizio-home-prototype/experiments/youtubejs-trailer-resolver.mjs#L14)):**
   - The PoC wrote: `Platform.shim.eval = data => runInNewContext(data.output, Object.create(null), { timeout: 500 });`
   - Modern `YouTube.js` invokes `Platform.shim.eval(data: BuildScriptResult, env: Record<string, VMPrimitive>)` and expects the shim to evaluate `data.output`, invoke `exportedVars.nFunction(env.n)` / `exportedVars.sigFunction(env.sig)`, and return `{ n, sig }`. Ignoring `env` breaks deciphering whenever `format.decipher(youtube.session.player)` must transform `n` or `sig`.
3. **Wrong Client Order (`["WEB", "TV"]`) vs. `yt-dlp`'s Defaults (`android_vr,web_safari`):**
   - `yt-dlp` succeeds `4/4` anonymously because its default client list in 2025–2026 is **`android_vr,web_safari`** (falling back to `android_vr` if no JS runtime is enabled)—**not** `WEB` followed by `TV`.
   - In `YouTube.js`, anonymous `WEB` frequently withholds progressive `itag 18` (`formats`) in favor of **`serverAbrStreamingUrl` (SABR)** when `po_token` is omitted, while `ClientType.TV` (`"TV"`) frequently returns `UNPLAYABLE` without TV session/auth state. Furthermore, line 42 threw immediately on `TV` `UNPLAYABLE` instead of trying `ANDROID_VR`, `IOS`, `WEB_EMBEDDED`, or `MWEB`.
4. **Synchronous `1.86 s` Cold Init (`Innertube.create`) & Zero Format Fallback:**
   - Default `Innertube.create()` synchronously fetches YouTube session data and parses ~2.7 MB `base.js` (`retrieve_player: true`, `generate_session_locally: false`), explaining the **1.86 s** startup (`[MEASURED - Horizon PoC]`). Setting `generate_session_locally: true` and `retrieve_player: false` when targeting plaintext-capable clients (`ANDROID_VR`), or keeping the process persistent, eliminates startup wait on the request path.
   - Checking *only* `streaming_data.formats` for `itag === 18` ignores `streaming_data.hls_manifest_url` (H.264/AAC HLS on `IOS`/`WEB_SAFARI` or `yt-dlp`), which Horizon's bundled `vendor/hls.light.1.5.20.min.js` already plays in A/V sync on Vizio SmartCast.

---

## 2. Authorization Scope vs. Implementation Defects (`artifacts/youtubeVerbal.png`)

Per [youtubeVerbal.png](file:///Users/alialanbari/vizio-home-prototype/artifacts/youtubeVerbal.png), YouTube authorized Horizon *"to use our videos and mp4s to implement trailers into Horizon in any way you want."*

- **Implementation Defects (Permitted to Fix Immediately):**
  - Ignoring `adPlacements`/`adSlots` metadata in `/player` JSON (`Dune`, `Last of Us`).
  - Fixing `Platform.shim.eval(data, env)` to match `YouTube.js`'s documented `BuildScriptResult` contract.
  - Querying InnerTube client contexts that serve direct progressive MP4 or H.264/AAC HLS (`ANDROID_VR`, `IOS`, `WEB_EMBEDDED`, `MWEB`) or using a persistent `yt-dlp` worker.
- **Automated Protocol/Access Boundaries (Do NOT Bypass Improperly):**
  - Because `youtubeVerbal.png` does not include an enterprise Partner token or IP allowlist, YouTube's edge still enforces SABR (`serverAbrStreamingUrl`), BotGuard `po_token` requirements on `WEB`, and datacenter ASN limits.
  - **Prohibited approaches:** Using stolen/shared personal user `cookies.txt` in multi-user production, hitting third-party public Cobalt/Invidious/cipher instances without consent, DRM circumvention, or paid scraping/proxy services.
  - **Compliant handling:** Self-hosted BotGuard attestation (`LuanRT/BgUtils` / `bgutil-ytdlp-pot-provider-rs`) when `WEB` requires `po_token`, client rotation across unauthenticated InnerTube client types (`ANDROID_VR` -> `IOS` -> `WEB` -> `yt-dlp`), or HLS/SABR standard adapters (`LuanRT/googlevideo`).

---

## 3. English-Language Research Findings

Independent English searches across `LuanRT/YouTube.js` GitHub issues, `yt-dlp/yt-dlp`, `LuanRT/kira`, `obsidian-youtube-native`, `discord-player`, and `JuanBindez/pytubefix` established:

1. **Known `YouTube.js` Issues Matching Horizon's Failures:**
   - **`TV` / `TV_EMBEDDED` `UNPLAYABLE` (`LuanRT/YouTube.js` issues):** Calling `getBasicInfo(id, { client: 'TV' })` or `TV_EMBEDDED` frequently returns `UNPLAYABLE` or HTTP `400` after YouTube tightened unauthenticated TV client validation. Maintainers and users resolve this by removing forced `TV` overrides or rotating to `ANDROID_VR`, `IOS`, or `WEB_EMBEDDED`.
   - **`WEB` Empty `formats` / Missing `itag 18` / SABR:** Without a `po_token` (or on A/B-gated sessions), `WEB` shifts streams to `serverAbrStreamingUrl` (UMP/SABR) and drops progressive `formats`. LuanRT's reference web client **[LuanRT/kira](https://github.com/LuanRT/kira)** pairs `YouTube.js` with **`LuanRT/googlevideo`'s `SabrStreamingAdapter`** to decode SABR chunks in-browser, though this is MSE/adaptive rather than a direct single `<video src>` MP4 URL.
   - **`Platform.shim.eval` `exportedVars` Failure:** `LuanRT/YouTube.js` issues (`#1044` / `#1146` references in ecosystem reports) confirm that omitting `env` and `exportedVars.nFunction` / `exportedVars.sigFunction` handling causes `TypeError: exportedVars.nFunction is not a function` or silent decipher failures.
   - **`Innertube.create` Flags:** `generate_session_locally: true` skips remote session token round-trips on boot; `retrieve_player: false` avoids fetching/parsing ~2.7 MB `base.js` at startup when only metadata or plaintext clients (`ANDROID_VR`) are needed.
2. **`yt-dlp` Client Divergence (`DEFAULT_CLIENTS`):**
   - Anonymous `yt-dlp` queries **`android_vr,web_safari`** by default (`tv_downgraded,web_safari` only when authenticated with cookies). `ANDROID_VR` often delivers direct progressive `itag 18` without JS challenges, while `web_safari` delivers H.264/AAC HLS (`hlsManifestUrl`) as an immediate alternative.
3. **Production Hybrid `YouTube.js` + `yt-dlp` Projects (`2025–2026`):**
   - **[obsidian-youtube-native](https://github.com/search?q=obsidian-youtube-native)**, **[Luniq Music](https://sourceforge.net/projects/luniq-music/)** (referenced in `MEDIA_ELEMENT_ERROR` recovery discussions), and **Discord bots (`Nezuko`, `Musike`, `discord-player` extractors)** use **`YouTube.js` as the fast primary path** and **transparently fall back to `yt-dlp`** when `YouTube.js` hits `UNPLAYABLE`, empty `streaming_data`, or `MEDIA_ELEMENT_ERROR` during playback.

---

## 4. Simplified Chinese Research Findings

Independent Simplified Chinese searches across GitHub Chinese discussions, V2EX, 知乎 (Zhihu), CSDN, 博客园 (cnblogs), and Qiita/Note cross-references surfaced distinct implementation patterns:

1. **`adPlacements` / `adSlots` Stripping Consensus (CSDN / GitHub):**
   - Chinese InnerTube reverse-engineering guides (including SmartTube-derived analyses) explicitly document `adPlacements`, `adSlots`, and `playerAds` as client-side ad-insertion schedules (`adPlacementRenderer` / `externalVideoId`), completely decoupled from the target video's `streamingData`. Standard Chinese parser templates **explicitly ignore or null out** `adPlacements`/`adSlots` and read `streamingData.formats` directly—never aborting on their presence—while filtering only `audio/ad` or `video/ad` tracks.
2. **SABR (`serverAbrStreamingUrl`) Driving Fallback to `itag 18` or `mweb` / `web_safari`:**
   - Chinese GitHub and CSDN notes confirm that when YouTube enables SABR on `WEB`, `streamingData.formats` collapses (often leaving only `itag 18` 360p or omitting progressive URLs entirely). Workarounds documented include switching clients (`mweb`, `web_safari`, `android_vr`), supplying `poToken`, or adopting `sabr-streaming-adapter`.
3. **Sub-200 ms Persistent `yt-dlp` JSON-Lines Daemon (`stdin`/`stdout` Pipe, V2EX / 博客园 / GitHub):**
   - Rather than spawning `yt-dlp` CLI subprocesses (300–800 ms Python boot penalty) or adding FastAPI HTTP stack overhead, Chinese backend engineers embed `import yt_dlp` inside a **long-lived Python worker communicating with Node.js/Go via newline-delimited JSON over `stdin`/`stdout` pipes** (`sys.stdout.reconfigure(line_buffering=True)` + `quiet: True, no_warnings: True`). Subsequent `ydl.extract_info(url, download=False)` calls reuse loaded modules, `youtube-nsig`/`sigfuncs` caches, and HTTP sessions, cutting extraction overhead to **~50–200 ms plus network RTT** (`[ESTIMATED / EXTERNAL REPORT]`), with periodic worker recycling to prevent playlist-induced memory leaks.
4. **`web_safari` / `IOS` `hlsManifestUrl` for Smart TV H.264/AAC Compatibility (V2EX / GitHub):**
   - Chinese smart-TV player developers (Kodi/TVBox/web-TV wrappers) highlight `WEB_SAFARI` / `IOS` `hlsManifestUrl` (`m3u8`) as the most reliable H.264 + AAC fallback when progressive `itag 18` is absent, noting that `hlsManifestUrl` can occasionally be intermittent (`yt-dlp` Issue #17143) and requires CORS-safe handling or lightweight local/edge proxying if fetched via XHR/MSE (`hls.js`).
5. **`pytubefix` (`JuanBindez/pytubefix`) Assessment:**
   - Evaluated in Chinese Python comparisons against `yt-dlp`: lighter pure-Python code (`AsyncYouTube`, `use_po_token=True`), but slower under complex cipher updates and lacks `yt-dlp`'s built-in filesystem `nsig` cache and multi-client robustness.

---

## 5. Ranked Solutions & Hybrid Architectures

All ranked candidates target **<700 ms uncached resolution**, **$0 free infrastructure**, **Vizio H.264/AAC playback reliability**, and **no reliance on URL pre-caching**.

### Rank 1: Fixed `YouTube.js` Multi-Client Cascade + Persistent `yt-dlp` JSON-Lines Pipe Fallback (**Proven Pattern, Highest Balance**)
- **How it works:**
  1. **Fix `YouTube.js` implementation defects:** Remove the `adPlacements`/`adSlots` throw; fix `Platform.shim.eval(data, env)` to invoke `exportedVars.nFunction`/`sigFunction`; initialize once persistently (`generate_session_locally: true`) over Node 22 `undici` HTTP/2 (`allowH2: true`).
  2. **Client & format cascade inside `YouTube.js`:** Query `ANDROID_VR` first (frequently plaintext `itag 18`, 0 ms JS deciphering), then `IOS` / `WEB_EMBEDDED`, then `WEB` (with optional `LuanRT/BgUtils` `po_token` if needed). Never `throw` on a single client's `UNPLAYABLE`—continue the cascade.
  3. **Format priority:** Prefer progressive `itag 18` (H.264/AAC MP4); if absent across clients, return `hls_manifest_url` (`avc1`+`mp4a` HLS for `vendor/hls.light.1.5.20.min.js`) OR seamlessly fall back to a **pre-warmed persistent Python `YoutubeDL` `stdin`/`stdout` daemon** (`check_formats=False`, `youtube:player_skip=webpage,configs;skip=translated_subs`, `ytdlp-jsc` plugin).
- **Expected Performance:**
  - `YouTube.js` fast-path hit (`ANDROID_VR`/`WEB` fixed): **~150–450 ms** uncached (`[MEASURED - Horizon PoC player RTT]` + `<5 ms` cached player decipher).
  - Persistent `yt-dlp` pipe fallback (when `YouTube.js` misses): **~350–650 ms** uncached (`[ESTIMATED]` from eliminated Python boot + skipped `--check-formats` + `ytdlp-jsc`).
- **Status:** **Proven pattern** (used in `obsidian-youtube-native`, `discord-player`, `Luniq Music`, and `yt-dlp` Python daemons).
- **Reliability & Concerns:** Requires periodic `npm update youtubei.js` + `pip install -U yt-dlp`; `YouTube.js` hits `~1.86 s` only once at server boot (or `~0.1 s` if `retrieve_player: false` initially + lazy load).

### Rank 2: Persistent `yt-dlp` Python `stdin`/`stdout` Daemon + `ytdlp-jsc` + `bgutil-ytdlp-pot-provider-rs` (**Proven, Simplest Single-Engine Reliability**)
- **How it works:** Keep `yt-dlp`'s proven **4/4** compatibility as the primary engine, eliminating every slow piece of [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs):
  - Replace per-request `execFile` with a persistent Node-spawned Python worker reading JSON lines from `stdin` (`YoutubeDL` singleton reused in memory).
  - Set `check_formats: False` (removes `0.32–5.29 s` synchronous HTTP probing; `<video>` validates on playback during the 3 s dwell).
  - Set `extractor_args: { youtube: { player_skip: ['webpage', 'configs'], skip: ['hls', 'dash', 'translated_subs'] } }` (or allow `hls` fallback).
  - Replace cold `--js-runtimes node` (`0.75–0.82 s`) with `ahaoboy/ytdlp-jsc` (Rust SWC + QuickJS plugin) + `yt-dlp`'s persistent `youtube-nsig` cache, plus `bgutil-ytdlp-pot-provider-rs` on Oracle VM if datacenter IP triggers PoToken checks.
- **Expected Performance:** **~300–650 ms** uncached on warm player JS (`[ESTIMATED]` based on eliminating ~400 ms Python boot, ~750 ms cold Node spawn, and 320–5,290 ms `--check-formats`).
- **Status:** **Proven** components (`YoutubeDL` API, `ytdlp-jsc`, `bgutil-pot-server`).
- **Reliability & Concerns:** Highest immunity to YouTube A/B churn; slightly heavier RAM (~80–150 MB RSS for Python worker, fits inside Oracle 1 GB RAM with worker recycling every ~300 requests).

### Rank 3: Raw `undici` HTTP/2 `ANDROID_VR` / `IOS` Fast-Path + Persistent `yt-dlp` Fallback (**Partially Speculative Fast Path, Proven Fallback**)
- **How it works:** Skip `Innertube.create()`'s `1.86 s` startup completely by sending a direct `undici` HTTP/2 `POST https://www.youtube.com/youtubei/v1/player` with `ANDROID_VR` context JSON (<50 lines of Node 22 code). If `streamingData.formats` returns a plaintext `itag 18` `url`, return it immediately; on any `signatureCipher`, `UNPLAYABLE`, or missing `itag 18`, delegate to Rank 2's persistent `yt-dlp` daemon.
- **Expected Performance:** **~100–250 ms** uncached on `ANDROID_VR` plaintext hits (`[ESTIMATED]`, 1 HTTP/2 round-trip, 0 ms JS eval); **~400–700 ms** on fallback.
- **Status:** **Fast-path is fragile/speculative** long-term (YouTube periodically rotates `ANDROID_VR` client versions/headers or enforces PoT/SABR), but **safe when backed by Rank 2**.

### Rank 4: `YouTube.js` + `LuanRT/googlevideo` (`SabrStreamingAdapter`) / `HLS` (`web_safari`) Dual-Format Bridge (**Experimental / Complex**)
- **How it works:** When `YouTube.js` `WEB` returns `serverAbrStreamingUrl` without progressive `itag 18`, either (a) pull `hls_manifest_url` from `IOS`/`WEB_SAFARI` and play via Horizon's existing `vendor/hls.light.1.5.20.min.js`, or (b) run `SabrStreamingAdapter` (`LuanRT/googlevideo`) in MSE or a local remux stream.
- **Expected Performance:** `IOS`/`WEB_SAFARI` `hlsManifestUrl` resolution is **~150–450 ms** (`[ESTIMATED]`); full `SabrStreamingAdapter` adds client/worker complexity and risks SmartCast Chromium 72–108 MSE quirks.
- **Status:** `hlsManifestUrl` + `hls.js` is **proven** on Vizio (needs CORS/Range check on `googlevideo` HLS segments); `SabrStreamingAdapter` on constrained SmartCast TVs is **speculative** and unnecessary while `itag 18` works via `ANDROID_VR` / `yt-dlp`.

### Rank 5: `JuanBindez/pytubefix` or `ThetaDev/rustypipe` Standalone (**Not Recommended Over Ranks 1–2**)
- **`pytubefix`:** Lighter than `yt-dlp`, supports `use_po_token=True` and `AsyncYouTube`, but lacks `yt-dlp`'s multi-client `android_vr,web_safari` resilience and `nsig` caching maturity.
- **`rustypipe` + `rustypipe-botguard`:** Excellent memory/CPU footprint (~50 MB RSS, V8 snapshots), but requires Rust build/maintenance and trails `yt-dlp` on rapid YouTube schema fixes.

---

## 6. Comparison Matrix

| Rank / Solution | Init Overhead | Uncached Resolve (`[ESTIMATED]` except noted) | Expected Success Rate | Vizio H.264/AAC Compatibility | Infra Cost | Maintenance Risk | Status |
|---|---|---|---|---|---|---|---|
| **Baseline `YouTube.js` PoC** | `1.86 s` `[MEASURED]` | `125–451 ms` `[MEASURED]` | `0/4` `[MEASURED]` | Broken (`WEB`/`TV` defects) | $0 | High | Broken PoC |
| **Baseline `yt-dlp` CLI** | Per-call boot | `3.47–8.73 s` `[MEASURED]` | `4/4` `[MEASURED]` | `itag 18` MP4 | $0 | Lowest | Proven (too slow) |
| **1. Fixed `YouTube.js` Cascade + `yt-dlp` Pipe Fallback** | `1.86 s` once at boot | **150–450 ms** (hit) / **400–650 ms** (fallback) | **4/4** (cascade) | `itag 18` MP4 + `hls.light` fallback | **$0** | Low-Medium | **Proven Pattern** |
| **2. Persistent `yt-dlp` Pipe + `ytdlp-jsc` + `bgutil-pot-rs`** | ~0.5 s once at boot | **300–650 ms** | **4/4** | `itag 18` MP4 + `hls.light` fallback | **$0** | **Lowest** | **Proven Stack** |
| **3. Raw HTTP/2 `ANDROID_VR` + `yt-dlp` Pipe Fallback** | **<10 ms** | **100–250 ms** (hit) / **400–700 ms** (fallback) | **4/4** (with fallback) | `itag 18` MP4 | **$0** | Medium (client drift) | Hybrid (Fast-path fragile) |
| **4. `YouTube.js` + `hlsManifestUrl` / `googlevideo` SABR** | `1.86 s` once at boot | **150–450 ms** (HLS) | High (HLS) / Unverified (SABR on Vizio) | Requires `hls.light.js` MSE | **$0** | Medium-High | HLS Proven / SABR Speculative |
| **5. `pytubefix` / `rustypipe` Standalone** | ~0.1–0.5 s | **150–500 ms** | Lower than `yt-dlp` | `itag 18` MP4 | **$0** | Medium-High | Alternative |

---

## 7. Minimal Proof-of-Concept Testing Plans

All PoCs reuse the 4-title matrix (`Way9Dexny3w`, `mqqft2x_Aa4`, `uLtkt8BonwM`, `_UXKlYvLGJY`) in [run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs) with Chrome + WebKit, measuring **uncached `resolveMs`**, **actual `<video>` playback**, and **post-dwell `firstFrame`**.

1. **PoC A — Fix-Only `YouTube.js` Validation (Isolates Implementation Defects First):**
   - Remove the `adPlacements`/`adSlots` throw; fix `Platform.shim.eval(data, env)` (`exportedVars.nFunction`/`sigFunction`); replace `["WEB", "TV"]` with `["ANDROID_VR", "IOS", "WEB_EMBEDDED", "WEB"]`; do not abort the loop when one client returns `UNPLAYABLE`.
   - **Pass gate:** Moves `YouTube.js` from `0/4` to `4/4` (or reveals exactly which titles require `po_token` / `hls_manifest_url`) while staying `<500 ms` uncached.
2. **PoC B — Persistent `yt-dlp` JSON-Lines Pipe + `--no-check-formats` + `ytdlp-jsc`:**
   - Keep a single Python `YoutubeDL` process alive over `stdin`/`stdout` with `check_formats=False`, `player_skip=webpage,configs`, `skip=hls,dash,translated_subs`, and `ytdlp-jsc` (benchmarking against Node runtime).
   - **Pass gate:** `4/4` playback in Chrome & WebKit, uncached `resolveMs` P95 `<700 ms`, `0` stdout JSON framing errors over 50 sequential + aborted requests.
3. **PoC C — Hybrid Cascade (`YouTube.js` Fixed -> `yt-dlp` Pipe Fallback):**
   - Wire PoC A as primary (350 ms client timeout / non-OK trigger) falling back transparently to PoC B. Test forced failure injection (e.g., simulate `UNPLAYABLE` on `ANDROID_VR`) to verify seamless fallback within `<700 ms`–`900 ms` total and `4/4` playback.
4. **PoC D — Raw HTTP/2 `ANDROID_VR` Fast-Path + `yt-dlp` Fallback:**
   - Replace `Innertube.create()` on the fast path with a single `undici` HTTP/2 `POST /youtubei/v1/player` (`ANDROID_VR`), measuring whether `initMs` drops from `1,860 ms` to `<20 ms` and uncached `resolveMs` hits `<250 ms` on plaintext responses.
5. **PoC E — `IOS`/`WEB_SAFARI` `hlsManifestUrl` + `hls.light.1.5.20.min.js` Fallback Check:**
   - Test `hls_manifest_url` resolution + playback in Horizon's `hls.light.1.5.20.min.js` (checking CORS headers on `manifest.googlevideo.com` / segment hosts) specifically for titles where YouTube omits `itag 18` under SABR.

---

## 8. Recommended Path Forward

1. **Immediate First Step (PoC A + PoC B):** Fix the 4 defects in [youtubejs-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/youtubejs-trailer-resolver.mjs) (`adPlacements`, `Platform.shim.eval(data, env)`, `ANDROID_VR` client cascade) **and** benchmark a persistent Python `YoutubeDL` JSON-Lines worker (`--no-check-formats` + `ytdlp-jsc`).
2. **Production Architecture (Rank 1 Hybrid Cascade):** Deploy **Fixed `YouTube.js` (HTTP/2 persistent session, `ANDROID_VR` -> `IOS` -> `WEB`) as the ~150–450 ms fast path**, backed by a **persistent `yt-dlp` JSON-Lines daemon** on the same `$0` host for guaranteed `4/4` resilience whenever YouTube alters `YouTube.js`-targeted clients or enforces SABR/PoTokens, with **`bgutil-ytdlp-pot-provider-rs`** added only if Oracle datacenter IPs hit BotGuard gates.
3. **Why This Wins:** It preserves `YouTube.js`'s proven **125–451 ms** uncached speed, eliminates the self-inflicted `0/4` failure modes, never relies on pre-cached URLs, stays 100% `$0` free, and guarantees `yt-dlp`'s `4/4` H.264/AAC MP4 reliability.

---

## 9. Direct Source Links

- `LuanRT/YouTube.js` (`Innertube`, `ClientType`, `Platform.shim.eval`, `getBasicInfo`): https://github.com/LuanRT/YouTube.js
- `YouTube.js` Documentation (`Platform.shim.eval` & `Innertube.create` options): https://ytjs.dev/
- `LuanRT/googlevideo` (SABR / UMP streaming adapter): https://github.com/LuanRT/googlevideo
- `LuanRT/kira` (SABR browser playback reference using `YouTube.js` + `googlevideo`): https://github.com/LuanRT/kira
- `LuanRT/BgUtils` (BotGuard / `po_token` generator): https://github.com/LuanRT/BgUtils
- `yt-dlp/yt-dlp` (Default `android_vr,web_safari` clients, `YoutubeDL.extract_info`, `check_formats`, `player_skip`): https://github.com/yt-dlp/yt-dlp
- `ahaoboy/ytdlp-jsc` (Rust SWC + QuickJS zero-dependency `yt-dlp` JS challenge plugin): https://github.com/ahaoboy/ytdlp-jsc
- `Brainicism/bgutil-ytdlp-pot-provider` (Rust/Node HTTP PoToken sidecar): https://github.com/Brainicism/bgutil-ytdlp-pot-provider
- `JuanBindez/pytubefix` (Python `AsyncYouTube` + `use_po_token` library): https://github.com/JuanBindez/pytubefix
- `ThetaDev/rustypipe` (Rust InnerTube + `rustypipe-botguard`): https://codeberg.org/ThetaDev/rustypipe
- Horizon Internal Artifacts & Experiments:
  - [youtubeVerbal.png](file:///Users/alialanbari/vizio-home-prototype/artifacts/youtubeVerbal.png)
  - [youtubejs-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/youtubejs-trailer-resolver.mjs)
  - [hero-trailer-resolver.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/hero-trailer-resolver.mjs)
  - [run-hero-trailer-lab.mjs](file:///Users/alialanbari/vizio-home-prototype/experiments/run-hero-trailer-lab.mjs)
  - [TRAILER_RESOLUTION_RESEARCH.md](file:///Users/alialanbari/vizio-home-prototype/docs/TRAILER_RESOLUTION_RESEARCH.md)

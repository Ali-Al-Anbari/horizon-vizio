# Horizon — Comprehensive Technical Audit

**Audit Date:** December 21, 2026  
**Audited Revision:** `0dfaa6c` (`main`, clean working tree)  
**Scope:** Active English Horizon ecosystem — Desktop, Mobile (iOS Safari / Android / PWA), Television (Vizio SmartCast & LG webOS 6.x), Horizon Watch (`universal-search/`), Video Lab (`video-lab/`), Anime integration, Subtitle pipeline, Cloudflare Workers & Durable Objects, and relevant Oracle infrastructure (`oracle-relay/`).  
**Excluded:** Arabic content catalogs/player flows and the abandoned Home Launcher (`frontend/`, `controller/`), except where their shared code, assets, CSP, or server routes directly degrade or expose the active English ecosystem.  
**Audit Posture:** Read-only investigation. No production code was modified, committed, pushed, or deployed.  
**Implementation Status:** Phases 0–4 implemented and committed on `main`, not pushed or deployed. See [Section 11](#11-implementation-status).

---

## 1. Executive Summary & Measurement Honesty

Horizon is a remarkably disciplined vanilla HTML/CSS/JS streaming ecosystem with several well-engineered foundations: zero dynamic `innerHTML` XSS sinks across Watch and Video Lab, strict Cloudflare Access `RS256` JWT validation, `__Host-` host-only pairing cookies, ES5-safe TV JavaScript, virtualized TV Home carousels with `translate3d` compositing, and 746/746 passing Node unit tests.

However, a line-by-line audit combined with empirical Node/Worker/Chromium measurements reveals **high-impact, real-world defects and inefficiencies** across networking, TV RAM/CPU management, playback reliability, mobile PWA progress sync, subtitle delivery, and Cloudflare resource protection—the same class of systemic friction previously uncovered in Shaudi:

1. **Watch Home boot saturates its own rate limit and executes 1,000+ synchronous storage parses before user input:** With 25 realistic history rows, booting Watch Home fires **30 `/api/*` requests** (including 16 concurrent `enrichCandidateRuntimes` calls, up to 6 `ensureContinueCatalogs` calls, and an unconditional `/api/arabic/relay-availability` call), hitting the Worker's **30 req/10s** cap—while `homeDetailCache` permanently caches 429/timeout failures as `Promise.resolve(null)` and boot runs **1,027 `localStorage.getItem` / 1,006 `JSON.parse`** calls.
2. **Discover is broken in production for engaged users and loses 19–29% of its ranking signal:** Any user with **≥4 "Not Interested" ratings** triggers an empirically confirmed **HTTP 400 `invalid_query`** on `/api/discover-similar` (`search.js` sends up to 50 `avoid` IDs; the Worker rejects `>3`). Even when it loads, `renderDiscoverRows` strips `overview`, `directors`, `cast`, `originalLanguage`, and `date` from `seed`, zeroing out synopsis similarity and language affinity; Discover genre filters use Movie TMDB IDs that drop 100% of TV shows; and `loadDiscoverData` refetches Workers AI on every `renderHomepage()`.
3. **Constrained TV hardware faces severe memory and main-thread hazards:**
   - `hls.js` for KoToTV anime runs with `backBufferLength: Infinity` and `maxBufferSize: 60 MB` (`{ maxBufferLength: 30 }` is a no-op default), never evicting played video segments from MSE `SourceBuffer`—a direct OOM risk on Vizio SmartCast and LG webOS.
   - Opening a 500-episode anime season renders **500 unwindowed cards (`+5,133` DOM nodes)** with **`w780` stills**, runs **1,034 `localStorage.getItem` / 1,031 `JSON.parse`** calls, and executes **`1,007 getBoundingClientRect()` layout reads per single Arrow keypress** (`~2,200` on 1,100-ep seasons). Opening Video Lab's in-player Episode Menu for 500 episodes freezes the main thread for **1,041 ms** with **500 synchronous `localStorage`/`JSON.parse` calls** and **`+7,021` DOM nodes**.
   - During hidden-overlay VidBolt playback, 4 Hz `timeupdate` triggers **52 DOM mutations/sec, 7 style recalculations/sec, and 4 full layouts/sec** inside a hidden overlay.
   - `hero-trailer.js` mounts and plays a brand-new full YouTube `<iframe>` + `YT.Player` + hardware decoder after only **300 ms**, even when the user configured a 3–20 s trailer delay.
   - Watch Search renders **18 simultaneous `backdrop-filter: blur(8px)` badges** on Vizio TV UA, and LG webOS 6.x (Chromium 79) suffers broken Details scrolling (`.detail-scroller` missing from `@supports not (inset: 0)`), carousel 16 px jumps (`html.lg-no-flex-gap`), and an uncaught `ReferenceError: renderDiag is not defined`.
4. **Mobile PWA playback sync and playback edge cases have verified production breaks:**
   - Launching Video Lab via same-origin `/lab/player-overlay.html` on mobile **completely breaks checkpoint sync**: `search.js` skips `#checkpoint=` for non-Video-Lab origins, and `watchCheckpointApi` **empirically returns HTTP 403** when `Origin` is the Watch origin. Meanwhile `player-overlay.js` drops the 600 s/1200 s pre-roll guard when `!checkpointSync`, allowing pre-roll ads to corrupt local mobile progress.
   - Premature `issueBoltRestore()` on `vidbolt:ready` traps mobile in `tap-to-start` for **20–25 s** after playback starts; mobile `touchWatch` also deadlocks cross-origin anime iframes (`strm.cx`, `megaplay.buzz`) and YapGrid (`pointer-events: none`).
5. **Video Lab playback and subtitle delivery have high-severity functional defects:**
   - `HorizonFocusLease` retains a detached iframe reference after `#player-frame` cloning, permanently breaking YapGrid SmartCast commands after any reload or provider switch.
   - `desktopWatch` fails to exclude LG webOS/Tizen/SmartTVs, so pressing **Back** on an LG Magic Remote exits the player instead of hiding controls.
   - VidBolt Rewind/Forward fails silently when paused >15 s, HLS keyframe snaps >5 s lock controls/captions/progress for 20–25 s, and pre-roll ads trigger "Up Next" and steal TV remote focus.
   - `TMDB_TOKEN` is omitted from `wrangler.video-lab-preview.jsonc` (silently disabling OpenSubtitles and TVDB-less Subvault); `SubDL` discards all matches after `matches[0]` (breaking "try another version"); `episodeMatch()` regex matches `DDP5.1`/`Season.1` as episode numbers; `extractSubtitleZip()` sorts `__MACOSX/._*` and `Arabic.srt` ahead of `English.srt`; and pure-JS `unxz` + `assToVtt` consumes **11.65–101.50 ms CPU** on 200 KB–2.5 MB fansubs (exceeding Cloudflare Workers Free 10 ms and Paid 50 ms default limits), while failing on UTF-16/CP1252 and BOM-prefixed ASS (`0 cues`).
6. **Cloudflare cost, security, and DoS exposure:**
   - Watch Worker implements **zero Cloudflare Edge caching (`caches.default`)** despite comments claiming it is the primary cost control.
   - Unauthenticated `/api/discover-similar` runs with **`AI_RECOMMENDATIONS_MODE="on"`** in production (`wrangler.universal-search-preview.jsonc`), protected only by an isolate-local rate limiter that clears all buckets at >1,000 IPs—allowing trivial Workers AI neuron exhaustion.
   - Unauthenticated `/api/playback-checkpoints/{write,read}` has a hard 256-row/shard cap with **no LRU eviction** and 7-day TTL (7-day storage lockout DoS), 16× DO fan-out, and executes `CREATE TABLE` on empty shards during reads.
   - Unauthenticated `/api/arabic/relay-catalog` proxies with `ISSUER_SECRET` to Oracle (`129.213.139.127`), which calls back into Watch + TMDB + scrapers.
   - Watch static HTML and Video Lab's `/owner` TV approval page ship **without `X-Frame-Options` / HTTP `frame-ancestors`**, `/lab/*` proxies 10 internal debug/lab pages onto Watch's origin (plus a verified `//media/` double-slash prefix bypass), and `./video-lab` deploys **27.9 MB of MP4 test fixtures** plus unauthenticated public MP4 relays.
   - Privacy defect: `clearHistory()` and `deleteHistory()` permanently copy the user's pre-deletion viewing history into `localStorage["horizon-universal-search-history-backup-v1"]` and leave checkpoint tokens active for 7 days.

### Measurement Methodology & Hardware Caveat

> **Important Distinction:** All browser timings, DOM counts, layout durations, and CPU-throttled profiles below were collected on **macOS Apple Silicon using Desktop Google Chrome (`playwright-core` + CDP, with 4×/6× CPU throttling for mobile/TV simulations)** and **Node.js v22.14.0**. They are reproducible diagnostic baselines and **must not be represented as physical Vizio VQD50R-1007 (SmartCast), physical LG NANO90 (webOS 6.x / Chromium 79), or physical iPhone Safari measurements**. Physical SmartCast/webOS SoCs have dramatically slower single-thread JS/layout execution, tighter GPU texture memory, synchronous IPC `localStorage`, and stricter WebKit/Chromium 79 quirks than 6× throttled Apple Silicon Chrome; accordingly, every TV/iOS optimization below includes explicit on-device acceptance criteria.

Every finding is classified into one of three tiers:
- **Verified Defect:** A concrete bug, broken contract, crash, security flaw, or data-loss issue proven by exact code inspection and/or direct empirical reproduction.
- **Measured / Code-Verified Inefficiency:** Working behavior that demonstrably wastes CPU, GPU, RAM, network quota, Durable Object wakes, or startup latency.
- **Potential Improvement:** Architectural cleanup, maintainability hardening, or defense-in-depth refinement with lower urgency or broader scope.

### Key Empirical Measurements Baseline

| Measurement | Environment / Context | Measured Value | Significance |
|---|---|---:|---|
| Node unit test suite (`tests/*.test.js`) | Node v22.14.0 | **746 / 746 pass** (5.75 s) | Strong existing unit-test safety net |
| Watch `index.html` asset payload | 22 JS/CSS files (excl. 44.2 KB fonts) | **829.6 KB raw** / 193.2 KB gz / 163.1 KB br | **268.0 KB raw (32.3%) / 68.4 KB gz (35.4%)** is non-English/LG/mock dead weight |
| Video Lab `player-overlay.html` payload | 13 JS/CSS files | **463.3 KB raw** / 112.0 KB gz / 88.8 KB br | **102.4 KB raw (22.1%) / 31.1 KB gz (27.8%)** is anime code loaded on non-anime plays |
| Video Lab deployed static assets | `wrangler --dry-run` (`./video-lab`) | **93 files / ~30 MB** | **27.9 MB** is 4 MP4 test fixtures + 9 debug lab pages |
| Watch Worker bundle / Video Lab Worker bundle | `wrangler deploy --dry-run` | **240.0 KiB** (64.4 KiB gz) / **138.5 KiB** (35.7 KiB gz) | Watch Worker bundles 76 KB `anime-index.js` just for an 80-ep cap check |
| Watch Home cold boot (25 v2 history items) | Chrome 1920×1080 Vizio UA, 6× CPU | **30 `/api/*` calls**, **1,027 `localStorage.getItem`**, **1,006 `JSON.parse`** | Hits Worker's 30 req/10s cap on boot before any user input |
| Watch Search view (18 results) | Chrome 1920×1080 Vizio UA, 6× CPU | **18 active `backdrop-filter: blur(8px)` badges** | Violates SmartCast no-blur guardrail |
| Watch Details 500-ep anime season load | Chrome 1920×1080 Vizio UA, 6× CPU | **500 cards**, **`+5,133` nodes**, **1,034 `ls.getItem`**, **`w780` stills** | Unwindowed DOM + 2×N storage parses |
| Watch Details 10× `ArrowRight` (500-ep season) | Chrome 1920×1080 Vizio UA, 6× CPU | **10,070 `getBoundingClientRect()`** (**1,007 / keypress**), 40 layouts | Severe TV D-pad latency on long anime seasons |
| Video Lab hidden-overlay 4 Hz `timeupdate` (2 s) | Chrome 1920×1080 Vizio UA, 6× CPU | **52 DOM mutations/sec**, **7 recalcs/sec**, **4 layouts/sec** | Continuous layout/DOM churn while `controlsOpen=false` |
| Video Lab 500-ep Episode Menu open | Chrome 1920×1080 Vizio UA, 6× CPU | **1,041 ms wall**, **500 `ls.getItem`/`JSON.parse`**, **`+7,021` nodes** | Multi-second freeze risk on physical TVs |
| Mobile `/lab/` checkpoint write (`Origin: WATCH`) | Direct `watchCheckpointApi()` call | **HTTP 403** | Mobile PWA checkpoint sync silently dies on first flush |
| Discover Similar with 4 dislikes | Direct `universal-search-worker.js` call | **HTTP 400 `invalid_query`** | Discover permanently broken for users with ≥4 dislikes |
| Discover seed stripping (`Breaking Bad` -> `BCS`) | Direct `discover-engine.js` eval | **`vibe` 0.376 → 0.267 (-29%)**, **`closest` 0.484 → 0.392 (-19%)** | `synopsis` & `languageAdjustment` both drop to `0` |
| `labRoute` double-slash bypass (`//media/...`) | Direct `labRoute()` call | **HTTP 200** (single-slash: 404); `/lab/anime-lab.html`: **200** | Bypasses `/media/` guard; exposes 10 lab pages on Watch origin |
| `unxz` + `assToVtt` (200 KB / 1 MB / 2.5 MB ASS) | Node v22.14.0 (Apple Silicon V8) | **11.65 ms** / **46.12 ms** / **101.50 ms** median | Exceeds CF Workers Free 10 ms & Paid 50 ms default limits |
| `assToVtt("\uFEFF[Events]...")` | Direct `assToVtt()` call | **0 cues** (without BOM: 1 cue) | BOM-prefixed ASS files silently drop all dialogue |
| `unxz` multi-stream XZ (`"Hello "+"World"`) | Direct `unxz()` call | **`"Hello "`** (truncated) | Multi-stream XZ silently loses trailing streams |
| `npm audit` (root `package-lock.json`) | Node npm audit | **5 vulns (3 high, 2 mod)** in dev-only `wrangler`/`miniflare`/`undici`/`ws`/`semver` | Runtime dep `jose@6.2.13` has **0 known advisories** |

---

## 2. Master Ranked Findings Matrix

Findings are ranked by **Practical Impact**, **Confidence**, **Implementation Effort**, and **Regression Risk**.

| ID | Finding | Subsystem | Type | Impact | Conf. | Effort | Risk |
|---|---|---|---|---|---|---|---|
| **F-01** | Watch Home boot fires 30 `/api/*` calls + `homeDetailCache` permanently caches 429/errors as `null` | Watch Net | Verified Defect | **P0 Critical** | High | Med | Low-Med |
| **F-02** | Mobile PWA `/lab/` checkpoint sync completely broken (HTTP 403 + omitted `#checkpoint=` + unguarded pre-rolls) | Mobile / CF | Verified Defect | **P0 Critical** | High | Low-Med | Low |
| **F-03** | `hls.js` uses `backBufferLength: Infinity` & 60 MB forward buffer + no fatal `NETWORK_ERROR` recovery (TV OOM risk) | Anime / TV | Measured Ineff. | **P0 Critical** | High | Low | Low |
| **F-04** | Discover breaks with HTTP 400 at ≥4 dislikes (`avoid` 50 vs 3) + seed stripping drops 19–29% score + TV genre filter broken | Watch Discover | Verified Defect | **P0 Critical** | High | Low | Very Low |
| **F-05** | Unauthenticated Workers AI neuron burn (`/api/discover-similar` public + `AI_RECOMMENDATIONS_MODE="on"` + broken limiter) | Cloudflare | Verified Defect | **P0 Critical** | High | Low-Med | Low |
| **F-06** | Unauthenticated 7-day storage lockout DoS & 16× DO amplification on `playback_checkpoints` + `LaunchQueue.alarm()` collision | Cloudflare DO | Verified Defect | **P0 Critical** | High | Med | Low-Med |
| **F-07** | Zero Cloudflare Edge cache (`caches.default`) anywhere in Watch Worker | Cloudflare | Measured Ineff. | **P0 Critical** | High | Med | Low |
| **F-08** | 500–2,000-ep anime seasons: 1,034 `ls.getItem` + 1,007 `getBoundingClientRect()`/keypress in Watch; 500 `ls.getItem` + 1 s freeze in Video Lab Menu | Watch / Video Lab | Verified Defect | **P0 Critical** | High | Low-Med | Low-Med |
| **F-09** | `HorizonFocusLease` holds detached `frame` after clone, permanently breaking YapGrid SmartCast commands | Video Lab | Verified Defect | **P0 Critical** | High | Low | Low |
| **F-10** | `TMDB_TOKEN` omitted from Video Lab Wrangler config (silently disables OpenSubtitles & TVDB-less Subvault) | Subtitles / CF | Verified Defect | **P0 Critical** | High | Low | Very Low |
| **F-11** | Privacy defect: `clearHistory()`/`deleteHistory()` permanently archive full history to `localStorage` backup & leave checkpoint tokens active | Watch Privacy | Verified Defect | **P0 Critical** | High | Low | Low |
| **F-12** | Unauthenticated `/api/arabic/relay-catalog` amplification loop sending `ISSUER_SECRET` to Oracle → Watch + TMDB | CF / Oracle | Verified Defect | **P0 Critical** | High | Low | Low |
| **F-13** | Hero trailer spawns/destroys full YouTube `<iframe>` + decoder every 300 ms regardless of 3–20 s `trailerDelay` + blocked-unmute self-destruct | Watch Trailer | Verified Defect | **P1 High** | High | Med | Med |
| **F-14** | Watch boot runs 1,027 `localStorage.getItem` / 1,006 `JSON.parse` calls + 5 unbounded `localStorage` keys + `safeStorage` quota masking | Watch Storage | Measured Ineff. | **P1 High** | High | Med | Low-Med |
| **F-15** | LG webOS 6.x (Chromium 79) breaks Details scroll (`.detail-scroller` missing `inset`), jumps 16 px in carousel, & exits player on Back (`desktopWatch`) | TV / LG webOS | Verified Defect | **P1 High** | High | Low-Med | Low |
| **F-16** | VidBolt state machine defects: premature `issueBoltRestore()` traps mobile 20–25 s; Rewind/Forward dead paused >15 s; GOP >5 s lockout; pre-rolls trigger Up Next | Video Lab | Verified Defect | **P1 High** | High | Med | Med |
| **F-17** | `unxz` + `assToVtt` consumes 11.65–101.5 ms Worker CPU + 32B→4 MB OOB overread + BOM 0-cue bug + UTF-16/CP1252 corruption | Subtitles / CF | Verified Defect | **P1 High** | High | Med | Low-Med |
| **F-18** | Subtitle selection/extraction defects: SubDL discards `matches[1..]`, `episodeMatch()` matches `DDP5.1`/`Season.1`, ZIP picks `__MACOSX`/`Arabic.srt` & caps at 100 files | Subtitles | Verified Defect | **P1 High** | High | Low-Med | Low |
| **F-19** | Missing `X-Frame-Options` / HTTP security headers on Watch HTML & Video Lab `/owner`; `/lab/*` exposes 10 debug pages + `//media/` bypass | Security / CF | Verified Defect | **P1 High** | High | Low | Very Low |
| **F-20** | Unbounded `memory` subtitle cache leak on `caches.default` hits + `animeIdentity` read before cache check + `/lab/` `no-store` override | Subtitles / CF | Verified Defect | **P1 High** | High | Low | Very Low |
| **F-21** | Video Lab 4 Hz hidden-overlay churn: 52 DOM mutations/sec & 4 full layouts/sec while `controlsOpen=false` | Video Lab / TV | Measured Ineff. | **P1 High** | High | Low | Low |
| **F-22** | Arabic catalog intercepts English `/api/title` & `/api/season`; Watch boots 268 KB (32.3%) unused Arabic/LG/mock JS+CSS & fires `/api/arabic/relay-availability` | Watch / Coupling | Verified Defect | **P1 High** | High | Low-Med | Low-Med |
| **F-23** | Anime failover takes 61–148 s; `on.blocked()` permanently skips `begin()` (no watchdog/AniSkip/align); zero `AbortController`; 31-call N+1 KoToTV search | Anime | Verified Defect | **P1 High** | High | Med | Med |
| **F-24** | Mobile `touchWatch` deadlocks `strm.cx`/`megaplay.buzz`/YapGrid; Android TV misclassified as `hz-mobile`; landscape right safe-area clipped; iOS resize resets shelves | Mobile / iOS | Verified Defect | **P1 High** | High | Low-Med | Low |
| **F-25** | `launchingEpisode` never reset on bfcache `pageshow`; transient `/api/recommendations` locks Home empty; `syncPlaybackCheckpoints` has no timeout | Watch Reliability | Verified Defect | **P1 High** | High | Low | Very Low |
| **F-26** | Watch Search paints 18× `backdrop-filter: blur(8px)` on TVs; `search.css:1215` syntax error & legacy episode overrides; layout-property transitions | TV CSS / GPU | Verified Defect | **P1 High** | High | Low | Low |
| **F-27** | Unsandboxed `#player-frame` & MegaPlay (`strict-origin` Referer leak), 7 retired providers in CSP/URL, missing apex `https://vidy.st`, 27.9 MB MP4s & public relays in prod | Security / Assets | Verified Defect | **P1 High** | High | Low-Med | Low |
| **F-28** | Uncaught `ReferenceError: renderDiag is not defined` + infinite retry loop on relay-availability failure + LG Back `461` Home trap | LG webOS | Verified Defect | **P2 Medium** | High | Low | Low |
| **F-29** | Watch D-pad & History API defects: Discover Retry OK broken, `syncActiveHomeHeading` 3 reflows/frame, Instant-mode hold snap-back, `#history-search-input`, Back double-render | Watch UX | Verified Defect | **P2 Medium** | High | Med | Med |
| **F-30** | Checkpoint sync resilience: 400 on single stale/skewed item permanently kills sync; preflighted `keepalive`; `#checkpoint=` lost on pairing; `flush(force,force)` races | Video Lab Sync | Verified Defect | **P2 Medium** | High | Low-Med | Low |
| **F-31** | `PlayerBridge` 30 s dynamic-nonce heartbeat causes 2,880 DO wakes/day + expired-session `1012` disconnect + `/api/pair/rotate` 401 on `rotation_not_due` | Cloudflare DO | Measured Ineff. | **P2 Medium** | High | Low-Med | Low |
| **F-32** | Service Worker caches `no-store` `/owner.*`, throws `TypeError` on offline miss, `?v=` drift (`m7` vs `m8`) & manifest `?v=3` mismatch | Mobile PWA | Verified Defect | **P2 Medium** | High | Low | Low |
| **F-33** | 13 leaked global listeners & 2 timers past `dispose()`; `unloadFrame()` timer leaks; SkipDB ms duration cache-busting; `player-overlay.css` GPU overhead | Video Lab | Verified Defect | **P2 Medium** | High | Low-Med | Low |
| **F-34** | 170 anime titles/seasons unresolvable in `anime-index.js`; 98 KB anime JS eagerly parsed on non-anime plays; `tsukihime()` MAL episode bug; `subvault()` `ref` 400; client 403 wrap | Anime / Subs | Verified Defect | **P2 Medium** | High | Low-Med | Low |
| **F-35** | Oracle `sslip.io` DNS & CSP coupling, `fetchWatchHtmlSafely` SSRF/CA bypass, non-`pipeline` `clientRes` crash risk, `prevTicket` replay, `universal-catalog.mjs` `/^d+$/` typo | Oracle Infra | Verified Defect | **P2 Medium** | High | Med | Low |
| **F-36** | Monolith maintainability: 5,176-line `search.js` & 4,275-line `player-overlay.js` (~26% dead retired-provider code), `check.js` probe bugs, `@font-face` FOUT/preloads, `npm audit` dev deps | Architecture | Potential Impr. | **P3 Low-Med** | High | Med-High | Med |

---

## 3. Horizon Watch Frontend — Networking, State, Recommendations, Discover, Storage & Privacy

### 3.1 Verified Defects

#### F-01: Watch Home boot bursts 30 `/api/*` requests into a 30 req/10s rate limit and permanently poisons `homeDetailCache` with `null`
- **Evidence:** `universal-search/search.js:1374-1379` (`homeDetail`), `1520, 1536` (`showHomeHero`), `2250-2285` (`enrichCandidateRuntimes`), `2570-2595` (`ensureContinueCatalogs`), `universal-search/hero-trailer.js:108-111`, `universal-search-worker.js:848-854` (`limited`).
- **Mechanism:**
  1. `/api/recommendations` omits `runtime`/`episodeRuntime`, so `enrichCandidateRuntimes()` immediately fires **16 concurrent `GET /api/title/:type/:id`** requests in one `Promise.all`—even when the user is on the `For You` tab where the `tv-short` and `movies-short` rows are hidden. When those resolve, `paintRecommendationRows()` rebuilds all 17 rows mid-browse.
  2. `ensureContinueCatalogs()` fires up to **6 concurrent `GET /api/title/tv/:id`** calls directly via `api()`, bypassing `homeDetailCache` (duplicating `showHomeHero`/`trailer.show` fetches) and calling full `renderHomepage()` per resolved item (up to 6 cascading full Home rebuilds).
  3. `showHomeHero()` calls `trailer.show(entry.row)`, which invokes `homeDetail(row)` **at 0 ms** (before `SETTLE_MS`), firing `/api/title` on every card passed over during D-pad navigation.
  4. **Empirical measurement** (Chrome 1920×1080 Vizio UA, 6× CPU, 25 v2 history items): **30 `/api/*` requests on cold boot** (`28` `/api/title/:type/:id`, `1` `/api/recommendations`, `1` `/api/arabic/relay-availability`)—literally saturating `limited()`'s 30 req/10s cap before the first keypress.
  5. `homeDetail()` caches `api(...).then(d => d, () => null)` in `homeDetailCache` with **no eviction and no failure removal**. Every 429, 6 s timeout, or transient hiccup **permanently caches `Promise.resolve(null)`** for that title for the entire session (no hero metadata or trailer ever again).
- **Improvement:**
  - Defer `enrichCandidateRuntimes()` until the TV or Movies tab is actually opened (or return `runtime` / cap concurrency to 3–4 batched requests).
  - Route `ensureContinueCatalogs()` through `homeDetail()` (deduplicating calls) and reconcile Continue Watching once after `Promise.allSettled` instead of calling `renderHomepage()` 6 times.
  - Evict rejected/null entries from `homeDetailCache` (or cache negative results for ≤15 s) and cap `homeDetailCache` via LRU (e.g., 100 entries).
  - Delay `trailer.show` `resolve(row)` until after `SETTLE_MS` (see F-13).
- **Acceptance Criteria:** Cold boot on `For You` with 25 history items issues ≤8 `/api/*` requests; simulated HTTP 429 on `/api/title` does not poison subsequent focus attempts after retry; no 429 responses during 20 rapid `ArrowRight` presses.

#### F-04: Discover breaks with HTTP 400 at ≥4 dislikes, strips critical seed fields (-19% to -29% score), drops 100% of TV shows on genre filter, and refetches on every `renderHomepage()`
- **Evidence:**
  - **HTTP 400 on ≥4 dislikes:** `universal-search/search.js:2470` sends `avoid=avoids.slice(0, 50).join(",")`, while `universal-search-worker.js:318-321, 994-995` validates `avoid` with `recommendationSeeds()` which rejects `parts.length > 3`. **Empirically verified:** `GET /api/discover-similar?type=tv&id=1399&target=same&avoid=movie:1,movie:2,movie:3,movie:4` returns **`HTTP 400 {"error":"invalid_query"}`**.
  - **Seed stripping:** `universal-search/search.js:2502-2514` (`renderDiscoverRows`) copies only `type, id, title, poster, backdrop, genreIds, keywords, creators`, discarding `overview`, `directors`, `cast`, `originalLanguage`, and `date`. **Empirically verified** via `discover-engine.js:scoreCandidate`: for `Breaking Bad` → `Better Call Saul`, `synopsis` drops `0.087 → 0`, `languageAdjustment` drops `+0.10 → 0`, **`vibe` drops `0.376 → 0.267 (-29%)`**, and **`closest` drops `0.484 → 0.392 (-19%)`**.
  - **TV genre filter bug:** `universal-search/search.js:1704-1708` uses Movie TMDB genre IDs (`28, 12, 27, 878, 53`), and `universal-search/discover-engine.js:487-490` checks `candidate.genreIds.includes(requiredGenre)` without mapping via `MOVIE_TO_TV_GENRES` (already defined at `discover-engine.js:19-25`), dropping 100% of TV candidates for Action, Adventure, Horror, Sci-Fi, and Thriller.
  - **Clear Filters blank state:** `universal-search/search.js:1866-1894` (`clearActiveFilters`) resets `discoverMedia = "same"` without calling `loadDiscoverData(true)` when media type changed, leaving only wrong-type candidates and an empty screen.
  - **Unconditional refetch:** `universal-search/search.js:2412-2497` (`loadDiscoverData`) never short-circuits `if (!force && discoverData)`, firing `/api/discover-similar` (and Workers AI) on every `renderHomepage()` (returning from Details/Settings, tab switching, or catalog updates).
- **Improvement:** Accept up to 50 validated `avoid` IDs in a dedicated parser (or filter `avoid` purely client-side and drop `avoid` from the Worker URL/cache key—also solving F-05/cache-busting!), preserve all seed fields in `renderDiscoverRows`, map Movie↔TV genre IDs in `matchesDiscoverFilters`, refetch in `clearActiveFilters` when `discoverMedia` changes, and cache `discoverData` keyed by `(seedKey, discoverMedia)` unless `force === true`.
- **Acceptance Criteria:** User with 10 disliked titles loads Discover with HTTP 200; `renderDiscoverRows` preserves `overview`/`directors`/`cast`/`originalLanguage`; filtering Discover by Sci-Fi/Action on a TV seed returns TV matches; returning from Details to Discover issues 0 `/api/discover-similar` calls.

#### F-08 (Watch Half): Unwindowed 500–2,000-ep anime seasons execute 2×N `localStorage` parses on load and 2×N `getBoundingClientRect()` calls per single Arrow keypress
- **Evidence:** `universal-search/search.js:3708-3803` (`loadSeason`, `makeEpisodeCard`), `4338-4340` (`move`), `universal-search-worker.js:974` (`limit = 2000`).
- **Mechanism:**
  - `makeEpisodeCard()` (`search.js:3794`) calls `updateEpisodeProgress(card, core.readHistory(local))` **for every episode**, triggering `localStorage.getItem` + `JSON.parse` + 200-row migration/sort twice per card (history + library pref), then `syncStartedMarks()` (`3729`) re-parses history again. It also mounts all `N` episode cards directly into live `#episode-list` without `DocumentFragment` or windowing, using `poster(ep.still, "backdrop")` (**`w780`**, ~1.37 MB decoded RGBA each).
  - `move()` (`search.js:4338-4340`) runs `plays.filter(item => Math.abs(item.getBoundingClientRect().top - plays[0].getBoundingClientRect().top) < 2)` **on every arrow press anywhere in Details/Episodes**, even though `columns` is only used on `ArrowDown` in a multi-row grid without recommendations.
- **Empirical Measurement** (Chrome 1920×1080 Vizio UA, 6× CPU, 500-ep season):
  - `loadSeason`: **500 cards**, **`+5,133` DOM nodes** (`9,114` total), **`1,034` `localStorage.getItem`**, **`1,031` `JSON.parse`**, sample image `https://image.tmdb.org/t/p/w780/still_0.jpg`.
  - 10 `ArrowRight` presses: **`10,070` `getBoundingClientRect()` calls (`1,007 / keypress`)**, `40` forced layouts (`48.6 ms` layout + `53.3 ms` script). On 1,100-ep anime (*Detective Conan*/*One Piece*), this scales to **~2,200 `getBoundingClientRect()` calls per remote press**.
- **Improvement:** Read `core.readHistory(local)` **once** in `loadSeason` and pass it into `makeEpisodeCard` (eliminating `syncStartedMarks()` duplicate work), build into a `DocumentFragment`, use `w300`/`w342` for episode thumbnails (keeping `w780`/`w1280` only for the full-screen backdrop), compute `columns` lazily only inside the `ArrowDown` grid branch, and add sliding-window virtualization for seasons >40 episodes.
- **Acceptance Criteria:** Loading a 500-ep season executes ≤3 `localStorage.getItem` calls and keeps attached DOM nodes ≤60 cards (if windowed); 10 `ArrowRight` presses execute ≤30 `getBoundingClientRect()` calls total.

#### F-11: Privacy Defect — "Clear History" and "Remove from History" permanently archive full viewing history in `localStorage` and keep transmitting checkpoint asset IDs
- **Evidence:** `universal-search/core.js:136-162` (`clearHistory`, `backupHistory`), `211-244` (`deleteHistory`), `universal-search/search.js:245-268` (`checkpointKey`).
- **Mechanism:** Both `clearHistory` and `deleteHistory` invoke `backupHistory(storage)`, copying the full pre-deletion `horizon-universal-search-history-v1` JSON verbatim into `localStorage["horizon-universal-search-history-backup-v1"]`, which is never purged or surfaced in UI. `clearHistory` also leaves `horizon-watch-browsed-seasons-v1`, `horizon-watch-episode-catalog-v1`, `horizon-watch-hidden-continue-v1`, `horizon-watch-history-deletions-v1`, and `horizon-watch-checkpoint-access-v1` intact—so Watch continues POSTing cleared title IDs to `/api/playback-checkpoints/read` for 7 days.
- **Improvement:** Stop archiving deleted history into `horizon-universal-search-history-backup-v1` (or auto-purge any migration-only backup after successful schema v2 migration), and make `clearHistory` purge browsed seasons, hidden-continue, deletions, and checkpoint access tokens for the cleared section (plus purge individual title checkpoint tokens in `deleteHistory`).
- **Acceptance Criteria:** After "Clear History" in Settings or History, zero titles from the cleared English history remain anywhere in `localStorage` or `sessionStorage`, and `/api/playback-checkpoints/read` sends no cleared assets.

#### F-22 (JS Half): Arabic catalog hijacks English Watch `/api/title` and `/api/season` calls; `homeDetailCache` leaks across library switches
- **Evidence:** `universal-search/search.js:556-581` (`api`), `4763-4804` (`setContentLibrary`), `universal-search/arabic-catalog.js:829-848` (`findByKey`).
- **Mechanism:** `api()` routes `/api/title/:type/:id` and `/api/season/tv/:id/:s` to `arabicCatalog.fetchDetailAsync` / `fetchSeasonAsync` whenever `arTitle` is found via `arabicCatalog.findByKey(...)`—**without checking `contentLibrary === "arabic"`**. Because `findByKey` checks `ARABIC_TITLES` (real TMDB IDs) and `HorizonArabicSearchEngine.getDynamicByKey` (any TMDB title previously searched in Arabic mode), English Watch users receive Arabic metadata and lose `trailer` data. Furthermore, `setContentLibrary` never calls `homeDetailCache.clear()`.
- **Improvement:** Gate the entire `arabicCatalog` interception block in `api()` on `contentLibrary === "arabic"`, and call `homeDetailCache.clear()` inside `setContentLibrary()`.
- **Acceptance Criteria:** In `standard` (English) mode, `api("/api/title/...")` and `api("/api/season/...")` never consult `arabicCatalog` or `HorizonRoyaCatalog`; switching `arabic → standard` never serves cached Arabic details.

#### F-25: Lifecycle & Resilience Defects (`launchingEpisode` bfcache lock, permanent empty recommendations, un-timed checkpoint read, `NaN` signal strengths, anime catalog limit, `safeStorage` gaps)
- **Evidence & Mechanisms:**
  1. **`launchingEpisode` bfcache lock** (`search.js:3853, 3889, 5013-5017`): `pageshow (event.persisted)` resets `disposed = false` but never resets `launchingEpisode = false`, permanently blocking Play buttons after browser Back.
  2. **Permanent empty Home on transient error** (`recommendations.js:508-510` + `search.js:2293, 2395-2405`): `loadBundle` resolves `{ payload: { seeds: [], candidates: [] }, results: [] }` on network failure; `refreshRecommendations` locks `recommendationLoadedSignature = signature`, preventing retries until history changes.
  3. **Hung checkpoint sync** (`search.js:270-303`): `syncPlaybackCheckpoints` sets `checkpointRequest = clock.fetch(...)` with **no timeout or `AbortController`**; one stalled TV socket permanently disables checkpoint polling.
  4. **`recommendations.signals()` missing `now` default** (`recommendations.js:66-92, 114-118` + `search.js:2243`): Calling `seedQuery(rows, feedback)` without `now` computes `ageDays = NaN` and `strength = NaN`, causing `recommendationSignature` to rank watched items ahead of unwatched "Love It" titles differently from `loadBundle`.
  5. **Episode catalog limits reject long anime** (`core.js:338-354` vs `universal-search-worker.js:974`): `readEpisodeCatalog`/`writeEpisodeCatalog` reject `count > 1000` or total `> 2000`, silently failing storage for *One Piece*/*Detective Conan* and forcing repeated `/api/title` refetches every 10 min.
  6. **`safeStorage` missing `removeItem()` & silent quota masking** (`search.js:41-47`, `core.js:157`): Lacks `removeItem()` and falls back to an in-memory `values` object on `QuotaExceededError`, tricking `checkpointLaunch` into minting volatile `#checkpoint=` tokens lost on navigation.
  7. **Dead "Customers also watched" plumbing** (`search.js:3637-3657`, `index.html:243-246`): Calls nonexistent `HorizonDiscoverEngine.related` on every Details open (and passes `defer = true` without image promotion).
- **Acceptance Criteria:** Reset `launchingEpisode = false` in `pageshow`/`pagehide`; surface an `error` flag from `loadBundle` so `recommendationLoadedSignature` does not latch on failure; add 8 s `AbortController` timeout to `syncPlaybackCheckpoints`; default `now = Date.now()` in `signals()`; align catalog caps to worker's 2,000-ep limit; implement `removeItem()` and surface quota failures cleanly.

#### F-29: Watch D-Pad Navigation, Focus Graph, Layout-Thrash & History API Defects
- **Evidence & Mechanisms:**
  1. **Broken Discover Retry / Seed Picker on TV remotes** (`search.js:4630-4634` vs `4859-4873`): `handleKey` intercepts `OK` on `#watch-filter-empty-clear` and unconditionally runs `clearActiveFilters()` instead of invoking the `click` handler (`Retry` / `Choose Another Seed`).
  2. **3 forced synchronous layouts per scroll frame + null `activeElement` derefs** (`search.js:436-530, 1555, 2161, 4939-4943`): `syncActiveHomeHeading` interleaves DOM writes (`hidden`, `textContent`) with 3 `getBoundingClientRect()` reads on every rAF scroll step and `focus()` call; lines `1555, 2161, 4941` dereference `doc.activeElement` without null guards.
  3. **Instant-mode post-hold snap-back** (`search.js:1005, 4544-4560`): Non-repeat `ArrowLeft`/`ArrowRight` during hold deceleration doesn't call `finishHorizontalMotion()`, so the still-running `motionFrame` overwrites `track.style.transform` and snaps focus back on the next frame.
  4. **`#history-search-input` omitted from `editing` check** (`search.js:4562-4564`): Arrow keys jump out of the input box on desktop; `Backspace` closes History All on TVs.
  5. **History API Back routing defects** (`search.js:357-387, 4595, 4599, 5122, 5139`): `returnWithinWatch` runs `fallback()` AND `history.back()`, triggering double renders; `Episodes → Back` bounces back into `Details`; player return drops `detailSource = "watch"` (sending Back to Search); `Search → Back` pushes instead of popping; `historyBackPending` has no fallback reset.
  6. **Empty tab rail trap & hardcoded `#watch-toggle`** (`search.js:4214-4299`): When a filtered tab or Discover is empty, pressing `ArrowRight` from the Left Rail traps focus on the rail (cannot reach `#watch-filter-strip` or `#watch-filter-empty-clear`), and `ArrowLeft` from TV/Movies/Discover cards jumps to Home instead of the active tab's rail icon.
  7. **Desktop edge-hover 0×0 glowing outline** (`search.js:787-797`, `search.css:1482-1488`): `startEdgeMotion` adds `.is-hold-scrolling` without setting `--hold-outline-width`/`--hold-outline-height`.

### 3.2 Measured / Code-Verified Inefficiencies

#### F-14: Extreme synchronous `localStorage` + `JSON.parse` churn (1,027 calls on boot) and 5 unbounded `localStorage` keys
- **Evidence:** `universal-search/core.js:88-127, 263-295, 338-386, 560-596`, `history-sections.js:80-141`, `search.js:2570-2606, 3521-3529, 3794, 4668-4679, 5043-5076`.
- **Empirical Measurement:** Watch Home boot with 25 v2 history items executes **1,027 `localStorage.getItem`**, **1,006 `JSON.parse`**, and **15 `localStorage.setItem`** calls before user interaction. Every `core.readHistory()` re-parses and runs full `migrateHistoryRows` + sort; every `writeHistory()` runs `migrateHistoryRows` twice; player return runs up to 96 read+write cycles for `episodeTrail`+`progressBatch`; dragging trailer volume/delay sliders (`4668-4679`) writes `localStorage` and rebuilds the entire Settings DOM on every `input` event.
- **Unbounded keys:** `horizon-watch-history-deletions-v1`, `horizon-watch-episode-catalog-v1` (up to 100 seasons/show, never evicted), `horizon-watch-browsed-seasons-v1`, `horizon-watch-active-episodes-v1`, and `horizon-watch-hidden-continue-v1` grow without bound on constrained 2–5 MB TV `localStorage` quotas. Meanwhile `horizon-watch-feedback-v1` caps at 500 with no LRU eviction (`recommendations.js:34-35`).
- **Improvement:** Add a lightweight in-memory read-through cache inside `core.js` (invalidated on writes and `window.addEventListener("storage", ...)`), batch player-return writes into one `writeAllHistory`, debounce/target slider updates without rebuilding Settings lists, and add LRU caps (e.g., 100–200 entries) to all dictionary keys.
- **Acceptance Criteria:** Watch Home boot with 25 history items executes ≤15 `localStorage.getItem` and ≤15 `JSON.parse` calls; total Horizon `localStorage` footprint stays strictly bounded under long-term usage.

#### Additional Watch Inefficiencies
- **Redundant fetches & missing `AbortController` (`search.js:2002, 2387, 2472, 3310, 3511, 3721, 5090-5145`):** TV player return fetches `/api/title/tv/:id` up to 3× and `/api/season` 2× while also booting Watch Home behind it; non-search views (`openDetails`, `loadSeason`, `renderFilterResultsIfActive`, `loadDiscoverData`, `refreshRecommendations`) never abort superseded in-flight requests.
- **Retained detached carousels & broken clone artwork fallback (`search.js:332, 643-760, 1195-1249, 2173-2240`):** Visiting For You + TV + Movies + Discover retains attached tracks AND detached `controller.pool` clones with live `w500` `src` URLs across all 22 row groups (~250–350 decoded bitmaps if TV browser retains offscreen `display:none` images); `carouselSlot` `cloneNode(true)` drops the backdrop/poster fallback error listeners attached on template nodes; `setView:332` resets `scrollLeft` only for a stale 3-row array (`["continue","top","because"]`).
- **Duplicate `renderDetailArt` teardown (`search.js:2612-2630, 3504, 3519`):** Destroys and recreates the `w1280` hero backdrop `<img>` when `/api/title` resolves even when the backdrop URL is identical.
- **Redundant ranking passes & accented Latin search regression (`recommendations.js:518`, `discover-engine.js:68-85, 378-462, 526-532`, `core.js:661-682`, `search.js:2400, 2734`):** `loadBundle` computes a full `rank()` that `search.js:2400` discards before calling `selectRows()` (3–4 more `rank()` passes recomputing `signals()`/`tasteProfile()` each time); `discover-engine.js` re-tokenizes `seed.overview` up to 180× and runs `applyDiversityRerank` 8×; `hideFinished` hides an entire TV series if any single episode was completed; `core.rankResults` splits on `/[^a-z0-9\u0600-\u06FF]+/`, mangling accented Latin titles (*Pokémon*, *Amélie*, *Léon*) already ranked by the Worker.
- **Unthrottled `resize` / `pointermove` / capture-phase `click` (`search.js:3970, 4888, 4901, 4961`):** Capture-phase `click` starts hero artwork + trailer + `homeDetail` right before `openDetails()` tears them down; `activeButtons()` + `move()` double-reads `getBoundingClientRect()`; `pointermove` calls `getBoundingClientRect()` at raw 60–240 Hz; `pagehide` (`5031-5034`) misses several minor animation/fade timers.

---

## 4. Hero Trailer Efficiency & Lifecycle (`universal-search/hero-trailer.js`)

### 4.1 Verified Defects

#### F-13: Full YouTube `<iframe>` + `YT.Player` + hardware decoder churned every 300 ms regardless of 3–20 s `trailerDelay`, and blocked-unmute loop self-destructs before 1 s fallback
- **Evidence:** `universal-search/hero-trailer.js:5` (`SETTLE_MS = 300`), `49-58` (`start`), `72-76` (`changed` `status === 2`), `83-116` (`embed`, `show`); `universal-search/search.js:1396-1401, 1662, 1895-1927, 4999-5004`; `universal-search/lg-webos-adapter.js:76-107`.
- **Mechanisms:**
  1. **300 ms decoder churn:** On every focused poster, `resolve(row)` (`homeDetail` → `/api/title`) + `HorizonLoadYouTubeApi` fire at **0 ms**, and after just **300 ms**, `embed()` creates a brand-new `https://www.youtube-nocookie.com/embed/...` `<iframe>` and `new YT.Player(...)`, loads YouTube's embed bundle, starts streaming and hardware-decoding video hidden behind the hero artwork, then pauses and seeks to 0—even when `trailerDelay` is set to **10 or 20 seconds**! Browsing 10 titles at ~1 s/title boots and destroys **10 full YouTube iframes and TV hardware decoder pipelines** without showing a single trailer.
  2. **No player reuse & static pixel geometry:** Every title tears down the iframe instead of reusing a single `YT.Player` via `loadVideoById()`/`stopVideo()`, and `frame.style.{width,height,left,top}` (`83-90`) never updates on viewport resize.
  3. **Blocked-unmute self-destruction (`49-58, 72-76`):** On older TV browsers lacking `navigator.userActivation` (e.g., Chromium 79 / SmartCast), unmuted `playVideo()` triggers `status === 2` (paused). Lines `72-76` retry `player.playVideo()` **without muting** up to 3 times (`++resumes > 3 → clear()`), burning through all 4 retries in ~200 ms and calling `clear()`—which cancels the 1,000 ms mute-fallback timer (`55-58`) before it can ever run!
  4. **Missing stop triggers (`search.js:1396-1401, 1662, 1895-1927, 4999`):** `invalidatePendingHomeHero()` does not call `trailer.stop()`, leaving trailer audio playing during hold/edge scrolling, tab switches to loading/empty tabs, open `#watch-filter-menu` modals, and desktop window `blur` (split-screen/second monitor).
  5. **Fragile 89 KB coupling & script leak (`hero-trailer.js:109`, `lg-webos-adapter.js:76-107`):** `hero-trailer.js` hard-depends on `root.HorizonLoadYouTubeApi` inside `lg-webos-adapter.js` (preventing removal of the 89 KB LG adapter on non-LG builds), and `loadYouTubeApi` leaks failed `<script>` elements while recursively wrapping `onYouTubeIframeAPIReady` on retry. (`hero-trailer.js:6-7` also has a contradictory comment mentioning `4000` above `REVEAL_MS = 0`.)
- **Improvement:**
  - Defer `resolve(row)` to `SETTLE_MS` (300–400 ms) so rapid D-pad skimming sends zero `/api/title` calls; defer `embed()` to `Math.max(SETTLE_MS, dwellMs - 1500)` (or reuse a persistent hidden `YT.Player` only once `dwellMs - 1500` elapses).
  - In `status === 2` when `!shown`, mute immediately before retrying (preserving the 1 s fallback only as a safety net).
  - Stop trailers in `invalidatePendingHomeHero()`, `openFilterMenu()`, `setWatchTab()`, and window `blur`.
  - Extract a clean ~25-line `loadYouTubeApi` directly into `hero-trailer.js` (removing the failed `<script>` on timeout/error).
- **Acceptance Criteria:** Rapidly stepping across 15 posters at 1 s/card with `trailerDelay = 5 s` creates **0** YouTube iframes; pausing for 5 s starts playback cleanly; blocked unmute falls back to muted playback rather than cancelling; opening filters or switching tabs stops trailer audio immediately; physical Vizio/LG check confirms smooth browsing with no OOM/stutter.

---

## 5. TV Hardware Compatibility, CSS/GPU Rendering, Mobile/iOS & PWA

### 5.1 Asset Loading & Cross-Boundary Bloat on English Watch

#### F-22 (Asset & Boot Half): 32.3–39.7% dead asset payload + unconditional Arabic relay request + synchronous boot reflows on every English/Mobile load
- **Evidence:** `universal-search/index.html:6, 16-37`, `lg-webos-adapter.js:152-265, 397-399, 1795`, `lg-compat.js:29-48, 77`, `watch-i18n.js:116-138`, `search.js:73`.
- **Empirical Asset Inventory (`universal-search/index.html`, 22 JS/CSS files + 44.2 KB fonts):**
  - Total JS+CSS: **829.6 KB raw** (**193.2 KB gzip** / **163.1 KB brotli**) across **22 separate unbundled HTTP requests** (1 blocking script, 5 render-blocking stylesheets, 16 deferred scripts).
  - **7 completely unused non-English/LG/mock files loaded on every English non-LG boot:** `roya-catalog.js` (31.8 KB), `arabic-search-engine.js` (41.4 KB), `arabic-catalog.js` (63.7 KB), `arabic-providers.js` (17.4 KB), `lg-webos-adapter.js` (89.2 KB), `lg-webos-compat.css` (8.0 KB, render-blocking), `mock-data.js` (22.9 KB) = **268.0 KB raw (32.3%) / 68.4 KB gz (35.4%) / 59.0 KB br (36.1%)**. Adding `watch-i18n.js` (13.6 KB), `watch-performance.js` (11.4 KB), `horizon-video-lab-controls.css` (13.0 KB, render-blocking), and `lg-compat.js` (2.9 KB) raises unused English TV/desktop overhead to **315.3 KB raw (38.0%)**—plus `mobile.css` (28.0 KB raw) is render-blocking on every 1920×1080 TV.
  - **Live-measured boot side effects on Desktop, Vizio TV, LG, and English-only Mobile:**
    - `lg-webos-adapter.js` ignores its documented `__HORIZON_LG_MODE__` gate: it injects a 65-line `#lg-player-overlay` DOM tree, runs a `TreeWalker`, attaches a `MutationObserver` + global capture `keydown` listener, and **fires `GET /api/arabic/relay-availability`** (with 2× 9 s retries) on **every English desktop, Vizio, and mobile boot**.
    - `search.js:73` runs `HorizonWatchI18n.capture(doc.body)` + `localizeStatic(false)`, traversing every DOM text node and rewriting ~100+ English nodes to the exact English strings they already contain.
    - `lg-compat.js:42, 77` appends a `<div>` to `document.body` and reads `scrollHeight` on every modern browser, forcing a synchronous layout reflow during boot.
    - `<script src="mobile.js?v=m7">` (`index.html:16`) blocks HTML parsing synchronously before CSS on every TV/desktop just to return `false`.
    - `index.html:6` CSP permits 20+ Arabic/test origins (including `test-streams.mux.dev`, `media.w3.org`, `horizon.129-213-139-127.sslip.io`, `roya.tv`) and `'unsafe-inline'` in `style-src` solely for six `style="margin-top:20px;"` attributes (`L380-431`).
- **Improvement:** Lazy-load Arabic scripts (`roya-catalog.js`, `arabic-*.js`, `watch-i18n.js`, `horizon-video-lab-controls.css`) only when `contentLibrary === "arabic"`, load `mock-data.js` / `watch-performance.js` only on `localhost` + `?mock=1`, gate `lg-webos-adapter.js` & `lg-webos-compat.css` behind LG detection (after moving `HorizonLoadYouTubeApi` into `hero-trailer.js` and `keyCode === 461` into `search.js`), guard `lg-compat.js` flex-gap probe on Chromium < 84 / missing `CSS.supports`, add `<link rel="preconnect" href="https://image.tmdb.org">`, and move the six `margin-top: 20px` inline styles into CSS so `'unsafe-inline'` can be removed from `style-src`.
- **Acceptance Criteria:** English Vizio/Desktop/Mobile cold load drops from 22 JS/CSS requests (~830 KB raw) to ≤11 requests (~500 KB raw, >35% reduction); zero `/api/arabic/*` requests fire in English mode; zero forced layout reflows in `lg-compat.js` on modern browsers.

### 5.2 TV CSS & GPU Rendering Defects

#### F-26: 18 simultaneous `backdrop-filter: blur(8px)` badges on Vizio Search, CSS syntax error clobbering episode cards, layout transitions, and contrast bugs
- **Verified Defects:**
  1. **`backdrop-filter: blur(8px)` on Search badges (`universal-search/search.css:357`):** While `identity.css:99` removed `backdrop-filter` from `.watch-filter-strip` for SmartCast, `.search-badge` was missed. **Live-verified on Chrome Vizio TV UA:** **18 simultaneous `backdrop-filter: blur(8px)` elements** active on Search results. Replace with opaque/semi-opaque `rgba(12, 14, 18, 0.88)` on TV/non-mobile.
  2. **CSS syntax error & duplicate legacy episode rules (`universal-search/search.css:1215-1232` vs `1111-1173`):** Five orphaned declarations + an unmatched `}` sit at top-level after `.detail-credits a:focus` (`L1214`), followed by legacy `.episode-art`, `.episode-progress`, `.episode-list .episode-play strong/small`, and `.episode-list button:focus` blocks that silently override the Prime-style rules above.
  3. **Layout-property transitions (`search.css:261-273`, `identity.css:247-248`, `horizon-video-lab-controls.css:208, 214, 263, 285, 403, 424`):** Keyboard keys animate `border: 1.5px → 2px` + `font-weight: 700` via `transition: all 80ms`, and player controls animate `height`/`border-width` on focus, triggering main-thread reflows on every D-pad tap.
  4. **Invisible white-on-cream `✓` checkmark & dropped rail `.is-focused` (`search.css:1756-1758` vs `identity.css:155, 163, 179-187, 316-328`):** Focused selected Control Shading buttons paint `#ffffff` `::after` over `#fff8eb` (~1.05:1 contrast), and `identity.css:316` outranks `.rail-action.is-focused` (`L163`) while `L326` only matches `:focus`.
- **Code-Verified Inefficiencies:**
  - **9 `transition: all` declarations** (`search.css:61, 180, 228, 268, 341, 448, 528, 697, 799` etc.) and resting per-card `box-shadow`s on every unfocused `.poster-art` (`search.css:340, 1506`) across 20–50 visible TV cards.
  - `clip-path: inset(...)` on full-viewport `.watch-rows-scroll` (`identity.css:60`) forces an extra compositor mask surface and breaks on pre-Chromium-79 TVs lacking `clamp()`.
  - `@font-face` (`identity.css:4-6`) declares only weights `400`/`600` (`Horizon`) and `700` (`Horizon Wide`), causing faux-bold on 16 `font-weight: 700` rules, no `<link rel="preload" as="font">`, and unversioned font URLs (forcing mobile SW network-first on every boot).
  - ~70% of `lg-webos-compat.css` (`L86-108, 130-330`) and several blocks in `search.css` (`L6-10, 136-143, 1243, 1257-1293`) are dead CSS.
- **Acceptance Criteria:** Zero active `backdrop-filter` elements across Watch Home, Search, Details, Episodes, History, and Settings on Vizio/LG TV UAs; `search.css` passes CSS lint with zero parse errors; keyboard/control focus transitions mutate only `transform`/`opacity`/`background-color`; Control Shading focused checkmark achieves ≥7:1 contrast.

### 5.3 LG webOS 6.x (Chromium 79) & Vizio SmartCast Compatibility

#### F-15 & F-28: Verified LG webOS 6.x / Chromium 79 breakage & uncaught runtime errors
- **Evidence & Verified Defects:**
  1. **Details & Episodes scrolling completely broken on Chromium < 87 (`search.css:710-715` vs `lg-webos-compat.css:4-35`):** `.detail-scroller` uses `position: absolute; inset: 0; overflow-y: auto;` but is **omitted** from `@supports not (inset: 0)`. On LG webOS 6.x (Chromium 79), `inset: 0` is dropped, expanding `.detail-scroller` to its full intrinsic height (~200vh+) clipped by `.detail-view { overflow: hidden; height: 100vh }`—preventing scrolling down to Episodes.
  2. **16 px carousel misalignment & snap jump on LG webOS 6.x (`lg-webos-compat.css:61-63` vs `search.js:732, 1207-1216`):** `html.lg-no-flex-gap .watch-home-track > .home-card + .home-card { margin-left: 16px }` applies to `position: absolute` virtualized cards that already have JS-computed `left = step * ordinal`. Child #0 gets `+0px`, children #1+ get `+16px`, and when `trimHomeCarousel` removes child #0, child #1 snaps 16 px left.
  3. **10+ Flexbox `gap` containers missing Chromium 79 fallbacks** (`episode-list`, `detail-rec-list`, `search-field`, `focused-episode-meta`, `seasons`, `season-selector-btn`, `history-all-*`, `settings-entry`, etc.) while `lg-webos-compat.css:58, 74` injects spurious margins onto English `gap: 0` containers (`.watch-rail`, `.settings-categories`).
  4. **Distorted `@supports not (aspect-ratio: 1 / 1)` heights & unguarded `clamp()` (`lg-webos-compat.css:38-55`, `search.css:1492-1495`, `identity.css:19-21`):** Hardcodes `158px` for 422 px-wide 16:9 home cards (2.67:1 squashed strip instead of `238px`), `280px` instead of `315px` for 2:3 posters, and `185px` instead of `221px` for episode stills; 107 lines in `search.css` and 39 in `identity.css` use `clamp()` with no fallback for pre-Chromium-79 SmartCast.
  5. **LG Back key `461` traps users & couples to Arabic (`lg-webos-adapter.js:154-158, 1876-1892`, `search.js:4513-4523`, `lg-webos/appinfo.json:12`, `lg-webos/index.html:49-51`):** `search.js:keyName()` lacks `code === 461`, relying on `lg-webos-adapter.js` (which early-returns if `HorizonArabicCatalog` is absent!). On Watch Home or the offline `.ipk` boot page, Back `461` is swallowed without calling `window.PalmSystem.platformBack()`.
  6. **Uncaught `ReferenceError: renderDiag is not defined` (`lg-webos-adapter.js:911, 920`):** Thrown on every HTML5 `<video>` `loadedmetadata` and `play` event.
  7. **Infinite `/api/arabic/relay-availability` retry loop (`lg-webos-adapter.js:1647, 1658-1660, 1678-1682`):** Closure variable `waitingForFlag` stays truthy on failed retry, recursively hammering `/api/arabic/relay-availability` until Back is pressed.
  8. **English playback hijack & deep-link race (`lg-webos-adapter.js:1611-1612, 1918-1923`, `search.js:5159-5169`):** Even in `standard` mode, any ID matching `arabic.findByKey` with `royaSeriesId` hijacks English Video Lab playback into `#lg-player-overlay`; `?play=tv` deep links execute before `DOMContentLoaded` registers `__HORIZON_LG_LAUNCH__`.
  9. **`detectFlexGap()` DPR/zoom fragility (`lg-compat.js:42`) & `.ipk` offline redirect trap (`lg-webos/index.html:26-44`):** `scrollHeight === 1` on a `1px` `rowGap` mis-fires at 125%/150% zoom; `lg-webos/index.html` calls `location.replace()` whenever `navigator.onLine !== false` (true on LAN without internet), destroying the local Retry UI.
- **Acceptance Criteria:** Add `.detail-scroller` to `inset: 0` fallback; restrict `lg-no-flex-gap` carousel rule to `:not(.is-virtualized)` tracks; move `code === 461` + `PalmSystem.platformBack()` at root Home into `search.js`; remove `renderDiag()` calls and fix `waitingForFlag`; verify on physical LG NANO90 (webOS 6.x) that Details scrolls cleanly to Episodes, cards align without jumping, and Back exits cleanly from root Home.

### 5.4 Mobile, iOS Safari & Standalone PWA

#### F-24 & F-32: Verified Mobile, iOS Safari, and Service Worker Defects
- **Verified Defects:**
  1. **Generic Android TV / Google TV misclassified as `hz-mobile` (`mobile.js:5-11`, `search.js:83-88`):** Devices whose UA contains `Android` without `Vizio|SmartCast|Web0S|Tizen|BRAVIA|AFT[A-Z]` (e.g., NVIDIA Shield TV, Onn Google TV, TCL/Hisense Google TV) receive the phone UI (stripping TV focus outlines via `outline: none !important` and hiding the TV keyboard). Meanwhile `search.js:83` omits `Tizen|HbbTV|CrKey|BRAVIA|AFT[A-Z]` and neither checks `sessionStorage["horizon-lg-mode"]` / `PalmSystem` after `?lg=1` is stripped by `replaceState`.
  2. **Right safe-area inset ignored in landscape (`mobile.css:9-11, 41, 94, 130, 142, 162, 199, 226, 252, 307, 333`):** `--m-gutter` only includes `--m-safe-left`, clipping `#mobile-details`, `.m-tabs`, `.watch-hero-copy`, and `.view` behind the iPhone Dynamic Island/notch when rotated with notch on the right.
  3. **`:has()` and `:focus-visible` drop entire CSS rules on iOS Safari < 15.4 / Android Chrome < 105 (`mobile.css:44-45, 328-329`):** Exposes the Content Library toggle on English-only mobile (breaking `lang` vs English-locked history) and leaves sticky white TV focus rings on tapped mobile cards.
  4. **`window.resize` destroys & rebuilds all mobile Home shelves when iOS Safari address bar collapses/expands (`search.js:4963-4989`):** Resets horizontal scroll positions to `0` and flashes posters during ordinary vertical scrolling on mobile Safari.
  5. **Hardcoded `vh` units inside mobile Details/Hero/Filter rules (`mobile.css:111, 172, 182, 186, 199, 202, 229, 318, 322`):** Diverges from `--m-height: 100dvh` in Safari browser mode, misaligning landscape backdrops/scrims behind the bottom toolbar.
  6. **iOS keyboard scroll-residue misses swipe-down dismiss & >120 ms animation (`mobile.js:64-79`):** `settle()` runs only at 120 ms (shorter than iOS ~300 ms animation), ignores `visualViewport.scroll`, and bails while `INPUT` stays focused.
  7. **Sub-44pt touch targets (`mobile.css:276-277`, `search.css:1645, 1806`) & 2 px Search negative-margin bleed (`mobile.css:41, 252`).**
  8. **Service Worker (`universal-search/sw.js`) defects:**
     - **Caches `Cache-Control: no-store` `/owner.css` & `/owner.js`** (`sw.js:20-26, 31` vs `watch-worker-entry.js:66-76`): Excludes `/api/` and `/lab/` only, never inspects `Cache-Control: no-store`.
     - **Throws unhandled `TypeError` on offline uncached static miss** (`sw.js:53-54`): `caches.match(request)` resolves to `undefined`, failing `event.respondWith(undefined)` instead of returning `Response.error()`.
     - **Manifest cache-key mismatch & `?v=` drift (`sw.js:4-5, 48-54`, `index.html:9, 16-37`):** Precaches `/manifest.webmanifest` while `index.html` loads `manifest.webmanifest?v=3`; `VERSION` is stuck at `horizon-watch-m7` while `mobile.css` is `v=m8`; old `?v=` entries are never pruned inside the active cache; `recommendations.js`, `discover-engine.js`, all 3 `.woff2` fonts, and all 9 `.svg` icons lack `?v=`, forcing network-first RTTs on every cold mobile PWA launch.
  9. **Diagnostics page (`universal-search/check.js:22, 35-36, 41`):** Non-JSON 401/403 from a captive portal/WAF throws `SyntaxError` and reports `"invalid response"` instead of `"HTTP 403"`; HLS probe only tests Apple native `canPlayType`, falsely reporting `"no native support"` on Android Chrome / Chromium despite MSE `hls.js` support.
- **Code-Verified Inefficiencies:** Progressive-render FOUC while `mobile.js` waits for `readystatechange` (`interactive`) to reparent the rail/hero; 4 stacked `backdrop-filter: blur(...)` surfaces including 10 blurred `.filter-chip` pills inside a horizontal scroller (`mobile.css:90, 167, 193, 253`); `watch-desktop-pointer` added on mobile (`search.js:86-88`) causing white desktop hover rings on Android tablets with mice.
- **Acceptance Criteria:** Skip `window.resize` shelf teardown on `mobileUi` when viewport width is unchanged; add `--m-safe-right` symmetrically; hide `.settings-entry` library row via class/ID instead of `:has()`; skip `/owner*` and `no-store` responses in `sw.js`, return `Response.error()` on offline miss, align manifest `?v=3` and version all static JS/CSS/fonts; verify on physical iPhone (Safari + standalone Home Screen, portrait + landscape both orientations, search keyboard dismiss) and Android Chrome.

---

## 6. Video Lab Playback — Providers, Buffering, Seeking, Sync, Recovery, Checkpoints & Menus

### 6.1 Verified Defects

#### F-02: Mobile PWA (`/lab/player-overlay.html`) has completely broken checkpoint sync & unguarded pre-roll progress overwrite
- **Evidence:** `universal-search/core.js:700`, `universal-search/search.js:259` (`checkpointLaunch`), `cloud/watch-checkpoint-api.js:4-5, 58`, `cloud/browser-preview-auth.js:4`, `video-lab/checkpoint-sync.js:3, 45`, `video-lab/player-overlay.js:242, 289`.
- **Mechanism (3 compounding defects):**
  1. Watch mobile launches the player same-origin at `<WATCH_ORIGIN>/lab/player-overlay.html` (`core.js:700`), but `checkpointLaunch()` (`search.js:259`) skips attaching `#checkpoint=<32hex>` unless `target.origin === "https://horizon-video-lab-preview.ali-al-anbari.workers.dev"`.
  2. Even if `#checkpoint=` were attached, `watchCheckpointApi` (`cloud/watch-checkpoint-api.js:58`) calls `browserWriteAllowed(request, PLAYER, ACTION)`, strictly rejecting `Origin: WATCH` with **HTTP 403** (**empirically reproduced** via direct invocation), which causes `checkpoint-sync.js:45` to set `stopped = true` permanently.
  3. Because `checkpointSync` is `null` on mobile, `player-overlay.js:289` (`if (checkpointSync && duration < ...)`) **skips the 600 s/1200 s pre-roll duration guard**, allowing short VidBolt ads to overwrite local mobile progress (`horizon-video-lab-progress-v1`, which Watch itself never reads). Any iOS/Android PWA user who swipes away the app or loses the tab without tapping `#watch-exit` loses all viewing progress.
- **Improvement:** Allow `Origin === WATCH` (in addition to `PLAYER`) on `/api/playback-checkpoints/write`, permit `target.origin === root.location.origin && target.pathname.startsWith("/lab/")` in `checkpointLaunch()`, and gate the 600 s/1200 s pre-roll guard on `route.fromSearch` rather than `!!checkpointSync`.
- **Acceptance Criteria:** Launching Sintel via `/lab/player-overlay.html` attaches `#checkpoint=`, POSTs to `/api/playback-checkpoints/write` with `Origin: WATCH` and receives HTTP 200, and killing the tab mid-playback restores Resume on Watch Home upon relaunch; a 30 s pre-roll never overwrites saved progress.

#### F-09: `HorizonFocusLease` keeps a stale detached `frame` reference after `#player-frame` cloning, permanently breaking YapGrid SmartCast commands
- **Evidence:** `video-lab/player-overlay.js:1940` (`createPlayer`), `2110`, `3348-3357` (`loadProviderFrame`), `video-lab/focus-lease.js:48`.
- **Mechanism:** `lease = HorizonFocusLease.create(frame, ...)` captures the initial `#player-frame` element once at boot. Whenever `loadProviderFrame` reloads from `about:blank` (`reloadYapGrid`, `stopAndUnloadProvider`, or switching VidBolt → YapGrid), it clones `#player-frame`, swaps it into the DOM, and reassigns `frame = nextFrame`, **never updating `lease`**. Subsequent `lease.begin()` calls focus the detached old iframe, causing `doc.activeElement !== frame` to fail permanently (`"YapGrid did not become the active element; no command was sent."`).
- **Improvement:** Pass a getter `() => frame` (or add `lease.setTarget(frame)`) so `HorizonFocusLease` always targets the live iframe.
- **Acceptance Criteria:** Switching `VidBolt → YapGrid` or invoking `reloadYapGrid()` still passes `doc.activeElement === frame` and dispatches commands through `PlayerBridge` in unit/E2E tests.

#### F-15 (Video Lab Half): `desktopWatch` fails to exclude LG webOS / Tizen / SmartTVs — Back key exits player on LG Magic Remote
- **Evidence:** `video-lab/player-overlay.js:137` (`touchWatch`) vs `140-143` (`desktopWatch`), `2959` (`onKey`), `3251`, `4261`.
- **Mechanism:** `touchWatch` excludes `/Vizio|SmartCast|Web0S|webOS|SmartTV|NetCast|Tizen/i`, but `desktopWatch` only excludes `/Vizio|SmartCast/i`. LG webOS Magic Remote reports `(pointer: fine)`, setting `desktopWatch = true`. Consequently, controls open immediately at start, **pressing Back while controls are open immediately exits the player instead of hiding controls**, the desktop Fullscreen button appears on TV, and `vidbolt-native-focus` is hidden.
- **Improvement:** Share one canonical `isTvRuntime` regex (including `Web0S|webOS|SmartTV|NetCast|Tizen|HbbTV|CrKey|BRAVIA|AFT[A-Z]|Android.*TV` + `?lg=1` / `PalmSystem`) across `touchWatch`, `desktopWatch`, `mobile.js`, and `search.js`.
- **Acceptance Criteria:** Under LG webOS UA + `(pointer: fine)`, `desktopWatch === false`, controls start hidden, and first Back hides controls while second Back exits.

#### F-16: VidBolt & Provider State Machine Defects (Mobile 20–25 s `tap-to-start` trap, Rewind/Forward dead paused >15 s, GOP >5 s lockout, pre-rolls triggering Up Next, dead `onerror`, VidZen/Vidy bugs)
- **Evidence & Verified Defects:**
  1. **Premature `issueBoltRestore()` traps mobile for 20–25 s & drops resume (`player-overlay.js:1005-1031, 1072-1074`):** Fires on `vidbolt:ready` (before user tap on `touchWatch`), setting `restoreAttempted = true` and `seekTarget = target` (`seekUntil = now + 20000`). If VidBolt ignores pre-gesture `seek`, it is never retried on `vidbolt:play`, and `tap-to-start` exit (`seekTarget === null`) stays blocked for **20–25 s** after playback starts (leaving the raw ad iframe tappable and blocking captions/seeks/progress).
  2. **Rewind/Forward silently broken when paused >15 s + no seek coalescing + 20–25 s HLS GOP lockout (`player-overlay.js:1080-1082, 2646-2648, 2762`):** `activateControl` calls `sendBoltSeek(delta)` without `allowPausedPosition = true` (unlike scrubber/SkipDB), so `now() - positionAt > 15000` silently returns `false` after 15 s paused. Concurrent taps drop silently (`if (boltSeekPending) return false`). And `seekArrival` requires `seekDelta <= 5 s`, so HLS streams with 6–10 s keyframe intervals lock seeking, scrubbing, captions, SkipDB, and progress for 20–25 s.
  3. **Pre-roll ads trigger "Up Next" and steal TV focus (`player-overlay.js:1057, 1107, 1134, 2402`):** `vidbolt:ended` and `>= 0.95` `timeupdate` call `startUpNext()` **without** checking `credibleBoltCompletionTimeline()` (`duration >= 60`) or the 600 s episode floor, letting a 15–30 s ad summon `#up-next` and steal remote focus before the show starts.
  4. **Duplicate VidBolt restore + unfloored `startAt=0` (`player-overlay.js:3383-3391, 3789-3792`, `playback-providers.js:146`):** Sends both `?startAt=<float>` (including unfloored floats and `startAt=0`) AND a `postMessage` `seek` on `ready`.
  5. **Stale pre-seek `timeupdate` snaps playhead back & jittering clock defeats stall detection (`player-overlay.js:1086-1088, 1110, 1126-1130, 3675-3685`):** Pre-seek packets overwrite `boltPosition`; resetting `progressReference` downward on any backward jitter lets a 0.3 s oscillation (`10.0 → 9.7 → 10.0`) falsely mark `s.healthy = true`.
  6. **Dead cross-origin `<iframe onerror>` auto-recover & silent TV stalls (`player-overlay.js:960-994, 3826-3855`):** Cross-origin iframes fire `load`, never `error`, on HTTP 4xx/5xx/TLS/CSP failure; TV/desktop stalls (`55 s` startup / `45 s` playback) never show an on-screen recovery prompt; on mobile `touchWatch`, the stall warning auto-hides after 5 s (`IDLE_MS` + `player-overlay.css:202`) and `stallOffered` blocks re-alerting.
  7. **VidZen / Vidy / Mobile provider defects:** VidZen clears `labRestoreTarget` before `sendVidzenControl("seek")` checks `frameLoaded`, dropping early-message resumes (`3553-3554, 3618-3620, 884`); Vidy `reloadProvider()` is a no-op when `virtualPaused` is set after timeout (`807-828, 3333-3337`) and `virtualSeek()` skips `renderTimeline()` (`865-872`); mobile `touchWatch` leaves `strm.cx`/`megaplay.buzz` (`3441`, `player-overlay.css:11`) and `YapGrid` (`3404`) at `pointer-events: none` (deadlocked on mobile), while exiting `tap-to-start` prematurely on `vidy`/`vidzen` before clock advance (`3574`, `playback-providers.js:84, 96`).
  8. **Subtitle & protocol edge bugs:** Switching `KoToTV → VidBolt` sets `embeddedCaptions = true` and turns captions off (`3751, 3424, 461-477`); line `3882`/`4056` overwrites `#subtitle-mode` using `provider === VIDBOLT` instead of `usesHorizonSubtitles()`; `player-diagnostics.js:126` drops rejections for `vidy`/`vidzen`; `playback-providers.js:350, 568-595` lacks JSON size cap and `try/catch` on `VIDFAST`/`CINESRC`.
- **Context on `docs/VIDBOLT_SYNC_ISSUE.md`:** Horizon cannot directly control VidBolt's cross-origin A/V media clock (already confirmed on the Nov 7 build on Vizio VQD50R-1007). However, eliminating **duplicate restore (`?startAt=` + `postMessage` seek)** and adding **seek coalescing** (combining rapid `+10s/+10s/+10s` taps into one single `seek` after 250–350 ms) directly reduces the number of back-to-back seeks hitting VidBolt's decoder—the primary trigger of Vizio A/V desync!

#### F-30: Checkpoint Sync Resilience & Lifecycle Defects
- **Evidence:** `video-lab/checkpoint-sync.js:11, 21, 33-46`, `cloud/watch-checkpoint-api.js:23, 66-67`, `video-lab/player-overlay.js:306, 315, 1773, 2247`, `video-lab/player-setup.js:23`.
- **Verified Defects:**
  1. **Single stale/clock-skewed item kills sync forever:** If any queued item has `updatedAt < now - 24h` (e.g., rehydrated from `localStorage`) or `updatedAt > now + 60s` (TV clock drift), the Worker returns HTTP 400 and `checkpoint-sync.js:45` permanently sets `stopped = true` for the entire session.
  2. **CORS-preflighted `keepalive` on `pagehide` + 60 s initial suppression:** `lastStarted = Date.now()` suppresses the first periodic flush for 60 s; custom `X-Horizon-Action` + `application/json` triggers CORS `OPTIONS` preflight, which Safari/WebKit and older SmartCast browsers frequently drop during `pagehide` teardown.
  3. **`#checkpoint=` lost on pairing return & non-subtitle episode transitions (`player-overlay.js:1773, 2247`, `player-setup.js:23`):** Pairing setup drops `location.hash`, and `transitionTo` nests fragment preservation inside `if (usesHorizonSubtitles())`. Also `#checkpoint=` is never scrubbed from `location.hash` via `history.replaceState` after reading (stays in browser history).
  4. **Concurrent overlapping POSTs (`player-overlay.js:306, 315`):** Calling `checkpointSync.flush(force, force)` passes `final = true` on every pause/seek, bypassing `checkpoint-sync.js`'s `inFlight` mutex.
  5. **Missing `AbortController` on 10 s timeout (`checkpoint-sync.js:36-41`):** `Promise.race` abandons hung requests without aborting sockets.

#### F-33: Leaked Global Listeners & Timers, `unloadFrame()` Races, and `player-overlay.css` Defects
- **Verified Defects:**
  1. **13 global listeners + 2 timers leaked past `dispose()` (`player-overlay.js:2970-3007`):** Only `message` and `resize` are removed; `keydown`, `fullscreenchange`, `webkitfullscreenchange`, `mousedown`, `pointermove`/`up`/`cancel`, `visibilitychange`, scrub `resize`/`orientationchange`/`blur`, `pagehide`, `pageshow`, `blur`, `online`/`offline`, `audioSession.statechange`, plus `animeNoticeTimer`, `returnCheck`, and the 650 ms `sendVidzenControl` timeout are never cleaned up.
  2. **`unloadFrame()` (`3272-3313`) leaks `labPendingTimer`/`vidzenPendingTimer`**, mutating `virtualPaused` on an unloaded player; `dispose()` (`2980`) skips `unloadFrame()` for YapGrid.
  3. **`tap-to-start` + `.choosing-provider` flash (`player-overlay.css:282-285`):** Reveals all underlying controls behind `#provider-menu` on mobile.
  4. **Incomplete `@supports not (inset: 0)` (`player-overlay.css:395-404`):** Omits `#remote-capture`, `.diagnostics-panel`, and `.timeline-track.is-scrubbable::before` on pre-Chromium-87 Vizio TVs.

### 6.2 Measured / Code-Verified Inefficiencies

#### F-08 (Video Lab Half): In-Player Episode Menu freezes 1 s on 500-ep anime seasons (`500` synchronous `localStorage`/`JSON.parse` calls + `+7,021` DOM nodes)
- **Evidence:** `video-lab/episode-menu.js:61, 114-117`, `video-lab/player-overlay.js:264-275, 383-387`.
- **Empirical Measurement** (Chrome 1920×1080 Vizio UA, 6× CPU, 500-ep season): **`1,041 ms` wall time**, **`500` `localStorage.getItem`**, **`500` `JSON.parse`**, **`+7,021` DOM nodes** (`7,765` total), `60.3 ms` layout duration. Also lacks `AbortController` on rapid Left/Right season switching (`episode-catalog.js:222-241`), and minor bugs exist for Season 0 stepping (`episode-menu.js:42-44`), invalid month strings (`55-56`), and `+` decoding (`episode-catalog.js:24-28`).
- **Improvement:** Read progress map **once** per `show()`, build list in a `DocumentFragment`, and window visible items (e.g., ±15 around current episode) for seasons >60 episodes.

#### F-21: 4 Hz Hidden-Overlay DOM & Layout Churn During Active Video Playback
- **Evidence:** `video-lab/player-overlay.js:1136, 2520-2641, 3675-3685`, `video-lab/player-overlay.css:178-179`.
- **Empirical Measurement** (Chrome 1920×1080 Vizio UA, 6× CPU, `controlsOpen: false`, `aria-hidden: "true"`, 4 Hz VidBolt `timeupdate` over 2 s):
  - **`104` DOM mutations in 2 s (`52 mutations/sec`)**, **`14` style recalculations (`7/sec`)**, **`8` full layouts (`4 layouts/sec`)**—updating hidden `#play-pause`, `#provider-telemetry`, `#timeline-current`, `#timeline-fill.style.width`, `#timeline-playhead.style.left`, and thrashing `skipBoundary` `setTimeout` 4×/sec.
- **Improvement:** Skip all overlay DOM updates (`renderBoltPlayPause`, `renderTimeline`, `renderTelemetry`) while `state === STATES.PLAYBACK_HIDDEN` and flush once immediately inside `showControls()`; animate timeline with GPU-only `transform: scaleX(...)` / `translateX(...)` instead of `width`/`left`; only arm `skipBoundary` when entering a new segment.
- **Acceptance Criteria:** Hidden-overlay 4 Hz playback produces **0 DOM mutations/sec** and **0 layout/style recalculations/sec** (except when a caption cue changes or a Skip button enters/exits).

#### Additional Video Lab Inefficiencies
- **SkipDB cache busting on ms duration drift (`player-overlay.js:2613-2623`):** Keying SkipDB on `Math.round(duration * 1000)` aborts and re-fetches `/api/skips/...` whenever HLS duration jitters by ±10 ms; round to integer seconds (`Math.round(duration)`).
- **Redundant capability probing (`player-overlay.js:3354`, `player-diagnostics.js:19-46`):** Recreates `<video>` and runs 6 synchronous `canPlayType`/`MediaSource.isTypeSupported` probes on every iframe reload/switch/virtual seek; cache static browser capabilities once per page load.
- **GPU overlay costs (`player-overlay.css:22, 55, 101, 230-235, 323, 359, 389, 407, 451`):** `filter: drop-shadow(0 1px 2px #000)` on up to 10 `.action-row` SVGs toggles on every D-pad focus step; permanent `will-change: opacity` on `.control-mask-top`/`.bottom` pins ~3 MB GPU textures even while hidden; infinite `up-next-name-marquee` keeps running while `visibility: hidden`; 4-layer overridden CSS cascade.
- **Shipped asset bloat (`wrangler.video-lab-preview.jsonc`):** Deploys **27.9 MB of MP4 test fixtures** (`horizon-25min.mp4` 14 MB, 3× `sintel-*.mp4` 13.9 MB) + **9 concluded lab HTML pages** (`embed-matrix.html`, `anime-lab.html`, `vaplayer-lab.html`, etc.) + **7 retired providers** (~1,100+ dead lines in `player-overlay.js` + 7 retired `frame-src` origins still URL-selectable, while apex `https://vidy.st` is missing from `frame-src`!). Three scripts (`focus-lease.js`, `player-bridge-client.js`, `player-diagnostics.js`) also lack `?v=` cache busters.

---

## 7. Anime Integration & Subtitle Pipeline (Client + Worker)

### 7.1 Verified Defects & Critical TV Memory Risks

#### F-03: `hls.js` uses `backBufferLength: Infinity` & 60 MB forward buffer + zero fatal `NETWORK_ERROR` recovery
- **Evidence:** `video-lab/anime-player.js:87-95` (`adapters.kototv`) vs vendored `video-lab/vendor/hls.light.1.5.20.min.js`.
- **Mechanism:** Passing `{ maxBufferLength: 30 }` is a **complete no-op** (30 s is already `hls.js`'s default). Vendored `hls.light.1.5.20.min.js` defaults to:
  - `backBufferLength: Infinity` (`1/0`): **Played video/audio segments are NEVER evicted from MSE `SourceBuffer`!** A 24-min anime episode or 2-hour anime movie accumulates indefinitely in TV RAM until `QuotaExceededError` or browser OOM.
  - `maxMaxBufferLength: 600` (10 min), `maxBufferSize: 60_000_000` (60 MB), `frontBufferFlushThreshold: Infinity`, `capLevelToPlayerSize: false`.
  - `manifestLoadPolicy` (up to 60 s) and `fragLoadPolicy` (up to 120 s) outlive `START.kototv.ms` (25 s) and `STALL_MS` (30 s).
  - Fatal error handling (`L88-94`) recovers `MEDIA_ERROR` **only once** (never calls `swapAudioCodec()`), and has **zero `NETWORK_ERROR` recovery** (`hls.startLoad()` is never called—a single transient segment hiccup triggers full failover to `strm.cx`).
- **Improvement:** Configure explicit TV-safe `hls.js` caps: `{ backBufferLength: 30, maxBufferLength: 20, maxMaxBufferLength: 45, maxBufferSize: 20 * 1000 * 1000, capLevelToPlayerSize: true }` (with tighter manifest/frag timeouts ≤10 s), add bounded `NETWORK_ERROR` recovery (`hls.startLoad()`, max 2 retries with backoff), and allow time-windowed `MEDIA_ERROR` recovery (`recoverMediaError()` → `swapAudioCodec()`).
- **Acceptance Criteria:** Playing a 25+ min HLS stream keeps MSE `buffered.start(0)` within ~30–45 s of `currentTime` (verified via `<video>.buffered` in Chrome and physical Vizio/LG); a simulated transient 503 segment recovers cleanly via `hls.startLoad()` without failing over to `strm.cx`.

#### F-10: `TMDB_TOKEN` omitted from `wrangler.video-lab-preview.jsonc` — silently disables OpenSubtitles and TVDB-less Subvault
- **Evidence:** `wrangler.video-lab-preview.jsonc:7`, `maintenance/check-media-release.mjs:17`, `video-lab-subtitles-api.js:269-270, 300-302`.
- **Mechanism:** `secrets.required` lists `["TEAM_DOMAIN", "ACCESS_AUD", "OWNER_EMAIL", "PLAYER_BRIDGE_TOKEN", "SUBDL_API_KEY"]`—omitting `TMDB_TOKEN`. Without `env.TMDB_TOKEN`, `usable` silently drops `opensubtitles` for every title and drops `subvault` whenever `tvdb` isn't in the URL.
- **Acceptance Criteria:** Add `TMDB_TOKEN` to `wrangler.video-lab-preview.jsonc` `secrets.required` and `maintenance/check-media-release.mjs`; verify `/api/subtitles?list=1` returns `opensubtitles` and `subvault` after secret binding check.

#### F-17: Pure-JS XZ + ASS-to-VTT blows past Cloudflare Workers CPU limits (11.65–101.5 ms), has an OOB chunk overread, drops BOM-prefixed ASS, and corrupts UTF-16/CP1252
- **Evidence:** `video-lab-xz.js:3-20, 28, 62, 70-80, 119`, `video-lab-subtitle-ass.js:22-37`, `video-lab-subtitle-sources.js:95, 111`, `video-lab-subtitles-api.js:179, 181, 237`.
- **Empirical Benchmarks & Verified Reproductions (Node v22.14.0 on Apple Silicon V8):**
  - **200 KB high-entropy fansub ASS (26.4 KB `.xz`):** `unxz` 6.64 ms + `assToVtt` 5.01 ms = **11.65 ms** (> Cloudflare Free 10 ms CPU cap).
  - **1 MB fansub ASS (123.9 KB `.xz`):** `unxz` 26.35 ms + `assToVtt` 19.77 ms = **46.12 ms** (near Paid 50 ms default; `wrangler.video-lab-preview.jsonc` sets no `limits.cpu_ms`).
  - **2.5 MB fansub ASS (300.8 KB `.xz`):** `unxz` 62.34 ms + `assToVtt` 39.16 ms = **101.50 ms** (>2× Paid default—and `subtitleApi` tries up to **8 candidates sequentially** in one Worker invocation!). Note that `assToVtt` alone accounts for ~40% of total CPU, contradicting `docs/SUBTITLE_INTEGRATION.md`'s assumption that XZ is the sole bottleneck.
  - **Memory churn:** `unxz(packed, 4 MB)` allocates 4 MB upfront even for a 20 KB file, then `.slice(0, out.size)` copies it again (use `.subarray(0, out.size)` or grow dynamically from `Math.min(maxSize, Math.max(65536, input.length * 8))`).
  - **OOB chunk overread (`video-lab-xz.js:28, 78-80`):** `normalize()` never checks `at < pos + packed` (nor `packed >= 5` or `input[pos] === 0`); a 32-byte crafted input expands to 4 MB via `input[at++] || 0`.
  - **Zero integrity checks & multi-stream truncation (`video-lab-xz.js:5-18`):** Skips CRC32/CRC64/SHA-256 verification and stops at the first `0x00` index (**empirically verified:** `xz("Hello ") + xz("World")` decodes only `"Hello "`). Stored chunk `control === 1` resets `dictStart` without requiring `mode >= 2`.
  - **ASS BOM & parsing bugs (`video-lab-subtitle-ass.js:22-37`):** Leading `\uFEFF` BOM fails `line.startsWith("[")` (**empirically verified: 0 cues vs 1 cue**); `Format:`/`Dialogue:` checks are case-sensitive; literal `"-->"` is emitted unescaped into WebVTT; cipher heuristic drops legitimate tokens like `RX-78-2a`. *(ReDoS audit: all regexes ran in `<0.3 ms` on 50–100 KB adversarial lines—verified clean.)*
  - **Hardcoded UTF-8 (`video-lab-subtitles-api.js:179, 181, 237`, `video-lab-subtitle-sources.js:95, 111`):** Breaks UTF-16LE/BE `.srt`/`.ass` (`\u0000` bytes → 422) and corrupts Windows-1252/Latin-1 punctuation into ``.
- **Improvement:** Add BOM/UTF-16/UTF-8(fatal)→Windows-1252 decoding helper; strip `\uFEFF` before `assToVtt` and match headers case-insensitively; escape `-->`; fix `unxz` bounds (`at < pos + packed`, `packed >= 5`, `input[pos] === 0`), multi-stream loop, and `.subarray()`/dynamic buffer sizing; cap single-invocation XZ+ASS work (e.g., max 2 XZ candidates or smaller `MAX_ASS` on Free tier, or set `limits.cpu_ms` if on Paid plan).
- **Acceptance Criteria:** BOM-prefixed ASS, UTF-16LE SRT, and Windows-1252 SRT decode cleanly; 32-byte malformed XZ throws `invalid_xz`; multi-stream XZ decodes both streams; 200 KB ASS decodes + converts under 10 ms CPU (or fails over safely without hitting Worker CPU kill).

#### F-18: Subtitle Selection & ZIP Extraction Defects (SubDL single-match lockout, `DDP5.1` wrong-episode regex, `__MACOSX`/`Arabic.srt` outsorting `English.srt`, 100-file ZIP cap)
- **Evidence:** `video-lab-subtitles-api.js:55-58` (`episodeMatch`), `72-112` (`selectSubtitle`), `136-182` (`extractSubtitleZip`), `229-240` (`subdl`).
- **Verified Defects:**
  1. **SubDL returns only `matches[0]` (`L111, 229-240`):** Discards `matches[1..]`, completely breaking "try another version" (`not=`) and 404/corrupt-ZIP failover inside SubDL.
  2. **`episodeMatch()` matches audio/codec/season numbers (`L57-58`):** `\b0?1\b` matches `DDP5.1` and `Season.1`; `\b0?5\b` matches `5.1`. **Empirically verified:** `selectSubtitle()` returns `S01E15` for target `S01E01` and `S01E02` for target `S01E05`. Also `0?` fails on 3-digit zero-padded anime (`S01E005`).
  3. **`extractSubtitleZip()` breaks >100-ep anime packs & picks wrong files (`L143, 156-182`):** Caps central directory scan at `100` entries; requires `S\d+E\d+` (missing `01.srt`, `Episode 01.srt`, `1x01.srt`); never filters `__MACOSX/._*`, non-English, or forced/SDH files (`localeCompare` sorts `__MACOSX/._Show.S01E01.srt` and `Show.S01E01.Arabic.srt` **before** `English.srt`); skips `.ass`/`.ssa` in ZIPs; stored entries (`method === 0`) don't verify `compressed === uncompressed`.
- **Improvement:** Return ranked `matches.slice(0, 8)` from `selectSubtitle`; remove bare `\b0?N\b` fallback when an explicit `S\d+E\d+` token exists elsewhere in the filename (and allow `0*`); filter `__MACOSX/`, `._`, non-English, and forced tracks in `extractSubtitleZip`; raise central directory cap to 2,000; support `.ass`/`.ssa` in ZIPs.
- **Acceptance Criteria:** Regression tests verify `S01E15.DDP5.1` is rejected for `S01E01`, `English.srt` beats `__MACOSX` and `Arabic.srt`, 150-file anime ZIP extracts ep 131, and SubDL "another version" returns `matches[1]`.

#### F-20: Unbounded `memory` subtitle cache leak on `caches.default` hits + wasted shard reads + `/lab/` `no-store` override
- **Evidence:** `video-lab-subtitles-api.js:7, 249-256, 265, 281-289, 328`, `cloud/watch-lab-route.js:35`.
- **Verified Defects:**
  - On `caches.default` hits (`L284`), `memory.set(key.url, ...)` omits the `if (memory.size >= 16)` eviction guard present on cache misses (`L328`), leaking up to 750 KB per distinct episode in isolate RAM indefinitely (Worker OOM risk).
  - `await animeIdentity(env, url.origin, target)` (`L265`) fetches and parses ~24 KB `anime-map/N.json` from `env.ASSETS` on **every request**—even for non-anime titles and Cache API hits (runs before `L279` cache lookup!).
  - `cloud/watch-lab-route.js:35` overwrites `Cache-Control: private, max-age=3600` to `no-store` for `/lab/api/subtitles`, forcing mobile PWA to re-fetch subtitles every time.
- **Acceptance Criteria:** Extract a single `rememberInMemory(url, body)` helper enforcing max 16 entries; move `animeIdentity()` below `memory` and `caches.default` lookups (and cache parsed shards in isolate memory); preserve `private, max-age=3600` for `/lab/api/subtitles`.

#### F-23 & F-34: Anime Playback Failover, Race Conditions, Mapping Gaps & Subtitle Client/Source Bugs
- **Verified Defects:**
  1. **`on.blocked()` skips `begin()` permanently (`video-lab/anime-player.js:218-221, 248-254, 257-274`):** When `video.play()` rejects with `NotAllowedError` on KoToTV, `blocked()` sets `state.started = true` without invoking `begin()`. After the user presses Play, `watch()` (30 s stall watchdog), `skipTimes()` (AniSkip), `align()` (sub/dub scene shift), and `env.update("started")` **never run for the entire episode**.
  2. **Worst-case anime failover reaches 61–86 s (sub) and 111–148 s (dub → sub) (`anime-player.js:15, 301-359`):** `kototv` (25 s) + 3× `strm` retries (3×12 s = 36 s, redundantly re-calling `/api/anime-source?provider=strm` each retry) + `megaplay` (25 s); on missing dub, still burns 25 s trying MegaPlay for a nonexistent dub before restarting the entire 86 s chain for `"sub"`.
  3. **Zero `AbortController` on any anime or subtitle client fetch (`anime-player.js:32, 178, 194, 473`, `independent-subtitles.js:158, 205`):** Switching audio/provider/subtitle or pressing Back leaves in-flight requests running against the Worker (up to 31 anime subrequests or ~190 s sequential subtitle waterfall).
  4. **`video-lab-anime-api.js` N+1 search fan-out (up to 31 subrequests / zero Cache API) + missing `redirect: "manual"` / response cap / unused `ready` (`video-lab-anime-api.js:8, 28-65, 73-92`):** Cold isolates run up to 4 searches + 1 AniList POST + 24 `/api/anime/:id` lookups (in 6 sequential batches of 4, 8 s timeout each) with no `caches.default` caching; `get()` follows arbitrary upstream redirects and parses unbounded JSON; `findKotoId` accepts `row.id <= 0`; client ignores `result.ready === false`.
  5. **AniSkip & `align()` races (`anime-player.js:30-45, 257-294`):** Permanently skipped if `duration` is `0`/`NaN` on the 2nd `time` tick; `skipTimes()` has no timeout so late responses seek on top of manual user seeks; resolving segments while paused never calls `env.update()`.
  6. **170 titles/seasons in `anime-index.js` have zero resolvable mappings (`maintenance/build-anime-mappings.mjs:53-61` vs `anime-mapping.js:10-12`):** 120/2,737 movies and 50/6,661 TV seasons use AniBridge ratio (`|`) or list syntax unsupported by `RANGE`, bouncing to VidBolt after fetching a 23 KB shard. Also `anime-index.js` (76 KB) + `anime-player.js` (23 KB) are eagerly parsed on every non-anime play, and `HorizonAnime.resolver` re-fetches shards uncached on every call.
  7. **MegaPlay security & crashes (`anime-player.js:111-160`):** Unsandboxed iframe with `referrerpolicy="strict-origin"` (leaks Horizon origin); `frame.contentWindow.postMessage` lacks null checks (throws if detached); `megaplay.toggle()` optimistically flips `paused` without feedback; KoToTV subtitle selector (`L322`) picks `"English (Signs & Songs)"` / `"Forced"` if listed first and fails on `.ass` without server fallback.
  8. **Subtitle source & client bugs:** `tsukihime()` (`video-lab-subtitle-sources.js:65-72`) uses `anilistEpisode` even when AniList 404'd and MAL matched; `subvault()` (`L133`) emits unsanitized `ref` causing HTTP 400 on "another version" (`not=`); `independent-subtitles.js:180-189` clears `excluded` and retries/wraps on `403 not_authorized` / `502` instead of showing the auth prompt; `cueAt()` (`L49-67`) degrades to `O(N)` if an early cue has a long `end`; `cleanText()` (`L21-24`) drops text between `< ... >` math/comparisons and doesn't decode HTML entities (`&amp;`, `&#39;`); `chooseSource()` (`player-overlay.js:484`) deletes saved timing offset before the new source succeeds.
  9. **Keyless upstream legal/stability risk (`video-lab-subtitle-sources.js`, `video-lab-anime-api.js`):** Relies on undocumented keyless endpoints (`kototv.to`, `api.strm.cx`, `api.tsukihime.org`, `api.subvault.tv`, `opensubtitles-v3.strem.io`) with no SLA and high risk of sudden Cloudflare-on-Cloudflare 403s or ToS takedowns.

---

## 8. Cloudflare Workers, Durable Objects, Security Boundaries & Relevant Oracle Infrastructure

### 8.1 Watch Worker (`watch-worker-entry.js`, `universal-search-worker.js`, `wrangler.universal-search-preview.jsonc`)

#### F-05: Unauthenticated Internet Users Can Burn Cloudflare Workers AI Neurons (Cost / Quota DoS)
- **Evidence:** `wrangler.universal-search-preview.jsonc:9` (`"AI_RECOMMENDATIONS_MODE": "on"`), `universal-search-worker.js:129-280` (`applyAiEmbeddings`), `951-957` (`limited`), `984-998` (`/api/discover-similar`).
- **Mechanism:** `/api/discover-similar` is unauthenticated and deployed with `AI_RECOMMENDATIONS_MODE="on"`. `limited()` allows 30 req/10s/IP/isolate (**180 req/min/IP/isolate**) and **wipes all active IP buckets globally** at `if (buckets.size > 1000) buckets.clear()` (`L956`). Cycling >250 valid TMDB IDs (or varying `avoid`) evicts the 250-entry `embeddingCache` and fires up to **21 `@cf/baai/bge-small-en-v1.5` embeddings (~4,000 tokens) per request**, rapidly exhausting Cloudflare's 10,000 Neurons/day free tier or driving uncapped paid neuron billing. `aiCircuitBreaker` (`L31`) is isolate-local, so other isolates keep firing after quota exhaustion.
- **Improvement:** Gate Workers AI inference behind a paired session cookie or Cloudflare WAF Rate Limiting rule (e.g., 10 req/min/IP), cache embeddings in Cloudflare Cache API / KV by canonical `(type, id)`, remove `avoid` from the upstream cache key (filter `avoid` post-cache), and stop calling `buckets.clear()` (evict oldest entries only).
- **Acceptance Criteria:** Unauthenticated traffic cannot trigger unbounded Workers AI inference; repeated requests for the same seed with different `avoid` lists hit cache with 0 AI calls.

#### F-07: Zero Cloudflare Edge Caching (`caches.default` / `cf.cacheTtl`) Anywhere in Watch Worker
- **Evidence:** `universal-search-worker.js:8-13, 1159-1240`.
- **Mechanism:** Despite line 8 stating *"Cloudflare edge cache is the main cost control"*, the Worker never uses `caches.default` or `fetch(..., { cf: { cacheTtl } })`. Returning `Cache-Control: public, max-age=...` on `*.workers.dev` with `run_worker_first: ["/api/*"]` only caches in the individual browser—**zero shared edge caching occurs across devices/users**. Seven endpoints (`/api/title/*`, `/api/providers/*`, `/api/season/*`, `/api/discover`, `/api/skips/*`, `/api/arabic/title/*`, `/api/arabic/season/*`) have **zero server-side caching**; the 4 isolate-local `Map` caches (24–40 entries) use FIFO eviction (evicting hot hero titles) and have **no in-flight `Promise` coalescing** (stampede duplicates up to 16 TMDB calls + AI calls).
- **Related Worker Defects Verified:**
  - **Cross-media & secondary candidates get ZERO AI scoring (`153-154, 408-456`):** `discoverSimilarTmdb` inserts up to 20 same-media `/recommendations` first, and `applyAiEmbeddings` slices `candidates.slice(0, 20)` blindly, leaving `similar`, `discovery`, and all `cross_media` candidates unscored.
  - **Empty-result cache poisoning (`431-458, 1101-1129, 1174-1178`):** Total upstream failure on `discoverSimilarTmdb` candidate queries or TV `/api/discover` 15-call enrichment returns HTTP 200 empty arrays cached for **10–15 minutes**.
  - **Single failed probe kills `/api/search` (`511, 521`):** `Promise.all` across 8 `"etaoinsh"` expansion probes discards valid page-1 results on a single transient 5xx.
  - **16-call TMDB fan-out on TV `/api/discover` with `rating`/`length` (`1101-1129`)**, **unbounded `shoofaflam.tv` JSON into shared Watch isolate (`720-727`)**, **non-constant-time `AI_OVERRIDE_SECRET` comparison (`111`)**, **unhandled rejection on AI timeout & 7.5 s wall-time overrun (`194-200, 1156`)**, **malformed `year` (`2024s`) passed to TMDB (`1060, 1072-1079`)**, **partial `NaN` vector check (`213`)**, and **missing security headers on `/api/skips/*` (`1250-1252`)**.
- **Note on LLM Prompt Injection:** Assessed as **Low / N/A** — `@cf/baai/bge-small-en-v1.5` is a dense embedding model (not a generative LLM), and `formatSemanticDoc` (`L55-76`) builds strictly from TMDB metadata capped at 800 chars.
- **Acceptance Criteria:** Add `caches.default` + in-flight coalescing wrapper for `/api/title/*`, `/api/season/*`, `/api/skips/*`, `/api/recommendations`, `/api/discover`, and `/api/discover-similar`; never cache 0-result responses when all upstream candidate calls failed; use `Promise.allSettled` on `/api/search` secondary probes; stratify the 20 AI embedding slots across `recommendations`/`similar`/`discovery`/`cross_media`; use constant-time comparison for `AI_OVERRIDE_SECRET`; cap `shoofaflam.tv` bytes.

### 8.2 Durable Objects, Pairing & Video Lab Security Boundaries

#### F-06: Unauthenticated 7-Day Storage Lockout DoS + 16× DO Amplification on `playback_checkpoints` + `LaunchQueue.alarm()` Collision
- **Evidence:** `watch-worker-entry.js:10-50, 66-67`, `cloud/watch-checkpoint-api.js:34-79`, `cloud/bridge-worker.js:15-18, 79-83`.
- **Verified Defects:**
  1. `watch-worker-entry.js:66-67` routes `/api/playback-checkpoints/*` **before** `universal-search-worker.js` (bypassing even `limited()`). `watchCheckpointApi` requires **no pairing cookie** and **no rate limit**—only trivially spoofable `Origin` + `X-Horizon-Action` headers.
  2. `writePlaybackCheckpoints` enforces a hard **256-row cap per shard with NO LRU eviction** (`count >= 256 → 429`) and a **7-day TTL**. An attacker can send 256 spoofed POSTs to lock out a shard (or 65,536 across all 256 shards `00..ff` to lock out all users) for **7 full days**.
  3. `POST /api/playback-checkpoints/read` fans out up to **16 parallel DO RPCs** per unauthenticated request, and `readPlaybackCheckpoints` calls `this.checkpointTable()` (`CREATE TABLE IF NOT EXISTS`), letting unauthenticated reads materialize SQLite storage across all 256 DO shards.
  4. **Latent `LaunchQueue.alarm()` collision (`watch-worker-entry.js:43-50` vs `cloud/bridge-worker.js:17, 79-83`):** Overriding `alarm()` skips `super.alarm()` whenever `playback_checkpoints` exists, while `BaseLaunchQueue.schedule()` overwrites any earlier alarm unconditionally. Masked today only because checkpoints use `idFromName("playback-checkpoints:XX")` while pairing uses `"primary-tv"`.
  5. **Hardcoded preview origins (`cloud/watch-checkpoint-api.js:4-5, 50`):** Silently returns 404 on any custom domain or staging host.
  6. **Missing index on `playback_checkpoints(expires)`** (`watch-worker-entry.js:11`).
- **Improvement:** Extract `PlaybackCheckpoints` into its own DO class (eliminating alarm collision), switch from hard rejection to LRU eviction (`DELETE` oldest `expires` row when `>= 256`), avoid `CREATE TABLE` on `read`, add Cloudflare Rate Limiting / pairing gating where feasible, and make allowed origins configurable via Worker vars.

#### F-19: Missing HTTP Security Headers on Watch HTML & Video Lab `/owner`; `/lab/*` Exposes 10 Debug Pages + `//media/` Double-Slash Bypass
- **Evidence:** `wrangler.universal-search-preview.jsonc:19-23`, `wrangler.video-lab-preview.jsonc:9-13`, `video-lab/_headers:1-4`, `cloud/watch-lab-route.js:9-24`, `video-lab/owner.html`, `video-lab/owner.js:15, 24`, `video-lab/player-setup.js:34, 65-68`.
- **Verified Defects:**
  1. **Clickjacking exposure on `/owner` & Watch HTML:** Neither `universal-search/` nor `video-lab/` sets HTTP `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, or `Strict-Transport-Security` on static HTML (`<meta http-equiv="Content-Security-Policy">` cannot enforce `frame-ancestors`). Most severe on Video Lab's **`/owner` TV device approval page** (which also lacks `Cache-Control: no-store`). Also Watch's `/owner` (`watch-worker-entry.js:68-77`) does not run `verifyOwner()` in the Worker (relying solely on external Access policy) and `wrangler.universal-search-preview.jsonc:8` omits `TEAM_DOMAIN`/`ACCESS_AUD`/`OWNER_EMAIL` from `secrets.required`.
  2. **`/lab/*` exposes 10 internal debug pages on Watch's origin + verified `//media/` bypass (`cloud/watch-lab-route.js:9-24`):** Any non-`/api/` non-`/media/` GET path is proxied to `VIDEO_LAB`, exposing `/lab/anime-lab.html`, `/lab/embed-matrix.html` (which embeds unsandboxed `player.vidlove.cc`), `/lab/vaplayer-lab.html`, `/lab/owner.html`, etc. on Watch's origin. **Empirically verified:** `GET /lab//media/sintel-original.mp4` yields `path = "//media/..."`, bypassing `path.startsWith("/media/")` and returning **HTTP 200** from `VIDEO_LAB`! `labRoute` also copies **all** request headers (`Authorization`, `CF-Access-Jwt-Assertion`) instead of an allowlist.
  3. **Pairing UI bugs:** `video-lab/owner.html:16` sets `maxlength="10"`, truncating hyphenated/spaced codes like `ABCDE-FGHIJ` before `owner.js:24` strips hyphens; `owner.js:15` and `player-setup.js:34` call `response.json()` unconditionally (crashing on HTML 502/Access redirects); `player-setup.js:65-68` retries network errors every 3 s forever.
  4. **Unauthenticated global pairing-slot DoS (`cloud/pairing.js:41-45`, `cloud/api.js:111-120`):** Two IPs submitting 8 `POST /api/pair/start` requests fill `state.pending` (`pairing_busy`) for 5 min, blocking the TV owner from pairing.

#### F-31: `PlayerBridge` Hibernation Wake Inefficiency & Pairing Rotate Bug
- **Evidence:** `video-lab-player-bridge.js:25-43, 183, 246, 286, 295-299`, `controller/pico2w/player_bridge.py:22, 243-259`, `cloud/api.js:145-155`, `cloud/pairing.js:124`, `video-lab/player-bridge-client.js:51-71`.
- **Verified Defects & Inefficiencies:**
  1. **2,880 idle DO wakes/day:** `PlayerBridge` properly uses WebSocket Hibernation (`ctx.acceptWebSocket`), **but** the Pico sends `{"type":"bridge_heartbeat","nonce":N}` every 30 s. Because `nonce` changes every message, Cloudflare cannot handle it via `ctx.setWebSocketAutoResponse` or RFC 6455 Ping/Pong—waking the DO **86,400 times/month** at idle.
  2. **Expired session forcibly disconnects Pico (`video-lab-player-bridge.js:25-43`):** Waking after an 8 s lease expires closes the Pico socket with `1012` instead of transitioning cleanly to idle.
  3. **`/api/pair/rotate` returns `401 unpaired` on `rotation_not_due` + double DO RPC (`cloud/api.js:145-155`):** Calls `pairAuthenticate` then `pairRotate` redundantly, and misreports `<24h` `rotation_not_due` as `401 { state: "unpaired", code: "not_authorized" }`.
  4. **High-frequency dual-DO polling:** Open-session polling hits both `LAUNCH_QUEUE("primary-tv")` and `PLAYER_BRIDGE("single-tv")` every 100 ms (up to 50×) and every 2 s while overlay is visible.
  5. **Video Lab `serveMedia` full-file discard (`video-lab-media-worker.js:158-246`):** Strips `Range`, reads up to 14.66 MB from `ASSETS`, and discards bytes in JS on every seek; `/media/relay/{sintel,flower}.mp4` are unauthenticated, un-throttled, timeout-less public proxies.

#### Dependency Supply-Chain Audit (`npm audit`)
- **Measured Result:** 5 advisories (**3 high, 2 moderate**) in `package-lock.json` (`undici 7.0.0–7.30.0`, `ws 8.0.0–8.22.2`, `semver 7.0.0–7.8.5`, transitively via `miniflare` → `wrangler@4.151.0`).
- **Reachability Triage:** **All 5 are dev/CLI-only (`devDependencies`)**—none are bundled into deployed Workers. The sole runtime dependency (`jose@6.2.13`) has **0 known vulnerabilities**. Updating `wrangler` to `>=4.172.1` clears the dev advisories cleanly.

### 8.3 Relevant Oracle Infrastructure (`oracle-relay/` & Native Trailer Research)

#### Exact Current Scope & Active English Dependency
- **Active English runtime dependency on Oracle (`129.213.139.127` / `horizon.129-213-139-127.sslip.io`):** **ZERO.** All active Oracle endpoints (`/catalog`, `/ticket`, `/relay`) serve only the Arabic MP4 relay (`horizon-relay-next`). The native English hero trailer resolver (`ae26319`, double-proxying `TV → CF Worker → Oracle yt-dlp → googlevideo.com`) was reverted 31 minutes later (`b6ece9a`) due to 3.47–8.73 s cold resolution latency, OCI datacenter BotGuard/PoToken + `ip=` binding forcing full byte proxying through the 1 GB RAM VM, and `itag 22` deprecation leaving only 360p (`itag 18`).

#### F-12 & F-35: Active Cross-Boundary Couplings & Oracle Codebase Defects Affecting English Horizon
1. **Unauthenticated Amplification Loop Burning Shared Watch TMDB Quota (`universal-search-worker.js:962-965`, `cloud/watch-relay-api.js:40-61`, `oracle-relay/relay-service.mjs:729-743`, `oracle-relay/catalog.mjs:330-346`):** `GET /api/arabic/relay-catalog?id=movie-<ANY_ID>` requires **no auth**, attaches `Bearer ISSUER_SECRET`, calls Oracle `/catalog`, which calls **back** into Watch's `/api/title`, `/api/arabic/title`, and `/api/arabic/season` (burning English Watch's shared TMDB quota and exhausting Watch's per-IP bucket for Oracle's static IP) while running scrapers and SQLite writes on the 1 GB VM. **Fix:** Require paired session auth (or strict Cloudflare WAF rate limit) on `/api/arabic/relay-catalog`.
2. **Fragile `sslip.io` DNS & hardcoded IPv4 in English Watch CSP (`universal-search/index.html:6`, `cloud/watch-relay-api.js:4`):** Hardcodes `https://horizon.129-213-139-127.sslip.io` in every English user's CSP and transmits `Bearer ISSUER_SECRET` to a third-party wildcard DNS service (`sslip.io`, frequently blocked by Pi-hole/ISP filters).
3. **Oracle `relay-service.mjs` & `universal-catalog.mjs` defects (relevant if Oracle ever shares workloads):**
   - `fetchWatchHtmlSafely()` (`relay-service.mjs:348-373`) uses global `fetch()` instead of `strictTlsAgent` + `publicLookup` SSRF IPv4 blocklist + `MAX_HTML` cap.
   - `upstreamRes.pipe(clientRes)` (`relay-service.mjs:583-595`) lacks `stream.pipeline` / `clientRes.on("error")`, risking uncaught exception process crashes.
   - `prevTicket` (`relay-service.mjs:756-773`) never tracks consumed `jti`s, bypassing `maxTicketRefreshes`.
   - `rateBuckets`/`ticketRateBuckets` (`285-294`) are unbounded within 60 s windows on the 1 GB VM; `sendJson` (`339-346`) omits `nosniff`/`no-referrer`; `_seedExpiredCacheForTest` (`899-908`) is exported on production return object; `universal-catalog.mjs:69` has regex typo `/^d+$/` (missing backslash for `^\d+$`, breaking all numeric MP4Plus seasons).

#### Architectural Verdict on Future English Workloads on Oracle
- **Unsuitable as-is for core English workloads (e.g., native trailers or general proxies):** The single 1 GB RAM OCI VM (`maxConcurrentStreams = 8`) is a single point of failure with manual SSH/SCP deployment, `sslip.io` DNS fragility, and datacenter ASN blocking on YouTube (BotGuard/SABR/360p-only). Keep English Watch strictly decoupled from Oracle; if native trailers are ever revisited, avoid double-proxying through a shared 1 GB VM and require an owned domain + isolated memory cgroup.

---

## 9. Systems That Already Work Well — Leave Untouched

The following subsystems are well-engineered and verified solid. **Do not rewrite or destabilize them:**

1. **Cloudflare Access Owner JWT Verification (`cloud/access.js:5-30`):** Fail-closed env validation, strict `https://*.cloudflareaccess.com/` issuer check, `RS256` algorithm pinning, audience + case-insensitive email verification via `jose@6.2.13` with remote JWKS caching.
2. **Pairing Cookie & CSRF Security Architecture (`cloud/api.js:11-40`, `cloud/watch-lab-route.js:3-35`):** `__Host-` host-only cookies (`HttpOnly; Secure; SameSite=Strict`), 256-bit SHA-256-hashed session tokens, 50-bit pairing codes (`32^10`) with Access-gated 20/5m lookup cap, dual `Origin` + `X-Horizon-Action` CSRF checks, and clean `/lab/*` cookie namespacing (`__Host-horizon_lab_*`).
3. **XSS & Open-Redirect Discipline Across Watch and Video Lab:** Zero dynamic `innerHTML`/`eval`/`new Function` sinks across all audited frontend files; `textContent`-only rendering (including subtitle cues with `dir="auto"`); strict TMDB image/ID regex validation; safe return URL allowlisting in `watchHome()` and `player-setup.js`.
4. **Synchronous Command Queue & `PlayerBridge` Delivery Safety (`cloud/queue.js`, `video-lab-player-bridge.js`, `video-lab/player-bridge-client.js`, `video-lab/focus-lease.js`):** Single-read/write SQLite-KV transitions without `await` races, monotonic sequence numbers, CSPRNG UUIDv4 command IDs, never replaying uncertain commands, and clean focus-lease timeout cleanup (only fix the stale `frame` ref passed by `player-overlay.js`).
5. **Continue Watching Canonical Episode Engine & Section Isolation (`universal-search/core.js:387-550`, `history-sections.js`):** Clean reconciliation of episode trails, batch progress, manual watched flags, deletion tombstones, out-of-order timestamps, and independent English/Arabic 100-row quotas.
6. **Core Virtualized Home Carousel & Hero Artwork Decode Pipeline (`universal-search/search.js:694-760, 1140-1516`):** GPU-composited `translate3d`, bounded DOM windowing (`visible + 7`), `focus({ preventScroll: true })`, 240 ms SmartCast held-key inactivity timeout (`renewMotionInactivity`), monotonic `homeArtRequest` cancellation + `image.decode()` with 800 ms safety timeout, and native touch swipe (`scroll-snap-type`) on mobile.
7. **ES5-Safe TV JavaScript Discipline & `prefers-reduced-motion`:** Zero post-Chromium-79 JS syntax across `universal-search/*.js`, zero permanent `will-change` abuse in Watch CSS, and consistent `prefers-reduced-motion` compliance.
8. **iOS Standalone PWA `100vh`/`100dvh` Strategy & Core Service Worker Boundaries (`mobile.css:21-28`, `mobile.js:14, 81-85`, `sw.js`):** Cleanly solves the WebKit standalone status-bar gap, registers SW only on mobile (never TVs), skips `/api/*`, `/lab/*`, Range, and cross-origin traffic, and rewraps redirected `/offline.html`.
9. **Subtitle SSRF/ZIP-Bomb Core, Deduplication, Client Binary Search & Offset Math (`video-lab-subtitles-api.js:62-70, 325-326`, `video-lab/independent-subtitles.js`):** Strict host/path allowlists, `redirect: "manual"`, streaming `boundedBytes` + deflate-bomb cap (`MAX_TEXT = 750 KB`), normalized-script hash deduplication, `WeakMap` prefix-max binary search + `textContent` render deduplication, and integer half-second `offsetSteps` (zero float drift).
10. **HLS `<video>` Teardown & `strm.cx` Sandboxing (`video-lab/anime-player.js:102-131`):** Proper `hls.destroy()` + `removeAttribute("src")` + `load()` + `remove()` decoder release, and strict `sandbox="allow-scripts allow-same-origin allow-presentation"` + `MessageChannel` isolation for `strm.cx`.
11. **Search Debounce/Abort & Diagnostics Isolation (`universal-search/search.js:2709-2770`, `watch-performance.js`, `check.html`):** Proper `AbortController` + 40-entry/7-min cache on Search, zero-overhead gated `watch-performance.js`, and non-leaking `default-src 'none'` `check.html`.

---

## 10. Phased Implementation Roadmap

Each phase is ordered to maximize real-world reliability, performance, and security gains per unit of engineering effort while keeping regression risk tightly contained. **Preserve the deploy ordering constraints in `docs/HORIZON_RELIABILITY_RELEASE.md` and `docs/ANIME_INTEGRATION.md` (Watch Worker before Video Lab Worker for checkpoint/anime contracts, or Video Lab before Watch when `/lab/*` adds new routes).**

### Phase 0 — Immediate Critical Correctness, Security & Privacy Fixes
*Goal: Eliminate broken features, active security/cost exposures, and privacy violations with minimal, surgical edits (1–2 days; Low regression risk).*

1. **Fix Discover breaks (F-04):** Preserve `overview`/`directors`/`cast`/`originalLanguage`/`date` in `renderDiscoverRows`; stop sending >3 `avoid` IDs to the Worker (filter client-side or accept up to 50); map Movie↔TV genre IDs in `matchesDiscoverFilters`; refetch on `discoverMedia` reset in `clearActiveFilters`; cache `discoverData` across `renderHomepage()` calls.
2. **Fix Mobile PWA Checkpoint Sync (F-02):** Allow `Origin === WATCH` on `/api/playback-checkpoints/write`, permit same-origin `/lab/` in `checkpointLaunch()`, and gate the 600 s/1200 s pre-roll filter on `route.fromSearch`.
3. **Fix Privacy Leak on History Clear/Delete (F-11):** Stop archiving deleted history into `horizon-universal-search-history-backup-v1` and purge associated browsed seasons / hidden-continue / checkpoint tokens on clear/delete.
4. **Fix Critical Security & Auth Holes (F-05, F-10, F-12, F-19, F-20):**
   - Declare `TMDB_TOKEN` in `wrangler.video-lab-preview.jsonc` & `check-media-release.mjs`.
   - Gate `/api/arabic/relay-catalog` behind paired session auth (or strict WAF rate limit) to close the Oracle→Watch→TMDB amplification loop.
   - Gate or rate-limit Workers AI on `/api/discover-similar` (or default `AI_RECOMMENDATIONS_MODE` behind paired auth / Cloudflare WAF rule) and remove `buckets.clear()` in `limited()`; fix `AI_OVERRIDE_SECRET` to constant-time comparison.
   - Add `universal-search/_headers` and expand `video-lab/_headers` with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, and `Cache-Control: no-store` on `/owner*`.
   - Restrict `cloud/watch-lab-route.js` to an explicit static file allowlist, normalize/reject `//` and `..`, allowlist forwarded headers, and preserve `private, max-age=3600` on `/lab/api/subtitles`.
   - Fix the 1-line unbounded `memory.set` leak on `caches.default` hits in `video-lab-subtitles-api.js:284` and move `animeIdentity()` after cache lookup.
5. **Quick 1-line Critical Functional Fixes (F-09, F-15, F-22, F-25):**
   - Pass live `frame` getter to `HorizonFocusLease` (fixes YapGrid after reload/switch).
   - Align `desktopWatch` TV exclusion regex with `touchWatch` (fixes LG Magic Remote Back exit).
   - Gate `arabicCatalog` interception in `search.js:api()` on `contentLibrary === "arabic"` and clear `homeDetailCache` on library switch.
   - Reset `launchingEpisode = false` on `pageshow`/`pagehide`; default `now = Date.now()` in `recommendations.signals()`; add 8 s `AbortController` timeout to `syncPlaybackCheckpoints`; don't latch `recommendationLoadedSignature` on failed `loadBundle`; remove `renderDiag()` calls (`lg-webos-adapter.js:911, 920`).

### Phase 1 — Network Efficiency, Caching & Rate-Limit Relief
*Goal: Eliminate Watch boot API bursts, add true Cloudflare Edge caching, cut anime/subtitle startup latency, and eliminate `localStorage` thrashing (3–4 days; Low–Medium risk).*

1. **Watch Boot Fan-Out & `homeDetailCache` Overhaul (F-01):** Defer `enrichCandidateRuntimes` until TV/Movies tab is active (with bounded concurrency ≤4); route `ensureContinueCatalogs` through `homeDetail()` and reconcile once; evict null/failed entries from `homeDetailCache` + LRU cap; deduplicate player-return `/api/title` & `/api/season` fetches; add `AbortController` to `openDetails`, `loadSeason`, `renderFilterResultsIfActive`, `loadDiscoverData`, and `refreshRecommendations`.
2. **True Cloudflare Edge Caching in Watch Worker (F-07):** Add `caches.default` + in-flight `Promise` coalescing across `/api/title/*`, `/api/season/*`, `/api/skips/*`, `/api/recommendations`, `/api/discover`, and `/api/discover-similar`; strip `avoid` from the upstream `discover-similar` cache key; stratify the 20 AI embedding slots across candidate groups; prevent empty-result cache poisoning on upstream failure; switch `/api/search` secondary probes to `Promise.allSettled`; cap `shoofaflam.tv` response bytes.
3. **In-Memory Read-Through Storage Cache & Quota Caps (F-14):** Cache parsed `core.js` history/catalog/prefs in memory (invalidated on write & `storage` event) to cut boot `localStorage`/`JSON.parse` from **~1,027 to ≤15**; cap all 5 unbounded dictionary keys with LRU eviction; align episode catalog limits to 2,000; fix `safeStorage.removeItem()` and quota handling; stop rebuilding Settings DOM on slider `input`.
4. **Anime & Subtitle Worker Efficiency (F-23):** Add `caches.default` caching for KoToTV MAL→ID & episode lists and subtitle intermediate metadata (TMDB external IDs, SubDL search, TsukiHime lookups); add `redirect: "manual"`, response size cap, positive-ID check, and `ready` handling to `video-lab-anime-api.js`; add `AbortController` to all client anime & subtitle fetches.

### Phase 2 — TV Hardware Performance, Memory Safety & Playback Reliability
*Goal: Eliminate TV OOM risks, frame drops, D-pad freezes, LG webOS 6.x layout breakage, and VidBolt/anime playback bugs (4–6 days; Medium risk — requires physical Vizio + LG sign-off).*

1. **TV Memory & `hls.js` Hardening (F-03):** Set `backBufferLength: 30, maxBufferLength: 20, maxMaxBufferLength: 45, maxBufferSize: 20_000_000, capLevelToPlayerSize: true`, tighter timeouts, and bounded `NETWORK_ERROR` + `MEDIA_ERROR` recovery in `anime-player.js`.
2. **Long-Season Performance & Windowing (F-08):** Read history once in `loadSeason()` and `episode-menu.js:show()`, build via `DocumentFragment`, use `w300`/`w342` stills on episode cards, compute `columns` lazily in `search.js:move()` (cutting `1,007 → ~7` `getBoundingClientRect()`/keypress), and window seasons >40–60 episodes in both Watch and Video Lab.
3. **Eliminate 4 Hz Hidden-Overlay Churn & TV GPU Bottlenecks (F-21, F-26):** Skip Video Lab overlay DOM writes while `PLAYBACK_HIDDEN` (flush on `showControls`), switch timeline to `transform: scaleX/translateX`, remove `backdrop-filter: blur(8px)` from `.search-badge` on TVs, fix `search.css:1215` syntax error & duplicate legacy episode rules, eliminate layout-property transitions (`border-width`, `height`, `transition: all`), pause offscreen marquee, remove permanent `will-change: opacity` on hidden masks, and remove resting card `box-shadow`s on TV.
4. **Hero Trailer Efficiency & Lifecycle (F-13):** Delay `resolve(row)` until `SETTLE_MS` and delay YouTube iframe creation until `Math.max(SETTLE_MS, dwellMs - 1500)` (or reuse one `YT.Player`), mute on blocked `status === 2` before clearing, stop trailers on filter modal/hold-scroll/tab-switch/blur, and extract `loadYouTubeApi` out of `lg-webos-adapter.js`.
5. **VidBolt & Anime State Machine Fixes (F-16, F-23):**
   - Defer `issueBoltRestore()` until playback begins (eliminating duplicate `?startAt=` + `postMessage` seek and fixing mobile 20–25 s `tap-to-start` trap); pass `allowPausedPosition = true` for Rewind/Forward; add 250–350 ms seek coalescing; relax `seekArrival` tolerance for HLS GOP snaps; guard `startUpNext()` with `credibleBoltCompletionTimeline()` / 600 s floor; fix stale pre-seek `timeupdate` & jittering `progressReference`; show visible TV/mobile stall prompts that don't auto-hide in 5 s.
   - Fix VidZen early-message restore, Vidy `reloadProvider()` / `virtualSeek()`, `anime-player.js` `on.blocked()` skipping `begin()`, AniSkip late-duration/timeout races, KoToTV→VidBolt subtitle state corruption, and tighten anime failover budget (avoid 3× redundant `/api/anime-source` calls and skip MegaPlay on missing dub).
6. **LG webOS 6.x & Watch D-Pad Polish (F-15, F-28, F-29):** Add `.detail-scroller` to `inset: 0` fallback, fix `lg-no-flex-gap` virtualized track rule & missing flex-gap/aspect-ratio fallbacks, move Back `461` + `PalmSystem.platformBack()` into `search.js`, fix `waitingForFlag` infinite retry, fix Discover Retry `OK` interception, fix `syncActiveHomeHeading` layout thrash, fix Instant-mode post-hold snap-back, `#history-search-input` editing, History API double-render / `detailSource="watch"`, and empty-tab rail focus trap.

### Phase 3 — Mobile / iOS PWA Hardening & Subtitle Quality Overhaul
*Goal: Deliver reliable mobile playback/PWA UX and accurate, Worker-safe subtitle processing (3–4 days; Low–Medium risk — requires physical iPhone + Android verification).*

1. **Mobile & PWA Fixes (F-24, F-32):** Allow mobile touch-to-start on `strm.cx`/`megaplay.buzz`/YapGrid; tighten Android TV exclusion regex; add `--m-safe-right` in landscape; replace `:has()` / `:focus-visible` with compatible rules; prevent iOS address-bar `resize` from rebuilding mobile shelves; replace hardcoded `vh` with `--m-height`; extend keyboard scroll-residue handling to `visualViewport.scroll` + 350 ms settle; fix `sw.js` `no-store` `/owner.*` caching, offline `Response.error()`, manifest `?v=3` parity, and `?v=` on core JS/fonts/icons; fix `check.js` 403/MSE probes.
2. **Subtitle Engine & XZ Hardening (F-17, F-18, F-34):** Fix `episodeMatch()` `DDP5.1`/`Season.1` false matches; return ranked `matches.slice(0, 8)` from SubDL; fix `extractSubtitleZip()` (`__MACOSX`/non-English filtering, 2,000-entry cap, episode-only names, `.ass` support); add UTF-16/CP1252/BOM decoding; fix `assToVtt` case-sensitivity & `-->`; harden `video-lab-xz.js` bounds, multi-stream loop, and `.subarray()`/dynamic allocation while capping Worker CPU work; fix `tsukihime()` MAL episode, `subvault()` `ref` sanitization, and client `independent-subtitles.js` `403` wrap & HTML entity decoding.
3. **Checkpoint Sync & Durable Object Hardening (F-06, F-30, F-31):** Split `PlaybackCheckpoints` into its own DO class with LRU eviction and read-without-`CREATE TABLE`; prune single stale/skewed items on 400 instead of killing sync; preserve `#checkpoint=` across pairing & all episode transitions and strip from `location.hash`; prevent concurrent `flush(force, force)` overlaps; use static `setWebSocketAutoResponse` / RFC 6455 Ping-Pong on `PlayerBridge` (saving 2,880 DO wakes/day) and fix expired-session `1012` disconnect & `/api/pair/rotate` 401 bug.

### Phase 4 — Structural Cleanup, Asset Hygiene & Incremental Decomposition
*Goal: Cut cold-start payload by >35%, eliminate production debug/fixture bloat, and reduce regression surface in the two large monoliths (4–6 days; Medium risk).*

1. **Lazy-Load Non-English / Platform / Anime / Mock Assets (F-22, F-34):** Load Arabic catalogs/engines/i18n only in Arabic mode, `mock-data.js`/`watch-performance.js` only in `?mock=1` dev mode, `lg-webos-adapter.js` only on LG, and `anime-index.js` (76 KB) / `anime-player.js` only for anime titles (using a server-side `anime=1` hint from Watch); rebuild `anime-index.js` excluding the 170 unresolvable AniBridge entries.
2. **Strip Production Video Lab Bloat & Retire Dead Providers (F-27):** Move 27.9 MB `video-lab/media/*.mp4`, public `/media/relay/*`, and 9 concluded lab pages out of the production Video Lab deployment root; retire the 7 dead providers (~1,100+ lines) from `player-overlay.js`, `playback-providers.js`, and CSP `frame-src` (adding apex `https://vidy.st`).
3. **Hardening & Hygiene (F-33, F-35, F-36):** Clean up the 13 leaked listeners & 2 timers in `player-overlay.js:dispose()`; fix `SkipDB` ms duration key; preload `@font-face` woff2 files & fix `700` weight mismatch; update dev `wrangler` (`npm audit`); remediate Oracle `relay-service.mjs` (`fetchWatchHtmlSafely` SSRF/CA, `stream.pipeline`, `jti` replay, `/^d+$/` regex) and migrate off `sslip.io` onto an owned domain; incrementally split `search.js` and `player-overlay.js` into focused ES5 modules (storage cache, focus router, carousel, VidBolt controller, transport state) without rewriting working core logic.

### Required Verification Matrix (Do Not Conflate Browser Simulation with Physical Devices)

| Layer | Automated / Local Checks | Required Physical Device Sign-Off |
|---|---|---|
| **Workers & Durable Objects** | `node --test tests/*.test.js` (preserve 746+ passing + add regressions), Miniflare `workerd` integration tests, `maintenance/check-media-release.mjs local & smoke`, `wrangler deploy --dry-run` | Live smoke test against deployed staging/preview versions (including paired SubDL/OpenSubtitles/Subvault & Workers AI metrics) |
| **Vizio SmartCast TV** | Chrome 1920×1080 Vizio UA + 6× CPU throttle (DOM, layout, `localStorage`, network fan-out, zero `backdrop-filter`) | Physical **Vizio VQD50R-1007**: D-pad navigation, 500+ ep season scroll, hero trailer dwell/audio, VidBolt seek/recovery, KoToTV 30-min HLS RAM stability, YapGrid Pico bridge after reload |
| **LG webOS 6.x TV** | Chrome 1920×1080 Chromium 79 emulation (`?lg=1`, `lg-no-flex-gap`, no `inset`) | Physical **LG NANO90 (webOS 6.x)**: Details→Episodes vertical scroll, Home carousel alignment without 16 px jumps, Magic Remote Back hides controls (doesn't exit), root Home Back invokes `platformBack()` |
| **Mobile & iOS PWA** | Playwright WebKit/Chrome 390×844 & 844×390 + offline SW checks | Physical **iPhone (Safari + installed Home Screen PWA)** & **Android Chrome**: `/lab/` same-origin playback + checkpoint resume after app swipe-away, portrait & both landscape orientations (Dynamic Island right/left), Search keyboard dismiss without lifted bottom nav, `strm.cx`/VidBolt touch-to-start |


---

## 11. Implementation Status

### Phase 0 — implemented 2026-12-21 (working tree, not committed, not deployed)

Each finding was re-checked against the code before changing it. Where the audit's suggestion was not followed, the reason is given.

| ID | Status | What changed / deviation from the audit |
|---|---|---|
| **F-04** Discover | **Fixed** | Client no longer sends `avoid` (Worker accepts 3; the engine already drops disliked titles locally), so any number of dislikes loads. `renderDiscoverRows` keeps `overview/directors/cast/originalLanguage/date`. `matchesDiscoverFilters` maps Movie genre ids to TV ids (generic Drama is not accepted for Horror). `clearActiveFilters` refetches after a media-type reset. `discoverData` is reused on revisit and re-rendered locally so new dislikes still apply. Worker unchanged. |
| **F-02** Mobile checkpoints | **Fixed** | `watchCheckpointApi` accepts `Origin === WATCH` on write (any other origin still 403). `checkpointLaunch` attaches `#checkpoint=` for same-origin `/lab/player-overlay.html`. Pre-roll floor (600/1200 s) now keyed on `route.fromSearch`. |
| **F-11** History privacy | **Fixed** | `clearHistory`/`deleteHistory` no longer write `…history-backup-v1` and purge any existing one. Clear (English) also drops browsed seasons, episode catalog, checkpoint tokens and English hidden-continue keys; deleting a title drops that title's token/cache/hidden flag. Arabic data is untouched. **Kept on purpose:** deletion tombstones (ids only, they stop a deleted row being re-imported). The backup is still written by Home-snapshot import and "mark watched" (migration safety). |
| **F-05** AI cost | **Mitigated** | `limited()` evicts one LRU bucket instead of `clear()`. New AI budget: 40 AI requests/IP/10 min and 600/isolate/10 min, after which the request is served with plain (non-AI) ranking. `AI_OVERRIDE_SECRET` compared in constant time. `AI_RECOMMENDATIONS_MODE` stays `on`. **Limit:** the budget is per isolate, not fleet-wide; add a Cloudflare WAF rate-limit rule on `/api/discover-similar` for a hard cap. |
| **F-10** `TMDB_TOKEN` | **Declared** | Added to `secrets.required` and the preflight. A read-only `wrangler secret list` shows `TMDB_TOKEN` **is already deployed** on `horizon-video-lab-preview`, so OpenSubtitles/Subvault were not actually disabled in production. |
| **F-12** relay-catalog | **Fixed** | Requires the paired session cookie (same gate as `relay-ticket`) before the issuer secret is sent to Oracle. The LG adapter's catalog lookup now sends the same-origin cookie (flag probe stays anonymous). |
| **F-19** headers / routes | **Fixed** (with deviations) | New `universal-search/_headers`, expanded `video-lab/_headers` (nosniff, HSTS, framing; `/owner*` DENY + no-referrer + no-store using `!` detach, checked with `wrangler dev` so values do not duplicate). `labRoute` now serves an exact allowlist of the files the player pages load (+ `anime-map/N.json`), rejects `//`, `..`, encoded paths and every lab page/fixture/owner file, forwards only an allowlisted set of request headers (no `Authorization`/Access JWT; `cf-connecting-ip` kept for pairing rate limits) and adds nosniff/`X-Frame-Options`. **Deviations:** `Referrer-Policy` is `strict-origin-when-cross-origin`, not `no-referrer` (YouTube trailer embeds need a referrer); Video Lab uses `SAMEORIGIN` (its lab pages frame each other). |
| **F-20** subtitle cache | **Fixed** | Single bounded `remember()` writer (cache hits no longer grow memory). Anime-shard read moved after memory/Cache API lookups. `/lab/api/subtitles` keeps `private, max-age=3600` (only for 200s). |
| **F-09** FocusLease | **Fixed** | Lease accepts a getter; overlay passes `() => frame`. Element arguments still work. |
| **F-15** LG detection | **Fixed (Video Lab half)** | `desktopWatch` uses the same TV exclusion as `touchWatch`. Not done (Phase 2/3): LG CSS fallbacks, `461` handling, Android TV classification. |
| **F-22** Arabic coupling | **Fixed (JS half)** | `api()` consults `arabicCatalog` only in Arabic mode; `homeDetailCache` cleared on library switch. Asset lazy-loading remains Phase 4. |
| **F-25** lifecycle | **Mostly fixed** | `launchingEpisode` reset on bfcache restore; `signals()` defaults `now`; failed empty `loadBundle` no longer latches; 8 s timeout on checkpoint read. Not done (Phase 1): episode catalog caps, `safeStorage.removeItem`, dead "Customers also watched" plumbing. |
| **F-28** `renderDiag` | **Fixed** | Both undefined calls removed. Retry loop and `461` Back remain Phase 2. |

### Verification

| Check | Result |
|---|---|
| `node --test tests/*.test.js` | **776 / 776** (was 746). 30 new regression tests in `tests/phase0-regressions.test.js`; 3 existing tests updated for intended behavior changes (checkpoint Watch origin, relay-catalog pairing, `TMDB_TOKEN` secret list). |
| Phase 0 tests against unmodified `0dfaa6c` source | 22 of 28 fail there (the other 6 are invariants that already held) — they detect the defects. |
| Real-browser e2e (Chrome + Miniflare): `watch-mobile-checkpoint-e2e.mjs` (new), `watch-discover-e2e.mjs` (new), `watch-checkpoint-e2e.mjs`, `watch-cinematic`, `bug1-bug2-rendered`, `video-lab-*` e2e | pass; both new e2e fail on `0dfaa6c` |
| Discover with 10 dislikes | HTTP 400 → request carries no `avoid`, rows render, disliked titles hidden, revisit issues 0 refetches |
| Mobile same-origin checkpoint write | HTTP 403 → 200; pre-roll clock (30 s) never stored |
| `/lab` exposure | 10 lab pages + `//media/` bypass → all 404 (every file the player pages load still 200) |
| Anime-shard reads on subtitle cache hit | 1 per request → 0 |
| `wrangler deploy --dry-run` (Watch, Video Lab) | clean; `wrangler dev` parsed `_headers` and returned single header values |
| ES5 check on changed `universal-search/*.js` lines | no arrow/let/const/spread/template/`?.` |
| Independent diff review | found the LG catalog cookie regression, Discover staleness, an Arabic hidden-marker miss and limiter LRU; all fixed above |

Not run / not comparable: `universal-search-e2e`, `watch-circular-e2e`, `arabic-universal-e2e`, `horizon-integration-e2e` fail identically on unmodified `0dfaa6c` in this environment (they need a CDP Chrome on :9227, a static server on :4173 and, for some, a preview) so they give no signal either way. No performance numbers were claimed: Phase 0 is correctness/security, not speed.

### Needs physical-device or live checks

- iPhone (Safari + installed PWA) and Android Chrome: play via `/lab/`, swipe the app away, confirm Resume on Watch Home; confirm the player still loads fully through the new allowlist.
- LG webOS 6.x Magic Remote: first Back hides controls, second exits. LG Arabic relay titles still show as available (pairing cookie on catalog lookup).
- Vizio + Pico: YapGrid commands after a provider switch/reload (lease getter); Discover genre filter and revisit on the TV.
- After deploy: `curl -I` for `_headers` on both origins, `maintenance/check-media-release.mjs smoke`, confirm `/lab/anime-lab.html` and `/lab//media/…` return 404 on Watch, add the WAF rate rule.

### Deploy notes

Deploy Watch before Video Lab (Watch now accepts same-origin checkpoint writes and enforces the `/lab` allowlist; Video Lab only gains headers, the lease getter and the `TMDB_TOKEN` declaration). `secrets.required` will fail the Video Lab deploy if `TMDB_TOKEN` were ever absent; it is currently present.

### Unresolved / deferred (after Phase 0)

- **F-06** unauthenticated checkpoint storage lockout/DO fan-out is unchanged (Phase 3: needs its own DO class and eviction). Allowing the Watch origin does not widen it (Origin was already spoofable by non-browser clients).
- Watch `/owner` still relies on the external Access policy; `TEAM_DOMAIN/ACCESS_AUD/OWNER_EMAIL` are not declared for Watch because their deployed state was not verified.
- AI budget is isolate-local (see F-05). Phases 2–4 remain unstarted.

---

### Phase 1 — Network and Caching (implemented 2026-12-21, commits `c0f392e`, `b8ce2e9`, `fd78588`, `1b9b751`, `592a696`; not pushed/deployed)

Each finding was independently validated against the post-Phase-0 codebase (`e699020`) before implementation. Arabic Watch and the abandoned Home Launcher were excluded from optimization while preserving their existing functionality.

| ID / Area | Status | What changed / deviation from the audit |
|---|---|---|
| **F-01** Watch startup fan-out, coalescing & cancellation | **Fixed** | Deferred `enrichCandidateRuntimesForTab` off `for-you` boot to `tv`/`movies` tab activation with bounded concurrency (4 workers instead of 16 parallel). Fixed a recursive cascade in `ensureContinueCatalogs` that previously re-triggered `renderHomepage()` and fetched catalogs for every show in history (6 at a time); now scopes to the top 8 non-hidden Continue candidates, routes through `homeDetail()`, and reconciles Continue cards once in place after `Promise.all` settles. Upgraded `homeDetailCache` to LRU (100 entries) with automatic eviction on failed/null responses so 429/timeout never poisons the session. Deduplicated player-return restoration (`returned` / `returnedMovie`): eliminated duplicate `/api/title`, duplicate `/api/season`, background `/api/recommendations`, and background `/api/search` (deferred until Back to Search). Added `AbortController` cancellation across `openDetails`, `loadSeason`, `resolveNextContinue`/`lookupNextEpisode`, `renderFilterResultsIfActive`, `loadDiscoverData`, and `refreshRecommendations` (distinguishing internal 6 s `TimeoutError` from caller `AbortError`), guarded `renderDetailArt` against redundant `<img>` teardown, removed dead `loadDetailRecommendations`, and gated `hero-trailer.js` `resolve(row)` behind `SETTLE_MS` (300 ms) so rapid D-pad skimming makes 0 `/api/title` calls (preserving existing 3 s–20 s trailer priming semantics; iframe priming window stays Phase 2 F-13). |
| **F-03** Redundant `localStorage` reads, `JSON.parse` & quota bounds | **Fixed** | Added microtask-scoped read-through caching + `removeItem()` + `isPersisted()` + `storage`/`visibilitychange`/`pageshow` invalidation in `safeStorage` (`search.js`), ensuring zero stale reads across same-document external `localStorage` writes. Added `WeakMap` raw-string-keyed parsed caches returning cloned objects in `core.js`, `history-sections.js`, and `recommendations.js`. Added `core.writeHistoryBatch()` so player-return `episodeTrail`/`progressBatch`/final writes serialize once instead of per-episode. Cached `readHistory` once per `loadSeason()` with `DocumentFragment` append; added `skipRank: true` to `recommendations.loadBundle()` and shared profile reuse inside `selectRows()`/`rank()`. Updated trailer volume/delay Settings controls in place instead of full `renderSettings()` rebuilds. Bounded `BROWSED_SEASONS_KEY` (200), `ACTIVE_EPISODES_KEY` (200), `HIDDEN_CONTINUE_KEY` (200), `HISTORY_DELETIONS_KEY` (300), `EPISODE_CATALOG_KEY` (120 shows, raised per-season/total limits to 2,000/5,000 for long-running anime), and `FEEDBACK_KEY` (LRU eviction at 500 instead of failing). |
| **F-07 / F-08 / F-21 / F-35** Watch Worker edge caching, coalescing & resilience | **Fixed** | Added Cloudflare `caches.default` (via `ctx.waitUntil` forwarded from `watch-worker-entry.js`) and per-job-deadline `inFlight` coalescing across `/api/title/*` (24 h), `/api/season/*` (30 m), `/api/providers/*` (15 m), `/api/skips/*` (1 h + 24 h `external_ids`), `/api/discover` (10 m), `/api/recommendations` (10 m, sorted keys), `/api/discover-similar` (20 m), and `/api/search` (2 m). Never caches `/api/pair/*`, `/api/owner/*`, `/api/arabic/relay-*`, `403`, `429`, `404`, or `5xx` responses; cache keys contain no tokens or cookies. Decoupled `avoid` from `/api/discover-similar` cache keys and filtered post-cache (with automatic degraded-AI re-check so circuit-breaker cooldowns and recovery work without stale fallback caching). Upgraded L1 isolate Maps to true LRU. Stratified the 20 Workers AI embedding slots across `recommendation`/`similar`/`discovery`/`cross_media`, validated all 384 vector entries with `Number.isFinite`, and attached `.catch(() => {})` on timeout. Prevented empty-result cache poisoning on total upstream failure in `discoverSimilarTmdb` and TV `/api/discover` (`rating`/`length`). Switched `/api/search` expansion probes to `Promise.allSettled` (degrading gracefully on 5xx while preserving HTTP 429 + `Retry-After` propagation). Rejected malformed `year` values (`2024s`), added `X-Content-Type-Options: nosniff` + `Referrer-Policy: no-referrer` to `/api/skips/*`, and enforced a 4 MB streaming byte cap on `loadShoofAflamIndex`. |
| **F-20 / F-26 / F-36** Video Lab Worker caching, hardening & client cancellation | **Fixed** | Forwarded `ctx` from `video-lab-preview-worker.js` to `subtitleApi` and `animeApi`. In `video-lab-anime-api.js` (strictly post-auth): added `caches.default` + `inFlight` coalescing for KoToTV MAL→ID (24 h + L1 LRU), episode lists (30 m), and `strm` availability (5 m) while keeping signed `/embed/.../status` stream URLs always fresh; enforced `redirect: "manual"`, 512 KB JSON byte cap, positive safe integer `row.id`, exact `new URL().origin` check for `player.kototv.to`, and deduplicated AniList/short title search queries. In `video-lab-subtitles-api.js` & `video-lab-subtitle-sources.js` (strictly post-auth): added isolate LRU cache (8 shards) for `anime-map/N.json`, secret-free `caches.default` + coalescing for intermediate public metadata (`external_ids`, SubDL search JSON, TsukiHime lookups/torrents, Subvault show/list, OpenSubtitles list), and post-auth response coalescing while preserving `Cache-Control: private, max-age=3600` to clients. On the Video Lab client: cached parsed `anime-map/N.json` shards per `clock` across `mapping()`/`resolver()`, wired `AbortController` + timeouts in `anime-player.js`, preserved AniSkip intro marker across `setTrack()`, wired `AbortController` in `independent-subtitles.js` (preserving `sources`/`listed` across variant-only track switches and cleanly falling back on 10 s embedded track timeout), wired refcounted `AbortController` cancellation in `episode-catalog.js` + `episode-menu.js`, rounded SkipDB duration query in `player-overlay.js` to whole seconds (`Math.round(duration) * 1000`), and cached static browser capability probes per `host` in `player-diagnostics.js`. |

#### Before-and-After Benchmarks (Comparable Workloads)

*Environment: Desktop Chrome 1920×1080 with Vizio SmartCast UA and 6× CPU throttle (mocked HTTP API, 25 seeded v2 `vidbolt` TV history rows, 50-episode season, 8-episode player return trail/batch) for client metrics; Node 22 with mocked `caches.default` and upstream fetch counters for Worker metrics. **Not physical TV measurements**; Chrome throttled wall-clock and V8 script times exhibit run-to-run scheduling jitter and are reported alongside exact deterministic operation counts.*

| Workload / Metric | Before (`e699020`) | After (`592a696`) | Change |
|---|---:|---:|---:|
| **Watch Boot** (25 TV history rows, `for-you`): Total API calls | 31 | **8** | **-74.2%** |
| **Watch Boot**: `/api/title/:type/:id` calls | 29 | **6** | **-79.3%** |
| **Watch Boot**: `localStorage.getItem` calls | 2,251 | **27** | **-98.8%** |
| **Watch Boot**: `localStorage.setItem` calls | 15 | **6** | **-60.0%** |
| **Watch Boot**: `JSON.parse` calls | 2,230 | **11** | **-99.5%** |
| **Watch Boot**: Throttled wall time (Chrome 6× CPU) | 1,847 ms | 1,519–1,755 ms | ~5–18% faster (jittery) |
| **Watch TV Tab Switch**: `localStorage.getItem` / `JSON.parse` | 119 / 118 | **12 / 2** | **-89.9% / -98.3%** |
| **Watch 50-Ep Details Open**: API / `lsGet` / `JSON.parse` | 2 / 134 / 131 | **1 / 16 / 0** | **-50% / -88.1% / -100%** |
| **Watch Player Return** (8-ep trail + 8-ep progress batch): Total API calls | 29 | **3** | **-89.7%** |
| **Watch Player Return**: `/api/title/tv/:id` / `/api/season` calls | 5 / 2 | **1 / 1** | **-80.0% / -50.0%** |
| **Watch Player Return**: Unnecessary `/api/search` + `/api/recommendations` | 2 | **0** | **-100%** |
| **Watch Player Return**: `lsGet` / `lsSet` / `JSON.parse` | 537 / 34 / 528 | **22 / 9 / 10** | **-95.9% / -73.5% / -98.1%** |
| **Watch Worker**: 5 sequential `/api/title` upstream calls | 5 | **1** | **-80.0%** |
| **Watch Worker**: 5 concurrent `/api/title` stampede upstream calls | 5 | **1** | **-80.0%** |
| **Watch Worker**: 5 sequential `/api/season` upstream calls | 5 | **1** | **-80.0%** |
| **Watch Worker**: 5 sequential `/api/skips` upstream calls | 10 | **2** | **-80.0%** |
| **Watch Worker**: 3 `/api/discover-similar` (different `avoid`) upstream calls | 12 | **4** | **-66.7%** |
| **Anime API**: 5 concurrent cold KoToTV stampede upstream calls | 35 | **11** | **-68.6%** (5 fresh `/status` kept) |
| **Anime API**: 3 warm sequential KoToTV upstream calls | 6 | **3** | **-50.0%** (0 episode list calls) |
| **Subtitles API**: 2 versions (`?not=...`) metadata calls (`external_ids` + list + shard) | 6 (2+2+2) | **3 (1+1+1)** | **-50.0%** (100% metadata hit on retry) |

*(Note: `watchTvTabSwitch` API calls increased from 1 to 12 in the synthetic benchmark because `enrichCandidateRuntimesForTab` was intentionally moved off `for-you` boot onto the `tv` tab where `Short Episodes` actually renders, running at bounded concurrency 4 instead of 16 on startup.)*

#### Verification

| Check | Result |
|---|---|
| `node --test tests/*.test.js` | **797 / 797** passing (21 new Phase 1 tests across `tests/phase1-storage.test.js`, `tests/phase1-watch-network.test.js`, `tests/phase1-watch-worker-cache.test.js`, `tests/phase1-video-lab-network.test.js`) |
| Browser E2E (Chrome + Miniflare): `watch-checkpoint-e2e.mjs`, `watch-mobile-checkpoint-e2e.mjs`, `watch-discover-e2e.mjs`, `watch-tv-layout-e2e.mjs`, `watch-episode-menu-e2e.mjs`, `video-lab-subtitle-sync-e2e.mjs`, `watch-cinematic-e2e.mjs` | All pass (note: initial `watch-checkpoint-e2e.mjs` run caught a real cross-script `safeStorage` cache staleness bug that was resolved via microtask-scoped cache invalidation; an intermittent test timing race between `send({ type: "pause" })` and `Escape` in `watch-checkpoint-e2e.mjs` line 231 remains pre-existing in the E2E harness) |
| `wrangler deploy --dry-run` (Watch & Video Lab) | Clean (`watch`: 252.41 KiB / 67.70 KiB gzip; `video-lab`: 147.34 KiB / 37.68 KiB gzip) |
| `maintenance/check-media-release.mjs local watch` & `local video-lab` | Both PASS |
| ES5 / Chromium 79 syntax check on all changed `universal-search/*.js` & `video-lab/*.js` lines | 0 ES6+ violations |
| Independent read-only QA & security review of `e699020..1b9b751` | Verified privacy/cache-key safety, auth ordering, ES5 compliance, and Arabic preservation; identified 2 medium timeout-vs-abort defects and 3 minor defects, all fixed and covered by regression tests in `592a696` |

#### Outstanding / Needs Physical-Device or Live Verification

- **Physical TV & Mobile sign-off:** Confirm Vizio SmartCast (VQD50R-1007), LG NANO90 (webOS 6.x), and iPhone Safari/PWA cold startup, rapid D-pad browsing, TV/Movies tab switching, player return, subtitle "Try another version", and KoToTV/strm anime resolution against deployed staging workers.
- **Live Cloudflare edge cache hit rates:** After manual deploy, verify `caches.default` hit behavior on Watch (`/api/title/*`, `/api/season/*`, `/api/skips/*`, `/api/discover-similar`) and Video Lab (`/api/anime-source`, `/api/subtitles`) via live smoke tests.
- **Deferred to Phases 2–4 (explicitly out of Phase 1 scope):** `hls.js` buffer tuning and playback resilience (F-14, F-17, F-23, F-24), hero YouTube iframe priming window (F-13), LG CSS/461 overhaul (F-15, F-28), 500-ep DOM virtualization & CSS containment (F-16, F-18), `sw.js` overhaul (F-31), DO class split (F-06), and asset lazy-loading/monolith split (F-22, F-27, F-33–F-35).

### Playback reliability and performance pass (implemented 2026-12-21, commits `f16b5ad`, `1316b72`, `87899b5`, `932d053`, `3935f05`; not pushed/deployed)

Reproduced in real Chrome with Playwright against a mock VidBolt (emulated Android phone and desktop; **not** physical devices). "Before" is `4bd45b5`.

| Problem | Confirmed root cause | Fix | Measured |
|---|---|---|---|
| White screen when playback starts (phones) | Chrome paints an opaque white backdrop behind an iframe whose `color-scheme` differs from the page's dark scheme. Only `.watch-player:not(.watch-touch)` set `color-scheme: light; background: #000` on `#player-frame`, so phones (and any non-Watch launch) got white once the provider document existed, and Horizon's white-on-dark labels vanished | `#player-frame { color-scheme: light; background: #000 }` for every layout | Phone profile: frame brightness 255 → 1 for the whole load; desktop/TV screenshots pixel-identical |
| Tap-to-start stuck 20–25 s (phones, resuming) | `vidbolt:ready` issued the resume seek while the provider was still waiting for the first tap; if the provider ignores a pre-play seek, `seekTarget` stays set for the 20 s grace and tap-to-start only exits with `seekTarget === null` | Restore is issued on the first `play` when tap-to-start is active; tap-to-start exits on an advancing clock once `play` was reported | 23.8 s → 0.25 s (provider that ignores pre-play seeks); 0.3 s → 0.3 s (provider that honours them) |
| Hidden controls updating at 4 Hz | Every `timeupdate` rewrote the play button, timeline text/width/left, telemetry, loading and skip-button attributes although the overlay is `visibility:hidden` | Overlay DOM is only kept current while visible (`overlayLive()`), flushed by `showControls()`; skip/loading writes are idempotent; skip boundary timer re-armed only when its time moves >1 s | 56 mutations/s, 4 layouts/s → 0 and 0 while hidden |
| Rewind/Forward silently dead after a >15 s pause | Remote/tap path called `sendBoltSeek(delta)` without `allowPausedPosition` | Pass `true` | Rewind after a 16 s pause: no command → seek sent |
| Seek never "arrives" on HLS keyframes >5 s from target | Arrival tolerance ≤5 s | ≤10 s, in the direction of the seek, still ≥4 s from the origin | unit/e2e; physical Vizio check needed |
| Pre-roll "ending" starts Up Next | `vidbolt:ended` called `startUpNext()` unconditionally | Suppressed when VidBolt reports a duration under 60 s (existing `credibleBoltCompletionTimeline`) | unit |
| Provider tap navigates the whole page / opens tabs | Providers refuse `sandbox`, so the browser cannot deny `top.location`/`window.open`; a tap on the provider (tap-to-start, or a click that focuses the frame) supplies the user activation | `beforeunload` confirmation while a provider can receive input (tap-to-start, or 6 s after focus moves into the frame) on pointer/touch devices only; every Horizon-initiated navigation goes through `go()` and is never prompted | Before: page replaced by the redirect target. After: Chrome shows the leave confirmation, Horizon survives. Popups still open (cannot be blocked without sandbox); iOS Safari does not show `beforeunload` at all |
| Anime HLS memory and dead streams | `backBufferLength` defaulted to Infinity; `maxBufferLength: 30` was the default; one `recoverMediaError()` then failover; fatal `NETWORK_ERROR` failed over immediately | `backBufferLength: 60`, `maxMaxBufferLength: 60`, `maxBufferSize: 40 MB`; fatal network errors retry `startLoad()` up to 3× (1/2/3 s), media errors `recoverMediaError()` then `swapAudioCodec()`+recover, budget refills after 15 s of healthy buffering | unit; TV memory effect needs the physical check |
| Anime autoplay-blocked start | `on.blocked()` set `started` without `begin()`: no stall watch, no AniSkip lookup, no alignment | `begin()` runs; skip timings load as soon as a duration is known | unit |
| Hero trailer | Hidden YouTube iframe embedded at 300 ms and kept loading for the whole 3–20 s delay; a blocked unmute was retried unmuted and could `clear()` the trailer before the 1 s muted fallback | Embed `delay − 3 s` before play; first pause after an unmute attempt retries muted | 20 s delay: iframe at 17 s instead of 0.3 s (3 s delay unchanged) |
| Checkpoint sync leftovers | A 4xx stopped sync for the session; 10 s timeout did not abort the request; `#checkpoint=` dropped on non-subtitle episode hops and on pairing return | 400/422 drop only that batch, 401/403/etc. still stop; timeout aborts; fragment preserved on every same-origin hop and through pairing | unit + existing e2e |
| Listener/timer leaks | 13 document/window listeners and the anime-notice/return-check timers survived `dispose()` | `listen()` registry removed by `dispose()` (`pagehide`/`pageshow` intentionally kept) | unit suite |
| LG | `keyCode 461` unhandled in the player; `.detail-scroller` missing from the `inset` fallback | `461` → Back; selector added | unit; physical LG check needed |

**Challenged and not changed:** "duplicate restore via `?startAt=` + postMessage seek" does not occur in the current code (first load and `recoverBolt` use only the postMessage restore, `reloadProvider` only the URL); stacking Rewind/Forward presses was *not* added because extra seeks worsen the VidBolt A/V desync documented in `VIDBOLT_SYNC_ISSUE.md`; the `#checkpoint=` hash is not scrubbed because that would disable sync after a refresh or back-forward restore; transform-based timeline updates were skipped because hidden playback no longer touches the timeline and the visible bar's cost is negligible; the Arabic `waitingForFlag` loop and `horizon-video-lab-controls.css` flex-gap rule belong to Arabic Watch and were left alone.

**Not done / remaining:** anime failover still takes up to ~86 s worst case (25 s + 3×12 s + 25 s start timers); VidBolt A/V desync on Vizio is unchanged; providers that paint their own white background cannot be fixed from the embedder; desktop mouse users still reach lab providers' native controls (`lab-playback`), by design for those transports.

**Verification:** `node --test tests/*.test.js` 809/809; real-Chrome `tests/playback-reliability-e2e.mjs` 5/5 (all five fail on `4bd45b5`); `watch-checkpoint-e2e.mjs` and `watch-mobile-checkpoint-e2e.mjs` pass; 0 ES2015+ constructs added to `universal-search/*.js` / `video-lab/*.js`.

**Physical-device checks still required:** iPhone Safari/PWA and Android Chrome (tap-to-start timing against real VidBolt, white-frame check, `beforeunload` behaviour, fullscreen); Vizio SmartCast (hidden-overlay CPU, A/V sync after seeks, anime HLS memory over a 24 min episode and Rewind past the 60 s back buffer); LG webOS 6.x (Back key 461 in the player, Details scroll).

### Phase 2 — Performance, GPU and LG compatibility pass (implemented 2026-12-21, commits `d0d3073`, `ea1a55f`, `9e0bab1`, `4bad5bf`, `1d2451d`, `9667045`, `c7348e2`, `450a44f`; not pushed/deployed)

**Method.** Real Chrome driven by Playwright with a TV user agent and the CPU throttled 6x through CDP (`Emulation.setCPUThrottlingRate`). This is an emulated desktop browser, **not** a TV: counts (nodes, layouts, `getBoundingClientRect` and `localStorage` calls) transfer to a TV, millisecond figures do not. Each figure is the median of five runs; "before" is `3935f05` exported with `git archive` and served through `WATCH_ROOT` / `VIDEO_LAB_ROOT`. English Watch and Video Lab only: Arabic Watch and the Home Launcher were not touched.

Retained, runnable scripts (`maintenance/benchmarks/`, each prints JSON; `WATCH_ROOT=<copy of universal-search/>` or `VIDEO_LAB_ROOT=<copy of video-lab/>` compares against another commit):

| Script | Measures |
|---|---|
| `watch-long-season.mjs [episodes] [cpu]` | Opening a long season in Watch, then ten Right presses and three Down presses in the episode row |
| `video-lab-episode-menu.mjs [episodes] [cpu]` | Opening the in-player drawer on a long season, then ten Down presses |
| `watch-home-focus.mjs [cpu]` | Remote navigation and row scrolling on the Watch home (mock catalog) |

#### Large episode catalogs (F-08)

| 500-episode season, 6x CPU | Before | After |
|---|---|---|
| Watch: cards attached on open | 500 | 40 |
| Watch: DOM nodes added on open | 3,033 | 273 |
| Watch: layout time on open | 137 ms | 37 ms |
| Watch: `getBoundingClientRect` for 10 Right presses | 10,070 | 30 |
| Watch: 10 Right presses, wall / layout / script | 410 / 67 / 106 ms | 115 / 16 / 28 ms |
| Watch: `getBoundingClientRect` for 3 Down presses | 3,007 | 3 |
| Watch: `localStorage` reads while opening (any season size) | 16 | 16, history 3 of them (500 or 8 episodes alike) |
| Video Lab drawer: `localStorage` reads and `JSON.parse` on open | 500 / 500 | 1 / 1 |
| Video Lab drawer: DOM nodes added / rows attached | 4,078 / 500 | 398 / 40 |
| Video Lab drawer: open, wall / layout | 381 / 119 ms | 115 / 40 ms |
| Video Lab drawer: 10 Down presses, wall | 193 ms | 79 ms |

- **Root causes.** Every arrow key in the episode row counted grid columns by reading `getBoundingClientRect` on every card, then the focus reveal measured the focused card three more times (two axes in `focus()` plus a duplicate reveal in the Left/Right branch). The same column count also dropped the scaled focused card (its top moves 3 px), so Down in a single-row list with no recommendations jumped to the last episode of the season. The drawer rebuilt and re-parsed the progress store once per row and attached every row.
- **Fix.** Seasons over 60 episodes attach a 40-card (Watch) or 40-row (drawer) window around the episode being resumed or played and grow it by 30 when the remote comes within 8 cards of an edge, or when the list is scrolled with touch or pointer. Cards stay attached once added, and prepending adjusts the scroll offset so nothing on screen moves. Seasons of 60 or fewer episodes, the mobile list and Arabic Watch behave exactly as before. Columns are computed only for Down, from `offsetTop`, stopping at the first wrapped card. The episode reveal measures once for both axes. The drawer asks for one progress reader per render.
- **Acceptance (F-08).** "≤3 `localStorage` reads and ≤60 attached cards" and "10 Right presses ≤30 `getBoundingClientRect`" are met (30 exactly: 3 per key).
- **Challenged, not changed.** Episode stills stay at `w780`: the card is 394 CSS px wide and a 4K TV at device pixel ratio 2 needs 788 px, `w300` would be visibly soft, and `loading="lazy"` already holds still requests to 13–19 for a 500-episode season. `content-visibility: auto` was measured (open layout 116 → 29 ms) but Chromium 79 TVs ignore it, so it was not adopted.

#### Layout measurement (F-29)

- `syncActiveHomeHeading` wrote the heading text and then measured, so every scroll event of the rows area forced a layout (and so did every row change). It now writes first, skips an unchanged text write and measures together: 20 scroll events 41 → 21 layouts (11 → 5.1 ms), 5 Down + 5 Up presses 58 → 41 layouts. The remaining layouts are the row change itself (carousel window rebuild, reveal); the `getBoundingClientRect` call count there is unchanged because those reads are cheap once layout is clean.
- Three `document.activeElement` dereferences without a null check (rows scroll handler, two hero paths) are guarded.

#### GPU and paint (F-21, F-26)

| Item | Result |
|---|---|
| `search.css` stray declaration block (five orphan declarations and a `}`) | Removed. Chrome read it as the start of the next rule and silently dropped a legacy `.episode-art` rule, so the set of rules in force is unchanged (405 before and after). New `tests/css-structure.test.js` fails on stray declarations or unbalanced braces in any stylesheet; it fails on the old file. |
| `transition: all` (9 buttons) | Now colour, border-colour, shadow, opacity, transform and outline-colour only. The on-screen keyboard no longer animates border width and font weight on each focus move. |
| `backdrop-filter: blur(8px)` on up to 18 result badges | Off on TV and desktop (`html:not(.hz-mobile)`); background .75 → .82. Mobile keeps the blur. |
| Permanent `will-change: opacity` on the two player control masks | Removed; the opacity transition promotes them for the length of the fade. |

Pixel check against the previous build at 1920x1080 and 1280x720: the Details/episode view is identical (0 differing pixels); the search view differs only inside the badges, by at most 4/255 per channel. These are paint-cost reductions argued from what the GPU does, **not measured on a TV GPU**.

#### LG webOS 6 / Chromium 79 (F-15, F-28, F-29)

Modern Chrome stands in for Chromium 79 by serving the stylesheets without `aspect-ratio` (the `@supports not` block switched on) and by stripping every flex gap and setting `html.lg-no-flex-gap`; layouts are compared with the reference. `tests/lg-compat-layout-e2e.mjs` does this and fails on the previous stylesheet.

| Defect found | Fix |
|---|---|
| Cards built with hard-coded heights: a 422 px home card was 158 px high (should be 238), a 210 px poster 280 (315), episode stills 185 (226); only one width in the range was right | Zero-height box with percentage padding, any width; text fallbacks stay centred. Home, Details and Search are pixel-equivalent to the reference at 1920x1080 and 1280x720 |
| `lg-no-flex-gap` margin applied to the absolutely positioned virtualized carousel cards, pushing every card after the first 16 px right | Not applied to virtualized rows |
| No spacing at all for the episode and recommendation rows (24 px), search field (16 px), episode meta (10 px), season selector, feedback buttons; wrong spacing for action buttons (10 vs 14 px) and settings cards (18 vs 20 px); spurious 12 px and 14 px on the rail and settings categories (which are `gap: 0`) | Each matches the stylesheet value, scoped to `lang="en"`. Zero mismatches across home, Details/episodes, search and settings |
| Back key (461) was only understood through the Arabic-oriented adapter, and Back on the first Watch screen never left the app | `keyName` maps 461; Back with the menu focused on For You calls `PalmSystem.platformBack()`. The boot page does the same |
| Boot page `location.replace()`d to the hosted URL even when offline, leaving the TV on a browser error page | Checks the server answers first; otherwise shows the network message with Retry |
| Discover: OK on the empty-state button always cleared the filters, so Retry never retried and Select Seed / Choose Another Seed never opened the seed menu | OK now does what a click does |
| Discover: a recommendations repaint hid the Retry empty state a failed load had just shown, and with a Discover genre set it requested movies using the Movies filters | The Movies/TV filter renderer ignores the Discover tab |

**Not reproduced / not changed.** `detectFlexGap()` was reported as fragile at fractional zoom; its 1 px probe measured 1 at device pixel ratios 1 to 3 in Chrome, so it was left alone. The `#history-search-input` editing gap only affects desktop pointers (arrow keys move focus instead of the caret). Instant-mode post-hold snap-back, History API double render, `detailSource="watch"` after player return, `historyBackPending` fallback, empty-tab rail trap and the 0x0 edge-hover outline were not investigated this pass. Arabic equivalents of the flex-gap and virtualized-card defects remain (out of scope by instruction); `lg-webos/dist/*.ipk` is not rebuilt.

**Remaining limitations.** Resting `box-shadow`s on result cards, `clip-path` on the rows area, the marquee, the Control Shading focus checkmark contrast, duplicate legacy episode rules, ~70% dead CSS in `lg-webos-compat.css`, the unguarded `clamp()` on pre-79 webOS and the history-card aspect-ratio fallback (shares the verified search-card rule, not rendered in the harness) were not changed: each is either a visible change that needs a physical-TV comparison or not measurable here. Long seasons keep every card that has been scrolled past attached, so holding Right through all 500 episodes still ends at 500 cards (spread over the walk, not at open). `loadYouTubeApi` still lives in `lg-webos-adapter.js`; VidZen/Vidy and anime failover items are unchanged.

**Verification.** `node --test tests/*.test.js` 827/827; new real-Chrome tests `watch-long-season-e2e` 5, `video-lab-long-season-e2e` 3, `lg-compat-layout-e2e` 3, `watch-discover-empty-action-e2e` 2, `watch-lg-back-e2e` 2, `lg-boot-page-e2e` 2 all pass and fail on the previous code (the long-season "walk back" test also passes on the old code, as every card was attached); existing `watch-tv-layout`, `watch-checkpoint`, `watch-mobile-checkpoint`, `playback-reliability` and `watch-episode-menu` (served from a local static server) pass; 0 ES2015+ constructs added to `universal-search/*.js` / `video-lab/*.js`.

**Physical-device checks still required.** Vizio SmartCast: open a 500-episode season and hold Right through it, the in-player drawer at 500 rows, search badge appearance without blur, focus transitions on the keyboard; LG webOS 6.x: card shapes and spacing on Home/Details/Episodes/Search/Settings, Back at the Watch root exits to the launcher, boot page with the network unplugged (needs a rebuilt `.ipk`); GPU frame rate with the resting card shadows, which this pass left in place.

### Phase 3 — Mobile/PWA and subtitle hardening (implemented 2026-12-21, commits `2a401c1`, `2c31c8c`, `c5e7df4`, `9837bd4`, `bfc0e23`, `e5097f1`, `b555d48`, `52fbddc`, `f96670e`, `502a0dd`, `f660ec6`, `b2babbb`, `1ea39d4`, `cf18859`; not pushed/deployed)

**Method.** Node unit tests, Miniflare (real `workerd`) for the Workers, and real Chrome plus Playwright WebKit with phone viewport, touch and user agent. Safe-area insets came from Chrome's `Emulation.setSafeAreaInsetsOverride`. **Everything here is simulated: no physical phone, tablet or TV was used, and the Phase 3 checks stubbed every provider** (the one existing anime-lab suite run for regression contacts the real KoToTV host). CPU times are Node 22.14 on a Mac, not Workers. Arabic Watch, the Home Launcher and the Pico firmware were not changed.

#### Mobile and PWA (F-24, F-32)

| Defect | Result | Evidence |
|---|---|---|
| **New finding.** The service worker answered `?v=` files cache-first and never refetched them, while `core.js`, `history-sections.js` and `lg-webos-adapter.js` had been edited under an unchanged version since the worker itself last changed: installed phones would have kept the pre-Phase-0 copies | Cached files refresh in the background; the three versions and the cache name are bumped | Old worker: still stale after three launches. New: fresh on the second; offline page still shown. Cost: conditional requests per launch 16 → 35 (19 background 304s on static assets) |
| `no-store` responses (`/owner.*`) were written to the phone's cache; manifest precached without `?v=3` | Fixed | Unit |
| Android TV boxes that name only their model got the phone layout, in Watch and in the player | Android counts as mobile only with a touch screen | Unit (SHIELD, Chromecast, Mi Box, Google TV, phone, tablet with mouse, iPhone) |
| Any resize rebuilt the home shelves, returning a scrolled row to its first card | Touch layouts no longer rebuild | Row scroll 531 → 0 px before in Chrome and WebKit; kept after, across rotation and height changes |
| `strm.cx` frames never received touches, so a blocked autoplay could not be started | Tappable until the picture moves (the frame is sandboxed: no popups or navigation) | Tap reaches the frame in Chrome and WebKit, portrait and landscape |
| Vidy, Stellar and VidZen took the tap back on `play`, which also precedes a blocked autoplay | They wait for the clock to advance | Unit |
| iPhone showed a permanently disabled Fullscreen button (no element fullscreen) | Hidden on touch devices without it | Unit |
| Unload during an unconfirmed seek was later overwritten by "did not respond" (F-33.2) | Pending timers cleared | Unit |
| A cutout on the right covered the search field and settings rows; back, history and settings buttons were 36–41 px | Gutter uses the larger inset; buttons 44 px; the `:has()` rule no longer takes its neighbour down with it | No control under 44 px or inside an inset in the measured views (portrait, symmetric and right-only landscape) |

**Checked and deliberately not changed.**
- **Right safe area on iPhone:** with the symmetric landscape insets iOS uses, nothing overlapped. Only the one-sided (Android-style) case did, and that is fixed.
- **MegaPlay tap-to-start:** not enabled. Its frame cannot be sandboxed, and the player keeps clicks away from its ad script on purpose. Letting phone taps through is an owner decision.
- **YapGrid tap-to-start:** it reports no playback state, so Horizon could not know when to take the controls back; it is built for the TV bridge.
- **`vh` units and the keyboard scroll-residue timing:** emulation has no collapsing toolbar or iOS keyboard, so there was nothing to reproduce. Check on an iPhone.
- **`:focus-visible`** only matters below iOS 15.4; **`check.js`** already handles 403, and its HLS line is accurate; the service worker's `Response.error()` is reached only if `offline.html` was never cached; backdrop blur and first-paint flash were not measured.

#### Subtitles (F-17, F-18, F-34)

- **Wrong results fixed:** audio layouts and season labels (`DDP5.1`, `Season.1`) are no longer read as episode numbers; all SubDL matches are ranked and kept, so "another version" has somewhere to go; ZIPs skip `__MACOSX`, other languages and forced/signs tracks and read ASS; the anime player picks a full English track, not signs/songs; HTML entities are decoded.
- **Fixed after a review of the Phase 3 diff:** season labels (`S2 - 05`, `Show Season 2/`) are now read, so a multi-season archive no longer serves season one; titles containing `forced`, `French` after "The" or `Songs` are no longer filtered; missing files no longer use up the three attempts meant for a failing host; a source timeout answered `200` with a numeric code (older than Phase 3).
- **Unreadable files fixed:** UTF-16, Windows-1252 and BOM-prefixed ASS decode; damaged or multi-stream XZ is handled or rejected.
- **Cost** (`maintenance/benchmarks/subtitle-decode.mjs`): `assToVtt` 200 KB 6.0 → 4.0 ms, 1 MB 22.9 → 18.3 ms, 2.5 MB 56 → 46 ms; `unxz` time unchanged (2.5 MB about 68 ms) but its first allocation drops from 4 MiB to 8x the input (at least 64 KiB).
- **Correction to the original finding:** the Workers Paid default CPU limit is 30 s (up to 5 min), not 50 ms; Free is 10 ms ([Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits)). Large fansubs can still exceed the Free limit; they are far inside the Paid one.

#### Playback checkpoints, PlayerBridge and pairing (F-06, F-30, F-31)

| | Before | After |
|---|---|---|
| Reading 16 titles | 16 Durable Object requests over 14 objects, each creating a table | 1 request, 1 object, no table created |
| Capacity | 256 rows per shard, then `429` for a week | 4,096 rows, oldest evicted |
| One record outside the time window | Whole batch refused; the player dropped all of it | Usable records stored |
| Bridge object restarted after its lease ran out | Closed the controller socket (`1012`) | Goes idle, stays connected |
| Rotating a cookie just rotated elsewhere | `401 unpaired` | `200 paired` |

Of F-30's other items (overlapping posts, missing abort, token lost at pairing and episode changes), the current code already handled them after the playback pass. Two points stay as designed: the first periodic write waits 60 s (pause, seek and leaving write at once), and `#checkpoint=` remains in the URL so a reload keeps it.

**Deviations.**
- No new Durable Object class: the single store has its own object name, and a class migration would block rollback. After a rollback the old code cannot see rows written to the new store.
- No rate limit on checkpoint writes in code. An unauthenticated flood of about 4,096 writes could evict rows; a WAF rule is the fix. Old shards are still read for `v`-less tokens until they expire (7 days).
- **PlayerBridge heartbeat not changed.** 2,880 messages a day bill as 144 requests (incoming WebSocket messages count 20:1, [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing)). Auto-response needs a fixed string from the Pico, i.e. reflashing it, for little gain. Wake duration was not measured.
- Session polling (100 ms while preparing, 2 s renewal while open) is bounded and left alone. The lab sample-media discard and its open relay paths (F-31.5) were not touched.

#### Verification

- `node --test tests/*.test.js`: 860/860 (827 before Phase 3).
- Browser suites (`tests/*.mjs`, 28 files): 20 pass, 59 tests. `arabic-universal`, `horizon-integration`, `universal-search`, `watch-circular`, `watch-hero-debounce`, `watch-phase3c7` and `watch-phase3c8` fail at the same line on `268a26e`, so they are stale or already broken and cover nothing past that line. `video-lab-anime-lab` uses the live provider, timed out at 150 s with mixed partial results, and was not compared.
- No ES2015+ syntax added to `universal-search/*.js` or `video-lab/*.js`; `wrangler deploy --dry-run` and the local release preflight pass for both Workers.

#### Deploy notes

Both Workers need deploying, **Watch first, then Video Lab** (see Section 5 of `HORIZON_FINAL_REVIEW.md`). Installed phones pick the new service worker up on the second launch. A rollback of the Watch Worker loses sight of checkpoints written to the new store.

#### Physical-device checks still required

- **iPhone, Safari and Home Screen app:** after a deploy, launch twice and confirm the new version; tap-to-start on `strm.cx` and Vidy; shelf position across rotation; bottom navigation after using the search keyboard; hero and detail artwork with the toolbar showing.
- **Android phone:** landscape with a camera cutout; tap-to-start.
- **Android TV and LG:** TV layout. **Vizio:** the Pico bridge stays connected after long idle.

### Phase 4 — Structural and asset hygiene (implemented 2026-12-21, commits `fc1ce00`, `b6f41f4`, `e3248cd`, `04df616`, `609ce43`, `c7c80c9`, `ea6598c`, `a15ed4f`, `3bce264`, `1325aa3`, `336d1c8`, `09f85db`, `e4f9b18`, `4a6328f`, `09aba95`, `7db1d90`, `ac2f46d`, `c7071d8`; not pushed/deployed)

**Method.** Node unit tests, Miniflare for the Workers, `wrangler deploy --dry-run` and `wrangler dev`, and real Chrome through Playwright with TV, phone and desktop user agents (6x CPU throttle where times are given). **Everything here is simulated: no physical TV or phone was used.** Arabic was not optimised; its behaviour and shared code were preserved. The Home Launcher and Pico firmware were not touched.

#### Measured results

| | Before | After |
|---|---|---|
| Episode cards still attached after 260 presses through a long season | 280 | 100 or fewer |
| English TV boot: JS and CSS requests | 22 | 14 |
| English TV boot: JS and CSS, raw / gzip | 859.9 / 200.7 KB | 567.6 / 125.9 KB |
| English TV boot: `/api/arabic` requests | 1 | 0 |
| English TV boot: script time / DOMContentLoaded / heap | 76 ms / 232 ms / 1771 KB | 68 ms / 209 ms / 1532 KB |
| English phone boot: script time / DOMContentLoaded / heap | 43 ms / 239 ms / 1818 KB | 32 ms / 216 ms / 1592 KB |
| **Cost:** Arabic TV boot (requests, size, script time) | 22, 860 KB, about 99 ms | 21, 830 KB, about 110 ms |
| Video Lab deployed assets | 90 files, about 29.5 MB | 64 files, 1.53 MB |
| Six player assets, raw / gzip | 372.0 / 81.4 KB | 306.3 / 69.2 KB |
| Tick on the focused Settings choice, contrast | 1.06:1 | 18.48:1 |
| Without CSS `inset` (Chromium before 87): diagnostics panel / scrubber hit area | misplaced / 0×0 | same as modern |
| `npm audit` (development tooling only) | `semver`, `undici` (high) and `ws` advisories | none |

Boot figures compare the start of the phase with its last code commit (`maintenance/benchmarks/watch-boot-assets.mjs`, 6x CPU, median of 7). `maintenance/benchmarks/watch-lifecycle.mjs` on the same code found **no leak**: Watch stayed at 268 listeners and 1,640 nodes over 30 Home → title → Home cycles, the player at 128 listeners and 601 nodes over 120 provider switches, and both heaps levelled off.

#### What changed

- **Episode window (F-16, F-18):** the Watch list and the in-player drawer now drop cards at the far end as the window grows.
- **On-demand scripts (F-22):** `optional-modules.js` loads the Arabic, LG and mock scripts only when a launch needs them (Arabic library chosen, or history or a link naming a Roya title). The YouTube API loader moved out of the LG adapter.
- **Deployment (F-31.5):** MP4 test clips, finished lab pages and the two public media relays are no longer deployed.
- **Retired providers (F-36):** the seven providers no menu offers were removed. Saved progress naming them is still read, and a saved choice falls back to the primary provider.
- **Checkpoint abuse (F-06):** one network can hold at most 512 of the 4,096 rows. The extra table leaves the old write statement valid, so rollback still works.
- **Navigation (F-29):** Back after playing a title opened from Home returns Home; the History filter keeps its Left, Right and Backspace keys; Right from the rail reaches an empty tab's controls; mouse edge scrolling draws no empty outline; an Instant-mode tap is no longer undone by a settling hold. On desktops and phones, which mirror views into browser history (TVs do not): Back draws Home once instead of twice, Back from the episode list no longer lands in Details, and Back from Search to Home no longer adds a history entry.
- **CSS and dead code:** the tick on the focused Settings choice is dark again (F-26.4), the `inset` fallbacks are complete (F-33.4), and the unused "Customers also watched" shelf is gone (F-25).
- **Tooling (F-36):** `wrangler` 4.151.0 → 4.172.1, which also removes the local compatibility-date override. `playwright-core` and `blake3-wasm` are now declared: tests and release scripts imported them, an install could delete the first, and the update would have dropped the second.

#### Deviations

- **Left from a tab's cards still goes to the Home icon.** F-29 asked for the active tab's icon, but "entering the rail from content focuses Home" is a tested product rule from an earlier phase. Only the trap was fixed.
- **`#remote-capture` got no `inset` fallback:** its 100% width and height already cover the screen.
- **Switching an English launch to Arabic now reloads the page once**, to fetch the Arabic scripts, and starts at Home as the old switch did.
- The on-demand loading commit left the predeployment browser suite failing, and that suite was not run at the time; `a15ed4f` updates its harness.

#### Looked at and not changed

- Lazy-loading the anime index (2.3 ms, and the player needs it at once); content-hash revalidation in the service worker (static requests are free and in the background); splitting `search.js` and `player-overlay.js`; preconnect and font preload; CSP `'unsafe-inline'`; the LG reflow probe.
- `mobile.css` on TVs and desktops (all of it is unused there, but it costs 1.6 ms to parse at 6x and 6 KB gzip in a parallel request; loading it conditionally would delay it on phones) and splitting `lg-webos-compat.css` (0.1 ms).
- A stuck `historyBackPending` (F-29) needs a browser that never fires `popstate`.
- A rollback can leave unused `checkpoint_sources` rows behind. They affect nothing, and clearing them on every write would add billed row reads.
- The rail's `.is-focused` rule (differs from `:focus` only while the window has no focus); the phone provider-menu flash (F-33.3, not reproduced); the LG adapter's millisecond SkipDB key (Arabic player).
- Known leftovers: the YapGrid "subtitle mode reload" submenu is unreachable; `recordCommand("volume100")` does nothing; one lab-player diagnostic line is out of date for Vidy and VidZen.

#### Outstanding, by what it needs

- **Physical hardware.** Vizio: long-season walk, provider switching, Settings tick, diagnostics panel, Arabic library switch. LG webOS 6: Back, player layout, Details scroll. iPhone and Android: new service worker on second launch, tap-to-start, shelf position across rotation.
- **Infrastructure configuration.** WAF rate limits on `/api/playback-checkpoints/write` (eight or more networks can still evict rows) and `/api/discover-similar`; confirm the Watch `/owner` Access settings.
- **Future work.** Update or delete the seven browser suites that already fail, since nothing past their first failing line is checked; VidBolt A/V desync and slow anime failover.

#### Verification

- `node --test tests/*.test.js`: 830/830 (860 at the start of the phase; the difference is retired relay, media and provider tests, less the tests added).
- Browser suites: 22 files, 79 tests pass (`watch-phase3c9` and `watch-phase4c` with a debugging-port Chrome). `arabic-universal`, `horizon-integration`, `universal-search`, `watch-circular`, `watch-hero-debounce`, `watch-phase3c7` and `watch-phase3c8` fail at the same assertion as at the end of Phase 3. `video-lab-anime-lab` contacts a live provider and was not run.
- No ES2015+ syntax added to TV scripts; both Workers pass `wrangler deploy --dry-run` and the local release preflight.
- A second, read-only agent reviewed the diff and found no data loss. It did find two regressions from this phase (the Arabic reload reopening the previous title or search; Down no longer leaving the History filter), a Vizio Home hand-over that could arrive before the Arabic scripts, and a focus-switch lab whose Exit led to a removed page. All four are fixed. It did not run the test suites and only skimmed the CSS and tooling commits.

#### Deploy notes

Both Workers need deploying, **Watch first, then Video Lab** (see Section 5 of `HORIZON_FINAL_REVIEW.md`). Installed phones pick up the new service worker on the second launch. After the Video Lab deploy the lab pages and test clips return 404.

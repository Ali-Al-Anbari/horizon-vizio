# Horizon — Final Independent Technical Review

- **Reviewed commit range:** `0dfaa6c..0e96b5b` (57 commits across Phases 0–4 + Playback Reliability pass; 105 files changed, `+8,683 / -3,888` lines)
- **Reviewed ref:** `0e96b5b0af0e3fecc9fefa39b360d67823dfc6eb` (`main`, clean working tree)
- **Previous remote ref (`origin/main`):** `f0e95eb` (end of Phase 3)
- **Review date:** 2026-12-21
- **Scope:** Independent end-to-end verification of English desktop, television (Vizio SmartCast & LG webOS 6.x), mobile/iOS PWA, Watch, Video Lab, anime integration, subtitles, Cloudflare Workers/Durable Objects, plus regression checks on Arabic Watch and the abandoned Home Launcher. No production code was modified, pushed, or deployed.

> **Update, 2026-12-22:** a corrective pass has resolved every code defect below that affects English Watch and Video Lab (R-01 to R-07, R-09). R-08 and the Access half of R-10 are dashboard work for the owner. **Section 8 has the current state**; Sections 1 to 4 and 7 describe the code as reviewed at `0e96b5b`.

---

## 1. Executive Assessment & Deployment Verdict

### Verdict: **Conditionally Ready to Deploy — No Code Release Blockers Against `0dfaa6c` or `origin/main`**

Across the five implementation phases, Horizon's audit program genuinely delivered on its core objectives without speculative rewrites or visible regressions to existing functionality:

- **Correctness & security foundations (Phase 0):** Fixed Discover HTTP 400 with >3 dislikes (`F-04`), mobile `/lab/` same-origin checkpoint writes (`F-02`), history-clear privacy backup retention (`F-11`), `/lab/*` static allowlist & header hygiene (`F-19`), `FocusLease` detached-frame recovery (`F-09`), `/api/arabic/relay-catalog` cookie gating (`F-12`), and `TMDB_TOKEN` secret declaration (`F-10`).
- **Network, storage & edge caching (Phase 1):** Cut English Watch boot API calls by 74% (31 → 8), boot `localStorage` reads by 98.8% (2,251 → 27), boot `JSON.parse` calls by 99.5% (2,230 → 11), and player-return API calls by 89.7% (29 → 3); added secret-free `caches.default` + in-flight coalescing across Watch, Anime, and Subtitles Workers while keeping private/paired/signed endpoints uncached publicly.
- **Playback reliability, GPU/DOM performance & LG Chromium 79 parity (Playback Pass + Phase 2):** Fixed phone white-frame startup flash on `#player-frame`, 20–25 s tap-to-start resume lock, 4 Hz hidden-overlay DOM/layout churn (56 → 0 mutations/s), Rewind/Forward after >15 s pause, anime `hls.js` memory bounds (`backBufferLength: 60`, `maxBufferSize: 40 MB`) and fatal error retries, 500-episode season DOM windowing (500 → 40 initial / ≤100 attached cards; 10,070 → 30 `getBoundingClientRect` calls over 10 Right presses), LG webOS `aspect-ratio`/`flex-gap`/`461` Back parity, and offline LG boot page recovery.
- **Mobile/PWA, subtitles & checkpoint consolidation (Phase 3):** Fixed stale PWA service worker caching, Android TV misclassification, shelf scroll resets on resize/rotation, `strm.cx`/Vidy/Stellar/VidZen tap-to-start, wrong-episode/language/encoding subtitle failures, XZ bounds checks, and collapsed 16-object checkpoint reads into 1 single-DO RPC with 4,096-row LRU eviction (and 512/network fair-share in Phase 4).
- **Structural & asset hygiene (Phase 4):** Cut English TV boot payload by 37% gzip (200.7 → 125.9 KB; 22 → 14 requests) via on-demand `optional-modules.js`, shrank Video Lab deployed assets from ~29.5 MB (90 files) to ~1.53 MB (64 files) via `.assetsignore` and media-relay removal, retired 7 dead playback providers (trimming `player-overlay.js` and `playback-providers.js`), cleared all `npm audit` advisories via `wrangler` 4.172.1, and resolved desktop/TV navigation & History API defects.

**However, this independent review identified 10 concrete cross-phase/medium defects and operational prerequisites** that the owner should understand before deploying (or fix in a targeted pre-deploy/post-deploy patch):

1. **Mandatory deploy order:** Deploy **Watch before Video Lab** (contradicting the Phase 3/4 notes in `docs/HORIZON_TECHNICAL_AUDIT.md`, which state order does not matter).
2. **Mandatory Cloudflare dashboard rules (not in repo):** Configure WAF rate limits on `/api/discover-similar` and `/api/playback-checkpoints/{write,read}`, and verify Cloudflare Access on Watch `/owner`.
3. **Ten verified code defects / cross-phase risks** (Section 3) — none catastrophic against the currently deployed baseline, though several are simple, high-value fixes (especially Workers AI cache-hit budget drain, Roya synthetic IDs in English mode, `writeBrowsedSeason` numeric-key eviction, ZIP bare-filename filtering, truncated XZ footer validation, `.anime-surface` white flash, and `strm.cx` 12 s retry vs tap-to-start).
4. **Physical hardware verification remains completely unexecuted:** Every benchmark and E2E test across all five phases ran in desktop Chrome/WebKit or Node/Miniflare. Real TV GPU behavior, VidBolt A/V sync, iOS Safari/PWA dynamic toolbar/keyboard/fullscreen behavior, and Vizio Pico WebSocket hibernation still require physical-device sign-off (Section 6).

---

## 2. Independent Verification Performed at `0e96b5b`

All checks below were freshly executed against clean `HEAD` (`0e96b5b`) without modifying tracked files:

| Check | Result | Notes |
|---|---|---|
| `node --test tests/*.test.js` | **830 / 830 PASS** (5.9 s) | All unit, Worker, storage, subtitle, playback, CSS-structure, and Phase 0–4 regression tests pass |
| Browser E2E (19 suites, Chrome + WebKit + Miniflare) | **75 / 75 PASS** | `watch-optional-modules` (8), `watch-navigation` (9), `playback-reliability` (5), `watch-long-season` (7), `video-lab-long-season` (4), `lg-compat-layout` (3), `watch-lg-back` (2), `lg-boot-page` (2), `watch-mobile-resize` (1), `watch-mobile-checkpoint` (1), `watch-discover` (1), `watch-discover-empty-action` (2), `watch-checkpoint` (1), `watch-cinematic` (2), `watch-tv-layout` (ok), `watch-episode-menu` (5), `video-lab-subtitle-sync` (1), `bug1-bug2-rendered` (2), `watch-predeployment` (18) |
| `wrangler deploy --dry-run` (Watch) | **PASS** | `255.11 KiB` upload / `68.42 KiB` gzip; 54 files read |
| `wrangler deploy --dry-run` (Video Lab) | **PASS** | `143.76 KiB` upload / `37.63 KiB` gzip; verified via `WRANGLER_LOG=debug` and Wrangler's `buildAssetManifest()` that `Read 93 files` logs *before* `.assetsignore` excludes all 27 ignored lab/media files (`.assetsignore` works as intended) |
| `maintenance/check-media-release.mjs local watch` & `local video-lab` | **PASS** | Both local release preflights pass |
| `npm audit` & `npm audit --omit=dev` | **0 vulnerabilities** | Cleared by `wrangler` 4.172.1 upgrade |
| ES5 / Chromium 79 syntax scan (`0dfaa6c..0e96b5b` client JS) | **0 new ES6+ violations** | Zero `const`/`let`/arrows/templates/`?.`/`??` added to `universal-search/*.js` or `video-lab/*.js` (one pre-existing unguarded `replaceChildren` found in `player-overlay.js:1782`) |
| Empirical Node probes (subtitles & XZ) | **Reproduced 3 defects** | Confirmed bare/slash-delimited ZIP `French.srt`/`Forced.srt` bypass, truncated XZ partial return, and numeric-slug SubDL `FORCED` false-positive |

---

## 3. Verified Findings: Cross-Phase Interactions, Regressions & Risks

### Release Blockers (Code)

**None against the deployed `0dfaa6c` baseline or `origin/main` (`f0e95eb`).**

> **Conditional Cache-Bust Caveat (only if intermediate Phase 4 commit `ea6598c` was ever deployed to a device):**
> Relative to both `0dfaa6c` and `origin/main` (`f0e95eb`), every modified versioned asset in `universal-search/index.html` and `universal-search/sw.js` (`VERSION = "horizon-watch-m10"`) *was* bumped. However, commits after `ea6598c` (`336d1c8` removing `#detail-rec-list`, `4a6328f`, `09aba95`, `7db1d90`, `ac2f46d`) edited `search.js`, `search.css`, `identity.css`, and `optional-modules.js` without bumping their `?v=` tags (`phase4a-31`, `phase4a-16`, `id-14`, `v=1`) or `sw.js` `VERSION`. If any staging phone/browser cached `ea6598c`, `sw.js` would pair the fresh `index.html` (no `#detail-rec-list`) with cached `ea6598c` `search.js?v=phase4a-31`, throwing `TypeError` on `get("detail-rec-list").querySelectorAll("button")` on any directional key press in Details/Episodes until the second launch. Bumping those four `?v=` tags and `sw.js` `VERSION` (`horizon-watch-m11`) before deploy eliminates even that staging hazard.

---

### High & Medium Risks / Verified Defects

| # | Severity | Origin / Interaction | Location | Defect & Practical Impact | Recommended Fix |
|---|---|---|---|---|---|
| **R-01** | **Medium–High** | **Phase 0 × Phase 1** | `universal-search-worker.js:1158, 1365-1373` | **Workers AI budget drains on cache hits and causes TMDB cache misses.** `aiBudgetExceeded()` runs *before* checking `discoverCache` or `caches.default`. Forty warm cache hits from one IP (or 600 across an isolate) exhaust the budget with zero `env.AI.run()` calls, flip `effectiveAiMode` to `"off"`, miss the warm `.../on` cache entry, and trigger up to 6 fresh TMDB upstream calls under `.../off`. | Check L1/L2 cache first; charge `aiBudgetExceeded()` only when `applyAiEmbeddings()` is actually about to run (or on AI cache miss). |
| **R-02** | **Medium** | **Phase 0 × Phase 4 (Regression)** | `universal-search/optional-modules.js:18-29`, `universal-search/search.js:669` | **Roya synthetic IDs (`901714`, `9000001..9999998`) 404 on metadata/season calls in English mode.** Phase 4 (`optional-modules.js`, `ac2f46d`) intentionally loads Arabic scripts on English launches when history or `#watch-import=` carries a Roya title so users can resume it. Direct `?play=tv&id=901714` works (`lg-webos-adapter.js:1585`), but Phase 0 gated `api()` strictly on `contentLibrary === "arabic"`. Opening Details/Episodes, loading Continue hero/catalog metadata, or `&open=movie&id=9000xxx` for a Roya ID in English mode falls through to TMDB and fails with HTTP 404. | Allow `api()`'s Roya synthetic-ID branch (`isRoyaSynth` / `royaSeriesId` match) when `arabicCatalog` is loaded, while keeping real TMDB IDs strictly gated on `contentLibrary === "arabic"`. |
| **R-03** | **Medium** | **Phase 1 (Defect)** | `universal-search/core.js:81-87, 782-794` | **`writeBrowsedSeason` evicts lowest numeric TMDB IDs instead of LRU.** `pruneMapByRecency` relies on `Object.keys(shows)` insertion order, but ECMAScript always enumerates canonical integer-index keys (`"1396"`, `"1429"`, `"1668"`) in ascending numeric order. Past 200 shows, re-browsing a low-ID show immediately evicts it again (`tests/phase1-storage.test.js` inserted `1..230` monotonically and missed this). | Store `{ season, at }` entries and prune via `pruneShowsByAt()` (tolerating legacy numeric values on read). |
| **R-04** | **Medium** | **Phase 3 (Incomplete Fix)** | `video-lab-subtitles-api.js:14, 19, 242, 288-290` | **`OTHER_LANGUAGE` and `PARTIAL_FILE` miss bare and slash-delimited ZIP filenames.** Both regexes require a leading delimiter `[ ._\-\[(]` without `^` or `/`. Empirically reproduced with `extractSubtitleZip`: TV lone-file fallback accepts `"French.srt"`, `"Show.S01/French.srt"`, and `"Show.S01/Forced.srt"` as English; movie ZIP ranking picks `"Forced.srt"` or `"French.srt"` over `"Movie.srt"` (`F < M` tie-break). | Match against basename (`path.split("/").pop()`) and anchor both regexes with `(?:^|[ ._\-\[(])` (preserving `(?<!\bthe)`). |
| **R-05** | **Medium** | **Phase 3 (Incomplete Fix)** | `video-lab-xz.js:13, 32, 48-52` | **Truncated XZ streams silently return partial decoded subtitles.** `stream()` does not verify `pos < input.length && input[pos] === 0`, index bounds, or the `YZ` footer magic (`0x59 0x5a`). Empirically reproduced: truncating the index and footer off a 32-byte XZ payload returns partial decoded text instead of throwing `invalid_xz`. | Bounds-check the zero block terminator, index varints, 12-byte footer length, `YZ` magic, and reject non-zero trailing garbage. |
| **R-06** | **Medium** | **Playback Pass × Phase 3** | `video-lab/player-overlay.js:3246, 3343-3350`, `video-lab/anime-player.js:64` | **Phone `strm.cx` tap-to-start collides with 12 s retry timer; `labFirstClock` pre-roll/reset quirks.** A mobile user taking >12 s to tap Play on `strm.cx` has the iframe reloaded under their finger up to 3× and failed over to unsandboxed `megaplay` at 36 s. Separately, `labFirstClock` accepts non-credible pre-roll timestamps (`0 → 1` exits tap-to-start early) and can stick if a provider emits a high resume timestamp (`600`) before resetting to `0`. | Pause or extend `startTimer` while waiting for a touch tap on `strm.cx`; require credible duration or reset `labFirstClock` on downward jumps (`currentTime < labFirstClock - 2`). |
| **R-07** | **Medium** | **Playback Pass (Incomplete Fix)** | `video-lab/player-overlay.css:7, 13` | **`.anime-surface > *` omits `color-scheme: light; background: #000`.** `#player-frame` was fixed to eliminate Chrome's white pre-paint iframe backdrop, but `.anime-surface > *` (used by `strm.cx` and `megaplay.buzz` iframes) still inherits `:root`'s `color-scheme: dark`, leaving anime iframes open to the same white flash on phones. | Add `color-scheme: light; background: #000;` to `.anime-surface > *`. |
| **R-08** | **Medium** | **Phase 3 × Phase 4 (Operational)** | `cloud/watch-checkpoint-api.js:80-81, 99-106`, `cloud/watch-checkpoint-store.js:4-6, 31-42` | **Unauthenticated checkpoint 17× DO read amplification & 8-network eviction.** Sending 16 random `v`-less tokens to `/api/playback-checkpoints/read` wakes 17 DOs per POST (1 consolidated + 16 legacy shards; `hasTable` prevents storage writes, so impact is DO request billing/CPU). On `/write`, 8 distinct IPs/IPv6 `/64`s (8 × 512 = 4,096) can still evict all legitimate checkpoints because no rate limiter runs before `watchCheckpointApi`. | Add Cloudflare WAF rate limits on `/api/playback-checkpoints/{write,read}` and `/api/discover-similar`; delete the legacy 16-shard fallback block 7 days after deploying Watch. |
| **R-09** | **Medium** | **Pre-existing (Chromium 79)** | `video-lab/player-overlay.js:1782` | **Unguarded `list.replaceChildren` crashes VidZen Server menu on Chromium <86.** Unlike `renderProviderMenu()` (`L1726`), `renderVidzenServerMenu()` calls `list.replaceChildren.apply(list, buttons)` with no fallback, throwing `TypeError` on Chromium 79 TVs (Vizio SmartCast / LG webOS 6.x). | Reuse the `typeof list.replaceChildren === "function"` fallback loop from `L1726-1730`. |
| **R-10** | **Medium** | **Pre-existing / Docs** | `watch-worker-entry.js:42-50`, `docs/HORIZON_TECHNICAL_AUDIT.md:651, 876` | **Watch `/owner` relies solely on external Access; deploy order documented inconsistently.** Watch serves `/owner*` static UI without `verifyOwner()` or `Strict-Transport-Security` (though `/api/owner/*` fails closed with 503 if unconfigured). Separately, Phase 0 says deploy Watch first while Phase 3/4 say order does not matter — across `0dfaa6c..0e96b5b`, **Watch must deploy first** (see Section 5). | Verify Cloudflare Access policy on Watch `/owner*` and follow the Watch-first deploy order. |

---

### Minor Imperfections & Architectural Observations

1. **Monolith growth in Watch vs cleanup in Video Lab:** Phase 4 cleanly reduced `video-lab/player-overlay.js` and `playback-providers.js` by retiring 7 dead providers, whereas `universal-search/search.js` grew from 5,176 → **5,522 lines (+346)** and `universal-search/core.js` reached **1,049 lines**, adding 6 `AbortController` slots, episode windowing state, history-sync flags, and implicit call-order invariants (e.g., `state.detailSource = returnSource` at `search.js:5460, 5478` must run *after* `openDetails`). Before adding future features to Watch, decompose storage caching, episode windowing, and History API routing into small focused modules.
2. **SubDL `FORCED` regex false-positive on numeric URL slugs (`video-lab-subtitles-api.js:10, 172`):** `\d.*[ ._\-]forced` matches SubDL IDs like `/subtitle/3214567-forced-vengeance-1982.zip` (empirically reproduced: `rankSubtitles()` returns 0 results). Check `FORCED` against release/filename metadata rather than the numeric URL prefix.
3. **Hero trailer stop triggers still incomplete (`universal-search/search.js:1579, 1845, 2080`):** `trailer.stop()` is called on view exit, `visibilitychange` hidden, and `pagehide`, but not in `invalidatePendingHomeHero()`, `openFilterMenu()`, `setWatchTab()`, or window `blur`.
4. **Vidy `reloadProvider()` still a no-op when `virtualPaused` (`video-lab/player-overlay.js:3042-3046`):** Choosing Reload while Vidy is virtually paused returns early without reloading.
5. **`timingSafeEqual` empty-secret guard (`universal-search-worker.js:184-189, 1157`):** Line 1157 omits `Boolean(env.AI_OVERRIDE_SECRET)` (present at `L226`); if `AI_OVERRIDE_SECRET` were ever `""`, an empty header would bypass `aiBudgetExceeded()`.
6. **Cache-key & validation polish (Workers):**
   - `universal-search-worker.js:1477-1480` (`skipSegments`): direct callers can bust cache keys by 1 ms (`?duration=5000..43200000`; clients round to whole seconds).
   - `universal-search-worker.js:1234, 1435-1437`: `/api/discover` coerces invalid `page` to `1` but keeps raw `page` in `edgePath`.
   - `video-lab-subtitles-api.js:425`: `not=` and `off` are unsorted in the subtitle cache key; `cachedJson` (`L449`) and `video-lab-anime-api.js:160-167` (`strm`) cache upstream HTTP 200 JSON without checking expected schema fields.
   - `universal-search-worker.js:69, 80` and `video-lab-subtitles-api.js:53, 59`: `coalesce`/`coalesceMap` clone `Response` even for the initiator after `writeEdgeCache` already cloned it, leaving an unconsumed body branch.
7. **Subtitle & XZ minor edges:** `video-lab-subtitle-ass.js:74` does not escape literal `-->` in dialogue; `video-lab-xz.js:105` resets `dictStart` on `control === 1` without checking `mode` and skips checksums; `video-lab-subtitles-api.js:295-303` skips `compressed === uncompressed` check on stored ZIP entries; `video-lab-subtitle-sources.js:32` Windows-1252 heuristic can keep corrupted UTF-8 when CP1252 bytes accidentally form valid 2-byte UTF-8 pairs; `independent-subtitles.js:223` re-tries a failed uncached manual source when falling back to `"auto"`.
8. **Client/PWA minor edges:**
   - `universal-search/sw.js:59`: offline misses on unversioned static files (`recommendations.js`, `discover-engine.js`, fonts, icons) resolve `undefined` (`TypeError`).
   - `universal-search/check.js:35, 41`: handles 401/403 only for JSON `{ code: "not_authorized" }` on `"Video Lab"`, not HTML/WAF 403s.
   - `universal-search/search.js:85-91`: `safeStorage.removeItem()` clears `values[key]` even if `backing.removeItem` throws; `search.js:2696` leaves `discoverLoading = true` on `AbortError`; `search.js:446-476` `historyBackPending` has a theoretical race if a view changes before `popstate` fires; mouse-scrolling a 500-ep season while ep 1 stays focused keeps all scrolled cards attached (`search.js:4018`).
   - `video-lab/player-overlay.js`: `beforeunload` stays armed during the entire `tap-to-start` state (prompting on browser Back/reload before Play); `audioSession` `statechange` listener (`L153`) is outside `listen()`; `dispose()` (`L2814`) skips `unloadFrame()` for `PRIMARY`; VidBolt `+10s` seek landing tolerance (`L1161-1165`) can falsely confirm an ignored `+10s` seek after 4 s of normal playback; `video-lab/focus-switch.html:30` still labels its Horizon Exit button `"Back to Video Lab"`.
   - `universal-search/.DS_Store` and `video-lab/.DS_Store` are not ignored by `.assetsignore` and still get uploaded as static assets.
9. **Test suite debt:** Seven pre-existing browser E2E suites (`arabic-universal`, `horizon-integration`, `universal-search`, `watch-circular`, `watch-hero-debounce`, `watch-phase3c7`, `watch-phase3c8`) still fail because they require external CDP Chrome `:9227` / static server `:4173` (and `arabic-universal-e2e.mjs` also needs updates for the Phase 4 Arabic library reload). Updating or retiring them would prevent blind spots.

---

## 4. Audit Finding Reconciliation (`F-01`–`F-36`) & Preservation Checks

### A. Section 11 Numbering Note
Section 11 of `docs/HORIZON_TECHNICAL_AUDIT.md` drifted from the Master Findings Matrix (`F-01`–`F-36`) in Phases 1, 3, and 4 (for example, Phase 1 labeled storage `F-14` as `F-03` and Worker resilience/Subtitles as `F-08`/`F-21`/`F-26`/`F-35`; Phase 4 labeled episode windowing `F-08` as `F-16, F-18`). The table below reconciles every finding against the **canonical Master Findings Matrix (`lines 83–118`)** at `HEAD` (`0e96b5b`):

| Status | Canonical Finding IDs | Summary |
|---|---|---|
| **Genuinely Resolved** | **F-01, F-02, F-03, F-04, F-07, F-08, F-09, F-10, F-12, F-20, F-21, F-30** (12 findings) | Core defect fully addressed and backed by passing regression/E2E tests. *(Minor caveats tracked in Section 3: R-01 on F-07/F-05 interaction, R-08/unpaired 401 retry on F-12, R-07 on anime surface.)* |
| **Substantially Resolved / Partially Deferred with Sound Rationale** | **F-05, F-06, F-11, F-13, F-14, F-15, F-16, F-17, F-18, F-19, F-22, F-23, F-24, F-25, F-26, F-27, F-29, F-31, F-32, F-33, F-34, F-36** (22 findings) | High-impact user-facing portions fixed; remaining items are either intentionally scoped out (WAF rules, Pico firmware reflash, monolith split, `.ipk` rebuild, unsandboxed provider constraints, Arabic parity, 170 AniBridge mappings) or small leftovers documented in Section 3 (R-02–R-06, R-09, and Minor items 2–8). |
| **Unresolved / Untouched** | **F-28** (`waitingForFlag` infinite retry loop in `lg-webos-adapter.js:1619, 1632, 1649`; `renderDiag` and `461` were fixed), **F-35** (Oracle `oracle-relay/relay-service.mjs` SSRF/CA, `stream.pipeline`, `jti` replay, `/^d+$/` regex, `sslip.io` domain — completely untouched by Phases 0–4) | Explicitly call out so they are not assumed fixed. |

### B. Arabic Watch & Abandoned Home Launcher Preservation

- **Home Launcher (`frontend/*`, `wrangler.jsonc`, `wrangler.home-assets.jsonc`):** **Clean / Zero Regressions.** Zero lines modified across `0dfaa6c..0e96b5b`. No references to any removed `video-lab` lab pages, MP4 clips, or public media relays exist in `frontend/`. The `#watch-import=` handoff payload matches both `optional-modules.js` and `search.js`, and the Phase 3 `/api/pair/rotate` `rotation_not_due` → `200` fix strictly improves `frontend/horizon.js:483`.
- **Arabic Watch (`universal-search/arabic-*.js`, `roya-catalog.js`, `lg-webos-adapter.js`, `/api/arabic/*`):** **Core Flows Preserved, Two Caveats.**
  - *Verified clean:* Direct Arabic boot and Settings English↔Arabic switching (`watch-optional-modules-e2e.mjs` 8/8 in Chrome + WebKit), `localStorage` section partitioning (`core.js` / `history-sections.js`), `lang="en"` scoping of Phase 2 flex-gap CSS, `watch-predeployment-e2e.mjs` (18/18 covering SmartCast/LG Arabic search, Roya progress isolation, and relay playback), and uncached `/api/arabic/*` Worker endpoints.
  - *Verified caveats:*
    1. **Roya synthetic IDs in English mode (R-02 above):** Loading Details/Episodes or Continue metadata for a Roya ID (`901714`, `9000001..9999998`) while in English mode now hits TMDB 404 (`search.js:669`), even though `optional-modules.js` loaded the Arabic scripts and direct `?play=tv` works.
    2. **Unpaired `/api/arabic/relay-catalog` double-401 retries:** Because `lg-webos-adapter.js:277` maps HTTP 401 to `null` and `L310` marks `null` retryable, unpaired Arabic Watch fires two 401s per lookup and repeats on every Play press.
    3. *Minor:* `lg-webos-adapter.js` reads/writes `root.localStorage` directly (bypassing `search.js`'s microtask `safeStorage` cache within the same tick), and pre-existing `waitingForFlag` loop (`L1619-1649`) remains.

---

## 5. Deployment Readiness, Order & Rollback

### Required Deploy Order: **Watch First → Video Lab Second**

Deploy **`horizon-universal-search-preview` (Watch) BEFORE `horizon-video-lab-preview` (Video Lab)**:
1. Watch introduces same-origin `Origin: WATCH` acceptance on `/api/playback-checkpoints/write`, the strict `LAB_STATIC`/`LAB_SHARD` allowlist on `/lab/*`, `private, max-age=3600` preservation on `/lab/api/subtitles`, and the consolidated `"playback-checkpoints:all"` DO store.
2. Video Lab's `wrangler.video-lab-preview.jsonc` declares `TMDB_TOKEN` in `secrets.required` (verified deployed in Phase 0; deploy fails closed if missing).
3. After deploying Video Lab, `media/*.mp4`, concluded lab pages, and public `/media/relay/*` paths return HTTP 404.

### Post-Deploy Operational Checklist (Required for Full Hardening)

1. **Cloudflare WAF Rate-Limit Rules (manual — not in repo):**
   - `/api/discover-similar` (bounds fleet-wide Workers AI spend beyond the isolate-local 40/IP & 600/isolate budget).
   - `/api/playback-checkpoints/write` and `/api/playback-checkpoints/read` (prevents 8-network table eviction and 17× legacy-shard DO read amplification).
2. **Cloudflare Access Policy Check:** Confirm Watch `/owner*` is protected by Cloudflare Access (since `watch-worker-entry.js` serves the static owner shell without calling `verifyOwner()`).
3. **Live Smoke Checks:**
   - Run `maintenance/check-media-release.mjs smoke` on both preview URLs.
   - `curl -I` both origins to confirm single, non-duplicated `_headers` values (`X-Content-Type-Options`, `Strict-Transport-Security`, `X-Frame-Options`, `Referrer-Policy`).
   - Confirm `/lab/anime-lab.html`, `/lab//media/sintel-compat.mp4`, and Video Lab `/media/sintel-compat.mp4` return `404`, while `/lab/player-overlay.html` and `/lab/anime-map/0.json` return `200`.
   - Confirm live Cloudflare edge cache hits (`caches.default`) on Watch (`/api/title/*`, `/api/season/*`, `/api/skips/*`, `/api/discover-similar`) and Video Lab (`/api/subtitles` "try another version", `/api/anime-source` repeat KoToTV lookups).
4. **7-Day Follow-Up Cleanup:** Once 7 days have passed after deploying Watch, remove the legacy 16-shard checkpoint read fallback (`cloud/watch-checkpoint-api.js:99-106`) to eliminate the 17× DO read amplification.

### Rollback Caveats

- **Rolling back Watch from `0e96b5b` to `f0e95eb` (Phase 3):** Safe for writes/reads (`checkpoint_sources` is a separate table), though expired rows leave harmless orphan rows in `checkpoint_sources`.
- **Rolling back Watch to `0dfaa6c` (pre-Phase 3):** Checkpoints written to `"playback-checkpoints:all"` will not be read by `0dfaa6c` (which only reads the 256 legacy per-key shards), temporarily losing recent Resume state until new playback writes occur.
- **Installed Mobile PWAs:** Pick up `sw.js` `horizon-watch-m11` and fresh assets on the second launch after deploy.

---

## 6. Prioritized Physical-Device Verification Requirements

Because all five phases were verified strictly in emulated Chrome/WebKit and Node/Miniflare, the following physical-device checks are required after staging deploy:

### P0 — Must Verify Immediately After Deploy

1. **iPhone (Safari + Installed Home Screen PWA):**
   - Launch installed PWA **twice** to confirm `sw.js` (`horizon-watch-m11`) activates cleanly and no stale asset crash occurs.
   - Play a title via same-origin `/lab/` (VidBolt, `strm.cx`, Vidy): verify **dark loading frame** (no white screen on `#player-frame`; `strm.cx` must not flash white either: R-07 fix), **tap-to-start** hands over promptly on resume (and wait 15–25 s before tapping `strm.cx`; the frame must not reload under your finger: R-06 fix), **swipe app away mid-episode**, reopen Watch, and confirm **Continue Watching Resume** restores accurately.
   - Rotate portrait ↔ landscape (Dynamic Island on both left and right): verify shelf scroll position is retained, controls stay outside cutouts and ≥44 px, Fullscreen button is hidden on iPhone, and Search keyboard dismiss does not leave bottom nav lifted (also check `vh` hero/details sizing with Safari toolbar visible).
2. **Vizio SmartCast TV (`VQD50R-1007` + Pico Bridge):**
   - Cold Watch boot + rapid D-pad skimming across Home shelves (verify smooth navigation, zero trailer network bursts during rapid skimming, hero trailer dwell audio/muted fallback).
   - Open a 500+ episode anime season in Watch and in the in-player episode drawer: hold Right/Down to walk past 100+ episodes and walk back (confirm bounded responsiveness, smooth scroll, no focus loss).
   - Playback with **VidBolt** (seek Rewind/Forward after >15 s pause, confirm A/V sync behavior, hidden-overlay responsiveness), **KoToTV anime HLS** (24-min episode memory stability + Rewind past 60 s back buffer), **VidZen** (open the Server menu and switch server: R-09 fix), and **YapGrid + Pico** (confirm commands work after provider switch/reload and after long bridge idle).
   - Settings: verify focused radio checkmark contrast and English → Arabic library switch (and back).
3. **LG webOS 6.x TV (`NANO90` / Chromium 79):**
   - Verify card aspect ratios and flex spacing across Home, Details, Episodes, Search, and Settings.
   - Verify Magic Remote **Back (`461`)**: in player (first Back hides controls, second exits), in Watch sub-views, and at Watch root (`for-you` rail → exits via `PalmSystem.platformBack()`).
   - Verify Details → Episodes vertical scroll (`.detail-scroller` `inset` fallback) and player diagnostics/scrub hit area.
   - *(Requires rebuilding `lg-webos/dist/*.ipk` separately)*: unplug network and verify `lg-webos/index.html` shows offline Retry screen instead of browser error page.

### P1 — High-Value Live & Secondary Device Checks

4. **Android Phone (Chrome) & Android TV:**
   - Android phone: verify one-sided camera-cutout landscape gutter, `strm.cx`/VidBolt tap-to-start, and `beforeunload` confirmation on provider redirect tap.
   - Android TV box: verify TV remote layout (not phone layout) in both Watch and Player.
5. **Paired Subtitles & Anime Live Smoke:**
   - Test "Try another subtitle" on an anime episode (TsukiHime XZ/ASS) and a TV/movie title (SubDL ZIP + OpenSubtitles/Subvault) to confirm decoding, timing, and edge-cached metadata speed.

---

## 7. Recommended Targeted Follow-Up (Optional Small Polish Pass)

If you want to address the highest-value defects uncovered by this review in a small, low-risk patch (either before deploying or right after live verification):

1. **Before deploy (highest leverage, ~50 lines total):**
   - Bump `?v=` tags for `search.js`, `search.css`, `identity.css`, `optional-modules.js` and `sw.js` `VERSION` (`m11`).
   - Move `aiBudgetExceeded()` after cache hits in `universal-search-worker.js` (R-01) and guard `env.AI_OVERRIDE_SECRET` non-empty.
   - Allow Roya synthetic IDs in `search.js:api()` when `arabicCatalog` is loaded (R-02).
   - Guard `list.replaceChildren` in `video-lab/player-overlay.js:1782` for Chromium 79 (R-09) and add `color-scheme: light; background: #000` to `.anime-surface > *` (R-07).
2. **Next small maintenance pass:**
   - Store `{ season, at }` in `writeBrowsedSeason()` (`core.js`, R-03).
   - Fix bare/slash ZIP filename matching (`OTHER_LANGUAGE`/`PARTIAL_FILE`, R-04), numeric-slug `FORCED` false-positive, and truncated XZ footer/magic checks (`video-lab-xz.js`, R-05).
   - Suspend `strm.cx` 12 s retry timer while waiting for mobile tap-to-start and harden `labFirstClock` (R-06).
   - Stop `trailer.stop()` on tab/filter/blur transitions, fix Vidy `reloadProvider()` when `virtualPaused`, add `.DS_Store` to `.assetsignore`, and remove the 7-day legacy checkpoint fallback after deploy.
   - Remediate Oracle `oracle-relay/relay-service.mjs` (`F-35`) and retire/fix the 7 stale E2E suites when next touching those areas.

---

## 8. Corrective Pass: Resolved Findings & Current State (2026-12-22)

**Verdict: no known code blocker.** Nothing has been pushed or deployed. No physical device has been tested.

### Resolved

| Finding | Commit | What changed |
|---|---|---|
| **R-01**, minor 5, `page` in the `/api/discover` cache key | `241f53e` | Caches are read first and the AI budget is charged only when AI is about to run. Over budget, the cached non-AI ranking is served. An empty `AI_OVERRIDE_SECRET` never matches. |
| **R-03** | `75dd78f` | Browsed seasons store `{ season, at }` and the oldest is dropped. Older saved values are still read. |
| **R-04, R-05**, minor 2, parts of minor 6 and 7 | `b0c7aab` | Bare and folder-prefixed foreign or forced files are rejected; truncated XZ throws; numeric SubDL ids no longer look forced; stored ZIP sizes are checked; `-->` in ASS dialogue is replaced; `not=` and `off` are sorted in the cache key. |
| **R-02** | `924d13f` | Roya's own ids are answered by the Roya catalog in English mode. TMDB ids still never are. |
| Minor 3 (trailer) | `8600e8b` | The hero trailer stops behind filter menus, on tab switches, during fast scrolling and on window blur, and resumes after. |
| **R-06, R-07, R-09**, minor 4, exit label in minor 8 | `b83220d` | `strm.cx` waits 30 s for a tap instead of reloading at 12 s; `labFirstClock` ignores adverts and follows a restarted clock; anime frames load dark; the VidZen Server menu works on Chromium 79; Reload works after an unanswered Vidy resume. |
| Cache-bust caveat (Section 3), `sw.js`, `check.js` and `.DS_Store` in minor 8 | `c434ed9` | Every changed asset has a new `?v=` and `sw.js` is `horizon-watch-m11`. An uncached file offline is a network error, not a `TypeError`. |
| Minor 9 (stale suites) | `cac6bd1`, `851d9f8` | Seven suites run again; see below. |
| **R-10**, deploy order | this commit | `HORIZON_TECHNICAL_AUDIT.md` now says Watch first in both places that said order did not matter. |

### Validation

- Unit tests: **837 / 837**.
- Browser suites from Section 2: **77 / 78** in the parallel run. The one failure, "hidden controls do not mutate the DOM" in `playback-reliability`, came from a player frame that had not loaded yet while the machine was busy; that suite then passed 5 / 5 three times on its own.
- Restored suites: **7 / 7**, run with `node --test tests/cdp-suites-e2e.mjs`. It starts Chrome and a local server itself and needs port 4173 free.
- `wrangler deploy --dry-run` and `check-media-release.mjs local`: pass for both Workers.

What the restored suites changed: expectations now follow the current fixture (Dragon Ball Super first, eight Continue cards), the shared Details and Episodes page, the season menu, the Settings categories and the five-column result grid. In `horizon-integration`, the steps that returned to the Home launcher and relaunched from its row were removed, because Watch no longer goes back there. In `watch-hero-debounce`, the Discover check now accepts any title Discover itself shows, not one fixed title.

Still not covered: `arabic-universal` (needs updating for the Arabic library reload; deferred with Arabic), `watch-phase4c` (hard-coded to write screenshots into a folder outside the repository), and `video-lab-anime-lab` and `video-lab-vaplayer` (not run in this pass).

### Owner actions

1. Deploy **Watch first, then Video Lab**.
2. Add the WAF rate limits on `/api/discover-similar` and `/api/playback-checkpoints/{read,write}` (R-08).
3. Confirm the Cloudflare Access policy on Watch `/owner*` (R-10).
4. Run the smoke checks in Section 5.
5. Seven days after the Watch deploy, remove the legacy 16-shard read fallback (R-08).

### Deliberately left

- **Deferred by scope:** Oracle hardening (F-35); Arabic-specific items (F-28 `waitingForFlag`, unpaired double 401).
- **Judged not worth the risk or size now:** splitting `search.js`; XZ checksums; schema checks on cached upstream JSON; the CP1252 heuristic; millisecond `skipSegments` cache keys; `safeStorage.removeItem`; the theoretical `historyBackPending` race; `discoverLoading` after an abort; mouse-scroll card retention; the VidBolt +10 s landing tolerance; the `audioSession` listener and `PRIMARY` frame on dispose; the manual subtitle retry.
- **Correct as is:** `coalesce` clones for the first caller because later callers need the original; `beforeunload` stays armed during tap-to-start on purpose.

### Physical-device checks

All of Section 6 is still required. The checks that prove this pass: iPhone and Android `strm.cx` with a 15–25 s wait before tapping, and no white flash (R-06, R-07); VidZen Server menu on Vizio and LG (R-09); hero trailer sound stopping behind a filter menu on the TVs and starting again after; installed iPhone app reaching `horizon-watch-m11` on the second launch.

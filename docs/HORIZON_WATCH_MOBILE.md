# Horizon Watch — Mobile UI and PWA

English Watch reuses the existing catalog, history, playback and pairing services. The phone presentation uses the sunrise mark and palette, swipeable shelves, four browse tabs, a filter sheet and an edge-to-edge bottom bar.

## Current mobile build · December 14, 2026

### When the picture goes black

1. Tap Play in the video. If the picture disappears, wait ten seconds without seeking. Tap the picture once if the buttons are hidden.
2. Tap the pulse icon. It is below Exit during startup and in the action row after playback starts.
3. Choose what happened, then tap **Copy phone report**. Paste it into a message and say whether this was cellular or Wi-Fi. If copying fails, crop a screenshot to the orange text. Leave out pairing codes and the rest of the diagnostics panel.
4. Try **Reload video**, then tap Play inside the new frame. If the problem persists, try **Switch provider**. For comparison, try the same title in Safari and the installed app on the same network, then try changing only the network. Keep existing app data and pairing intact.
5. For pairing or startup trouble, use **Settings → About Horizon → Check this device** or open `/check.html` directly on the Watch host. This page uses fixed same-origin probes and temporary storage keys. The catalog check uses the same public film query every time. An unpaired Video Lab session is expected before pairing. It affects subtitles and some anime choices. VidBolt can start without it.

The report stays on the device until the viewer copies or shares it. The copy contains the selected symptom, provider, display mode, coarse progress, frame counts, restore status and a short sequence of playback, audio, connectivity and lifecycle events. It excludes the URL, title, IDs, raw provider messages, cookies, credentials, user agent and exact playback position.

A recent clock advance is evidence of reported progress only. Horizon cannot inspect decoded frames, media errors or sound inside a cross-origin provider. A frozen clock can also mean the provider stopped sending messages. Compare the symptom, last update, last advance, pause state and any seek or reload. A provider error with no Play signal can occur after a successful iframe load.

### Installed layout

The 1290 × 2796 device capture shows a roughly 177-pixel strip below the bar. At 3× this is about 59 CSS pixels, consistent with [WebKit's standalone viewport report](https://bugs.webkit.org/show_bug.cgi?id=313800) and [a measured 430 × 932 reproduction](https://livingsparks10.github.io/ios-pwa-status-bar-gap/). The image cannot establish the actual viewport values.

The root and shell use 100vh in standalone mode, including the iOS standalone flag. Tabs use dynamic viewport height where available. Scrollable views inherit the shell height. The rail is anchored inside the shell, with a solid background covering the bottom inset. Only its controls sit above the home indicator. Keyboard cleanup still clears residual document scroll. On hardware, cold-launch upright, rotate twice, type in Search, dismiss the keyboard and background and reopen the app. Check the bar edge after each step.

### Playback and caching

- On touch, VidBolt receives the first gesture directly. The frame remains touchable through ready, Play, waiting, identical timestamps and an unconfirmed seek. Horizon takes over after increasing timestamps. The existing watchdog offers recovery when progress stops. A slow stream keeps its frame and can resume. Explicit iframe errors retain the existing bounded recovery policy.
- A mobile approval is verified with a fresh session request. Missing cookies get a specific message. The player still permits navigation with denied session storage.
- The Watch worker caches versioned assets, falls back to the network on cache read failure and retires only its own old caches. It skips player, catalog, pairing, cross-origin and ranged requests. The Watch and Video Lab changes belong together.
- See the [current QA notes and captures](../artifacts/mobile-sunrise/QA.md). Earlier results below describe prior builds.

## How it works

- `universal-search/mobile.js` runs synchronously in `<head>`. It adds `html.hz-mobile` when the device is not a TV (`Vizio|SmartCast|webOS|NetCast|Tizen|…` UA, `?lg=1`) **and** either the primary pointer is coarse (and not fine) or the UA is iPhone/iPad/Android. Landscape phones stay on the mobile UI.
- Before `search.js` binds anything, it moves existing nodes: the hero goes into the row scroller so it scrolls away, and TV Shows/Movies/Discover go into a top tab strip with a "For You" chip that clicks the existing Home button. Listeners move with the nodes.
- `universal-search/mobile.css`: every rule is scoped to `html.hz-mobile`. The existing rail becomes the bottom tab bar (Home, Search, History, Settings).
- `search.js`: a `mobileUi` flag (false on TV and desktop) turns on the existing pointer paths (native keyboard, browser History/Back), swipeable rows instead of the remote carousel, no programmatic scroll jumps on tap, a tappable hero, and the synopsis shown in each episode row.
- Players: Video Lab overlay (`touchWatch`) and the in-page Arabic player. A tap shows or hides the controls, and the controls are laid out for touch.

## Existing feature inventory → mobile parity

| Existing feature (verified in code) | Mobile |
| --- | --- |
| Home hero, artwork, context, description | Full-bleed hero that scrolls away; tap opens the featured title (same as OK on the focused title) |
| Home rows: Continue, Top Picks, Because You Watched, Trending, Gems, Explore | Native swipe rows with scroll-snap; all cards rendered, artwork lazy-loaded |
| TV Shows / Movies / Discover tabs + filters (genre, length, rating, year, sort, seed/mode/style) | Top tab chips; filter chips scroll; options open as a bottom sheet |
| Continue Watching, progress bars, Resume | Unchanged logic; card progress bars kept |
| History overview, View All, filters, search, Clear (two-step) | Poster grid; native keyboard filter |
| Details (static artwork), actions (Play/Continue/Start Over/Episodes/More Like This/Love It/Not Interested), facts, providers | Artwork fixed at the top, content scrolls over it; full-width primary action |
| Seasons and episodes, progress marks | Season menu plus a vertical episode list (thumbnail, title, date, synopsis); 2 columns on tablet |
| Search (All/Movies/TV filters) | Sticky field with the native keyboard (TV on-screen keyboard hidden) |
| Settings (Appearance, Browsing, Library incl. English/Arabic switch, About) | Same panels, touch sizing |
| English/Arabic libraries | Localized tabs and nav; letter-spacing removed for Arabic joining |
| Playback (VidBolt overlay): seek, play/pause, prev/next, episode list, provider switch, recover, subtitles, audio language, fullscreen, exit | Tap toggles controls; touch-sized action row; Exit top-left; menus as bottom sheets |
| Independent subtitles + timing offset | Arrow-key-only before. On touch, the outer thirds of the timing button nudge −/+0.5s and the center resets (same `adjust()` / `resetOffset()`) |
| Arabic in-page player (HLS/MP4/YouTube), relay pairing card | Tap toggles controls (taps don't reliably emit `pointermove` on iOS) |
| Playback checkpoints / handoff / Resume | Unchanged code paths |
| Owner pairing approval page (`/owner`) | Already phone-friendly; unchanged |

Not shown on mobile because it is TV-only: the on-screen keyboard (replaced by the native keyboard) and the redundant "← Details" episodes button (details and episodes share one scroll on mobile).

## PWA

Modeled on Velune (manifest + precache + skip-waiting), hand-written because Horizon has no build step.

- `manifest.webmanifest`: standalone, `id`/`scope`/`start_url` `/`, theme and background `#0c0c10`, icons 192, 512 and maskable 512.
- Icons are in `universal-search/icons/`: `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (80% safe zone), `apple-touch-icon.png` (180, opaque). The install icons use the sunrise mark on near-black. The browser favicon remains unchanged.
- iOS: `apple-mobile-web-app-capable`, `black-translucent` status bar, `viewport-fit=cover`, plus `env(safe-area-inset-*)` on the top bar, bottom nav, back button and view padding.
- `sw.js` is registered only by `mobile.js`, so TVs and desktops never register it.
  - It never intercepts `/api/*`, cross-origin requests (TMDB art, YouTube, providers, relay), non-GET requests or Range/video requests. Nothing private is cached.
  - Navigations go to the network first, so every launch picks up a new deploy. Offline, they fall back to `offline.html` (rewrapped, because the asset host may redirect `.html`).
  - Static files with `?v=` are served cache-first. Other static files are network-first, with the cache as an offline fallback.
  - `skipWaiting` + `clients.claim`; old caches are deleted on activate.
  - **Release rule:** bump `?v=` on any changed JS/CSS (repo convention), or bump `VERSION` in `sw.js`.

## Earlier verification (Chrome via Playwright)

- **Viewports** 375×667, 390×844, 430×932, 844×390 landscape and 768×1024 all get the mobile UI. At 1920×1080 with the Vizio UA and with a desktop UA: no `hz-mobile`, no tabs, no SW, and the rail and hero are unchanged.
- **Functional checks:** hero tap → details; browser Back → home; native touch swipe on rows; tab chips including the mirrored For You; native-keyboard search → result → details → Back keeps the query; filter bottom sheet; season menu; Arabic home → details → in-page player.
- **Players:** tap hide/show on both players. Subtitle timing: right +0.5 → +1.0, left → +0.5, center → 0.0.
- **PWA:**
  - The manifest parses with no errors, and Chromium reports no installability errors except "in-incognito", which is the test context.
  - The SW controls the page, and the cache holds only same-origin static files.
  - Offline, an uncached navigation shows the offline page, and the app recovers when back online.
- **Unit tests:** `node --test tests/*.test.js` gives 698/698 passing.
- **E2E** (`tests/*-e2e.mjs`): 24/34 pass. All 10 failures also hit with the mobile layer inactive:
  - `watch-predeployment` #9 and `arabic-universal` use catalog IDs and queries that are no longer in the catalogs.
  - `watch-circular`, `watch-hero-debounce`, `universal-search`, `watch-phase3c7/8/9` and `horizon-integration` expect old mock ordering (e.g. "South Park" as the first hero).
  - `watch-phase4c` passes.
  - These suites need a static server on :4173 and headless Chrome on CDP :9227.

Screenshots are in `artifacts/horizon-mobile/`.

## Needs physical devices

- iPhone Safari and Add to Home Screen: standalone launch, status bar overlay, safe areas, `100dvh`, swipe-back.
- Android Chrome: the install prompt, the maskable icon crop, and the back gesture.
- WebKit was not run (no Playwright WebKit build installed).
- Playback: see "Mobile playback" below for the short iPhone check.
- Smart TV: a final check on Vizio and LG that nothing changed. Detection is UA-based, like the existing code.

## Mobile playback (English, VidBolt)

### Root causes (measured, not assumed)

1. **No sound, and on some phones no playback.** iOS WebKit and Android Chrome only let the cross-origin VidBolt frame start media with sound after a touch *inside that frame*.
   - Measured in WebKit (iPhone 15 profile): a tap on the parent page followed by `postMessage({type:"play"})` leaves the video `paused`, with `videoWidth 0`. A touch on VidBolt's own Play button gives `paused:false, muted:false`, time advancing, 1920px frames.
   - After that one touch, Horizon's `play`/`pause` postMessages work for the rest of the iframe's life.
   - Before this fix, Horizon loaded VidBolt with `autoPlay=true` and kept the iframe at `pointer-events: none`. VidBolt's code catches `NotAllowedError` and retries muted, so the phone got **silent** video at best.
   - VidBolt's message API only accepts `play`, `pause`, `seek` and `volume` (it sets `volume`, never `muted`), and the user could not reach VidBolt's own unmute button. Where muted autoplay is also blocked (for example Low Power Mode), nothing played at all.
   - Auth, cookies, CSP and storage are not involved: the player page and the VidBolt iframe need no credentials.
2. **Browser chrome on playback.** Watch launched the player with a cross-origin navigation to `horizon-video-lab-preview…`, which is outside the PWA scope, so iOS and Android showed their out-of-scope browser UI.

### Fix

- **Same-origin route** (`cloud/watch-lab-route.js`, mounted at `/lab/*` in `watch-worker-entry.js`).
  - The Watch worker forwards to the existing Video Lab worker through a `VIDEO_LAB` service binding. It is the same player code with no copy.
  - Exposed: GET/HEAD static player files, plus exactly `/api/subtitles` and `/api/pair/{start,status,session,rotate}`. Owner, bridge and media routes return 404.
  - POSTs must carry this origin's `Origin` header, which is Video Lab's own CSRF rule checked at the Watch edge, before it is translated.
  - Watch cookies are not forwarded. Video Lab's pairing cookies are renamed `__Host-horizon_lab_*` on the Watch host, so they cannot collide with Watch's own pairing cookies. API responses are `no-store`.
  - `video-lab-media-worker.js` falls back to `env.ASSETS` for non-media paths, so binding requests reach the static files whatever the asset router does.
- **Launch:** `core.js` builds `<origin>/lab/player-overlay.html…` only when `HorizonWatchMobile.enabled`. TV and desktop keep `PLAYER_ORIGIN`.
- **Player paths:** the player's API, setup and return paths are relative, and Exit returns to the same host under `/lab`, so the same files work on both origins.
- **Tap to start:** on touch players (`touchWatch`), VidBolt loads without `autoPlay` and the shell gets `tap-to-start`.
  - The first tap goes to VidBolt's Play button. Exit and Diagnostics stay accessible.
  - Advancing playback timestamps hand control back to Horizon's overlay, so tap-to-reveal, Play/Pause, seek, subtitles and timing work as before.
  - A Reload or new episode is a new iframe, so it asks for one tap again.
- **English-only on mobile:** `readLibraryPref` and `activeSection` return English when mobile. The stored (possibly synced) Arabic preference is never written. The Library switch is hidden. Arabic entry points only exist in the Arabic library. TV and desktop are untouched.
- **Service worker:** `/lab/*` is passed through, never cached. Cache version `horizon-watch-m2`.
- **Temporary phone report:** the player's Diagnostics panel shows a "Phone report" line with states and timings only (installed app, inside Watch, waiting for tap, ready/play/time updates, position, last advance, paused, visibility). It shows no URLs, cookies or tokens.

### Evidence (real VidBolt, CC-licensed and public-domain titles)

- Sintel (TMDB 45745, CC-BY) and Night of the Living Dead (TMDB 10331, public domain), run through local Watch + `/lab` emulation with catalog `/api` from the deployed Watch.
- WebKit iPhone 15 and Chrome Pixel 7 (with `--autoplay-policy=document-user-activation-required`), portrait and landscape, all pass:
  - Details → Play stays on `/lab/player-overlay.html` (same origin).
  - Video stays paused until a tap on VidBolt Play, then plays `muted:false`, `videoWidth 1920` (3840 for 10331), time advancing.
  - Horizon controls reveal on tap; Horizon Pause and Play drive the media.
  - Exit returns to Details with no VidBolt frame left.
- History and resume:
  - Exit at about 64 s records the position, and Details shows **Resume movie**.
  - The title appears in Continue Watching on Home.
  - Resume plays from 54 s (Horizon's restore rewinds 10 s).
- System pause, then Horizon Play: plays. Reload shows tap-to-start again, then plays.
- Subtitles:
  - Requests go to `/lab/api/subtitles` and `/lab/api/pair/session`.
  - Unpaired opens `/lab/player-setup.html` with a relative return path.
- The SW served no `/lab` or `/api` response. The cache holds only Watch static files.
- Screenshots: `artifacts/horizon-mobile/playback-iphone-webkit-portrait.png` and `playback-iphone-webkit-landscape.png`.
- Not run here: real iOS Safari or standalone hardware, and the service binding live on Cloudflare. The forwarding is unit-tested in `tests/watch-lab-route.test.js`.

### Known limits

- VidBolt's own control bar briefly appears behind Horizon's after a tap, and stays while paused. That is VidBolt's built-in UI, the same as on desktop and TV today.
- One extra tap per new player (first play, Reload, new episode). The platform requires it for sound in a cross-origin frame.
- Subtitles on the phone need one Video Lab pairing from inside the app (Connect Video Lab, then approve at Video Lab `/owner`). Pairings made earlier in Safari are on another origin and do not carry over.

### iPhone check (5 minutes, after deploying both workers)

1. Open the existing Home Screen icon. For a fresh install, use Safari → Share → Add to Home Screen.
2. Open Sintel → **Play movie**. Expected: no Safari bar, the player fills the screen, with VidBolt's round Play button and Horizon's back arrow.
3. Tap VidBolt's Play. Expected: picture **with sound** within a few seconds.
4. Tap the video. Horizon controls appear. Test Pause and Play, +10 s, subtitles, and rotating the phone.
5. Exit (top-left). Expected: back on Sintel's Details, still inside the app.
6. If anything fails: tap the video, then **Diagnostics** (the pulse icon), and send a screenshot of the "Phone report" line.

## Commands

```sh
# local (mock data)
python3 -m http.server 8798 --directory universal-search   # http://localhost:8798/?mock=1 (emulate a phone in DevTools)
python3 -m http.server 8799 --directory video-lab           # player overlay
node --test tests/*.test.js

# deploy (not run). Video Lab first: Watch's service binding targets it.
npx wrangler deploy --config wrangler.video-lab-preview.jsonc          # player + assets fallback
npx wrangler deploy --config wrangler.universal-search-preview.jsonc   # Watch + PWA + /lab route
```

## Known limitations

- Some status copy still mentions the remote ("press OK to submit"). The phone keyboard's Go key does the same thing.
- Rows render every card on mobile. Artwork is lazy-loaded, so this is fine at the current row sizes.
- Pre-existing, not fixed: `renderDiag is not defined` is thrown from `lg-webos-adapter.js` (lines ~916/925) during in-page playback.

## Refinements (SW `horizon-watch-m4`)

- **Timeline:** desktop and touch can click, tap or drag it; one seek on release through the existing provider paths. TV D-pad is unchanged.
- **Details overlap:** the TV rule `.detail-information { transform: translateY(120px) }` is reset on mobile.
- **Bottom nav:** `mobile.js` returns a left-over document scroll offset to 0 once no field is focused. Not yet verified on an iPhone.
- **Dynamic Island:** the media indicator is iOS's own activity for the playing video; left unchanged.

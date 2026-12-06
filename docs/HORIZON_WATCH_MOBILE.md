# Horizon Watch — Mobile UI and PWA

A mobile presentation of the existing Horizon Watch app. It adds no product features: the same DOM, logic, storage and backend, restyled for touch. PWA support is the only addition.

## How it works

- `universal-search/mobile.js` runs synchronously in `<head>`. It adds `html.hz-mobile` when the device is not a TV (`Vizio|SmartCast|webOS|NetCast|Tizen|…` UA, `?lg=1`) **and** either the primary pointer is coarse (and not fine) or the UA is iPhone/iPad/Android. Landscape phones stay on the mobile UI.
- Before `search.js` binds anything, it moves existing nodes: the hero goes into the row scroller so it scrolls away, and TV Shows/Movies/Discover go into a top tab strip with a "For You" chip that clicks the existing Home button. Listeners move with the nodes.
- `universal-search/mobile.css`: every rule is scoped to `html.hz-mobile`. The existing rail becomes the bottom tab bar (Home, Search, History, Settings).
- `search.js`: a `mobileUi` flag (false on TV and desktop) turns on the existing pointer paths (native keyboard, browser History/Back), swipeable rows instead of the remote carousel, no programmatic scroll jumps on tap, trailers only while the hero is visible, a tappable hero, and the synopsis shown in each episode row.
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
| Settings (Appearance, Browsing incl. trailer autoplay/audio, Library incl. English/Arabic switch, About) | Same panels, touch sizing |
| English/Arabic libraries | Localized tabs and nav; letter-spacing removed for Arabic joining |
| Trailer previews (hero) | Play after 2s only while the hero is on screen; stop when it scrolls away or the view changes |
| Playback (VidBolt overlay): seek, play/pause, prev/next, episode list, provider switch, recover, subtitles, audio language, fullscreen, exit | Tap toggles controls; touch-sized action row; Exit top-left; menus as bottom sheets |
| Independent subtitles + timing offset | Arrow-key-only before. On touch, the outer thirds of the timing button nudge −/+0.5s and the center resets (same `adjust()` / `resetOffset()`) |
| Arabic in-page player (HLS/MP4/YouTube), relay pairing card | Tap toggles controls (taps don't reliably emit `pointermove` on iOS) |
| Playback checkpoints / handoff / Resume | Unchanged code paths |
| Owner pairing approval page (`/owner`) | Already phone-friendly; unchanged |

Not shown on mobile because it is TV-only: the on-screen keyboard (replaced by the native keyboard) and the redundant "← Details" episodes button (details and episodes share one scroll on mobile).

## PWA

Modeled on Velune (manifest + precache + skip-waiting), hand-written because Horizon has no build step.

- `manifest.webmanifest`: standalone, `id`/`scope`/`start_url` `/`, theme and background `#090b12`, icons 192, 512 and maskable 512.
- Icons are in `universal-search/icons/`: `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (80% safe zone), `apple-touch-icon.png` (180, opaque) and `horizon-mark.svg` (favicon and in-app brand). They use the existing Horizon "H" mark over a horizon line, on Horizon navy.
- iOS: `apple-mobile-web-app-capable`, `black-translucent` status bar, `viewport-fit=cover`, plus `env(safe-area-inset-*)` on the top bar, bottom nav, back button and view padding.
- `sw.js` is registered only by `mobile.js`, so TVs and desktops never register it.
  - It never intercepts `/api/*`, cross-origin requests (TMDB art, YouTube, providers, relay), non-GET requests or Range/video requests. Nothing private is cached.
  - Navigations go to the network first, so every launch picks up a new deploy. Offline, they fall back to `offline.html` (rewrapped, because the asset host may redirect `.html`).
  - Static files with `?v=` are served cache-first. Other static files are network-first, with the cache as an offline fallback.
  - `skipWaiting` + `clients.claim`; old caches are deleted on activate.
  - **Release rule:** bump `?v=` on any changed JS/CSS (repo convention), or bump `VERSION` in `sw.js`.

## Verification (Chrome via Playwright)

- **Viewports** 375×667, 390×844, 430×932, 844×390 landscape and 768×1024 all get the mobile UI. At 1920×1080 with the Vizio UA and with a desktop UA: no `hz-mobile`, no tabs, no SW, and the rail and hero are unchanged.
- **Functional checks:** hero tap → details; browser Back → home; native touch swipe on rows; tab chips including the mirrored For You; native-keyboard search → result → details → Back keeps the query; filter bottom sheet; season menu; Arabic home → details → in-page player.
- **Players:** tap hide/show on both players. Subtitle timing: right +0.5 → +1.0, left → +0.5, center → 0.0.
- **Trailer spy:** starts while the hero is visible, stops when it is scrolled away, restarts when it returns, stops on opening details. Details have no iframes.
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

- iPhone Safari and Add to Home Screen: standalone launch, status bar overlay, safe areas, `100dvh`, swipe-back, and muted trailer autoplay.
- Android Chrome: the install prompt, the maskable icon crop, and the back gesture.
- WebKit was not run (no Playwright WebKit build installed).
- Leaving the PWA for the Video Lab player is a cross-origin navigation. iOS and Android show an "out of scope" browser bar there, and element fullscreen is unavailable on iPhone.
- Smart TV: a final check on Vizio and LG that nothing changed. Detection is UA-based, like the existing code.

## Commands

```sh
# local (mock data)
python3 -m http.server 8798 --directory universal-search   # http://localhost:8798/?mock=1 (emulate a phone in DevTools)
python3 -m http.server 8799 --directory video-lab           # player overlay
node --test tests/*.test.js

# deploy (not run)
npx wrangler deploy --config wrangler.universal-search-preview.jsonc   # Watch + PWA
npx wrangler deploy --config wrangler.video-lab-preview.jsonc          # player touch support
```

## Known limitations

- Some status copy still mentions the remote ("press OK to submit"). The phone keyboard's Go key does the same thing.
- Rows render every card on mobile. Artwork is lazy-loaded, so this is fine at the current row sizes.
- Pre-existing, not fixed: `renderDiag is not defined` is thrown from `lg-webos-adapter.js` (lines ~916/925) during in-page playback.

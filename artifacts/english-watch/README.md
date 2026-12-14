# Horizon Watch · English preview

Local Chrome captures with fixture data and TMDB artwork. The simulated TV views use a SmartCast user agent. The player uses a still in a stand-in provider frame. No live credentials or personal history appear here.

Open a capture at full resolution to check focus and type.

## Home with remote focus · 1920 × 1080

[![Home with remote focus](focus-1920.jpg)](focus-1920.jpg)

## Desktop Home · 1440 × 900

[![Desktop Home](home-1440.jpg)](home-1440.jpg)

## Movie controls · 1920 × 1080

[![Movie controls](player-1920.jpg)](player-1920.jpg)

## Desktop timeline drag · 1440 × 900

[![Desktop timeline drag](scrub-1440.jpg)](scrub-1440.jpg)

## Audio language · 1920 × 1080

[![Audio language](audio-1920.jpg)](audio-1920.jpg)

## Provider selection · 1920 × 1080

[![Provider selection](providers-1920.jpg)](providers-1920.jpg)

## Movies at 720p · 1280 × 720

[![Movies at 720p](movies-1280.jpg)](movies-1280.jpg)

## Discover · 1920 × 1080

[![Discover](discover-1920.jpg)](discover-1920.jpg)

## TV search · 1920 × 1080

[![TV search](catalog-1920.jpg)](catalog-1920.jpg)

## Series details · 1920 × 1080

[![Series details](show-1920.jpg)](show-1920.jpg)

## Episode selection without thumbnails · 1920 × 1080

[![Episode selection without thumbnails](season-1920.jpg)](season-1920.jpg)

## Viewing history · 1920 × 1080

[![Viewing history](library-1920.jpg)](library-1920.jpg)

## Settings · 1440 × 900

[![Settings](settings-1440.jpg)](settings-1440.jpg)

## Playback preferences · 1920 × 1080

[![Playback preferences](browsing-1920.jpg)](browsing-1920.jpg)

## Pairing with a sample code · 1920 × 1080

[![Pairing with a sample code](pair-1920.jpg)](pair-1920.jpg)

## Device approval · 1440 × 900

[![Device approval](owner-1440.jpg)](owner-1440.jpg)

## Verification

The local run passed 710 unit tests, 22 browser checks across the TV layout, cinematic player, checkpoint and predeployment suites, and the separate Phase 3C.9 navigation and settings script. Both local media release checks passed. The browser tests include English and Arabic search, remote focus, media handoff, checkpoint restoration, and a pixel check on the empty player frame.

Three older scripts also failed against the unchanged baseline. `watch-circular` and `watch-hero-debounce` expect South Park first, while the current preview begins with Dragon Ball Super. `universal-search-e2e` expects direct episode focus where Watch now opens Details. The current predeployment suite checks the Details, Resume, Episodes and Back path.

## Physical TV checks before release

- Compare cold start, resume, reload, switching provider and Back. Record any white frame and whether the Horizon controls remain visible. The browser fix covers an unstyled cross-origin document. A provider painting white explicitly can still show through.
- Recheck a title that previously lost audio alongside a known-good clip. Seek forward and back repeatedly, pause, resume and change episodes. Record firmware, provider, audio output, and the point where sound drops or drifts. Compare TV speakers and an external receiver if available. See the [previous device investigation](../../docs/VIDBOLT_SYNC_ISSUE.md). Provider timing and volume commands are unchanged.
- Check overscan, repeat keys, long History lists, season changes, subtitle timing, pairing and progress after restarting. Compare navigation latency and artwork loading with the current release using the [performance probe](../../docs/HORIZON_RELIABILITY_RELEASE.md).
- Switch English to Arabic and back. Confirm separate histories, original Arabic layout and playback, and correct Back behavior.

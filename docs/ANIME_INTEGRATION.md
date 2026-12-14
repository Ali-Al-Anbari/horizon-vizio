# Anime in the Horizon player

Built on the lab in [ANIME_LAB.md](ANIME_LAB.md). Not deployed. Desktop Chrome only; **no TV has run it**.

## Behaviour

- **Identification:** a title is anime when AniBridge maps its TMDB movie id, or the season being played
  (2,737 movies, 4,259 shows). A mapped season with an unmapped episode plays on VidBolt with a notice.
- **Providers:** KoToTV first, then strm.cx, then MegaPlay. The provider menu lists them above the general
  providers; other titles see no change.
- **Failure:** only the other anime providers are tried. When all three fail, the player shows an error with
  Reload and Provider. It never switches to a general provider by itself.
- **Choice:** a provider picked by hand is kept for that title until the tab closes.
- **Audio:** Japanese or English, saved in `horizon_anime_audio_v1`, apart from the general preference.
  Without an English track it plays Japanese and says so.
- **Scene:** after switching audio, the position moves only when the opening marker shifted by the same
  amount as the file length. Otherwise a notice says the file is longer or shorter.
- **Skip:** SkipDB as before; AniSkip adds openings, endings and recaps that SkipDB lacks. Both need a
  launch from Watch.
- **Subtitles:** KoToTV's English track when it has one, otherwise SubDL as before.
- **Unpaired screen:** KoToTV is skipped and strm.cx plays.

## Checked on desktop against the live providers

| Check | Result |
|---|---|
| KoToTV start | about 9 s |
| Japanese to English, AoT S4E17 | 3.6 s; moved +22 s to the same scene |
| Manual switch to strm.cx / MegaPlay | about 20 s / 18 s, position kept |
| KoToTV blocked | strm.cx playing about 6 s after page load |
| All three blocked | error after about 62 s |
| Resume, remembered dub, Skip Intro, KoToTV subtitles, Up Next, Watch return, anime movie, TV-mode remote keys | worked |

SubDL on anime was not exercised (no key locally). Spoken language rests on the owner's listening test.

## Limitations

- Vizio and LG untested: playback, memory, HLS on older browsers, remote focus.
- MegaPlay draws its own captions and Skip button, which cannot be clicked or hidden. Turning on Horizon
  subtitles can double the captions.
- **Security:** MegaPlay refuses any iframe sandbox, so its ad script is held back only by the frame never
  getting a click or focus. It is last in the order. strm.cx stays sandboxed. The player CSP allows exactly
  the new hosts.
- **Privacy:** once deployed, KoToTV and MegaPlay requests carry the player's hostname, which contains the
  account name.
- strm.cx sometimes never starts; it is retried three times (up to 36 s) before MegaPlay.
- The Diagnostics panel does not report anime sessions.
- The lab page (`anime-lab.*`) ships with the Video Lab assets unless removed.

## Deploy, in this order

Follow [HORIZON_RELIABILITY_RELEASE.md](HORIZON_RELIABILITY_RELEASE.md).

1. **Watch Worker** (`wrangler.universal-search-preview.jsonc`): accepts anime progress and forwards
   `/lab/api/anime-source`. Deploying the player first would lose anime progress.
2. **Video Lab Worker** (`wrangler.video-lab-preview.jsonc`): player, mapping data, lookup API.
3. Pair each screen at `/player-setup.html` for KoToTV.

## Updating the mapping

Change the pinned release and SHA-256 in `maintenance/build-anime-mappings.mjs`, run it, and raise
`anime-index.js?v=` in `player-overlay.html`.

# Subtitle sources

Implements [SUBTITLE_PROVIDER_RESEARCH.md](SUBTITLE_PROVIDER_RESEARCH.md). English only. Video Lab player only;
Arabic and the Home Launcher are untouched.

## Which source answers

| Title | Order |
|---|---|
| Anime (TMDB id in the AniBridge mapping) | KoToTV's own track when playing on KoToTV, then TsukiHime → SubDL → OpenSubtitles |
| General TV | SubDL → Subvault → OpenSubtitles |
| General film | SubDL → OpenSubtitles |

A source that fails, is switched off or has nothing falls through to the next in Automatic.

## Source selector

The menu offers Automatic plus the sources that apply to the title as configured (`api/subtitles?...&list=1`):
Embedded (KoToTV's track, or strm.cx's and MegaPlay's own captions), TsukiHime, SubDL, Subvault,
OpenSubtitles. The pressed chip is the choice; the dot marks the source on screen. Choosing a source asks only
that one; if it has nothing, Automatic takes over and the menu says so. Pressing the source in use again gets
another version from it (identical scripts are skipped), then returns to the first.

The choice is kept with the anime preference, and for general titles carried across episode changes like On/Off.

Ranking: web and disc releases over TV captures, DVD screeners last, camera rips never (SubDL keeps a camera
rip only as the last version). Anime prefers official simulcast scripts and skips signs-only tracks, on KoToTV
as well. SubDL offers each matching file as another version, skips forced tracks, and gives up after three
failed downloads.

Episode numbers come from `S01E02`, `1x02`, `Episode 2` or a lone number; audio layouts such as `DDP5.1` and
season labels do not count. ZIP packs are searched up to 2,000 entries, ignore macOS metadata, other languages
and forced or signs tracks, and convert ASS when there is no SRT.

Files may be UTF-8, UTF-16 or Windows-1252.

ASS/SSA becomes WebVTT in the Worker: dialogue and overlapping lines are kept, on-screen text is kept in
[brackets], drawings, karaoke, OP/ED lyrics and per-frame sign copies are dropped. Positions and styling are
lost. TsukiHime attachments are XZ; `video-lab-xz.js` decodes them without WebAssembly.

## Player behaviour

- Overlapping cues stack, up to three lines; spoken lines win over bracketed text.
- Timing moves in 0.5 s steps, both directions, saved per episode and track. Changing source or version resets it.
- General titles: Off until chosen, carried across episode changes, as before.
- Anime keeps its own choice, per audio language: on for Japanese and off for English until changed.
- strm.cx and MegaPlay draw their own captions (Japanese and English audio) and offer no control for them, so
  Horizon's stay off over them unless chosen.

## Setup

On the `horizon-video-lab-preview` Worker:

| Name | Kind | Effect |
|---|---|---|
| `SUBDL_API_KEY` | secret, existing | SubDL |
| `TMDB_TOKEN` | secret, **new**, same value as Watch | IMDb/TVDB ids. Without it OpenSubtitles is never used and Subvault needs the TVDB id from the page URL |
| `SUBTITLE_SOURCES_OFF` | variable, optional | e.g. `opensubtitles,tsukihime` |

## Permission

SubDL uses its issued key. Subvault, TsukiHime and the OpenSubtitles v3 Stremio add-on are used through the
keyless interfaces they serve openly; **no written terms or permission for this use were verified.** OpenSubtitles
v3 is published as a Stremio add-on, so switch it off first if that matters.

AnimeTosho was not added: the TsukiHime releases sampled mirror its attachments, and it cannot be queried by the
AniList/MAL ids in the mapping, only by title or AniDB id.

## Checked

Desktop Chrome, 13 December 2026, live providers and sources, TMDB id lookup stubbed (no token locally):

- Frieren, Attack on Titan S1E1 and S4E17, One Piece episode 1089, Mugen Train, Breaking Bad, Interstellar.
  (The Matrix has no usable English file on OpenSubtitles; SubDL is expected to cover it.)
- On screen: captions on KoToTV and Vidy; ±2 s and ±5 s rendered the cue for the shifted time; captions
  followed a 60 s seek; dub off and Japanese restored; no Horizon captions over strm.cx or MegaPlay.
- The handler also ran in local `workerd` (TsukiHime and Subvault).

Screenshots: `artifacts/subtitle-integration/`.

## Limitations

- Sync is chosen by release name. A release cut differently still needs the timing control or another subtitle.
- **SubDL was not exercised live** (no key locally); its behaviour is covered by tests only.
- Vizio and LG untested, including remote focus across the source chips.
- Season packs on TsukiHime are matched by file name; covered by tests, not exercised live.
- Another version of a source is not remembered after leaving the episode; the source is.
- XZ decoding plus ASS conversion takes about 3 ms of CPU for a 40 KB script, 11 ms for 200 KB and 47 ms for
  1 MB in Node (`maintenance/benchmarks/subtitle-decode.mjs`). The Workers Free plan allows 10 ms per request
  (Paid: 30 s by default), so on Free a large typeset track can be cut off before the next source runs; switch
  TsukiHime off if that shows up.

## Deploy

1. `npx wrangler secret put TMDB_TOKEN --config wrangler.video-lab-preview.jsonc`
2. Deploy `horizon-video-lab-preview`.

The Watch Worker needs no change for this. If the anime release is not live yet, follow the order in
[ANIME_INTEGRATION.md](ANIME_INTEGRATION.md) first.

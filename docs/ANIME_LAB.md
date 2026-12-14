# Anime provider lab: validation results (2026-12-13)

Scope: an isolated Video Lab page. Production Watch, English and Arabic playback and the Home Launcher are unchanged. Everything below is **desktop-verified at most** (headless desktop Chrome). Nothing is TV-verified or production-ready.

## Verdict

**The target of three reliable providers is not met. No provider is accepted yet**, because spoken language has not been verified for any of them.

| Provider | Status | Why |
|---|---|---|
| KoToTV (direct HLS in our own `<video>`) | Best candidate | Passed every automated check. Needs the spoken-language check. |
| strm.cx (embed) | Not accepted | Lands on the wrong scene when switching audio on one test title; intermittently fails to start. |
| MegaPlay (embed) | Not accepted | Same wrong-scene failure; play/pause and seek use undocumented messages; not independent of KoToTV. |
| GotakuPlay | Rejected (permanent) | Episode and embed APIs return encrypted data and need a version key; no public embed by ID. |
| JustAnime | Rejected (permanent) | API answers `403 Origin unknown is not allowed`; media is Referer-locked. |

Also examined and set aside: Re:ANIME/FlixCloud (sub and dub share one URL and no command selects the audio track), CineSrc (no audio-language selection), VidNest and VidLink (no command interface), ani.pm (no published integration interface).

**Authorization:** reported by the owner as verbal and unwritten. It is separate from rights-holder licensing, which was not established. Only openly served endpoints were used: no Referer or Origin spoofing, relaying, decryption or anti-bot circumvention.

## Acceptance matrix

| Requirement | KoToTV | strm.cx | MegaPlay |
|---|---|---|---|
| Real video plays (read from the `<video>` element) | Pass | Pass, with retries | Pass |
| Pause / resume | Pass | Pass | Pass |
| Repeated seeks within 2 s (worst error) | Pass, 0.3 s | Pass, 0.9 s | Pass, 0.3 s |
| Position and duration | Pass | Pass | Pass |
| Japanese and English sources exist and differ | Pass | Pass | Pass |
| **Spoken language actually changes** | **Unverified** | **Unverified** | **Unverified** |
| Switch keeps the scene within 3 s: Frieren, Akira | Pass | Pass | Pass |
| Switch keeps the scene within 3 s: Attack on Titan S4E17 | Pass (corrected) | **Fail, 22 s off** | **Fail, 22 s off** |
| Resume saved position | Pass | Pass | Pass |
| Next / previous episode | Pass | Pass | Pass |
| Popups or page errors seen | None | None | None |
| Startup time | 3 to 9 s | 2 to 4 s (more when retrying) | 2 to 3 s |
| Ads scripts loaded | None | Yes (popunder tag, sandboxed) | Yes (same tag, **not sandboxed**) |
| Documented control interface | Yes (published API and HLS) | Yes | Events only |

Titles exercised: Frieren S1E1 and S1E2, Attack on Titan S4E17 (split cour), Akira (movie), in both audio tracks. Other mapped titles were not played.

**Full-episode run** (Frieren S1E1, Japanese, all three at once, sampled every 10 s). Each played about 25 minutes 41 seconds in the same wall-clock time, to within 20 s of the end.

| | KoToTV | strm.cx | MegaPlay |
|---|---|---|---|
| Stalls | 0 | 0 | 0 |
| Dropped / decoded frames | 20 / 38,532 | 0 / 36,986 | 22 / 38,556 |
| Popups or errors | None | None | None |

One run each, on a desktop connection. The strm.cx run used an unsandboxed frame; its sandbox was restored afterwards and only the short checks were repeated. Audio/video sync cannot be measured this way.

## Findings

**Audio switching can change the scene.** Sub and dub are separate files. For Attack on Titan S4E17 the English file starts 22 s later (confirmed by comparing video frames), so the same timestamp is a different scene. KoToTV publishes intro and outro markers that move by exactly that amount, so the lab corrects the position there. strm.cx and MegaPlay give no markers; the lab warns instead. KoToTV episodes without both markers get only the warning. Saved progress is not corrected when resumed in the other language.

**Independence is weaker than three host names suggest.**
- KoToTV and MegaPlay draw on one library: identical durations, and MegaPlay's media path carries the same hash as KoToTV's episode thumbnail.
- For Attack on Titan S4E17 all three, strm.cx included, deliver frame-identical video. strm.cx differs for Frieren (a different encode), so its delivery is separate but its source is at least partly shared.
- All media hosts are behind Cloudflare. strm.cx and MegaPlay load the same ad network.

**strm.cx intermittently never starts** (temporary, provider side). The page loads but never attaches its video. Observed rates varied over time from 0 of 96 to 12 of 24 loads. A minimal test page and the lab failed on the same load at the same moment, so the lab is not the cause. The lab retries the same provider up to three times; in one run of 48 loads, 1 still did not start.

**Sandboxing.** strm.cx runs sandboxed (no popups, no top navigation). MegaPlay refuses any sandbox; only the fact that its frame never receives a click holds back its ad script. That is not good enough for production.

**Subtitles.** KoToTV's own English track displays on both audio tracks. strm.cx and MegaPlay use the existing SubDL route, which was not tested (no API key locally). Timing against speech was not checked. No `.ass` rendering.

**Mapping.** AniBridge v3, pinned by SHA-256 (`01d79d9c…f5400`, generated 2026-12-13). The release URL is rolling, so a rebuild fails on purpose when upstream changes. The lab file holds 23 test titles only. An unmapped item shows an error and is never sent to general providers. Ratio mappings are treated as unmapped.

## Run it locally

```
node experiments/run-anime-lab.mjs
```

Open the printed URL ending in `/anime-lab.html`. Set `SUBDL_API_KEY` first to test subtitles on the embeds.

```
node --test tests/video-lab-anime-mapping.test.js   # mapping and source lookup
node tests/video-lab-anime-lab-e2e.mjs              # live providers, about 5 minutes
ANIME_EXTENDED=1 node tests/video-lab-anime-lab-e2e.mjs   # one full episode each
node maintenance/build-anime-mappings.mjs           # rebuild the pinned mappings
```

## Listen test (needed before any provider is accepted)

For each provider: load Frieren S1E1 in Japanese, listen to a line of dialogue, press **Switch audio**, and confirm you hear English. Repeat on Akira and Attack on Titan S4E17.

## TV testing (Vizio and LG)

You deploy the Video Lab preview yourself. Pair the TV at `/player-setup.html` (KoToTV and strm.cx lookups require it), then open `/anime-lab.html`. Run on each TV, per provider:

1. Video starts on its own and sound plays. Note the startup time.
2. Every control is reachable with the remote; focus never disappears into the player.
3. Play/pause key and on-screen button both work.
4. Seek forward and back three times each; picture and sound stay in sync.
5. Switch audio both ways, including on Attack on Titan S4E17; check the language and the scene.
6. Subtitles on: readable and in time with speech.
7. Watch 20 minutes without stalls, drift or crashes.
8. No popup, redirect or ad overlay appears. With an LG pointer remote, click on the video too.
9. Back leaves the page.
10. Leave and reopen: playback resumes at the saved position.
11. Play five episodes in a row and watch for slowdown (memory).

Older TV browsers may lack what the embeds need; a blank or endless-loading player is a permanent failure for that TV.

## Recommended future routing (not built)

Since built; see [ANIME_INTEGRATION.md](ANIME_INTEGRATION.md), which supersedes this section.

- Anime means the TMDB id is in the AniBridge mapping, movies included. No genre guess, so Western animation stays where it is.
- The Worker resolves from a pre-sharded copy of the mapping; Watch passes `pool=anime` to the player.
- The anime pool has its own provider list, shows an error with retry and provider choice, and never falls back to general providers.
- History and progress keep TMDB identities. Arabic is untouched.

## Next steps

1. Do the listen test.
2. Test KoToTV on both TVs.
3. Find a second provider with a different content source; do not count MegaPlay toward independence.
4. Before production: get written authorization, and decide whether ad-carrying embeds are acceptable at all.

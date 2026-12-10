# VidBolt audio/video sync on Vizio — unresolved

Status on 2026-12-09: open, root cause not confirmed. Device: Vizio VQD50R-1007.

## Observed on the TV
- VidBolt loses sync after most seeks, sometimes on start or reload (South Park S20 especially); audio can speed up to catch up.
- VidBolt used to work reliably on this TV. It works on a Mac through Horizon.
- **The Nov 7 build (`e815639`), run locally and tested by the owner on this TV, showed the same sync issue** (reported Dec 9). So Horizon changes made after Nov 7 are not what introduced it.
- Restarting the TV helps recovery but does not stop it. Removing the hero trailers did not fix it.
- Own test clip: direct MP4 lost audio after seeking (pause-first too). HLS, direct or in an iframe with or without overlay layers, was fine.
- Vidy stayed in sync but its controls stopped responding. VidZen failed to load.

## Checked in code
- Builds from Nov 4 to Dec 9 give VidBolt the same URL, frame permissions and command sequence (desktop Chrome with a stand-in frame).
- Horizon can only send play, pause, seek and volume into VidBolt; it cannot control its media clock.

## Not established
- VidBolt's stream format (MP4 or HLS), so MP4 is not a confirmed cause.
- TV firmware version, and whether a soundbar or receiver is in use.
- Whether the change is in the TV (firmware), VidBolt, or its stream delivery. The local test used plain `http`, and the current build was not run beside it.

## Rejected
- Pause before seek (failed on the TV). Reloading the player on each seek (breaks fast seeking).

## Leads
- Chromium's Cast backend treats video as the clock and adjusts audio to it: https://chromium.googlesource.com/chromium/src/+/master/chromecast/media/cma/backend/av_sync.h (whether SmartCast uses it is unconfirmed).

The temporary diagnostic page and test clips were removed.

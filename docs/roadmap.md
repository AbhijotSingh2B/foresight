# Future updates

Everything we've talked about adding, in one place. Details for some items are in `to-fix.md`, `concert-look-plan.md` and `light-systems-design.md`. Last updated 19 Dec 2026.

## Being built now
- **Club and Flow light systems.** Hidden on the page until they pass their tests and look right.
- **Live recognition, improved.** Recognises more, and marks new song parts so Auto can switch at the right moment.
- **New page.** The "Mix" design: Quiet's look and System list, Console's large controls, a modern accent and colour keys. Canvas: https://claude.ai/artifact/E875Vqj7Kb6pwdpxJAt9GE

## Listening and recognition
- **Non-music videos.** Tell talking, films and games apart from music, and switch to a calm Ambient system with no strobes.
- **Song parts.** Name the parts (intro, verse, build, chorus, breakdown, outro), find repeats after a full play, and predict the next part on later plays. Each part could have its own look, editable.
- **Better first-play drops.** Catch drops on a song's first play, especially songs with a deep bass hit just before the drop.
- **BPM double lock.** Stop BPM from locking at double on a first play.
- **Song recognition services.** A Shazam-like service running in the background to name songs and pull info, with Punjabi songs in mind.
- **Genres from Last.fm.** A second genre source, if MusicBrainz is too often missing. Needs a key.

## Light systems and looks
- **Chill modes, picked by hand, no music needed:** Candle, Sunset fade, Ocean drift, Reading light, Night light and Focus.
- **Auto theme.** Pick the colours for each song by itself.
- **Palette per song.** Colours from the album art or the sound, saved with the song, fading between songs. Owner, 20 Dec: maybe, maybe not; ask first. Idea: a "Vibe" choice made from the sound, with cover colours added later.
- **Match the screen.** Light that follows the colours on screen. Needs a screen capture helper on the PC.
- **Rest of the concert look:** split strobe, colour strobe, blackout hit and sweep, plus drum zones and embers.
- **Ideas from other light apps:**
  - First flash of each beat is brightest.
  - Random slices of the strip flash.
  - A moving marker on the 16 steps.
  - The real flashes per second shown.
- **Drums:** kicks could last a little longer next to snares (agent's note, not yet seen on real music).

## Modes
- **Delayed mode.** Recognise the song, prepare it fully, and play it back with a short delay, so the lights know what's coming.
- **PC audio mode.** For when the music itself is played through the PC by our own scripts, so the show knows the song exactly.
- **Phone-only mode.** The phone's mic and Safari run the show by themselves and send to the ESP32, no PC needed.
- **Playlist import from YouTube or Spotify,** with a browser built in, so songs are learned before they're played. Check each service's terms first.

## Phone and page
- **iPhone Safari:** fully tested as a remote, then phone-only mode (above).
- **Preact** for the page later, if the plain JS page gets hard to grow.
- **Page polish:** pads show clearly when you're overriding the automatic show.

## Hardware
- **DMX** lights alongside the strip.
- **Real LEDs:** WS2812B and SK6812 (both supported in the show; to test once a strip is attached).
- **WLED brightness at full** (now 128), with the page's Brightness doing the dimming. Asked, not answered yet.

## Checks still to do
- Switching to headphones while music plays.
- Spotify on this PC.
- A full replay of Vibe, to confirm remembered drops play on time.
- Auto's choices on real songs.
- The page's own demo track is still being remembered as a song (to fix).

## Compare anything, on demand (owner, 2026-12-18)
LedFx comparison is off. Later: an option to compare whatever the owner picks, side by side, each one switched on separately: two of our systems, one of our systems against LedFx, or before/after a change. Only the picked comparison runs, so nothing extra costs CPU when it's off.
## Song traces (not built yet)

Save each song's analyser measurements so tuning can replay real songs without audio:
- When `nowPlaying` has a key, record `onFrame` data (`loud` and the five bands, log-quantised to 16 bits, delta coded, planar), plus events and tempo samples every second, to `data/traces/<safe key>.json.gz` (Node zlib), one file per song, overwritten on replay, capped at 10 minutes and 50 files (oldest removed). Never audio.
- All frames are needed: onset peaks are picked over 3 frames of 10.7 ms, so decimating to 25 a second changes the events. Expect about 56 000 frames and roughly 300 to 450 KB gzipped for 10 minutes.
- Setting `saveTraces` (default on) in `store.data`, and a line in `docs/modules.md`.
- `node modules/listen/tools/replay.js <trace>`: decode, make `new Analyser(rate)`, call `feedFrame(loud * Math.SQRT2, [bass, low, mid, high, air].map((v) => v * Math.SQRT2))` for every frame, and print events, mood changes and tempo changes. `feedFrame` already exists and reproduces the decisions (hits, drops, sections, moods, tempo) from those values.

## Remote control of other devices (owner, 2026-12-19)
The page already controls the PC's player (Windows media session) from the PC or the paired phone. Later, with the owner's OK:
- Spotify Connect through the Spotify Web API: control playback on any device, and read exact position and track tempo for preparing lights ahead. Needs a one-time Spotify sign-in and a developer app key.
- Chromecast / YouTube casting over the home network: needs a Cast library (new dependency).
- Apple Music on the iPhone itself can't be controlled from a web page; it needs a native app.

## Idea: a small always-on box, no PC (owner, 2026-12-19)
Run the whole app on a Raspberry Pi: the phone sends music by AirPlay 2 (shairport-sync) or Spotify Connect (raspotify/librespot), the Pi plays it to speakers, runs the lights and serves the page.
- Board: Pi Zero 2 W (~$15, 4 cores, 512 MB, Wi-Fi) plus a USB audio dongle or I2S DAC board (no audio jack). Pi 4/5 for headroom. Milk-V (RISC-V) not recommended: Node support experimental, weak Duo models.
- Needs Linux versions of the Windows-only parts: sound capture (PipeWire/PulseAudio monitor), now playing and controls (MPRIS), Delayed mode (PipeWire routing, no VB-CABLE). Move them behind a small platform interface first.
- Check CPU on the Zero 2 W: analyser at 93.75 frames/s plus the 40 fps loop.
- Cheaper remote-only option: an ESP32 (or WLED itself, if it still serves custom files) hosting the page and relaying websocket to DDP. Mic listening there needs https, which is awkward on an ESP.
- Cheaper than a Pi 4 kit: Pi Zero 2 W board alone (own charger, SD, USB audio); a used thin client or mini PC (Dell Wyse, HP t-series, Lenovo Tiny), which can run the app on Windows as is; an old laptop; a used Pi 4.
- Budget pick: Radxa Zero 3W (Wi-Fi) or 3E (Ethernet, no Wi-Fi), 2 GB, RK3566 4x A55, Debian/Ubuntu arm64; add a USB audio dongle (no jack). Smaller community than Pi.

## Idea: pre-planned showcase shows (owner, 2026-12-19)
Hand-planned light shows for 2-3 showcase songs, played instead of the live analysis when that song is recognised (title + artist, and position from now playing).
- Modular, like ambient looks: one file per song in `modules/show/planned/<song-id>.js` exporting `{ id, title, artist, durationS, cues: [{ at, effect, theme, strobe, ... }] }`, listed in `planned/index.js`. Adding a song is one new file plus one line.
- Cues are timed to the song position (seek-safe); flashes still go through the limiter; a Setup switch turns showcases on or off.
- Songs (owner, 2026-12-19): build first: Trust Issues (Drake), STT (Navaan Sandhu). Maybe later: Petrol (Arjan Dhillon), Be The One (Adam Port).

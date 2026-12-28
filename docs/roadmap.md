# What's next

Ideas for the show, big and small. Nothing here is promised, and the order doesn't mean much. Things that are broken live in [to-fix.md](to-fix.md).

## Hearing the music better

- **Tell music from everything else.** Films, games and people talking should get a calm light with no strobes.
- **Name the parts of a song.** Intro, verse, build, chorus, breakdown, outro. Find the ones that repeat, see the next one coming, and let each have its own look.
- **Catch drops on the first play.** The hard ones are songs with a deep bass hit just before the drop.
- **Stop the BPM locking at double** the first time a song plays.
- **Recognise songs by ear,** like Shazam does, with Punjabi music in mind.
- **Ask Last.fm for genres** when MusicBrainz doesn't know. This needs a key.

## New looks

- **Chill modes that don't need music:** Candle, Sunset fade, Ocean drift, Reading light, Night light and Focus.
- **Colours from the album art,** saved with the song and faded between songs. Still undecided.
- **Match the screen.** The PC would need a small screen capture helper.
- **The rest of the Concert look:** colour strobe, blackout hit and sweep, plus drum zones and embers.
- **Borrowed from other light apps:** make the first flash of each beat the brightest, move a marker along the 16 strobe steps, and show the real number of flashes a second.
- **Drums:** kicks could last a little longer next to snares. Not yet seen with real music.

## New ways to run it

- **Just a phone.** Its microphone and Safari run the show, with no PC.
- **Music played by the PC itself,** so the show knows the song exactly.
- **Import a playlist** from YouTube or Spotify to learn songs before they're played. Check each service's terms first.

## Updates from GitHub

Foresight checks GitHub for a new version, says what changed, and installs it only after a yes. The owner's idea; not started.

- Only real releases count: a version tag and a GitHub release with short notes, not every push.
- Check when Foresight opens and at most once a day, plus a "Check now" button. It asks GitHub for the latest release and sends nothing about the user or their songs. A Setup switch turns it off.
- Install: save first, keep the old version, put the new one in, restart while nothing is playing. If the show does not come up, go back to the old version by itself and say so. A "Go back" button does the same by hand.
- `data/` (settings, songs, lyrics) is never touched. A new version that changes the settings format needs a way back.
- Safety: only this project's own releases over https, with a checksum checked before anything is replaced. New packages go through the dependency card and its own yes.
- Two cases: a git clone (fast-forward to the tag, refuse when files were changed) and a downloaded zip (swap folders).
- Needs first: a release routine (version number, tag, notes) and one fixed install folder; today's live folder is a git worktree.

## Phone and page

- Test the iPhone remote fully in Safari.
- Make it obvious when a pad is overriding the automatic show.
- Move the page to Preact, but only if plain JavaScript gets hard to grow.
- A show-around guide: a short tour on the first visit that points at the main controls (the strip preview, the menus, the pads, Setup). Can be skipped, and started again from Setup.

### First-open setup screen
A screen the first time the app is opened, to set the app up before the show page appears. Asked for by the owner on 27 Dec 2026; not started. It should reuse the checks and choices of Setup's "Start here", not copy them.
- **A switch of its own for the Apple logo** on iTunes covers ("Show Apple's logo on iTunes covers"). Off: no logo file is loaded and the credit is plain text ("Cover: iTunes"). The same switch also sits in Setup, Common, next to **Cover pictures from**. To decide with the owner: on or off to begin with.
- **A note beside that switch:** the logo is Apple's trademark and marks covers that come from iTunes.
- Also there: where covers come from and who is sent the title and artist (Google for YouTube Music, Apple for iTunes), so it is a choice from the start.
- It can be opened again from Setup.

## Hardware

- DMX lights alongside the strip.
- Try both WS2812B and SK6812 strips for real.
- Run WLED at full brightness (it's at 128 of 255) and dim from the page instead, for smoother dark colours.

## Still to check

- Switching to headphones while music plays.
- Spotify on the PC.
- A full replay of "Vibe", to see that remembered drops land on time.
- What Auto picks for real songs.

## Compare anything

Put two things side by side: two light styles, one of ours against LedFx, or before and after a change. Only the comparison you pick should run, so it costs nothing when it's off.

## Song traces

Save what the analyser measured for each song, so tuning can replay real songs without keeping any audio:
- When `nowPlaying` has a key, record `onFrame` data (`loud` and the five bands, log-quantised to 16 bits, delta coded, planar), plus events and tempo samples every second, to `data/traces/<safe key>.json.gz` (Node zlib), one file per song, overwritten on replay, capped at 10 minutes and 50 files (oldest removed). Never audio.
- All frames are needed: onset peaks are picked over 3 frames of 10.7 ms, so decimating to 25 a second changes the events. Expect about 56 000 frames and roughly 300 to 450 KB gzipped for 10 minutes.
- Setting `saveTraces` (default on) in `store.data`, and a line in `docs/modules.md`.
- `node modules/listen/tools/replay.js <trace>`: decode, make `new Analyser(rate)`, call `feedFrame(loud * Math.SQRT2, [bass, low, mid, high, air].map((v) => v * Math.SQRT2))` for every frame, and print events, mood changes and tempo changes. `feedFrame` already exists and reproduces the decisions (hits, drops, sections, moods, tempo) from those values.

## Controlling other players

The page already controls whatever is playing on the PC. It could also reach:

- Spotify Connect through the Spotify Web API: control playback on any device, and read exact position and track tempo for preparing lights ahead. Needs a one-time Spotify sign-in and a developer app key.
- Chromecast / YouTube casting over the home network: needs a Cast library (new dependency).
- Apple Music on the iPhone itself can't be controlled from a web page; it needs a native app.

## A small box instead of a PC

Run the whole app on a Raspberry Pi: the phone sends music by AirPlay 2 (shairport-sync) or Spotify Connect (raspotify/librespot), the Pi plays it to speakers, runs the lights and serves the page.

- Board: Pi Zero 2 W (~$15, 4 cores, 512 MB, Wi-Fi) plus a USB audio dongle or I2S DAC board (no audio jack). Pi 4/5 for headroom. Milk-V (RISC-V) not recommended: Node support experimental, weak Duo models.
- Needs Linux versions of the Windows-only parts: sound capture (PipeWire/PulseAudio monitor), now playing and controls (MPRIS), Delayed mode (PipeWire routing, no VB-CABLE). Move them behind a small platform interface first.
- Check CPU on the Zero 2 W: analyser at 93.75 frames/s plus the 40 fps loop.
- Cheaper remote-only option: an ESP32 (or WLED itself, if it still serves custom files) hosting the page and relaying websocket to DDP. Mic listening there needs https, which is awkward on an ESP.
- Cheaper than a Pi 4 kit: Pi Zero 2 W board alone (own charger, SD, USB audio); a used thin client or mini PC (Dell Wyse, HP t-series, Lenovo Tiny), which can run the app on Windows as is; an old laptop; a used Pi 4.
- Budget pick: Radxa Zero 3W (Wi-Fi) or 3E (Ethernet, no Wi-Fi), 2 GB, RK3566 4x A55, Debian/Ubuntu arm64; add a USB audio dongle (no jack). Smaller community than Pi.

## Hand-made shows

Light shows planned by hand for two or three favourite songs, played instead of the live analysis when that song is recognised (title + artist, and position from now playing).

- Modular, like ambient looks: one file per song in `modules/show/planned/<song-id>.js` exporting `{ id, title, artist, durationS, cues: [{ at, effect, theme, strobe, ... }] }`, listed in `planned/index.js`. Adding a song is one new file plus one line.
- Cues are timed to the song position (seek-safe); flashes still go through the limiter; a Setup switch turns showcases on or off.
- First up: "Trust Issues" (Drake) and "STT" (Navaan Sandhu). Maybe later: "Petrol" (Arjan Dhillon) and "Be The One" (Adam Port).

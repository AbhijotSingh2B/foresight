# Things to fix or check later

Open items only. Remove an item once it's fixed and checked.

## To fix

### Sound driver boosts quiet sounds
- **Found:** 16 December 2026, on this PC's Realtek speakers.
- **What happens:** near-silent test tones were captured about 4 to 9 times louder than they were played, and the boost grew over about 2 seconds. Normal music hasn't been measured.
- **Why it matters:** quiet breakdowns may seem closer in volume to the drop, so drops are harder to spot.
- **Now:** the `listen` module has been asked to pass tests with a simulated version of this boost.
- **Still to do:**
  - Compare a real song with Windows audio enhancements on and off (Settings > System > Sound > Speakers > Audio enhancements).
  - If it still hurts drop detection, show a tip on the control page or try a capture method that avoids it.

### Light timing and sync check (review of 19 Dec 2026)
Found in a review of the light timing change (`e677493`). Tests pass (718); these are gaps the tests don't cover.
- **Slider floods the log and disk:** `web/js/timing.js` sends a `timing` message on every 1 ms step while dragging. Each one saves `settings.json` and adds an event log line, so one drag can add hundreds. Use `BatchSender` like the Delayed slider (`controls.js`).
- **Sync check can't set the Delayed offset:** the flashes ignore the delay, but the clicks come from the browser. If the browser goes through CABLE, the clicks are late by the whole delay; at 0.5, 1.0, 1.5 s that is a whole number of beats, so it looks right by chance. If the clicks go straight to the speakers, the check can't see the cable-path error the offset should fix. Fix: in Delayed mode draw the flashes `d` later and play the clicks through the same path as the music.
- **Catch-up jump after a sync check:** for its 20 s the loop skips `#stepDelay`, song hints and Auto. Afterwards the lag jumps, the history has a 20 s gap and held-back music events are delivered together. Short glitch, worst in Delayed mode.
- **Stops on pause:** the check stops on any now-playing `change`, which also fires on play/pause and when playback disappears, not only when a song starts.
- **Server reaches into show:** `server/sync-check.js` imports `../show/limiter.js` directly, the only cross-module import in `modules/server`. Pass `FlashLimiter`/`FLASH_LIMITS` in from `main.js` like the other modules (or move the sync check look into `modules/show`).
- **Copied constants:** `show-loop.js` writes `['live', 'delayed']` instead of `TIMING_MODES`; the page repeats the -300 to 300 range instead of getting it from the server; `LIVE_NOTE` in `timing.js` is unused.
- **Page demo hides the section:** `web/dev/fake-server.js` sends no `defaults.timing`, so "Light timing" is hidden in `page-demo` and hasn't been checked at 1280 and 375.
- **Line endings:** the commit turned `index.html` and `style.css` from CRLF to LF (about 1,460 diff lines for 15 real ones); the other page files are still CRLF. A `.gitattributes` would keep this consistent.

## To check

### Switching to headphones while music plays
- The app should follow the new device after about 2.5 to 5.5 seconds of silence on the old one. Not tested with real headphones.

### Reading the playing song from Windows
- Works with YouTube: title, artist and position (within 0.06 s). Not tested with Spotify.

## Found while testing with real songs (16 Dec 2026)

- Fixed: the mood flickered between calm and groove. Confirmed over a full play of Vibe.
- Fixed: YouTube adverts were saved as songs. Anything under 45 s is now shown but not remembered.
- Fixed: BPM kept swapping between 88 and 176. Tests pass; needs a real replay of Vibe.
- Fixed: remembered drops only played if the live listener also heard them. Needs a real replay of Vibe (drops at 0:22, 0:55, 1:27).
- To check: the live listener missed all of Vibe's drops in one play and found the first one in others.
- To fix: BPM can lock at double for a while on a first play (Pakhiaan showed 179 before settling at 89), which doubles beat strobes. Tap tempo corrects it for a minute.
- To fix: the page's own demo track is remembered as a song.

## Ideas to decide

- Song parts: find repeating parts after a full play, and look ahead to the next part on later plays.
- Auto theme: pick the theme by itself for each song. Goes with the palette per song idea below.
- Playlist import from YouTube or Spotify, with a browser built in, so songs can be learned before they're played. Check each service's terms first.
- Palette per song: colours from the album art or the sound, saved with the song, changed smoothly between songs.
- Genre from a free service. Needs permission, because it sends song titles online.
- Rest of the concert look: split strobe, colour strobe, blackout hit, sweep, drum zones and embers, see `concert-look-plan.md`.

## Planned, strip and ESP32 don't look the same (checked 18 Dec 2026)

- The ESP32 shows exactly what it's sent: 404 of 405 live-view frames matched. Its live view only updates about 14 times a second, so short flashes can be missing there but not on the strip.
- The show now dims frames to the power limit before sending, so Planned and the ESP32 agree on big flashes.
- WLED's own brightness is 128 of 255. That halves the colour steps, so dim orange turns red on the strip. Setting it to 255 and using the page's Brightness instead would fix that. Needs the owner's OK, because it changes a WLED setting.

## Ideas from other light apps (researched 18 Dec 2026)

Ideas only: LedFx is GPL, so none of its code may be copied. "Read" means its source or official help page was read; "search" means only a search summary.

- Flash accent: the first flash of each beat is brightest and later ones fade (LedFx `strobe.py`, read).
- Random slice: flash a different part of the strip each hit (LedFx `random_flash.py`, read). Must go through the flash limiter.
- Moving marker on the 16 steps, the real flashes per second beside it, and a note when flashes are being thinned (our own idea).
- Pads that clearly show you're overriding the automatic show, and go back when released (MaestroDMX, read).
- Song parts as intro, verse, build, chorus, breakdown and outro, each with its own look, editable (rekordbox and SoundSwitch, search).
- Not covered: Govee, Nanoleaf, Lightkey, QLC+ beat chasers and WLED's own sound-reactive code.

## Non-music videos and chill modes (idea, 19 Dec 2026)
- Detect when what's playing isn't music (talking, films, games, silence with sound effects): no steady beat, speech-like sound, title from Now playing not a song.
- Then switch to a calm "Ambient" system: slow colour that follows the screen's mood or the loudness, no strobes, no drops. Loud bangs in films may get one soft swell, never a flash.
- Chill modes to pick by hand, no music needed: Candle, Sunset fade, Ocean drift, Reading light (steady warm white), Night light (very dim), Focus (cool steady).
- Auto picks Ambient after about 10 s of no music, returns to music systems when a beat locks.
- Later: match screen colours (needs a screen capture helper on the PC).

## Reference songs (owner's verdicts)
- Good: Drake, "Trust Issues", on Drums (Auto picked it, sunset, full strobe, energy 0.8): the beat-matched white pixels look really good. Keep this look. But: BPM never locked (wandered 127 to 135; the song is slow half-time, about 68), no strobes or drops in 3 minutes, a repeated accent read as a hit every 4 to 5 s, build-ups missed.
- Bad: The Weeknd, "The Party & The After Party": wrong system (Legacy, then Drums), effects not matching, a repeated accent read as a hit every 4 s, false drops in slow repetitive parts.

## Flow doesn't suit romantic songs (owner, 2026-12-18)
Flow looks like a solid gradient. Wanted: small sparkles like LedFx, on top of a dim background, with the sparkles following instruments (guitar, piano) from the note detector (`note` events: pitch to position, strength to brightness). Build after the system-configs branch is joined (it edits flow/system.js for sliders).

## Auto picks Flow for deep/afro house (owner, 2026-12-18)
Be The One (Adam Port), Thandaza (&ME), Crazy For It (Rampa): all "Auto: soft groove" to Flow. Fix in progress on fix/pick-house-2. MusicBrainz returns 503 on every lookup.

## Auto holds too much; long build-ups look bland (owner, 2026-12-19)
- In Auto, the "hold" look is used too often. Find what picks it (system choice or effect fit) and use it less.
- Long build-ups look too bland: the look stays the same for the whole rise. It should grow over time (more motion, faster pulses, brighter, colour shifts each bar or every 4 bars) so a 30 s build keeps getting more intense.
- Owner: the current looks are still very good. Keep them; change only how often hold is used and add growth to long build-ups, without restyling the rest.
- Build-ups need more variety: several build-up looks (for example rising fill, speeding chase, pulsing strobe ramp, colour sweep), picked per song or per build so they don't all look the same.

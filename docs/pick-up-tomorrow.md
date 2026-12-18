# Pick up next (updated 19 Dec 2026)

Done on 19 Dec: Drums kicks, Club, Flow (all live), live recognition merged (song part events, fewer false early drops, 88 BPM no longer read as 176). 523 tests pass. Backup of the old listening code: `scratchpad/live-backup-2026-12-19-listen`.

Still open: build the Mix page (waiting for your go-ahead), document systems/presets/power limit in `docs/modules.md`, try everything on real songs, and the recognition gaps (bar start, bass cuts, snare rolls, verse-build-drop at 128 BPM).

## Yesterday's notes

## Live now
- System switch: Auto, Concert, Legacy, Drums. "Looks" are now "Presets".
- Auto picks from genre (MusicBrainz, switch "Look up genres online", on) plus sound. Picking by hand turns Auto off for that song; "Remember for this song" keeps it.
- Event log gets one line per system change.
- 475 tests pass. Concert matches the old Concert frame for frame.
- Backup of the live show before today's change: `C:\Users\user\AppData\Local\Temp\claude\s\132315190744\scratchpad\live-backup-2026-12-18` (modules, main.js, settings.json, and the old show/concert and show/legacy folders).

## Not finished (all in the scratchpad copy `show-systems`)
1. **Drums kicks**: look pale and the glow between hits is too bright. Wanted: saturated kick (no white mix), kick at least 4x the hold, kick runs inward in 80 to 100 ms, Off mode smoother at 180 BPM. Not done.
2. **Club**: only a stub plus tests (11 of 16 fail). Hidden on the page (`ready: false`). Auto falls back to Concert and says "Club would fit, but isn't finished yet".
3. **Flow**: built, 4 of 19 tests fail (centre warmth from vocals, a pad limit, 8-bit low level at 0.35, colour drift). Hidden too.
4. **Live recognition**: agent was stopped. Its changes are in `scratchpad/live-recognition` (analyser, moments, tempo, track + recognition tests); 2 test files time out. Not merged. Merge base is `scratchpad/before-recognition`. Auto's part changes need its `section` events; until then Auto changes system only after calm parts and its first choice.
5. **New page**: you picked a mix (Quiet's system list and look, Console's size, modern accent, colour keys). The design agent was stopped before publishing it. Canvas: https://claude.ai/artifact/E875Vqj7Kb6pwdpxJAt9GE . Then build it with a Sonnet agent.
6. Update `docs/modules.md`: power limit, systems, presets, the `system`/`remember`/`genreLookup` messages, `state.system`, `state.genre`.

## Still open from before
- WLED brightness to full (asked, not answered; not changed).
- Real-song checks: drop run-up, Auto choices, Drums on a dhol track.
- Later list in `docs/to-fix.md`.

## Pick up next (v2 join, 19 Dec evening; usage ran out mid-join)
- Live show is unchanged; v2 is NOT live yet.
- Join folder: `scratchpad/v2-join` = live + tests-refactor + v2-sound + v2-lookahead + v2-page + notes (merged by `scratchpad/merge-v2.py`). Test and page clashes resolved.
- Still to do in v2-join:
  1. `docs/modules.md`: remove duplicates left by the union merge (old makeTrack lines ~49-50; the second and third AudioCapture block ~134-145 from lookahead).
  2. Merge `package.json` scripts from tests-refactor (`test`, `test:quick`) into the live one.
  3. Effects that move with the music + melody sparkles: agent stopped mid-way in `scratchpad/react-effects`; resume it, then merge (it changes Concert/Legacy fingerprints).
  4. Run the whole suite in v2-join, try it on port 4111 with `SHOW_DATA` pointing at `scratchpad/trial-data`, back up live, copy over.
  5. With the owner: send Spotify/browser to CABLE Input, turn on Delayed mode, check sound and lights.
- Then: performance pass (ESP32 lag, helper CPU now ~16% of a core with the cable).

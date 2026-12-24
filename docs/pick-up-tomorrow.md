# Pick up next (updated 20 Dec 2026)

## Live on main
Everything from before, plus (20 Dec, 6ae591c, joined through `join/all`):
- Speaker picker in Setup, Music sources (up to 4 speakers, 0-500 ms each); UxPlay always plays into CABLE Input, so switching Live/Delayed keeps the phone connected.
- Seven build-up looks and the hold limit in Concert (`holdCap`, `buildVariety`).
- Use page with artwork and a soft backdrop, strip size for the preview (30/60/96/144 per m, 1-5 m), preview buttons always showing, a description on every light style on the PC (the phone keeps its short names: its layout was to stay as it was; ask if it should show them too), Setup on one page from 900 px.
- Default covers (songs without artwork): `cover-metal.jpg` when silent or calm, circles when lively (`coverPicker` in `modules/web/js/art.js`). The metal one is drawn by `modules/web/dev/render-cover.js`.
- Diffused preview: soft spots that follow LEDs per metre, or "COB / perfect" (Diffuser switch; maths in `modules/web/js/diffuser.js`).
- Preview strip: one row a metre, as long at any density; with no ESP32 the assumed power supply grows with the strip (720 LEDs were black).
- Fixed: play/pause icon never changed, transport icons were squashed, title letters cut off, Pads and theme columns at 1213 px.

Checked: full test suite (one server test needed the old Concert options pinned), the page at 375, 793, 1213 and 1280, and a trial with 720 preview LEDs (39.6 fps). Not checked: anything on the real strip (it was off), real music or AirPlay with the new version, real cover art, two speakers at once.

## Start the show and AirPlay
- Show: start the `light-show` entry in `.claude/launch.json` with the app's preview (runs `node --watch main.js --no-open`, port 4100), or `npm start`. It stops when the Claude desktop app closes, so check http://127.0.0.1:4100 at the start of a session. The owner wants it left running.
- AirPlay: switch it on in Setup, then on the iPhone Control Center > AirPlay > "Light show". The show starts UxPlay itself (paths and arguments: `docs/modules/airplay.md`). Built in `%USERPROFILE%\.tools` (`uxplay`, `msys64`), nothing on PATH, and the owner wants it kept that way.
- The strip was switched off at last check (19 Dec); the page preview works without it.

## Not live, in order
1. Two speakers for real, with the owner, who has to pair a Bluetooth speaker in Windows first.
2. Check by ear, with Windows' output on CABLE Input: the lights should now follow the music (they listen to the real speakers; `docs/to-fix.md`, AirPlay section).
3. Not agreed yet: a hold-off so Delayed mode doesn't flap between the cable and the speakers (same section). `fix/cable-input` (../WLED-cable-input) holds only an unneeded, uncommitted merge: ask the owner before dropping it.

## What the owner decided
- Phone layout is good now: keep it, only add artwork. Wants an Apple Music-like Use page (big artwork, title and artist, scrubber and controls, blurred artwork colours behind).
- PC: Setup on one page; phone: Setup in groups. Preview buttons always showing. A description on every light style.
- Build-ups need more variety and Auto should hold less, but the current looks are "still very good": don't restyle the rest.
- Wants the phone on AirPlay and one or more speakers playing at the same time.
- Live mode is the main mode. Full strobe by default is fine for them. Short messages.
- For later, don't build yet: showcase shows (one file per song; Trust Issues and STT first, maybe Petrol and Be The One), Pi/Radxa box, ESP-served page (all in `docs/roadmap.md`).
- Agents: Sonnet subagents in parallel, each in its own worktree.

## Gotchas
- Join in ../WLED-join-listen: new `join/<x>` branch from main, merge, test, then `git merge --ff-only` on main. Every restart drops AirPlay, so put several things live in one go, when no music plays.
- A conflict over a whole file is CRLF against LF: take the three versions with `git show :1:f | tr -d '\r'` (also :2 and :3) and run `git merge-file -p`.
- Open pages need a real reload after a change; changing only the `#` part doesn't reload.
- Page tests use a stub document without `querySelector`: find elements by id.
- PowerShell 5.1: `[Console]::In.ReadLineAsync()` blocks and silenced the song watcher. Read the raw stdin stream, as `watch.ps1` does now.
- The full `npm test` takes over 5 minutes when the PC is busy; one module takes 10-20 s.
- AirPlay can't control the iPhone (UxPlay only exports keys), so there's no back, next or seek. Wi-Fi is "Public" in Windows and AirPlay works anyway.
- A browser can't send DDP (UDP); it could drive WLED over its websocket on the home network. GPU processing isn't worth it (0.2-0.6 ms a frame; the page preview is the real cost).

## Watch
- Echo in Delayed mode with AirPlay (sound twice, 3 s apart) went away by itself, cause unknown. Should be prevented now: UxPlay plays into CABLE Input in Delayed mode. Not checked by ear.
- The delay audio log showed 7,000-32,000 samples dropped and 1-6 underruns per 10 s at times: possible small skips, not investigated.
- Not checked: PC cover thumbnails with a real player, Sync check on the real strip. MusicBrainz was still answering 503 on 19 Dec.

## Later
Simulator lag (fire beat-locked flashes on the predicted beat), `test:changed`, one file per effect, compare anything. Old worktrees whose branches are live can be cleaned up with the owner's OK.

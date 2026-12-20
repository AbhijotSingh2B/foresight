# Pick up next (updated 20 Dec 2026)

## Live on main
Redesigned page, AirPlay receiver with song name and artwork, playback controls, Live/Delayed pill and delay indicator, Light timing and Sync check, small drops, build-length fix, auto themes, ambient looks. Nothing from the three branches below is live.

## Start the show and AirPlay
- Show: start the `light-show` entry in `.claude/launch.json` with the app's preview (runs `node --watch main.js --no-open`, port 4100), or `npm start`. It stops when the Claude desktop app closes, so check http://127.0.0.1:4100 at the start of a session. The owner wants it left running. On 20 Dec it was not running when this note was written: start it first.
- AirPlay: switch it on in Setup, then on the iPhone Control Center > AirPlay > "Light show". The show starts UxPlay itself (paths and arguments: `docs/modules/airplay.md`). Built in `C:\Users\user\.tools` (`uxplay`, `msys64`), nothing on PATH, and the owner wants it kept that way.
- The strip was switched off at last check (19 Dec); the page preview works without it.

## Not live, in order
All three need main merged in first: main has docs commits they don't have, so a plain fast-forward fails.
1. `join/evening` (37efd44, ../WLED-join-listen): speaker picker (up to 4 speakers, 0-500 ms delay each) merged with AirPlay song info. airplay/songs/server/web/audio tests passed; UxPlay -> CABLE Input checked with silence only. Next: merge main, test, then fast-forward main to it when no music plays. Then try two speakers for real with the owner, who has to pair a Bluetooth speaker in Windows first.
2. `feat/build-looks` (74002b8, ../WLED-builds): build looks in `modules/show/builds/`, sliders `holdCap` and `buildVariety` in the Concert config. Hold went 76% -> 41% in a scripted 10-minute Concert run (agent's report). The last commit is WIP: untested and unreviewed, so read its diff first. It should keep colours saturated (the first version washed out to beige; white only as accents) and add the old fill as "classic". Next: saturation test, look at Sunset and Neon pictures, show tests, join.
3. `feat/now-playing-ui` (271af41, ../WLED-usepage): server part of the strip size is done (`previewStrip {perMetre, metres}`, 30/60/96/144 per m, 1-5 m; a real strip's own count always wins). The last commit is WIP: untested and unreviewed, so read its diff first. Next: finish wiring `main.js`, artwork Use page, strip size dropdowns in preview settings, the owner's page choices below, then tests, screenshots at 375, 793, 1213 and 1280, join. Known faults on the live page at 1213 px: the Pads column runs off the right edge and theme names touch their key edges.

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
- Echo in Delayed mode with AirPlay (sound twice, 3 s apart) went away by itself, cause unknown. Joining item 1 should prevent it: UxPlay then plays into CABLE Input in Delayed mode.
- The delay audio log showed 7,000-32,000 samples dropped and 1-6 underruns per 10 s at times: possible small skips, not investigated.
- Not checked: PC cover thumbnails with a real player, Sync check on the real strip. MusicBrainz was still answering 503 on 19 Dec.

## Later
Simulator lag (fire beat-locked flashes on the predicted beat), `test:changed`, one file per effect, compare anything. Old worktrees whose branches are live can be cleaned up with the owner's OK.

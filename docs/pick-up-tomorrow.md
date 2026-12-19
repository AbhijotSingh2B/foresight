# Pick up next (updated 19 Dec 2026, evening)

## Light timing slider fix (19 Dec, branch `fix/timing-slider`)
- Done and committed on `fix/timing-slider` (worktree `../WLED-timing-slider`), rebased on main after the AirPlay merge. 161 server and page tests pass; checked on a test server on port 4111 (34 messages for a 0 to 300 drag, one log line).
- Not merged: merging restarts the live show, so it waits for your go-ahead.
- The other 7 review findings are in `docs/to-fix.md` under "Light timing and sync check". Not started.

Live on main: playback controls (slider, back, play/pause, next), now-playing watcher fix, Delayed mode dropout fix, Live/Delayed pill + top-bar delay indicator, Light timing (-300..+300 ms, live/delayed) + Sync check, small drops, build-length fix, auto themes, ambient looks. 718 tests pass.

In progress (branches, not live):
- `proto/approachable-ui` (worktree ../WLED-ui2): redesign. Left to do: merge main into it (Light timing into #slot-light-timing), fix sticky pads covering the system list and strobe row at 793, make "That wasn't a drop" a small button, check 375/793/1280, then join in WLED-join-listen and fast-forward. Proposal: docs/ui-redesign-proposal.md on that branch. Owner said: fix then put live.
- `feat/airplay` (worktree ../WLED-airplay, commit 1f49dea, 724 tests pass): READY to join. UxPlay 1.74 (master 0555e0e, no Bonjour) at C:\Users\user\.tools\uxplay\src\build\uxplay.exe, UCRT64 packages in C:\Users\user\.tools\msys64, nothing on PATH. Run: uxplay.exe -n "Light show" -vs 0 -as wasapisink -nohold. Setup card is a plain section (move to #slot-airplay after the redesign). Not checked in a browser at 1280/375. "Playing" stays until a lost-connection line. Then the owner allows the firewall prompt, sets Wi-Fi to Private, and tests from iPhone Control Center > AirPlay > "Light show".

Later: showcase shows (Trust Issues, STT first; roadmap), Pi/Radxa box idea (roadmap), simulator lag (fire beat-locked flashes on the predicted beat), test:changed speed-up, one-file-per-effect split.

AirPlay is LIVE and works from the owner's iPhone (19 Dec). Next, in order:
1. Echo in Delayed mode: owner reports it fixed itself (19 Dec, cause unknown; likely the PC output was moved to CABLE Input). If the echo comes back: start UxPlay with its WASAPI sink on CABLE Input when Delayed mode is on.
2. AirPlay song info: now playing doesn't show the AirPlay song (no Windows media session). Use UxPlay `-md <file>` (metadata: title, artist, album) and `-ca <file>` (cover art) and feed them into now playing as a source.
3. Artwork: show cover art on the Use page (AirPlay `-ca`; Windows media session Thumbnail for Spotify/YouTube).
4. Owner wants an Apple Music-like Use page: big artwork, title/artist, scrubber and controls, blurred artwork colours as the background. Build on proto/approachable-ui (26aef1c: pads padding fix, small "That wasn't a drop", Light timing in Sound; its web/server tests never finished) and move the AirPlay card into #slot-airplay.

## Everything done on 19 Dec 2026
- Now playing watcher fixed (reads stdin without blocking); playback controls live (slider, back/restart, play/pause, next).
- Live/Delayed pill on the Use page and a top-bar delay indicator (ready, filling, problem).
- Light timing (-300..+300 ms, saved for Live and Delayed separately; Live can only go later) and Sync check (20 s white flashes at 120 BPM with page clicks).
- AirPlay receiver: UxPlay 1.74 built under C:\Users\user\.tools (MSYS2 portable + UCRT64 GStreamer, nothing on PATH), Setup switch with status, works from the owner's iPhone.
- Redesign prototype on proto/approachable-ui (not live): Setup in 5 groups, simpler Use page, phone grid of systems, pads fix. Proposal in docs/ui-redesign-proposal.md on that branch. Owner OK'd putting it live after the fixes.
- Research: docs/receivers-research.md (Spotify go-librespot, AirPlay UxPlay, YouTube cast, Google Cast not possible).
- Roadmap ideas: Pi/Radxa always-on box (Radxa Zero 3W 2 GB budget pick), ESP-served remote page, cheaper box options, pre-planned showcase shows (one file per song; first Trust Issues and STT, maybe later Petrol and Be The One).
- Answered: GPU processing not worth it (frame cost 0.2-0.6 ms; the page preview is the real cost); a browser can't send DDP (UDP), but can drive WLED over its websocket from a page on the home network.
- Watch: Delay audio log showed 7,000-32,000 samples dropped per 10 s in Delayed mode (possible small skips).

## Evening of 19 Dec 2026 (stopped at the usage limit)
Live on main: page redesign, AirPlay song info + artwork (`/art/<hash>`, `song.art/album/source`), sync check fixes, docs split per module.
Not live, in order:
1. `join/evening` (worktree ../WLED-join-listen): speaker picker merged with AirPlay info; airplay/songs/server/web/audio tests pass; UxPlay -> CABLE Input checked with silence. Fast-forward main to it when no music plays (restart drops AirPlay). Needs a real two-speaker check.
2. `feat/build-looks` (../WLED-builds): last commit is WIP and unreviewed. Finish: keep build colours saturated (they washed out to beige), classic look in the rotation, saturation test, look at Sunset/Neon pictures, show tests. Hold went 76% -> 41% in a scripted Concert run.
3. `feat/now-playing-ui` (../WLED-usepage): last commit is WIP and unreviewed; server part of the strip size (30/60/96/144 per m, 1-5 m) is done. Left: page wiring in main.js, artwork Use page, overflow at 1213 px, tests, screenshots.
Owner's page choices: keep the live phone layout (only add artwork); on the PC, Setup on one page (phone keeps groups); preview buttons always visible; a description on every light style.
AirPlay can't control the iPhone (UxPlay only exports keys). Wi-Fi is set to Public in Windows; AirPlay works anyway.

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

# Pick up next (updated 19 Dec 2026, evening)

Live on main: playback controls (slider, back, play/pause, next), now-playing watcher fix, Delayed mode dropout fix, Live/Delayed pill + top-bar delay indicator, Light timing (-300..+300 ms, live/delayed) + Sync check, small drops, build-length fix, auto themes, ambient looks. 718 tests pass.

In progress (branches, not live):
- `proto/approachable-ui` (worktree ../WLED-ui2): redesign. Left to do: merge main into it (Light timing into #slot-light-timing), fix sticky pads covering the system list and strobe row at 793, make "That wasn't a drop" a small button, check 375/793/1280, then join in WLED-join-listen and fast-forward. Proposal: docs/ui-redesign-proposal.md on that branch. Owner said: fix then put live.
- `feat/airplay` (worktree ../WLED-airplay): UxPlay is built at C:\Users\user\.tools\uxplay\src\build\uxplay.exe (MSYS2 + GStreamer in C:\Users\user\.tools\msys64, nothing on PATH). Left: modules/airplay process wrapper, airplay message/status, Setup card (pill + status) in #slot-airplay. Then the owner allows the firewall prompt, sets Wi-Fi to Private, and tests from iPhone Control Center > AirPlay > "Light show".

Later: showcase shows (Trust Issues, STT first; roadmap), Pi/Radxa box idea (roadmap), simulator lag (fire beat-locked flashes on the predicted beat), test:changed speed-up, one-file-per-effect split.

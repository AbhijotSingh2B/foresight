# Pick up next (updated 19 Dec 2026, evening)

Live on main: playback controls (slider, back, play/pause, next), now-playing watcher fix, Delayed mode dropout fix, Live/Delayed pill + top-bar delay indicator, Light timing (-300..+300 ms, live/delayed) + Sync check, small drops, build-length fix, auto themes, ambient looks. 718 tests pass.

In progress (branches, not live):
- `proto/approachable-ui` (worktree ../WLED-ui2): redesign. Left to do: merge main into it (Light timing into #slot-light-timing), fix sticky pads covering the system list and strobe row at 793, make "That wasn't a drop" a small button, check 375/793/1280, then join in WLED-join-listen and fast-forward. Proposal: docs/ui-redesign-proposal.md on that branch. Owner said: fix then put live.
- `feat/airplay` (worktree ../WLED-airplay, commit 1f49dea, 724 tests pass): READY to join. UxPlay 1.74 (master 0555e0e, no Bonjour) at C:\Users\user\.tools\uxplay\src\build\uxplay.exe, UCRT64 packages in C:\Users\user\.tools\msys64, nothing on PATH. Run: uxplay.exe -n "Light show" -vs 0 -as wasapisink -nohold. Setup card is a plain section (move to #slot-airplay after the redesign). Not checked in a browser at 1280/375. "Playing" stays until a lost-connection line. Then the owner allows the firewall prompt, sets Wi-Fi to Private, and tests from iPhone Control Center > AirPlay > "Light show".

Later: showcase shows (Trust Issues, STT first; roadmap), Pi/Radxa box idea (roadmap), simulator lag (fire beat-locked flashes on the predicted beat), test:changed speed-up, one-file-per-effect split.

AirPlay is LIVE and works from the owner's iPhone (19 Dec). Next, in order:
1. Echo in Delayed mode: UxPlay plays to the speakers and the sound also reaches the cable, so it is heard twice (3 s apart). Fix: when Delayed mode is on, start UxPlay with its WASAPI sink on CABLE Input (device by name), in Live mode on the default device; restart UxPlay on a mode change. Don't change Windows settings.
2. AirPlay song info: now playing doesn't show the AirPlay song (no Windows media session). Use UxPlay `-md <file>` (metadata: title, artist, album) and `-ca <file>` (cover art) and feed them into now playing as a source.
3. Artwork: show cover art on the Use page (AirPlay `-ca`; Windows media session Thumbnail for Spotify/YouTube).
4. Owner wants an Apple Music-like Use page: big artwork, title/artist, scrubber and controls, blurred artwork colours as the background. Build on proto/approachable-ui (26aef1c: pads padding fix, small "That wasn't a drop", Light timing in Sound; its web/server tests never finished) and move the AirPlay card into #slot-airplay.

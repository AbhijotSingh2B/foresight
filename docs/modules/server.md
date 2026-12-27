# server

`node main.js` serves `http://127.0.0.1:4100`. Port and device live in `data/settings.json`. Messages go over the web socket `/live`.

## From the server
JSON, except the pictures. "PC only" means a phone doesn't get it.
- `hello`, once: `{ settings, themes, presets, systems, auto, systemSliders, teachSongs, previewStrip, segments, defaults, timingRange, version, effects, strobePatterns, strobeShapes, phone, airplay, speakers, setup, isPhone, log }`
  - `systems`: `[{ id, name, description, patterns, kind, sliders }]`; `auto`: `{ name, kind, sliders }`.
  - `systemSliders`: `{ [systemId | 'auto']: { [sliderId]: number } }`, only values that were set; the rest are the slider's `default`.
  - `defaults`, what each setting resets to: `{ show, sensitivity, teachSongs, delay, timing, powerLimit }`.
  - `version`, read once at start: `major.minor.commits+commit`, e.g. `2.1.1432+63bbdbc`. Major and minor come from `package.json`, raised by hand; then the commit count and short commit, `+dirty` when files changed. Without git the commit is read from `.git` and the package's last part stays; without a commit, the package version alone; else `unknown`. The page shows `v2.1.1432`, a click copies it all. The log's `---- Started` line begins with it.
- `state`, 10 times a second: `{ bpm, confidence, locked, beat, moment, build, levels, effect, strobing, song, refining, wled, previewStrip, segments, sim, system, genre, teachSongs, power, audio, delay, timing, volume, syncCheck, rate, phone, lyrics, ledfx, airplay, speakers }` (the last two PC only)
  - `song`: `NowPlaying.current` plus `{ elapsed, drops, known, mapped }`. `elapsed` is seconds now (null if unknown); the page carries it on between states. Also `seekable` (false hides the slider), `canNext`, `canPrev`.
  - `wled`: `WledDevice.status` plus `output`; `wled.override` is WLED's `lor > 0`.
  - `sim`: `{ typeId, following, milliamps, limited, fps, count }`. `audio`: `{ ok, device, message }`. `volume`: `{ level, ready }`.
  - `delay`: `{ on, seconds, ready, active, input, output, problem }`; `active` is the delay in force (0 when off, not ready, or the helper died).
  - `timing`: `{ live, delayed, mode }` (mode in force). `syncCheck`: `{ on, id, start, periodMs, flashMs, durationMs }`, `start` on the server clock.
  - `previewStrip`: `{ perMetre, metres, count, real }`. `segments`: `{ list, ledCount, showCount, fits }`, and `read`, how the last `segmentsRead` went.
  - `phone`: `{ on, url, pinRequired, pin }` on the PC (`pin` only when required), `{ on }` for phones.
  - `ledfx`: `{ active, fps, milliamps }`. `lyrics.shift` is the overall lyrics delay.
- On change: `settings { settings }`, `sliders { systemSliders }`, `setup { setup }`, `lyrics { key, status, lines, plain, unconfirmed?, useUnconfirmed? }` (also after hello; carries the song's own delay), `event { event }` (drops and hits), `log`.
- `pong { t, server }` answers `ping`.
- Binary: byte 0 is the view (1 planned, 2 simulated, 3 real ESP32, 4 LedFx), then RGB bytes.

## From the page
`messages.js` drops anything that doesn't fit; over 4096 bytes or 100 a second is ignored.

| Message | What it does |
|---|---|
| `set { settings }` | Show settings; one bad value drops the message |
| `pad { pad, on }` | `strobe`, `blackout` (held), `burst`, `drop` |
| `tap`, `notDrop` | Tap the tempo; "that wasn't a drop" |
| `system { id }`, `remember { on }` | Choose a light system (or `auto`); keep it for this song |
| `slider { system, id, value }` | Clamped to the config's range, unknown ids ignored, saved as `systemSliders` |
| `teachSongs { on }` | Off (default): Drop and "that wasn't a drop" play live but write nothing to `songs.json`. Automatic detection and Remember are unchanged |
| `media { action }` | `toggle`, `back` (restart or previous), `next`, `cover` (read it again), `seek` with `seconds` 0 to 86400 |
| `output { on }`, `watch { on }` | Send to the strip; show the ESP32's live view |
| `preview { views: [1..4], fps: 0/10/40 }` | Pictures this page wants; a page that never asks gets all |
| `sim { typeId }` | Simulated LED type; null follows the device |
| `previewStrip { perMetre, metres }` | 30/60/96/144 and 1 to 5; only used while no ESP32 is connected |
| `powerLimit { milliamps }` | 200 to 20000 for the whole strip; 0 leaves it to the ESP32 |
| `volume { level }` | 0 to 100 whole: how loud the helper plays the cable's sound (squared, never above the input). Windows' volume of CABLE Input (the volume keys) is applied on top. What the show hears is untouched. The slider shows when `volume.ready` (cable in use) |
| `timing { mode, ms }` | Light timing, see below |
| `lyricsScript { script }` | `any`, `native`, `roman` |
| `lyricsShift { scope: 'all'/'song', ms }` | Lyrics delay, up to 10 s either way, positive is later |
| `lyricsTiming { on }` | Use another version's timing for this song |
| `setupAnswer { id }`, `setupDone { on }` | See Guided setup |
| `ping { t }` | Clock check |

PC page only:

| Message | What it does |
|---|---|
| `delay { on, seconds }` | Delayed mode, 0.5 to 3 s. Saved as `delay` (default off, 1.5 s) |
| `syncCheck { on }` | See Light timing |
| `segments { list }`, `segmentsRead` | `[{ name, place, start, length, reverse }]`, see [layout](layout.md); refused if it doesn't fit the real LED count. Read them from the ESP32 (GET only) |
| `speakers { list }`, `speakerPreset { action: 'save'/'forget', name }` | See Speakers |
| `reconnectDdp` | `WledDevice.releaseOverride()`. The page offers it while sending when the ESP32 is overriding, or got no DDP for 4 s (`ddpLost` in `web/core/status.js`) |
| `genreLookup`, `lyricsLookup`, `lyricsFallback { on }` | The online lookups; `lyricsFallback` is lrcmux |
| `airplay { on }`, `phone { on }`, `phonePin { on }` | AirPlay receiver, phone remote, ask phones for a PIN |
| `service { id, action }` | `start`, `stop`, `restart` for one service |
| `setupScan`, `setupUse { host }`, `setupRecheck`, `setupSpeaker { kind }`, `setupShortcuts` | See Guided setup |

## Show loop
`show-loop.js` runs the 40 frames a second and joins the parts in `loop/`: `controls.js` (what the page reads and sets; `ShowLoop` extends it), `heard.js` (Delayed mode: the lag, and events waiting to be heard), `song-hints.js` (coming drops, what song memory learns), `output.js` (which strip, power limit, bytes out), `guard.js` (a part that fails is logged, the show carries on).

### Delayed mode
The analyser hears the music `d` seconds before the listener. The loop feeds it at once but draws each frame for the moment being heard, `now - d`, so the show knows what is coming (`lookahead.js`):
- `History` keeps what the analyser said each frame (levels, moment, build, tempo, beat) in a ring of 512 entries (about 12 s, 40 KB, nothing allocated per frame), only while a delay is on or easing out. The show reads it through a view shaped like the Analyser.
- Events reach the chooser, the show, the page and drop recording at their heard time; `section` reaches the chooser at once. Memory positions are the heard ones: song position minus the lag.
- A drop heard by the analyser but not yet by the listener, and one in song memory, both feed `dropDueIn` and the chooser's `dropIn`; the nearer wins. A remembered drop plays when the listener reaches it.
- `LagEase` moves the lag at most 0.9 s per second with soft starts and stops: time never runs backwards, at most 0.9 of a frame is skipped per frame, and the limiter and show are never reset. 0.5 s takes about 1 s, 3 s about 4 s.
- With no delay (off, or the helper not ready) the show is drawn for plain "now". The log gets one line when Delayed mode goes on or off, or its problem changes.

### Light timing and sync check
- `timing: { live, delayed }` in ms, -300 to 300 (`hello.timingRange`), whole, positive fires the lights later. Live is clamped to 0 or more: it can't run ahead of the sound. It is added to the lag target, so the preview shows the same frames. The log gets the value once it has been still for 1 s (`settle.js`).
- `sync-check.js` flashes the strip white for 60 ms on a 120 BPM grid for 20 s, through the flash limiter (from `main.js`; without it there is no sync check). The flashes move with the delay and offset, so in Delayed mode the browser playing the clicks must go to CABLE Input like the music. The show runs on underneath. It stops after 20 s, on the button, or when a song starts playing (pausing leaves it on). Its limiter also sees every show frame, so flashes on both sides count together; frames are changed only during the check and 1.1 s after.
- The page keeps the fastest `ping` as its clock offset and plays Web Audio clicks on the grid (`web/setup/sound/timing.js`).
- Measure with microphone (PC page, owner's OK for this use only): opens the microphone with echo cancelling, noise suppression and auto gain off, runs a sync check, and passes the sound through a 1 kHz band-pass into the worklet `mic-worklet.js`. `ClickFinder` (`mic-sync.js`) looks at each block once and posts only click times; no sound is kept, stored or sent.
  - `measureLag`: clicks are played on the same audio clock, so nothing needs matching. Per heard click, the lag to the played click in [delay - 50 ms, delay + 450 ms); the median, then the mean of clicks within 15 ms of it, minus the delay and the microphone's latency (10 ms if not given).
  - Needs 8 agreeing clicks (60% of those heard), else it says too quiet or not lined up. In Delayed mode, two clicks heard too early mean the browser skipped CABLE Input. It listens until the delay + 0.6 s after the check, then sends `timing` for the mode in force. Error about 5 to 15 ms. Not on phones: that page isn't https.

### LedFx comparison (testing only)
- `guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it on our simulator with our LED count, type and power limits. It never reaches the ESP32. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives in `%USERPROFILE%\.tools\ledfx` with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Don't add the real ESP32 to it without deciding on one.

## Speakers
`speakers.js`: `new Speakers({ store, audio, airplay, loop, log })`.
- `set(list)` saves `speakers: [{ name, delayMs }]` (up to 4, whole ms, 0 to 500), tells the audio helper, logs a line and sets the AirPlay route.
- `info()`: `{ list: [{ name, delayMs, state, detail, preset }], devices: [{ name, default }], cable, usingDefault, airplayRoute }`.
- `savePreset(name)` / `forgetPreset(name)` keep the Delayed seconds and light offset in force, `{ seconds, delayedMs }`, in `speakerPresets` by lower-case name. When the first ticked speaker changes to one with a preset, `set()` applies it (`loop.setDelay`, `loop.setTiming('delayed')`).
- Page: `web/setup/music/speakers.js`, the Speakers card in Setup, Music sources: a tick, status line and Save timing / Forget per output, and an alignment slider when two or more are ticked.

## Guided setup
`setup-checks.js` (pure) builds the checklist; `setup.js` (`Setup`) holds what it needs beyond the show's state and sends it when it changes (checked once a second): `{ done, first, remaining, problems, mic, scan: { running, found: [{ host, name, mac, count, version }] }, items, services, checkedAt, shortcuts }`. A phone gets no scan list, services or PIN.
- `first` is true only when there was no `settings.json` yet: the page opens Setup, Start here, once.
- An item is `{ id, group, status: 'ok'|'todo'|'problem', title, line, actions: [{ id, label }], optional?, needsPc?, link? }`, problems first. Items: `strip` (ESP32 found or not; LED count from WLED, offered as a length), `send`, `power`, `mic`, `hear`, `cable`, `route` (Delayed mode and CABLE Input; its problems offer `delay-off`), `speakers`, `genre`, `airplay`, `phone`, `launcher` (optional). `web/setup/guide/actions.js` maps action ids to messages, so a server line never makes the page send something else.
- `setupScan`: GET `/json/info` on every address of the /24 (`WledDevice.scan()`). `setupUse { host }`: a dotted IPv4 the last scan found, saved as `device` (`WledDevice.retarget(host)`). `setupRecheck`: read the Windows microphone switches again. `setupShortcuts`: make the Desktop shortcuts.
- `setupSpeaker { kind }`: Delayed mode on, with a light offset to start tuning from: `wired` 0, `bluetooth` 200, `tv` 300 ms.
- `setupAnswer { id }`: `strip`, `speakers`, `genre`, `phone`, `airplay`, `launcher`. Saved as `setup: { done, answered: [id], speakerKind }`.
- Microphone privacy: `readMicrophoneAccess()` runs `reg query ... /v Value` (read only) on the user, desktop-apps (`NonPackaged`) and device-wide `ConsentStore\microphone` keys; any `Deny` is 'denied'. That is a problem only when VB-CABLE is present or the PC's sound isn't heard. Read at start, on `setupRecheck`, and every 30 s while the audio or Delayed mode has a problem. It never changes a Windows setting.
- Page groups: Start here, Common (streaming, Delayed mode, power limit, genre lookup, phone remote: the real sections, moved, not copies), Lights, Sound, Music sources, Device, Advanced. The streaming switch is also under the preview on Use and in Device; all follow `state.wled.output`. Buttons that only re-read show "Last checked" (`checkedAt`).
- `services.js` lists `[{ id, name, state: running|stopped|problem|missing, detail, busy, actions }]` for `airplay`, `audio`, `esp32`, `phone`, `genre`.
- The launcher (double-click start and stop, shortcuts, start at login, Services window): [launcher](../launcher.md).
- Fake server (`web/dev/fake-server.js`) runs the real checklist over pretend facts: `MIC=denied`, `SCAN=none`, `FIRST=1`, `ESP=off`.

## Phone access
While phone control is on, any device on the home network can open the phone page (`phonePin` false, the default). The PC page shows a QR code of the plain `phone.url` (`web/core/qr.js`, own encoder, byte mode, level M, versions 1 to 6). With `phonePin` on, a phone first sends a 6-digit PIN: `POST /pair { pin }`, rate limited, sets a cookie. Switching either way signs every phone out. Phones are told neither address nor PIN. Trade-off: without a PIN, anyone on the Wi-Fi can control the show and the PC's media keys.

## Cover art
`GET /art/<16 hex>` serves the cover of the shown player (`nowPlaying.artFor(hash)`), after the same checks as every page file (loopback or a paired phone's cookie; host check; GET/HEAD only). Type from the first bytes, `nosniff`, `Cache-Control: private, max-age=3600` (the address is a hash of the bytes), a sandbox CSP. Unknown or malformed hashes give 404.

## Guards
- Connections: up to 16 web sockets for the PC (loopback) and 12 for phones, counted apart so phones never lock out the PC page or Foresight.
- `settings.json`: a damaged file is logged and copied to `settings.json.bad` before defaults replace it; one that can't be read (or copied) is never written over.
- Song study skips frames while the player is paused.
- Show marker (`show-marker.js`): the running show writes `%TEMP%/lightshow-shows/<pid>.json` `{ pid, watcher, root, at }`. `launcher/shows.ps1` (for `find-shows.ps1` and `stop.ps1`) counts a `node ... main.js` as a light show only with a marker, or a full path to a `main.js` beside `modules/server/show-loop.js`; other projects are never offered or stopped. Before a forced stop, `stop.ps1` puts `<pid>.save` in that folder: the show saves everything, takes the file away, and is then stopped (after 2 s at most).

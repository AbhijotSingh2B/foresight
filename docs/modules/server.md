# server

`node main.js` serves `http://127.0.0.1:4100`. Port and device live in `data/settings.json`.

WebSocket `/live`, messages from server:
- JSON `{ type: 'hello', settings, themes, presets, systems, auto, systemSliders, teachSongs, defaults, version, effects, strobePatterns, strobeShapes, phone, isPhone, log }`. `systems` is `[{ id, name, description, patterns, kind, sliders }]`, `auto` is `{ name, kind, sliders }`, `systemSliders` is `{ [systemId | 'auto']: { [sliderId]: number } }` (only values that were set; the rest are the slider's `default`). `defaults` is what each setting resets to: `{ show: { ...SHOW_DEFAULTS }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds }, powerLimit: 0 }`. `version` is `package.json` version plus the short git commit read once at start, e.g. `2.0.0+63bbdbc` (`+dirty` when files changed, `unknown` without git); the `---- Started` line of `data/event-log.txt` begins with it.
- JSON `{ type: 'sliders', systemSliders }` when a slider changes
- JSON `{ type: 'state', bpm, confidence, locked, beat, moment, build, levels, effect, strobing, song, wled, sim, audio, rate, phone }` 10 times a second
- JSON `{ type: 'event', event }` for drops and hits; `{ type: 'settings', settings }` on change
- Binary: byte 0 is the view (1 planned, 2 simulated, 3 real ESP32, 4 LedFx), then RGB bytes

Messages from page, all JSON:
- `{ type: 'set', settings }`, `{ type: 'pad', pad, on }`, `{ type: 'tap' }`, `{ type: 'notDrop' }`
- `{ type: 'previewStrip', perMetre, metres }` (30/60/96/144 and 1-5; sets the LED count only while no ESP32 is connected, the real strip always wins). `hello` and `state` carry `previewStrip: { perMetre, metres, count, real }`.
- `{ type: 'sim', typeId | null }` (null follows the device), `{ type: 'output', on }`, `{ type: 'watch', on }`
- `{ type: 'slider', system, id, value }` sets one slider (`system` is a system id or `'auto'`); the server clamps it to the config's min and max, ignores unknown ids, saves it in `settings.json` as `systemSliders`, and broadcasts `sliders`
- `{ type: 'teachSongs', on }`: when off (the default), pads (Drop, "that wasn't a drop") still play live but nothing is written to `data/songs.json`; automatic detection and the Remember button are unchanged. `state.teachSongs` is the current value
- `{ type: 'phone', on }` (PC page only)
- `{ type: 'media', action: 'toggle' | 'back' | 'next' }` and `{ type: 'media', action: 'seek', seconds }` (0 to 86400): play/pause, restart or previous track, next track, and seek, on the player that is playing. Phones may send them too. `state.song` carries `elapsed` (seconds now, null if unknown), `seekable`, `canNext`, `canPrev`; the page interpolates `elapsed` between states and hides the slider when `seekable` is false

`phone` is `{ on, url, pin }` for the PC page and `{ on }` for phones. Phones log in with `POST /pair` `{ pin }`, which sets a cookie.

- `{ type: 'delay', on, seconds }` (PC page only; `seconds` 0.5 to 3, anything else is ignored)

`phone` is `{ on, url, pin }` for the PC page and `{ on }` for phones. Phones log in with `POST /pair` `{ pin }`, which sets a cookie.

`state.delay` is `{ on, seconds, ready, active, input, output, problem }`; `active` is the delay in force (0 when off, not ready, or the helper died). The setting is saved in `settings.json` (`delay`, default off, 1.5 s) and sent to the audio at start. `hello` is unchanged.

### Delayed mode (show side)

The analyser hears the music `d` seconds before the listener does. `ShowLoop` feeds it at once but draws each frame for the moment being heard, `now - d`, so the show knows what is coming (`server/lookahead.js`):

- `History` keeps what the analyser said each frame (levels, moment, build, tempo, beat) in a fixed ring of 512 entries (about 12 s, 40 KB, no allocation per frame). It records only while a delay is on or easing out. The show is rendered from it through a view shaped like the Analyser.
- Events reach the chooser and the show at their heard time (`event.time + d`); the page's `event` message and drop recording go with them. `section` reaches the chooser at once. Memory positions are the heard ones: song position now minus the lag.
- A drop the analyser has heard but the listener has not yet, and a drop in song memory, both feed `dropDueIn` and the chooser's `dropIn`; the nearer wins. A remembered drop plays when the listener reaches it.
- `LagEase` moves the lag at most 0.9 s per second with soft starts and stops, so time never runs backwards, no more than 0.9 of a frame is skipped per frame, and the flash limiter and show are never reset. A change of 0.5 s takes about 1 s, 3 s about 4 s.
- Delay 0 (off, or the helper not ready) takes the old code path unchanged. The event log gets one line when Delayed mode goes on or off, or its problem changes.

`state.wled` is `WledDevice.status` plus `output: bool`. `state.sim` is `{ typeId, following, milliamps, limited, fps, count }`. `state.audio` is `{ ok, device, message }`. `state.song` is `NowPlaying.current` plus `{ drops, known }`.

### Reconnect DDP
`{ type: 'reconnectDdp' }` (PC page only) calls `ShowLoop.reconnectDdp()` -> `WledDevice.releaseOverride()`. `state.wled.override` is WLED's `lor > 0`. The page shows a "Reconnect DDP" button beside the ESP32 line when the show is sending and the ESP32 is overriding, or has not been receiving DDP for 4 s (`ddpLost` in `web/js/status.js`).

### Light timing and sync check
- Setting `timing: { live, delayed }` in ms, -300 to 300, saved in `settings.json`; positive fires the lights later. Live is clamped to 0 or more ("Live mode can't run ahead of the sound"). `{ type: 'timing', mode: 'live'|'delayed', ms }` (whole ms). `defaults.timing` is `{ live: 0, delayed: 0 }`; `state.timing` is `{ live, delayed, mode }` (mode in force); hello carries `timingRange: { min, max }`. The event log gets "Light timing delayed +40 ms" once the value has been still for 1 s (`settle.js`).
- It is applied as an extra lag target (delay + offset) in the show loop's `LagEase`/`History`, so it shifts which audio time a frame is drawn for; it works in both modes and the page preview shows the same frames.
- `{ type: 'syncCheck', on }` (PC page only): `modules/server/sync-check.js` flashes the whole strip white 60 ms on a 120 BPM grid for 20 s, through the flash limiter (handed in from `main.js`; without it there is no sync check), ignoring the music. The flashes are moved by the delay plus the timing offset, so in Delayed mode the browser playing the clicks must go to CABLE Input like the music. The show keeps running underneath. `state.syncCheck` is `{ on, id, start, periodMs, flashMs, durationMs }`; `start` is on the server clock. It stops after 20 s, on the button, or when a song starts playing (pausing leaves it running).
- `{ type: 'ping', t }` is answered with `{ type: 'pong', t, server }` (server `Date.now()`); the page keeps the fastest sample as its clock offset and plays Web Audio clicks on the grid (`web/js/timing.js`).

### LedFx comparison (testing only)

- `modules/server/guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it with our simulator, using the same LED count, type and power limits as our strip. It never reaches the ESP32.
- `state.ledfx` is `{ active, fps, milliamps }`. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives outside the project in `%USERPROFILE%\.tools\ledfx`, with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Do not add the real ESP32 to it without deciding on one.

## Cover art route
`GET /art/<16 hex>` serves the current cover image of the shown player (`nowPlaying.artFor(hash)`), after the same checks as every other page file (loopback, or a paired phone's cookie; host check; GET/HEAD only). Content type is from the image's first bytes, `nosniff`, `Cache-Control: private, max-age=3600` (the address is a hash of the bytes), a sandbox CSP. Unknown or malformed hashes give 404.

**Speakers.** `speakers.js`: `new Speakers({ store, audio, airplay, loop, log })`; `set(list)` saves `speakers: [{ name, delayMs }]` in `settings.json`, tells the audio helper, logs a line, and sets the AirPlay route; `info()` = `{ list: [{ name, delayMs, state, detail }], devices: [{ name, default }], cable, usingDefault, airplayRoute }`. Message `{ type: 'speakers', list }` (PC page only; `messages.js` refuses more than 4, a non-integer delay or one outside 0 to 500). `speakers` is in `hello` and each `state` for the PC page only. Page: `modules/web/js/speakers.js`, the "Speakers" card in Setup, Music sources (a tick per output, an alignment slider per ticked speaker when two or more are ticked, a status line each). Timing presets: `savePreset(name)` / `forgetPreset(name)` keep `{ seconds, delayedMs }` (the Delayed seconds and light offset now in force) in `settings.json` `speakerPresets`, keyed by lower-case name; `info().list[i].preset` carries it; when the first ticked speaker changes to one with a preset, `set()` applies it (`loop.setDelay`, `loop.setTiming('delayed')`). Message `{ type: 'speakerPreset', action: 'save'|'forget', name }` (PC page only). Page: Save timing / Forget buttons per ticked speaker.

### Guided setup
`setup-checks.js` (pure) builds the checklist; `setup.js` (`Setup`) holds what it needs beyond the show's state and sends it. `hello.setup` and `{ type: 'setup', setup }` (pushed when it changes, checked once a second) carry `{ done, first, remaining, problems, mic, scan: { running, found: [{ host, name, mac, count, version }] }, items }`; a phone gets the same without the scan list or the phone PIN. `first` is true only when there was no `settings.json` yet (the page then opens Setup, Start here, once). An item is `{ id, group, status: 'ok'|'todo'|'problem', title, line, actions: [{ id, label }], optional?, needsPc?, link? }`, problems first. Items: `strip` (ESP32 found or not, LED count read from WLED, offered as the length with LEDs per metre), `send`, `power`, `mic`, `hear`, `cable`, `route` (Delayed mode and CABLE Input), `speakers`, `genre`, `airplay`, `phone`. Action ids are mapped to messages by `web/js/setup-actions.js` (a server line never makes the page send something else).
- Messages (all PC page only except the last two): `setupScan` (GET `/json/info` on every address of the /24, `WledDevice.scan()`), `setupUse { host }` (a dotted IPv4 that the last scan found; `WledDevice.retarget(host)`, saved as `device`), `setupRecheck` (reads the Windows microphone switches again), `setupSpeaker { kind: 'wired'|'bluetooth'|'tv' }` (Delayed mode on, light offset 0 / 200 / 300 ms as a starting point to tune with Sync check), `setupAnswer { id }` (`strip`, `speakers`, `genre`, `phone`, `airplay`; also from phones), `setupDone { on }` (also from phones).
- Settings: `setup: { done, answered: [id], speakerKind }` in `settings.json`.
- Windows microphone privacy: `readMicrophoneAccess()` runs `reg query ... /v Value` (read only) on the user, desktop-apps (`NonPackaged`) and device-wide `ConsentStore\microphone` keys; any `Deny` means 'denied'. Denied matters (a problem item) only when VB-CABLE is present or the PC's sound is not heard. It is read at start, on `setupRecheck`, and every 30 s while the audio or Delayed mode has a problem. It never changes a Windows setting.
- Fake server (`web/dev/fake-server.js`) runs the real checklist over pretend facts: `MIC=denied`, `SCAN=none`, `FIRST=1`, `ESP=off`.

- Launcher (double-click start/stop, shortcuts, start at login): see docs/launcher.md. The checklist's optional launcher card is answered with `setupAnswer { id: 'launcher' }`.
- Setup page groups: Start here, Common (strip streaming switch, Delayed mode, power limit, genre lookup, phone remote: the real sections, moved, not copies), Lights, Sound, Music sources, Device, Advanced. The streaming (`output`) switch also sits under the preview on Use and in Device; all three follow `state.wled.output`. Checklist buttons that only re-read something show "Last checked" (`setup.checkedAt`); Delayed mode problems offer `delay-off`.
- Services: `services.js` (`Services`) lists `[{ id, name, state: running|stopped|problem|missing, detail, busy, actions }]` for `airplay`, `audio`, `esp32`, `phone`, `genre`; `{ type: 'service', id, action: 'start'|'stop'|'restart' }` (PC page only) runs one verb on one service. The list is `setup.services` (PC only) in `hello` and `setup` messages. Window: see docs/launcher.md.

- Phone access: by default (`phonePin` false in `settings.json`) any device on the home network can open the phone page while phone control is on; the PC page shows a QR code (`web/js/qr.js`, own encoder, byte mode, level M, versions 1 to 6) that holds the plain address `phone.url`, so nothing has to be typed. `{ type: 'phonePin', on }` (PC page only) asks for a 6-digit PIN first (`POST /pair`, rate limited, cookie session); switching either way signs every phone out. `phone.info(true)` carries `pinRequired` and, only then, `pin`; phones are told neither address nor PIN. Trade-off: without a PIN anyone on the Wi-Fi can control the show and the PC's media keys while phone control is on.
# server

`node main.js` serves `http://127.0.0.1:4100`. Port and device live in `data/settings.json`.

WebSocket `/live`, messages from server:
- JSON `{ type: 'hello', settings, themes, presets, systems, auto, systemSliders, teachSongs, defaults, version, effects, strobePatterns, strobeShapes, phone, isPhone, log }`. `systems` is `[{ id, name, description, patterns, kind, sliders }]`, `auto` is `{ name, kind, sliders }`, `systemSliders` is `{ [systemId | 'auto']: { [sliderId]: number } }` (only values that were set; the rest are the slider's `default`). `defaults` is what each setting resets to: `{ show: { ...SHOW_DEFAULTS }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds }, powerLimit: 0 }`. `version` is `package.json` version plus the short git commit read once at start, e.g. `2.0.0+63bbdbc` (`+dirty` when files changed, `unknown` without git); the `---- Started` line of `data/event-log.txt` begins with it.
- JSON `{ type: 'sliders', systemSliders }` when a slider changes
- JSON `{ type: 'state', bpm, confidence, locked, beat, moment, build, levels, effect, strobing, song, wled, sim, audio, rate, phone }` 10 times a second
- JSON `{ type: 'event', event }` for drops and hits; `{ type: 'settings', settings }` on change
- Binary: byte 0 is the view (1 planned, 2 simulated, 3 real ESP32, 4 LedFx), then RGB bytes

Messages from page, all JSON:
- `{ type: 'set', settings }`, `{ type: 'pad', pad, on }`, `{ type: 'tap' }`, `{ type: 'notDrop' }`
- `{ type: 'previewStrip', perMetre, metres }` (30/60/96/144 and 1-5; sets the LED count only while no ESP32 is connected, the real strip always wins). `hello` and `state` carry `previewStrip: { perMetre, metres, count, real }`.
- `{ type: 'sim', typeId | null }` (null follows the device), `{ type: 'output', on }`, `{ type: 'watch', on }`
- `{ type: 'slider', system, id, value }` sets one slider (`system` is a system id or `'auto'`); the server clamps it to the config's min and max, ignores unknown ids, saves it in `settings.json` as `systemSliders`, and broadcasts `sliders`
- `{ type: 'teachSongs', on }`: when off (the default), pads (Drop, "that wasn't a drop") still play live but nothing is written to `data/songs.json`; automatic detection and the Remember button are unchanged. `state.teachSongs` is the current value
- `{ type: 'phone', on }` (PC page only)
- `{ type: 'media', action: 'toggle' | 'back' | 'next' }` and `{ type: 'media', action: 'seek', seconds }` (0 to 86400): play/pause, restart or previous track, next track, and seek, on the player that is playing. Phones may send them too. `state.song` carries `elapsed` (seconds now, null if unknown), `seekable`, `canNext`, `canPrev`; the page interpolates `elapsed` between states and hides the slider when `seekable` is false

`phone` is `{ on, url, pin }` for the PC page and `{ on }` for phones. Phones log in with `POST /pair` `{ pin }`, which sets a cookie.

- `{ type: 'delay', on, seconds }` (PC page only; `seconds` 0.5 to 3, anything else is ignored)

`phone` is `{ on, url, pin }` for the PC page and `{ on }` for phones. Phones log in with `POST /pair` `{ pin }`, which sets a cookie.

`state.delay` is `{ on, seconds, ready, active, input, output, problem }`; `active` is the delay in force (0 when off, not ready, or the helper died). The setting is saved in `settings.json` (`delay`, default off, 1.5 s) and sent to the audio at start. `hello` is unchanged.

### Delayed mode (show side)

The analyser hears the music `d` seconds before the listener does. `ShowLoop` feeds it at once but draws each frame for the moment being heard, `now - d`, so the show knows what is coming (`server/lookahead.js`):

- `History` keeps what the analyser said each frame (levels, moment, build, tempo, beat) in a fixed ring of 512 entries (about 12 s, 40 KB, no allocation per frame). It records only while a delay is on or easing out. The show is rendered from it through a view shaped like the Analyser.
- Events reach the chooser and the show at their heard time (`event.time + d`); the page's `event` message and drop recording go with them. `section` reaches the chooser at once. Memory positions are the heard ones: song position now minus the lag.
- A drop the analyser has heard but the listener has not yet, and a drop in song memory, both feed `dropDueIn` and the chooser's `dropIn`; the nearer wins. A remembered drop plays when the listener reaches it.
- `LagEase` moves the lag at most 0.9 s per second with soft starts and stops, so time never runs backwards, no more than 0.9 of a frame is skipped per frame, and the flash limiter and show are never reset. A change of 0.5 s takes about 1 s, 3 s about 4 s.
- Delay 0 (off, or the helper not ready) takes the old code path unchanged. The event log gets one line when Delayed mode goes on or off, or its problem changes.

`state.wled` is `WledDevice.status` plus `output: bool`. `state.sim` is `{ typeId, following, milliamps, limited, fps, count }`. `state.audio` is `{ ok, device, message }`. `state.song` is `NowPlaying.current` plus `{ drops, known }`.

### Reconnect DDP
`{ type: 'reconnectDdp' }` (PC page only) calls `ShowLoop.reconnectDdp()` -> `WledDevice.releaseOverride()`. `state.wled.override` is WLED's `lor > 0`. The page shows a "Reconnect DDP" button beside the ESP32 line when the show is sending and the ESP32 is overriding, or has not been receiving DDP for 4 s (`ddpLost` in `web/js/status.js`).

### Light timing and sync check
- Setting `timing: { live, delayed }` in ms, -300 to 300, saved in `settings.json`; positive fires the lights later. Live is clamped to 0 or more ("Live mode can't run ahead of the sound"). `{ type: 'timing', mode: 'live'|'delayed', ms }` (whole ms). `defaults.timing` is `{ live: 0, delayed: 0 }`; `state.timing` is `{ live, delayed, mode }` (mode in force); hello carries `timingRange: { min, max }`. The event log gets "Light timing delayed +40 ms" once the value has been still for 1 s (`settle.js`).
- It is applied as an extra lag target (delay + offset) in the show loop's `LagEase`/`History`, so it shifts which audio time a frame is drawn for; it works in both modes and the page preview shows the same frames.
- `{ type: 'syncCheck', on }` (PC page only): `modules/server/sync-check.js` flashes the whole strip white 60 ms on a 120 BPM grid for 20 s, through the flash limiter (handed in from `main.js`; without it there is no sync check), ignoring the music. The flashes are moved by the delay plus the timing offset, so in Delayed mode the browser playing the clicks must go to CABLE Input like the music. The show keeps running underneath. `state.syncCheck` is `{ on, id, start, periodMs, flashMs, durationMs }`; `start` is on the server clock. It stops after 20 s, on the button, or when a song starts playing (pausing leaves it running).
- `{ type: 'ping', t }` is answered with `{ type: 'pong', t, server }` (server `Date.now()`); the page keeps the fastest sample as its clock offset and plays Web Audio clicks on the grid (`web/js/timing.js`).
- Measure with microphone (PC page only, owner's OK to use the PC microphone for this): `timing.js` opens the microphone (echo cancelling, noise suppression and auto gain off), runs a normal sync check, and passes the sound through a 1 kHz band-pass into the AudioWorklet `web/js/mic-worklet.js`. The worklet's `ClickFinder` (`web/js/mic-sync.js`) looks at each block once and posts only click times on the audio clock; no sound is kept, stored or sent. Clicks are played on the same clock, so `measureLag` needs no clock matching: per heard click, the lag to the played click that falls in [delay - 50 ms, delay + 450 ms), median, then the mean of clicks within 15 ms of it, minus the delay in force and the microphone's reported latency (10 ms if the browser gives none). It needs 8 agreeing clicks (60% of those heard), else says too quiet or not lined up; in Delayed mode, two clicks heard before the delay could pass mean the browser skipped CABLE Input. The result is sent as `{ type: 'timing' }` for the mode in force (clamped as usual). It listens for the delay + 0.6 s after the check ends. Error: about 5 to 15 ms. Phone Safari can't do it, because the phone page isn't https.

### LedFx comparison (testing only)

- `modules/server/guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it with our simulator, using the same LED count, type and power limits as our strip. It never reaches the ESP32.
- `state.ledfx` is `{ active, fps, milliamps }`. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives outside the project in `C:\Users\user\.tools\ledfx`, with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Do not add the real ESP32 to it without deciding on one.

## Cover art route
`GET /art/<16 hex>` serves the current cover image of the shown player (`nowPlaying.artFor(hash)`), after the same checks as every other page file (loopback, or a paired phone's cookie; host check; GET/HEAD only). Content type is from the image's first bytes, `nosniff`, `Cache-Control: private, max-age=3600` (the address is a hash of the bytes), a sandbox CSP. Unknown or malformed hashes give 404.

**Speakers.** `speakers.js`: `new Speakers({ store, audio, airplay, loop, log })`; `set(list)` saves `speakers: [{ name, delayMs }]` in `settings.json`, tells the audio helper, logs a line, and sets the AirPlay route; `info()` = `{ list: [{ name, delayMs, state, detail }], devices: [{ name, default }], cable, usingDefault, airplayRoute }`. Message `{ type: 'speakers', list }` (PC page only; `messages.js` refuses more than 4, a non-integer delay or one outside 0 to 500). `speakers` is in `hello` and each `state` for the PC page only. Page: `modules/web/js/speakers.js`, the "Speakers" card in Setup, Music sources (a tick per output, an alignment slider per ticked speaker when two or more are ticked, a status line each). Timing presets: `savePreset(name)` / `forgetPreset(name)` keep `{ seconds, delayedMs }` (the Delayed seconds and light offset now in force) in `settings.json` `speakerPresets`, keyed by lower-case name; `info().list[i].preset` carries it; when the first ticked speaker changes to one with a preset, `set()` applies it (`loop.setDelay`, `loop.setTiming('delayed')`). Message `{ type: 'speakerPreset', action: 'save'|'forget', name }` (PC page only). Page: Save timing / Forget buttons per ticked speaker.

### Guided setup
`setup-checks.js` (pure) builds the checklist; `setup.js` (`Setup`) holds what it needs beyond the show's state and sends it. `hello.setup` and `{ type: 'setup', setup }` (pushed when it changes, checked once a second) carry `{ done, first, remaining, problems, mic, scan: { running, found: [{ host, name, mac, count, version }] }, items }`; a phone gets the same without the scan list or the phone PIN. `first` is true only when there was no `settings.json` yet (the page then opens Setup, Start here, once). An item is `{ id, group, status: 'ok'|'todo'|'problem', title, line, actions: [{ id, label }], optional?, needsPc?, link? }`, problems first. Items: `strip` (ESP32 found or not, LED count read from WLED, offered as the length with LEDs per metre), `send`, `power`, `mic`, `hear`, `cable`, `route` (Delayed mode and CABLE Input), `speakers`, `genre`, `airplay`, `phone`. Action ids are mapped to messages by `web/js/setup-actions.js` (a server line never makes the page send something else).
- Messages (all PC page only except the last two): `setupScan` (GET `/json/info` on every address of the /24, `WledDevice.scan()`), `setupUse { host }` (a dotted IPv4 that the last scan found; `WledDevice.retarget(host)`, saved as `device`), `setupRecheck` (reads the Windows microphone switches again), `setupSpeaker { kind: 'wired'|'bluetooth'|'tv' }` (Delayed mode on, light offset 0 / 200 / 300 ms as a starting point to tune with Sync check), `setupAnswer { id }` (`strip`, `speakers`, `genre`, `phone`, `airplay`; also from phones), `setupDone { on }` (also from phones).
- Settings: `setup: { done, answered: [id], speakerKind }` in `settings.json`.
- Windows microphone privacy: `readMicrophoneAccess()` runs `reg query ... /v Value` (read only) on the user, desktop-apps (`NonPackaged`) and device-wide `ConsentStore\microphone` keys; any `Deny` means 'denied'. Denied matters (a problem item) only when VB-CABLE is present or the PC's sound is not heard. It is read at start, on `setupRecheck`, and every 30 s while the audio or Delayed mode has a problem. It never changes a Windows setting.
- Fake server (`web/dev/fake-server.js`) runs the real checklist over pretend facts: `MIC=denied`, `SCAN=none`, `FIRST=1`, `ESP=off`.

- Launcher (double-click start/stop, shortcuts, start at login): see docs/launcher.md. The checklist's optional launcher card is answered with `setupAnswer { id: 'launcher' }`.
- Setup page groups: Start here, Common (strip streaming switch, Delayed mode, power limit, genre lookup, phone remote: the real sections, moved, not copies), Lights, Sound, Music sources, Device, Advanced. The streaming (`output`) switch also sits under the preview on Use and in Device; all three follow `state.wled.output`. Checklist buttons that only re-read something show "Last checked" (`setup.checkedAt`); Delayed mode problems offer `delay-off`.
- Services: `services.js` (`Services`) lists `[{ id, name, state: running|stopped|problem|missing, detail, busy, actions }]` for `airplay`, `audio`, `esp32`, `phone`, `genre`; `{ type: 'service', id, action: 'start'|'stop'|'restart' }` (PC page only) runs one verb on one service. The list is `setup.services` (PC only) in `hello` and `setup` messages. Window: see docs/launcher.md.

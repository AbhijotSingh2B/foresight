# Module contracts

Plain JavaScript ES modules on Node 24, no build step, no TypeScript. Each module is a folder in `modules/` with one public entry, `index.js`. Other modules import only that entry. Tests sit in the module's `tests/*.test.js` and use `node:test`. The only npm dependency is `ws`, used by `server`.

**Browser-safe** modules (`listen`, `show`, `leds`, `refine`) also run in iPhone Safari: no Node built-ins, no `Buffer`, no globals that Safari lacks.

| Module | Job | Runs in |
|---|---|---|
| `listen` | Audio samples to levels, beats, tempo and moments | PC + Safari |
| `show` | Musical events to LED colours, strobe, flash limit | PC + Safari |
| `leds` | LED types, DDP packets, ESP32 simulator | PC + Safari |
| `wled` | Talk to the real ESP32 | PC |
| `audio` | Capture PC sound | PC |
| `songs` | Now playing and song memory | PC |
| `refine` | Studies a whole song after it plays and makes its song map | PC + Safari |
| `server` | Joins modules, control API, page hosting, PIN | PC |
| `web` | Control page (static files) | Browser |

Data flow: `audio -> listen -> show -> leds -> wled`, with `songs` hinting `show`/`listen`, and `server` joining them.

All times are seconds. "Audio time" is samples received divided by sample rate. Levels are 0 to 1.

## listen

```js
const a = new Analyser(sampleRate);
a.sensitivity = 0.5;       // 0..1, higher finds more drops
a.expectDrop = false;      // true when song memory says a drop is due now
const events = a.push(Float32Array mono);   // any length
a.time                     // audio time
a.levels                   // { bass, low, mid, high, air } each 0..1, auto-levelled
a.moment                   // 'silence' | 'calm' | 'groove' | 'build' | 'drop'
a.build                    // 0..1 build-up progress
a.tempo.bpm, a.tempo.period, a.tempo.confidence, a.tempo.locked
a.tempo.beatAt(time)       // fractional beat number; whole numbers are on the beat, multiples of 4 start a bar
a.tempo.setManual(bpm, time)  // from tap tempo; holds for 60 s
// events: { type: 'kick'|'snare'|'hat'|'hit'|'drop'|'section', time, strength: 0..1 }
// events: { type: 'note', time, pitch: 0..1, strength: 0..1 }   plucked or struck melodic notes
a.noteDetection = true;    // false switches the note detector off
```

`section` marks the start of a new song part (verse, chorus, build, drop, breakdown): the last 4 s differ clearly in band levels from the 4 s before. `time` is when the part began; it is reported 4 to 5 s later, at most once every 8 s, and never on a steady groove. `strength` is how clear the change was. Unknown event types are ignored by both shows.

A bass return after a gap only counts as a drop once mid and high sounds follow within 0.3 s (about 0.2 s delay), so a lone deep hit before the drop is skipped. A part that gets far louder with no bass gap is a drop after 0.4 s. Slow songs near 88 BPM are no longer taken at 176 unless the bass pulses on every fast beat.

**Repetition, slow music and big moments.**
- A hit is a broadband onset well above the usual, or any drum hit that rises well above what the pattern did at the same place in the last 2 to 4 bars (a lone tom, crash or a fill's last hit, even when it is not loud overall). Strength is how far it stands out: under 0.4 small, 0.4 to 0.75 medium, over 0.75 big. At most one hit every 4 s (1.5 s for a hit 5 times above the pattern).
- An accent that comes back every 1, 2 or 4 bars at a similar size and loudness is part of the groove: after 3 occurrences it is no longer a hit until the pattern breaks (`repeat.js`). Such an accent is also never a drop.
- A drop needs contrast with the last 8 s: a build, a bass gap clearly longer than the usual ones (not gaps coming at a steady spacing), or much more energy. A louder part with no gap is only trusted after 10 s of the song. One drop per 16 s; a second sooner only with a build in between, or when song memory says one is due (6 s).
- Big moments in songs without EDM drops are drops too: a cut to silence (0.3 to 2.4 s after 6 s of sound) and back in on a bass hit; the first big bass note after 4 s or more of quiet (not after a build, not when it repeats); a sudden steady change of brightness and busyness at a similar level (a beat switch). Strength is by contrast.
- A mood holds for at least 2 bars (4 s with no tempo, at most 9 s) before it changes. Silence and drop come at once.
- A build-up (rising energy, brightness or density over 2 to 8 bars, with or without the bass leaving) is sensed after about 1 s of rising, then held and only ever rises until the drop, a cut, or until the energy has stayed under 60% of the build's peak for a whole bar. A short dip (a snare-roll gap, a filter sweep) does not end it. Rises that come back every bar in a repeating pattern are not builds.
- Tempo: range 60 to 190. A grooving song at 120 to 160 with busy hats whose bass pulse does not follow the fast beat is taken at half (68 rather than 136). A locked tempo ignores wobble under 1.5% and moves slowly; a jump to 3:2, 2:3, 4:3, 3:4 or an octave needs a fit 1.4 times better than the held tempo for 8 s (octaves 45 s) unless song memory knows the tempo. Real changes of tempo (not these ratios) are followed after about 2 s of clear evidence.
- `a.feedFrame(loudness, amplitudes[5])` runs the decision half of one analysis step from stored band amplitudes (no audio), for replaying a recorded song.

`a.onFrame = (frame) => {}` is an optional hook called once per analysis step (about 94 a second) with raw, un-levelled measurements:
`{ time, loud, bass, low, mid, high, air, onset, kick }`. `loud` and the bands are linear RMS, `onset` is the combined onset value fed to the tempo tracker, `kick` is the bass flux. The object may be reused, so receivers copy what they keep.

`note` marks the onset of a plucked or struck melodic note (guitar, piano, sitar, harmonium, synth lead). `pitch` maps MIDI 40 (E2) to 0 and 96 (C7) to 1, linear in semitones; `time` is the onset within 30 ms (reported about 50 ms later). Only onsets are sent, never held notes: up to 3 per onset (chords: the clearest) and at most 12 a second, and the same semitone is not repeated within 0.12 s. Method (`notes.js`): a cheap gate on the existing 2048-point spectrum adds up how much spectral peaks rose above the previous frame's neighbouring bins (so vibrato and held notes do not count); on an onset, two 4096-point spectra just after and just before it are subtracted, and the peaks of the difference are matched to harmonic series, which drums do not have. Drums and a steady sung vowel rarely fire. A tuned drum with clean harmonics (tabla) fires, and a bend, a fast run or a strummed chord is only partly right (chords: roughly half the pitches). Cost: about 0.1 ms per frame on average, 1 to 1.5 ms on the frame that analyses an onset.

Also exports `makeTrack({ bpm, rate, sections })`, the generated test music: returns `{ samples, rate, dropTimes, duration }`.
`sections` is an array of `['groove'|'breakdown'|'build'|'drop'|'silence'|'drums', bars]`; `drums` is the groove without bass notes. Tests synthesise plucked, struck and sung tones in `modules/listen/tests/notes-synth.js`.

## show

```js
const s = new Show({ count: 30, settings });
s.update({ strobeMode: 'full' });            // merge settings, any time
s.resize(count);
s.event(event);                              // from listen
s.pad('strobe', true|false); s.pad('blackout', true|false); s.pad('burst'); s.pad('drop');
s.dropDueIn(seconds | null, { biggest });    // song memory hint; biggest is undefined until the song is studied
const frame = s.render(time, music);         // music is the Analyser or anything shaped like it
// frame: { rgb: Float32Array(count*3) linear light 0..1 incl. strobe, strobe: 0..1 white share, effect: string, strobing: bool }
s.themes    // [{ id, name, colors: ['#rrggbb', ...] }]
s.looks     // [{ id, name, settings }]
```

Settings and defaults:

```js
{ style: 'concert', theme: 'neon', brightness: 0.8, energy: 0.6, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' }
```

Auto theme: `theme: 'auto'` is the last entry of `show.themes` (id `auto`; its colours are only what shows until it has picked). The server calls `show.autoTheme({ time, key, tags, system, moment })` every frame while the setting is `auto`; it returns null or a change `{ id, fade, reason, part }` (the show already applies it as a palette cross-fade; the server logs `reason`, e.g. `Theme sunset, Auto: R&B, soft`). All rules are tables in `show/auto-theme.js`: `GENRE_RULES` (genre tags to themes, first the song's tags, then `SYSTEM_THEMES` and `MOOD_THEMES`), `PART_THEMES` (per base theme: the theme for a calm part, a build and a drop) and `TIMING`. A song start picks the base theme (2 s fade; late genre tags may still choose it within 30 s). Later the part decides: calm before any drop = cooler, build = warmer, drop = more intense (0.5 s fade, at least 8 s after the last change), verse, chorus and breakdown (calm after a drop) = the base theme. A part must last 8 s and changes are at least 20 s apart. Silence changes nothing. Legacy ignores part changes (it shows the Auto swatch colours).

Ambient looks (`show/ambient/`): in mood `silence` every BaseSystem mixes one of `AMBIENT_LOOKS` (breathe, starfield, aurora, ember, tide; each `{ id, name, render(out, c, state) }`, 3 to 12% light, theme colours, no flashes) over its own picture: fade in about 3 s, a new look every 2 to 4 minutes of silence with an 8 s cross-fade, fade out within 0.3 s when music returns. `frame.effect` is the look's id. `AmbientLayer` (`ambient/index.js`) holds the timing. Legacy keeps its own `glow` silence look and does not use it.

`style`: `concert` (`show/concert`) or `legacy` (`show/legacy`, the show from 16 December 2026, locked by `legacy-lock.test.js`). `show/stage.js` picks one; both share one flash limiter.

`strobePattern`: an id from `STROBE_PATTERNS`; `custom` uses `strobeSteps`, 16 characters for one bar, `x` flash and `.` dark. Concert only.

`strobeShape`: `auto` (default), `full`, `split`, `segments`, `centre` or `random`; the list is `show.strobeShapes` (`STROBE_SHAPES`, `{ id, name }`) and the page should show it next to the pattern choice. A strobe run (Strobe pad, drop strobe, any pattern) flashes in that shape and keeps the beat lock of the pattern: flash k of the run is the same frame whatever the shape. `split` alternates halves, `segments` walks the quarters in beat order, `centre` alternates the middle half and the outer quarters, `random` picks a quarter at random, never the same twice in a row. The rest of the strip keeps the system's own look. `auto` chooses by section: the biggest drop and a held Strobe pad (outside a build-up) stay `full`, a build-up uses `segments`, a drop strobe uses `centre` (energy 0.7 or more) or `split`, a groove alternates `split` and `random`, and Club prefers `split` on drops. Legacy treats `auto` as `full` and only follows an explicit pick; Flow always uses `full`.

Partial flashes on hits (`BaseSystem.pulse(t, strength, { accent, zones, gap })`): strength below 0.4 flashes one quarter, 0.4 to 0.75 flashes half the strip (sides alternate), above 0.75 the whole strip (at most once a beat, otherwise half). A small flash never lands on the same quarter twice in a row. Concert flashes on `hit`, `kick`, `snare` and `clap` (a `hit` above 0.75 keeps its flame or bloom), Club on `hit`, `snare` and `clap` (at most half the strip), Drums only on top of a lone prominent kick or snare (strength 0.6 or more, no drum hit for two beats): kicks at the end quarters, snares at the centre quarters. Its everyday kicks, snares and hat sparks are unchanged. Flow never does it. Every flash passes the limiter; a partial flash counts for the quarters it covers, and Concert limits quarters while it flashes part of the strip. The server must pass `strobeShape` through its settings and add `strobeShapes: show.strobeShapes` to `hello` (the same way as `strobePatterns`).

Drums looks (`DRUM_LOOKS`): classic, swapped (kicks centre, snares ends), halves (right half swapped), walk (snares walk across four segments, hat sparks gather), drift (colour slowly moves through the theme), pump (dim base breathes on the bass, sparks gather). Each keeps the everyday kicks, snares and sparks. A look changes only on a bar line, when a `section` event or mood change is waiting or after 16 bars, at least 4 bars after the last change, never the one before and not any of the last three. It fades in over one bar.

`strobeMode`: `off` (white swells, at most 3 flashes a second), `soft` (4), `full` (10). The flash limiter is the final step of `render` and nothing may bypass it.

## leds

```js
LED_TYPES   // { ws2812b, sk6812, sk6812rgbw }: { id, name, channels: 3|4, microsPerLed, wledType }
typeFromWled(number)                      // 22 -> ws2812b, 30 -> sk6812rgbw, unknown RGB -> ws2812b
encode(frame, typeId, { whiteAndRgb }) -> Uint8Array   // linear light to bytes, 3 or 4 per LED
new DdpEncoder().packets(bytes, channels) -> Uint8Array[]   // sequence 1..15, push flag on last packet only
new Simulator(config).receive(packets) -> { rgb: Uint8Array(count*3), white: Uint8Array(count), milliamps, limited: 0..1, fps }
// config: { count, typeId, brightness: 0..255, maxMilliamps, milliampsPerLed }
```

The simulator decodes real DDP bytes and follows WLED 16.0.1's own arithmetic.

## wled

```js
const d = new WledDevice({ host, mac });  // EventEmitter
await d.connect()      // tries host, then scans the local /24 for the MAC or any WLED; emits 'status'
d.status               // { connected, host, name, version, count, typeId, brightness, maxMilliamps, milliampsPerLed, live, fps, signal, milliamps }
d.send(packets)        // UDP 4048, never queues, never throws
d.watchPixels(fn) / d.stopWatching()      // live pixels from WLED's web socket: fn(Uint8Array rgb)
await d.close()
```

Never changes any WLED setting.

## audio

```js
const c = new AudioCapture();   // EventEmitter: 'format' { rate, device }, 'samples' Float32Array, 'error' { message }, 'status', 'delay'
c.start(); c.stop();
c.setDelay({ on: true, seconds: 1.5 });   // seconds clamped to 0.5..3; takes effect at once, also across helper restarts
c.on('delay', ({ on, seconds, ready, input, output, problem }) => {});
```

Runs `helper.py` (PyAudioWPatch, WASAPI). Sends real-time zeros while the PC is silent and follows a change of default speakers. The engine rate can change at any `format`. `samples` are never delayed.

**Modes, chosen by the helper.**
- No cable: loopback of the default speakers, exactly as before; `problem` is "VB-CABLE isn't installed".
- VB-CABLE installed: the cable's sound ("CABLE Output") is always played on to the real speakers (the default output, or if that is a cable the first non-cable output; set `LIGHTSHOW_OUTPUT` to part of a name to choose), so nothing is ever lost. Both the cable and the speakers' loopback stay open, and the samples come from:
  - delay off: the speakers' loopback, exactly as without the cable (it hears the cable's sound too). A user playing straight to the speakers is never deaf.
  - delay on: the cable, which is ahead of the speakers. If the cable has been silent for max(3 s, delay + 0.5 s) while the speakers have sound, the loopback is used and `problem` is "Nothing is playing into CABLE Input, so lights aren't ahead of the music". As soon as the cable has sound it is used again. Switching opens nothing, keeps the sample clock running, and sends no `format` unless the rate differs.
- A change of default speakers is noticed within 2 s, even while music plays (read from the Windows device API, which changes nothing); both streams are then reopened.

**`delay` event.** Emitted on every change (and only then). `on`/`seconds` are what was asked for; `ready` is true only when the cable is found and playback to the speakers is running (delay on or off); `input`/`output` are the device names; `problem` is a short sentence or ''. Problems you can see: "VB-CABLE isn't installed"; "Couldn't play the cable's sound to the speakers (...); using the speakers' own sound" (playback failed, helper fell back to loopback);the "lights aren't ahead" sentence above; "The audio helper stopped; restarting it" / "The audio helper is not running" (from the Node side).

**How the delay is timed.** The helper keeps the cable's frames in a first-in-first-out line; the delay is the frames waiting divided by the rate. With the delay off the target is 40 ms. The cable and the speakers run on separate clocks, so every 10 ms playback callback compares a smoothed fill (about 1 s time constant) with the target and, if it is more than 3 ms off, drops or repeats one frame. That corrects up to 2000 ppm, ten times real drift. A change of seconds skips ahead (shorter) or goes quiet while the line refills (longer). Held sound is only in memory; nothing is stored or printed. Commands go to the helper as JSON lines on stdin: `{"type":"delay","on":true,"seconds":1.5}`.

**Measured.** A simulated hour with the two clocks 400 ppm apart in each direction and 2 ms callback jitter keeps the delay within about 5 ms (limit 20 ms); `tests/helper.test.js` runs five simulated minutes of this.

**Limits.** The speakers must run at the cable's sample rate (both 48000 Hz by default); otherwise the helper falls back to loopback and says so. With delay on, the loopback also hears the delayed playback, so the fallback waits for the cable to be silent longer than the delay.

## songs

```js
const n = new NowPlaying();     // EventEmitter 'change'; n.current = { key, title, artist, duration, position, playing } | null
n.positionAt(Date.now())        // seconds, or null if unknown
const m = new SongMemory(file);
m.recordDrop(key, position, { manual }); m.removeDropNear(key, position); m.recordTempo(key, bpm);
m.get(key)                      // { bpm, plays, drops: [{ at, seen, manual }] } | null
m.nextDrop(key, position)       // { in: seconds } | null, including drops up to 0.4 s ago
```

Song data stays on this PC in `data/`.

`m.saveMap(key, map)` stores a song map from `refine`. `m.get(key).map` returns it. When a map exists, `nextDrop` uses the map's drops plus manual drops, minus rejected ones, instead of live-detected drops. A map only replaces an older one if its `coverage` is at least 90% of the old map's.

## refine

```js
const r = new SongRecorder();
r.add(frame, position);       // a listen frame plus the song position in seconds; ignored if position is null
r.coverage(duration)          // 0..1 share of the song heard
r.clear();
const map = refineSong(r, duration);   // null if under 60% was heard
// map: { version: 1, duration, coverage, bpm, beats: { first, period } | null, drops: [{ at, strength }],
//        sections: [{ from, to, kind: 'quiet'|'calm'|'groove'|'build'|'drop' }], energy: [0..1, one per second] }
```

Keeps measurements in memory only. It never stores audio.

### System configs and sliders

Each light system is one file, `modules/show/systems/<id>/config.js`, with this default export (`systems/index.js` imports them; `<id>/index.js` just re-exports it). Auto is the chooser, not a system, so it is `modules/pick/config.js` (`pick.AUTO_CONFIG`), the same shape, and is not in `SYSTEMS`.

```
{ id, name, description,
  kind: 'dependent' | 'independent',   // dependent: on BaseSystem and the shared effects, strobe, limiter, themes. independent: its own engine (Legacy, Auto)
  patterns,                             // plays the shared strobe patterns
  sliders: [{ id, label, min, max, step, default, hint }],
  create(options),                      // options: { count, settings, limiter, sliders }
  look: { effects: [ids from effects.js], strobe: { hits } } }   // dependent only, instead of create
```

A dependent config with `look` and no `create` is played by `ConfigSystem` (`systems/config-system.js`): the listed effects, one per song part in turn, pads, drops, automatic strobe and limiter from `BaseSystem`; `strobe.hits` flashes part of the strip on kicks, snares and hits. `systems/_template/config.js` is a commented copy-me example and is not listed.

Slider values reach a system as `options.sliders` (`{ id: number }`) and later through `setSliders(values)`; in code, `this.slider(id, fallback)` (BaseSystem and LegacyShow), where `fallback` is the number the code always used. At every default the output is identical to before (Concert and Legacy fingerprint tests). `Show` takes `{ sliders: { [systemId]: values } }` and has `show.setSliders(systemId, values)`; `show.systems` entries carry `kind` and `sliders`. `systems/sliders.js` has `sliderDefaults(config)` and `cleanSliders(config, values)` (unknown ids dropped, values clamped to min and max). Sliders now: Concert `bigHit`, `accentEvery`; Drums `lookBars`, `sparks`; Club `strobeShare` (never above the flash limit), `beam`; Flow `drift`, `swell`; Legacy `burstLength`, `accentGap`; Auto `switchGap`, `margin`, `calmFor`, `genreTrust` (they set weights on one `Picker` through `picker.setSliders`, never the shared `WEIGHTS`).

## server

`node main.js` serves `http://127.0.0.1:4100`. Port and device live in `data/settings.json`.

WebSocket `/live`, messages from server:
- JSON `{ type: 'hello', settings, themes, presets, systems, auto, systemSliders, teachSongs, defaults, version, effects, strobePatterns, strobeShapes, phone, isPhone, log }`. `systems` is `[{ id, name, description, patterns, kind, sliders }]`, `auto` is `{ name, kind, sliders }`, `systemSliders` is `{ [systemId | 'auto']: { [sliderId]: number } }` (only values that were set; the rest are the slider's `default`). `defaults` is what each setting resets to: `{ show: { ...SHOW_DEFAULTS }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds }, powerLimit: 0 }`. `version` is `package.json` version plus the short git commit read once at start, e.g. `2.0.0+63bbdbc` (`+dirty` when files changed, `unknown` without git); the `---- Started` line of `data/event-log.txt` begins with it.
- JSON `{ type: 'sliders', systemSliders }` when a slider changes
- JSON `{ type: 'state', bpm, confidence, locked, beat, moment, build, levels, effect, strobing, song, wled, sim, audio, rate, phone }` 10 times a second
- JSON `{ type: 'event', event }` for drops and hits; `{ type: 'settings', settings }` on change
- Binary: byte 0 is the view (1 planned, 2 simulated, 3 real ESP32, 4 LedFx), then RGB bytes

Messages from page, all JSON:
- `{ type: 'set', settings }`, `{ type: 'pad', pad, on }`, `{ type: 'tap' }`, `{ type: 'notDrop' }`
- `{ type: 'sim', typeId | null }` (null follows the device), `{ type: 'output', on }`, `{ type: 'watch', on }`
- `{ type: 'slider', system, id, value }` sets one slider (`system` is a system id or `'auto'`); the server clamps it to the config's min and max, ignores unknown ids, saves it in `settings.json` as `systemSliders`, and broadcasts `sliders`
- `{ type: 'teachSongs', on }`: when off (the default), pads (Drop, "that wasn't a drop") still play live but nothing is written to `data/songs.json`; automatic detection and the Remember button are unchanged. `state.teachSongs` is the current value
- `{ type: 'phone', on }` (PC page only)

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

## airplay

`modules/airplay/index.js` runs UxPlay (an AirPlay audio receiver, built outside the repo under `C:\Users\user\.tools\uxplay`) as a child process. `paths.js` holds the exe and its DLL folder; the DLL folder goes on the child's PATH only. `new AirPlay({ on, name })`: `setOn(bool)`, `setName(name)`, `start()` (after the app is up), `stop()` (app exit, `taskkill /T`), `info()` = `{ on, name, status, device, problem, exe, installed }`. status is off, starting, ready, playing, error or missing. A crash restarts with backoff (2, 5, 15, 30 s). Events: `status`, `log` (lines for the event log). Saved as `airplay: { on, name }` in `settings.json`. Message `{ type: 'airplay', on }` (PC only); `airplay` is in `hello` and in each `state` for the PC page only. UxPlay prints nothing when a sender leaves, so "playing from <device>" stays until a lost-connection line or a restart.

## LedFx comparison (testing only)

- `modules/server/guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it with our simulator, using the same LED count, type and power limits as our strip. It never reaches the ESP32.
- `state.ledfx` is `{ active, fps, milliamps }`. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives outside the project in `C:\Users\user\.tools\ledfx`, with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Do not add the real ESP32 to it without deciding on one.

Small drops (`drop` event with `size: 'small'`; no size or `'big'` is a normal drop, and Legacy ignores size): `BaseSystem.smallDrop(t, strength)` keeps the system's picture running, dims it by 65% and mixes an ambient look (`smallAmbient`, 0.5 s in, 0.7 s out) under it. On top, one partial flash per beat on the beat grid: halves left and right in turn, or quarters in turn from strength 0.5, for 1 bar (2 bars from strength 0.7). Flashes pass the limiter per quarter and whole strip at the owner's strobe mode; with strobe Off they are soft swells. It does not change the song part (colour), the theme or the mood, never lights the whole strip, and is ignored during a strobe run, a held pad, blackout or silence. Other hit flashes (`pulse`) pause while it plays. A big drop ends it. Flow has no partial flashes, so it only gets the ambient dim.
Plain JavaScript ES modules on Node 24, no build step, no TypeScript. Each module is a folder in `modules/` with one public entry, `index.js`. Other modules import only that entry. Tests sit in the module's `tests/*.test.js` and use `node:test`. The only npm dependency is `ws`, used by `server`.

**Browser-safe** modules (`listen`, `show`, `leds`, `refine`) also run in iPhone Safari: no Node built-ins, no `Buffer`, no globals that Safari lacks.

| Module | Job | Runs in |
|---|---|---|
| `listen` | Audio samples to levels, beats, tempo and moments | PC + Safari |
| `show` | Musical events to LED colours, strobe, flash limit | PC + Safari |
| `leds` | LED types, DDP packets, ESP32 simulator | PC + Safari |
| `wled` | Talk to the real ESP32 | PC |
| `audio` | Capture PC sound | PC |
| `songs` | Now playing and song memory | PC |
| `refine` | Studies a whole song after it plays and makes its song map | PC + Safari |
| `server` | Joins modules, control API, page hosting, PIN | PC |
| `web` | Control page (static files) | Browser |

Data flow: `audio -> listen -> show -> leds -> wled`, with `songs` hinting `show`/`listen`, and `server` joining them.

All times are seconds. "Audio time" is samples received divided by sample rate. Levels are 0 to 1.

## listen

```js
const a = new Analyser(sampleRate);
a.sensitivity = 0.5;       // 0..1, higher finds more drops
a.expectDrop = false;      // true when song memory says a drop is due now
const events = a.push(Float32Array mono);   // any length
a.time                     // audio time
a.levels                   // { bass, low, mid, high, air } each 0..1, auto-levelled
a.moment                   // 'silence' | 'calm' | 'groove' | 'build' | 'drop'
a.build                    // 0..1 build-up progress
a.tempo.bpm, a.tempo.period, a.tempo.confidence, a.tempo.locked
a.tempo.beatAt(time)       // fractional beat number; whole numbers are on the beat, multiples of 4 start a bar
a.tempo.setManual(bpm, time)  // from tap tempo; holds for 60 s
// events: { type: 'kick'|'snare'|'hat'|'hit'|'drop'|'section', time, strength: 0..1 }
// events: { type: 'note', time, pitch: 0..1, strength: 0..1 }   plucked or struck melodic notes
a.noteDetection = true;    // false switches the note detector off
```

`section` marks the start of a new song part (verse, chorus, build, drop, breakdown): the last 4 s differ clearly in band levels from the 4 s before. `time` is when the part began; it is reported 4 to 5 s later, at most once every 8 s, and never on a steady groove. `strength` is how clear the change was. Unknown event types are ignored by both shows.

A bass return after a gap only counts as a drop once mid and high sounds follow within 0.3 s (about 0.2 s delay), so a lone deep hit before the drop is skipped. A part that gets far louder with no bass gap is a drop after 0.4 s. Slow songs near 88 BPM are no longer taken at 176 unless the bass pulses on every fast beat.

**Repetition, slow music and big moments.**
- A hit is a broadband onset well above the usual, or any drum hit that rises well above what the pattern did at the same place in the last 2 to 4 bars (a lone tom, crash or a fill's last hit, even when it is not loud overall). Strength is how far it stands out: under 0.4 small, 0.4 to 0.75 medium, over 0.75 big. At most one hit every 4 s (1.5 s for a hit 5 times above the pattern).
- An accent that comes back every 1, 2 or 4 bars at a similar size and loudness is part of the groove: after 3 occurrences it is no longer a hit until the pattern breaks (`repeat.js`). Such an accent is also never a drop.
- A drop needs contrast with the last 8 s: a build, a bass gap clearly longer than the usual ones (not gaps coming at a steady spacing), or much more energy. A louder part with no gap is only trusted after 10 s of the song. Spacing and size of drops: see "Drop size" below.
- Big moments in songs without EDM drops are drops too: a cut to silence (0.3 to 2.4 s after 6 s of sound) and back in on a bass hit; the first big bass note after 4 s or more of quiet (not after a build, not when it repeats); a sudden steady change of brightness and busyness at a similar level (a beat switch). Strength is by contrast.
- A mood holds for at least 2 bars (4 s with no tempo, at most 9 s) before it changes. Silence and drop come at once.
- A build-up (rising energy, brightness or density over 2 to 8 bars, with or without the bass leaving) is sensed after about 1 s of rising, then held and only ever rises until the drop, a cut, or until the energy has stayed under 60% of the build's peak for a whole bar. A short dip (a snare-roll gap, a filter sweep) does not end it. Rises that come back every bar in a repeating pattern are not builds.
- Tempo: range 60 to 190. A grooving song at 120 to 160 with busy hats whose bass pulse does not follow the fast beat is taken at half (68 rather than 136). A locked tempo ignores wobble under 1.5% and moves slowly; a jump to 3:2, 2:3, 4:3, 3:4 or an octave needs a fit 1.4 times better than the held tempo for 8 s (octaves 45 s) unless song memory knows the tempo. Real changes of tempo (not these ratios) are followed after about 2 s of clear evidence.
- **Drop size.** A `drop` event carries `size: 'big' | 'small'`; no `size` means big. A big drop follows a real build (4 bars or more), a bass gap, or a clear lift, is clearly louder or fuller than the last 8 s, is 8 bars after the last big drop (or sooner after a build of its own and at least as strong), and does not come in the first 10 s without a build. A small drop is a beat cut and return (1 beat or more of silence), an 808 or low-bass moment after a quiet part of 4 bars or more, or a beat switch without a big lift; its strength is at most 0.6, and a small drop is never within 4 s of another drop. `Mood drop` (and the build reset) follow big drops only.
- **Builds.** A build is not sensed in the first 10 s of sound. It is held while the rise goes on, and released after 16 bars or 30 s, when the rise (level, brightness or busyness) has stopped for 2 bars, or when the energy has stayed under 60% of the peak for a bar; the mood then goes back to groove, and no new build starts until the rise has gone away. After a long build a drop only needs to be a little above the build's level (surge ratio x0.55, 1.1 x the last 8 s), and a riser that stops while the kick carries on at the same level is itself the drop (about 0.3 s later).
- `a.feedFrame(loudness, amplitudes[5])` runs the decision half of one analysis step from stored band amplitudes (no audio), for replaying a recorded song.

`a.onFrame = (frame) => {}` is an optional hook called once per analysis step (about 94 a second) with raw, un-levelled measurements:
`{ time, loud, bass, low, mid, high, air, onset, kick }`. `loud` and the bands are linear RMS, `onset` is the combined onset value fed to the tempo tracker, `kick` is the bass flux. The object may be reused, so receivers copy what they keep.

`note` marks the onset of a plucked or struck melodic note (guitar, piano, sitar, harmonium, synth lead). `pitch` maps MIDI 40 (E2) to 0 and 96 (C7) to 1, linear in semitones; `time` is the onset within 30 ms (reported about 50 ms later). Only onsets are sent, never held notes: up to 3 per onset (chords: the clearest) and at most 12 a second, and the same semitone is not repeated within 0.12 s. Method (`notes.js`): a cheap gate on the existing 2048-point spectrum adds up how much spectral peaks rose above the previous frame's neighbouring bins (so vibrato and held notes do not count); on an onset, two 4096-point spectra just after and just before it are subtracted, and the peaks of the difference are matched to harmonic series, which drums do not have. Drums and a steady sung vowel rarely fire. A tuned drum with clean harmonics (tabla) fires, and a bend, a fast run or a strummed chord is only partly right (chords: roughly half the pitches). Cost: about 0.1 ms per frame on average, 1 to 1.5 ms on the frame that analyses an onset.

Also exports `makeTrack({ bpm, rate, sections })`, the generated test music: returns `{ samples, rate, dropTimes, duration }`.
`sections` is an array of `['groove'|'breakdown'|'build'|'drop'|'silence'|'drums', bars]`; `drums` is the groove without bass notes. Tests synthesise plucked, struck and sung tones in `modules/listen/tests/notes-synth.js`.

## show

```js
const s = new Show({ count: 30, settings });
s.update({ strobeMode: 'full' });            // merge settings, any time
s.resize(count);
s.event(event);                              // from listen
s.pad('strobe', true|false); s.pad('blackout', true|false); s.pad('burst'); s.pad('drop');
s.dropDueIn(seconds | null, { biggest });    // song memory hint; biggest is undefined until the song is studied
const frame = s.render(time, music);         // music is the Analyser or anything shaped like it
// frame: { rgb: Float32Array(count*3) linear light 0..1 incl. strobe, strobe: 0..1 white share, effect: string, strobing: bool }
s.themes    // [{ id, name, colors: ['#rrggbb', ...] }]
s.looks     // [{ id, name, settings }]
```

Settings and defaults:

```js
{ style: 'concert', theme: 'neon', brightness: 0.8, energy: 0.6, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' }
```

`style`: `concert` (`show/concert`) or `legacy` (`show/legacy`, the show from 16 December 2026, locked by `legacy-lock.test.js`). `show/stage.js` picks one; both share one flash limiter.

`strobePattern`: an id from `STROBE_PATTERNS`; `custom` uses `strobeSteps`, 16 characters for one bar, `x` flash and `.` dark. Concert only.

`strobeShape`: `auto` (default), `full`, `split`, `segments`, `centre` or `random`; the list is `show.strobeShapes` (`STROBE_SHAPES`, `{ id, name }`) and the page should show it next to the pattern choice. A strobe run (Strobe pad, drop strobe, any pattern) flashes in that shape and keeps the beat lock of the pattern: flash k of the run is the same frame whatever the shape. `split` alternates halves, `segments` walks the quarters in beat order, `centre` alternates the middle half and the outer quarters, `random` picks a quarter at random, never the same twice in a row. The rest of the strip keeps the system's own look. `auto` chooses by section: the biggest drop and a held Strobe pad (outside a build-up) stay `full`, a build-up uses `segments`, a drop strobe uses `centre` (energy 0.7 or more) or `split`, a groove alternates `split` and `random`, and Club prefers `split` on drops. Legacy treats `auto` as `full` and only follows an explicit pick; Flow always uses `full`.

Partial flashes on hits (`BaseSystem.pulse(t, strength, { accent, zones, gap })`): strength below 0.4 flashes one quarter, 0.4 to 0.75 flashes half the strip (sides alternate), above 0.75 the whole strip (at most once a beat, otherwise half). A small flash never lands on the same quarter twice in a row. Concert flashes on `hit`, `kick`, `snare` and `clap` (a `hit` above 0.75 keeps its flame or bloom), Club on `hit`, `snare` and `clap` (at most half the strip), Drums only on top of a lone prominent kick or snare (strength 0.6 or more, no drum hit for two beats): kicks at the end quarters, snares at the centre quarters. Its everyday kicks, snares and hat sparks are unchanged. Flow never does it. Every flash passes the limiter; a partial flash counts for the quarters it covers, and Concert limits quarters while it flashes part of the strip. The server must pass `strobeShape` through its settings and add `strobeShapes: show.strobeShapes` to `hello` (the same way as `strobePatterns`).

Drums looks (`DRUM_LOOKS`): classic, swapped (kicks centre, snares ends), halves (right half swapped), walk (snares walk across four segments, hat sparks gather), drift (colour slowly moves through the theme), pump (dim base breathes on the bass, sparks gather). Each keeps the everyday kicks, snares and sparks. A look changes only on a bar line, when a `section` event or mood change is waiting or after 16 bars, at least 4 bars after the last change, never the one before and not any of the last three. It fades in over one bar.

`strobeMode`: `off` (white swells, at most 3 flashes a second), `soft` (4), `full` (10). The flash limiter is the final step of `render` and nothing may bypass it.

## leds

```js
LED_TYPES   // { ws2812b, sk6812, sk6812rgbw }: { id, name, channels: 3|4, microsPerLed, wledType }
typeFromWled(number)                      // 22 -> ws2812b, 30 -> sk6812rgbw, unknown RGB -> ws2812b
encode(frame, typeId, { whiteAndRgb }) -> Uint8Array   // linear light to bytes, 3 or 4 per LED
new DdpEncoder().packets(bytes, channels) -> Uint8Array[]   // sequence 1..15, push flag on last packet only
new Simulator(config).receive(packets) -> { rgb: Uint8Array(count*3), white: Uint8Array(count), milliamps, limited: 0..1, fps }
// config: { count, typeId, brightness: 0..255, maxMilliamps, milliampsPerLed }
```

The simulator decodes real DDP bytes and follows WLED 16.0.1's own arithmetic.

## wled

```js
const d = new WledDevice({ host, mac });  // EventEmitter
await d.connect()      // tries host, then scans the local /24 for the MAC or any WLED; emits 'status'
d.status               // { connected, host, name, version, count, typeId, brightness, maxMilliamps, milliampsPerLed, live, fps, signal, milliamps }
d.send(packets)        // UDP 4048, never queues, never throws
d.watchPixels(fn) / d.stopWatching()      // live pixels from WLED's web socket: fn(Uint8Array rgb)
await d.close()
```

Never changes any WLED setting.

## audio

```js
const c = new AudioCapture();   // EventEmitter: 'format' { rate, device }, 'samples' Float32Array, 'error' { message }, 'status', 'delay'
c.start(); c.stop();
c.setDelay({ on: true, seconds: 1.5 });   // seconds clamped to 0.5..3; takes effect at once, also across helper restarts
c.on('delay', ({ on, seconds, ready, input, output, problem }) => {});
```

Runs `helper.py` (PyAudioWPatch, WASAPI). Sends real-time zeros while the PC is silent and follows a change of default speakers. The engine rate can change at any `format`. `samples` are never delayed.

**Modes, chosen by the helper.**
- No cable: loopback of the default speakers, exactly as before; `problem` is "VB-CABLE isn't installed".
- VB-CABLE installed: the cable's sound ("CABLE Output") is always played on to the real speakers (the default output, or if that is a cable the first non-cable output; set `LIGHTSHOW_OUTPUT` to part of a name to choose), so nothing is ever lost. Both the cable and the speakers' loopback stay open, and the samples come from:
  - delay off: the speakers' loopback, exactly as without the cable (it hears the cable's sound too). A user playing straight to the speakers is never deaf.
  - delay on: the cable, which is ahead of the speakers. If the cable has been silent for max(3 s, delay + 0.5 s) while the speakers have sound, the loopback is used and `problem` is "Nothing is playing into CABLE Input, so lights aren't ahead of the music". As soon as the cable has sound it is used again. Switching opens nothing, keeps the sample clock running, and sends no `format` unless the rate differs.
- A change of default speakers is noticed within 2 s, even while music plays (read from the Windows device API, which changes nothing); both streams are then reopened.

**`delay` event.** Emitted on every change (and only then). `on`/`seconds` are what was asked for; `ready` is true only when the cable is found and playback to the speakers is running (delay on or off); `input`/`output` are the device names; `problem` is a short sentence or ''. Problems you can see: "VB-CABLE isn't installed"; "Couldn't play the cable's sound to the speakers (...); using the speakers' own sound" (playback failed, helper fell back to loopback);the "lights aren't ahead" sentence above; "The audio helper stopped; restarting it" / "The audio helper is not running" (from the Node side).

**How the delay is timed.** The helper keeps the cable's frames in a first-in-first-out line; the delay is the frames waiting divided by the rate. With the delay off the target is 40 ms. The cable and the speakers run on separate clocks, so every 10 ms playback callback compares a smoothed fill (about 1 s time constant) with the target and, if it is more than 3 ms off, drops or repeats one frame. That corrects up to 2000 ppm, ten times real drift. A change of seconds skips ahead (shorter) or goes quiet while the line refills (longer). Held sound is only in memory; nothing is stored or printed. Commands go to the helper as JSON lines on stdin: `{"type":"delay","on":true,"seconds":1.5}`.

**Measured.** A simulated hour with the two clocks 400 ppm apart in each direction and 2 ms callback jitter keeps the delay within about 5 ms (limit 20 ms); `tests/helper.test.js` runs five simulated minutes of this.

**Limits.** The speakers must run at the cable's sample rate (both 48000 Hz by default); otherwise the helper falls back to loopback and says so. With delay on, the loopback also hears the delayed playback, so the fallback waits for the cable to be silent longer than the delay.

## songs

```js
const n = new NowPlaying();     // EventEmitter 'change'; n.current = { key, title, artist, duration, position, playing } | null
n.positionAt(Date.now())        // seconds, or null if unknown
const m = new SongMemory(file);
m.recordDrop(key, position, { manual }); m.removeDropNear(key, position); m.recordTempo(key, bpm);
m.get(key)                      // { bpm, plays, drops: [{ at, seen, manual }] } | null
m.nextDrop(key, position)       // { in: seconds } | null, including drops up to 0.4 s ago
```

Song data stays on this PC in `data/`.

`m.saveMap(key, map)` stores a song map from `refine`. `m.get(key).map` returns it. When a map exists, `nextDrop` uses the map's drops plus manual drops, minus rejected ones, instead of live-detected drops. A map only replaces an older one if its `coverage` is at least 90% of the old map's.

## refine

```js
const r = new SongRecorder();
r.add(frame, position);       // a listen frame plus the song position in seconds; ignored if position is null
r.coverage(duration)          // 0..1 share of the song heard
r.clear();
const map = refineSong(r, duration);   // null if under 60% was heard
// map: { version: 1, duration, coverage, bpm, beats: { first, period } | null, drops: [{ at, strength }],
//        sections: [{ from, to, kind: 'quiet'|'calm'|'groove'|'build'|'drop' }], energy: [0..1, one per second] }
```

Keeps measurements in memory only. It never stores audio.

### System configs and sliders

Each light system is one file, `modules/show/systems/<id>/config.js`, with this default export (`systems/index.js` imports them; `<id>/index.js` just re-exports it). Auto is the chooser, not a system, so it is `modules/pick/config.js` (`pick.AUTO_CONFIG`), the same shape, and is not in `SYSTEMS`.

```
{ id, name, description,
  kind: 'dependent' | 'independent',   // dependent: on BaseSystem and the shared effects, strobe, limiter, themes. independent: its own engine (Legacy, Auto)
  patterns,                             // plays the shared strobe patterns
  sliders: [{ id, label, min, max, step, default, hint }],
  create(options),                      // options: { count, settings, limiter, sliders }
  look: { effects: [ids from effects.js], strobe: { hits } } }   // dependent only, instead of create
```

A dependent config with `look` and no `create` is played by `ConfigSystem` (`systems/config-system.js`): the listed effects, one per song part in turn, pads, drops, automatic strobe and limiter from `BaseSystem`; `strobe.hits` flashes part of the strip on kicks, snares and hits. `systems/_template/config.js` is a commented copy-me example and is not listed.

Slider values reach a system as `options.sliders` (`{ id: number }`) and later through `setSliders(values)`; in code, `this.slider(id, fallback)` (BaseSystem and LegacyShow), where `fallback` is the number the code always used. At every default the output is identical to before (Concert and Legacy fingerprint tests). `Show` takes `{ sliders: { [systemId]: values } }` and has `show.setSliders(systemId, values)`; `show.systems` entries carry `kind` and `sliders`. `systems/sliders.js` has `sliderDefaults(config)` and `cleanSliders(config, values)` (unknown ids dropped, values clamped to min and max). Sliders now: Concert `bigHit`, `accentEvery`; Drums `lookBars`, `sparks`; Club `strobeShare` (never above the flash limit), `beam`; Flow `drift`, `swell`; Legacy `burstLength`, `accentGap`; Auto `switchGap`, `margin`, `calmFor`, `genreTrust` (they set weights on one `Picker` through `picker.setSliders`, never the shared `WEIGHTS`).

## server

`node main.js` serves `http://127.0.0.1:4100`. Port and device live in `data/settings.json`.

WebSocket `/live`, messages from server:
- JSON `{ type: 'hello', settings, themes, presets, systems, auto, systemSliders, teachSongs, defaults, version, effects, strobePatterns, strobeShapes, phone, isPhone, log }`. `systems` is `[{ id, name, description, patterns, kind, sliders }]`, `auto` is `{ name, kind, sliders }`, `systemSliders` is `{ [systemId | 'auto']: { [sliderId]: number } }` (only values that were set; the rest are the slider's `default`). `defaults` is what each setting resets to: `{ show: { ...SHOW_DEFAULTS }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds }, powerLimit: 0 }`. `version` is `package.json` version plus the short git commit read once at start, e.g. `2.0.0+63bbdbc` (`+dirty` when files changed, `unknown` without git); the `---- Started` line of `data/event-log.txt` begins with it.
- JSON `{ type: 'sliders', systemSliders }` when a slider changes
- JSON `{ type: 'state', bpm, confidence, locked, beat, moment, build, levels, effect, strobing, song, wled, sim, audio, rate, phone }` 10 times a second
- JSON `{ type: 'event', event }` for drops and hits; `{ type: 'settings', settings }` on change
- Binary: byte 0 is the view (1 planned, 2 simulated, 3 real ESP32, 4 LedFx), then RGB bytes

Messages from page, all JSON:
- `{ type: 'set', settings }`, `{ type: 'pad', pad, on }`, `{ type: 'tap' }`, `{ type: 'notDrop' }`
- `{ type: 'sim', typeId | null }` (null follows the device), `{ type: 'output', on }`, `{ type: 'watch', on }`
- `{ type: 'slider', system, id, value }` sets one slider (`system` is a system id or `'auto'`); the server clamps it to the config's min and max, ignores unknown ids, saves it in `settings.json` as `systemSliders`, and broadcasts `sliders`
- `{ type: 'teachSongs', on }`: when off (the default), pads (Drop, "that wasn't a drop") still play live but nothing is written to `data/songs.json`; automatic detection and the Remember button are unchanged. `state.teachSongs` is the current value
- `{ type: 'phone', on }` (PC page only)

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

## LedFx comparison (testing only)

- `modules/server/guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it with our simulator, using the same LED count, type and power limits as our strip. It never reaches the ESP32.
- `state.ledfx` is `{ active, fps, milliamps }`. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives outside the project in `C:\Users\user\.tools\ledfx`, with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Do not add the real ESP32 to it without deciding on one.
# Module contracts

Plain JavaScript ES modules on Node 24, no build step, no TypeScript. Each module is a folder in `modules/` with one public entry, `index.js`. Other modules import only that entry. Tests sit in the module's `tests/*.test.js` and use `node:test`. The only npm dependency is `ws`, used by `server`.

**Browser-safe** modules (`listen`, `show`, `leds`, `refine`) also run in iPhone Safari: no Node built-ins, no `Buffer`, no globals that Safari lacks.

| Module | Job | Runs in |
|---|---|---|
| `listen` | Audio samples to levels, beats, tempo and moments | PC + Safari |
| `show` | Musical events to LED colours, strobe, flash limit | PC + Safari |
| `leds` | LED types, DDP packets, ESP32 simulator | PC + Safari |
| `wled` | Talk to the real ESP32 | PC |
| `audio` | Capture PC sound | PC |
| `songs` | Now playing and song memory | PC |
| `refine` | Studies a whole song after it plays and makes its song map | PC + Safari |
| `server` | Joins modules, control API, page hosting, PIN | PC |
| `web` | Control page (static files) | Browser |

Data flow: `audio -> listen -> show -> leds -> wled`, with `songs` hinting `show`/`listen`, and `server` joining them.

All times are seconds. "Audio time" is samples received divided by sample rate. Levels are 0 to 1.

## listen

```js
const a = new Analyser(sampleRate);
a.sensitivity = 0.5;       // 0..1, higher finds more drops
a.expectDrop = false;      // true when song memory says a drop is due now
const events = a.push(Float32Array mono);   // any length
a.time                     // audio time
a.levels                   // { bass, low, mid, high, air } each 0..1, auto-levelled
a.moment                   // 'silence' | 'calm' | 'groove' | 'build' | 'drop'
a.build                    // 0..1 build-up progress
a.tempo.bpm, a.tempo.period, a.tempo.confidence, a.tempo.locked
a.tempo.beatAt(time)       // fractional beat number; whole numbers are on the beat, multiples of 4 start a bar
a.tempo.setManual(bpm, time)  // from tap tempo; holds for 60 s
// events: { type: 'kick'|'snare'|'hat'|'hit'|'drop'|'section', time, strength: 0..1 }
// events: { type: 'note', time, pitch: 0..1, strength: 0..1 }   plucked or struck melodic notes
a.noteDetection = true;    // false switches the note detector off
```

`section` marks the start of a new song part (verse, chorus, build, drop, breakdown): the last 4 s differ clearly in band levels from the 4 s before. `time` is when the part began; it is reported 4 to 5 s later, at most once every 8 s, and never on a steady groove. `strength` is how clear the change was. Unknown event types are ignored by both shows.

A bass return after a gap only counts as a drop once mid and high sounds follow within 0.3 s (about 0.2 s delay), so a lone deep hit before the drop is skipped. A part that gets far louder with no bass gap is a drop after 0.4 s. Slow songs near 88 BPM are no longer taken at 176 unless the bass pulses on every fast beat.

**Repetition, slow music and big moments.**
- A hit is a broadband onset well above the usual, or any drum hit that rises well above what the pattern did at the same place in the last 2 to 4 bars (a lone tom, crash or a fill's last hit, even when it is not loud overall). Strength is how far it stands out: under 0.4 small, 0.4 to 0.75 medium, over 0.75 big. At most one hit every 4 s (1.5 s for a hit 5 times above the pattern).
- An accent that comes back every 1, 2 or 4 bars at a similar size and loudness is part of the groove: after 3 occurrences it is no longer a hit until the pattern breaks (`repeat.js`). Such an accent is also never a drop.
- A drop needs contrast with the last 8 s: a build, a bass gap clearly longer than the usual ones (not gaps coming at a steady spacing), or much more energy. A louder part with no gap is only trusted after 10 s of the song. One drop per 16 s; a second sooner only with a build in between, or when song memory says one is due (6 s).
- Big moments in songs without EDM drops are drops too: a cut to silence (0.3 to 2.4 s after 6 s of sound) and back in on a bass hit; the first big bass note after 4 s or more of quiet (not after a build, not when it repeats); a sudden steady change of brightness and busyness at a similar level (a beat switch). Strength is by contrast.
- A mood holds for at least 2 bars (4 s with no tempo, at most 9 s) before it changes. Silence and drop come at once.
- A build-up (rising energy, brightness or density over 2 to 8 bars, with or without the bass leaving) is sensed after about 1 s of rising, then held and only ever rises until the drop, a cut, or until the energy has stayed under 60% of the build's peak for a whole bar. A short dip (a snare-roll gap, a filter sweep) does not end it. Rises that come back every bar in a repeating pattern are not builds.
- Tempo: range 60 to 190. A grooving song at 120 to 160 with busy hats whose bass pulse does not follow the fast beat is taken at half (68 rather than 136). A locked tempo ignores wobble under 1.5% and moves slowly; a jump to 3:2, 2:3, 4:3, 3:4 or an octave needs a fit 1.4 times better than the held tempo for 8 s (octaves 45 s) unless song memory knows the tempo. Real changes of tempo (not these ratios) are followed after about 2 s of clear evidence.
- `a.feedFrame(loudness, amplitudes[5])` runs the decision half of one analysis step from stored band amplitudes (no audio), for replaying a recorded song.

`a.onFrame = (frame) => {}` is an optional hook called once per analysis step (about 94 a second) with raw, un-levelled measurements:
`{ time, loud, bass, low, mid, high, air, onset, kick }`. `loud` and the bands are linear RMS, `onset` is the combined onset value fed to the tempo tracker, `kick` is the bass flux. The object may be reused, so receivers copy what they keep.

`note` marks the onset of a plucked or struck melodic note (guitar, piano, sitar, harmonium, synth lead). `pitch` maps MIDI 40 (E2) to 0 and 96 (C7) to 1, linear in semitones; `time` is the onset within 30 ms (reported about 50 ms later). Only onsets are sent, never held notes: up to 3 per onset (chords: the clearest) and at most 12 a second, and the same semitone is not repeated within 0.12 s. Method (`notes.js`): a cheap gate on the existing 2048-point spectrum adds up how much spectral peaks rose above the previous frame's neighbouring bins (so vibrato and held notes do not count); on an onset, two 4096-point spectra just after and just before it are subtracted, and the peaks of the difference are matched to harmonic series, which drums do not have. Drums and a steady sung vowel rarely fire. A tuned drum with clean harmonics (tabla) fires, and a bend, a fast run or a strummed chord is only partly right (chords: roughly half the pitches). Cost: about 0.1 ms per frame on average, 1 to 1.5 ms on the frame that analyses an onset.

Also exports `makeTrack({ bpm, rate, sections })`, the generated test music: returns `{ samples, rate, dropTimes, duration }`.
`sections` is an array of `['groove'|'breakdown'|'build'|'drop'|'silence'|'drums', bars]`; `drums` is the groove without bass notes. Tests synthesise plucked, struck and sung tones in `modules/listen/tests/notes-synth.js`.

## show

```js
const s = new Show({ count: 30, settings });
s.update({ strobeMode: 'full' });            // merge settings, any time
s.resize(count);
s.event(event);                              // from listen
s.pad('strobe', true|false); s.pad('blackout', true|false); s.pad('burst'); s.pad('drop');
s.dropDueIn(seconds | null, { biggest });    // song memory hint; biggest is undefined until the song is studied
const frame = s.render(time, music);         // music is the Analyser or anything shaped like it
// frame: { rgb: Float32Array(count*3) linear light 0..1 incl. strobe, strobe: 0..1 white share, effect: string, strobing: bool }
s.themes    // [{ id, name, colors: ['#rrggbb', ...] }]
s.looks     // [{ id, name, settings }]
```

Settings and defaults:

```js
{ style: 'concert', theme: 'neon', brightness: 0.8, energy: 0.6, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' }
```

Auto theme: `theme: 'auto'` is the last entry of `show.themes` (id `auto`; its colours are only what shows until it has picked). The server calls `show.autoTheme({ time, key, tags, system, moment })` every frame while the setting is `auto`; it returns null or a change `{ id, fade, reason, part }` (the show already applies it as a palette cross-fade; the server logs `reason`, e.g. `Theme sunset, Auto: R&B, soft`). All rules are tables in `show/auto-theme.js`: `GENRE_RULES` (genre tags to themes, first the song's tags, then `SYSTEM_THEMES` and `MOOD_THEMES`), `PART_THEMES` (per base theme: the theme for a calm part, a build and a drop) and `TIMING`. A song start picks the base theme (2 s fade; late genre tags may still choose it within 30 s). Later the part decides: calm before any drop = cooler, build = warmer, drop = more intense (0.5 s fade, at least 8 s after the last change), verse, chorus and breakdown (calm after a drop) = the base theme. A part must last 8 s and changes are at least 20 s apart. Silence changes nothing. Legacy ignores part changes (it shows the Auto swatch colours).

Ambient looks (`show/ambient/`): in mood `silence` every BaseSystem mixes one of `AMBIENT_LOOKS` (breathe, starfield, aurora, ember, tide; each `{ id, name, render(out, c, state) }`, 3 to 12% light, theme colours, no flashes) over its own picture: fade in about 3 s, a new look every 2 to 4 minutes of silence with an 8 s cross-fade, fade out within 0.3 s when music returns. `frame.effect` is the look's id. `AmbientLayer` (`ambient/index.js`) holds the timing. Legacy keeps its own `glow` silence look and does not use it.

`style`: `concert` (`show/concert`) or `legacy` (`show/legacy`, the show from 16 December 2026, locked by `legacy-lock.test.js`). `show/stage.js` picks one; both share one flash limiter.

`strobePattern`: an id from `STROBE_PATTERNS`; `custom` uses `strobeSteps`, 16 characters for one bar, `x` flash and `.` dark. Concert only.

`strobeShape`: `auto` (default), `full`, `split`, `segments`, `centre` or `random`; the list is `show.strobeShapes` (`STROBE_SHAPES`, `{ id, name }`) and the page should show it next to the pattern choice. A strobe run (Strobe pad, drop strobe, any pattern) flashes in that shape and keeps the beat lock of the pattern: flash k of the run is the same frame whatever the shape. `split` alternates halves, `segments` walks the quarters in beat order, `centre` alternates the middle half and the outer quarters, `random` picks a quarter at random, never the same twice in a row. The rest of the strip keeps the system's own look. `auto` chooses by section: the biggest drop and a held Strobe pad (outside a build-up) stay `full`, a build-up uses `segments`, a drop strobe uses `centre` (energy 0.7 or more) or `split`, a groove alternates `split` and `random`, and Club prefers `split` on drops. Legacy treats `auto` as `full` and only follows an explicit pick; Flow always uses `full`.

Partial flashes on hits (`BaseSystem.pulse(t, strength, { accent, zones, gap })`): strength below 0.4 flashes one quarter, 0.4 to 0.75 flashes half the strip (sides alternate), above 0.75 the whole strip (at most once a beat, otherwise half). A small flash never lands on the same quarter twice in a row. Concert flashes on `hit`, `kick`, `snare` and `clap` (a `hit` above 0.75 keeps its flame or bloom), Club on `hit`, `snare` and `clap` (at most half the strip), Drums only on top of a lone prominent kick or snare (strength 0.6 or more, no drum hit for two beats): kicks at the end quarters, snares at the centre quarters. Its everyday kicks, snares and hat sparks are unchanged. Flow never does it. Every flash passes the limiter; a partial flash counts for the quarters it covers, and Concert limits quarters while it flashes part of the strip. The server must pass `strobeShape` through its settings and add `strobeShapes: show.strobeShapes` to `hello` (the same way as `strobePatterns`).

Drums looks (`DRUM_LOOKS`): classic, swapped (kicks centre, snares ends), halves (right half swapped), walk (snares walk across four segments, hat sparks gather), drift (colour slowly moves through the theme), pump (dim base breathes on the bass, sparks gather). Each keeps the everyday kicks, snares and sparks. A look changes only on a bar line, when a `section` event or mood change is waiting or after 16 bars, at least 4 bars after the last change, never the one before and not any of the last three. It fades in over one bar.

`strobeMode`: `off` (white swells, at most 3 flashes a second), `soft` (4), `full` (10). The flash limiter is the final step of `render` and nothing may bypass it.

## leds

```js
LED_TYPES   // { ws2812b, sk6812, sk6812rgbw }: { id, name, channels: 3|4, microsPerLed, wledType }
typeFromWled(number)                      // 22 -> ws2812b, 30 -> sk6812rgbw, unknown RGB -> ws2812b
encode(frame, typeId, { whiteAndRgb }) -> Uint8Array   // linear light to bytes, 3 or 4 per LED
new DdpEncoder().packets(bytes, channels) -> Uint8Array[]   // sequence 1..15, push flag on last packet only
new Simulator(config).receive(packets) -> { rgb: Uint8Array(count*3), white: Uint8Array(count), milliamps, limited: 0..1, fps }
// config: { count, typeId, brightness: 0..255, maxMilliamps, milliampsPerLed }
```

The simulator decodes real DDP bytes and follows WLED 16.0.1's own arithmetic.

## wled

```js
const d = new WledDevice({ host, mac });  // EventEmitter
await d.connect()      // tries host, then scans the local /24 for the MAC or any WLED; emits 'status'
d.status               // { connected, host, name, version, count, typeId, brightness, maxMilliamps, milliampsPerLed, live, fps, signal, milliamps }
d.send(packets)        // UDP 4048, never queues, never throws
d.watchPixels(fn) / d.stopWatching()      // live pixels from WLED's web socket: fn(Uint8Array rgb)
await d.close()
```

Never changes any WLED setting.

## audio

```js
const c = new AudioCapture();   // EventEmitter: 'format' { rate, device }, 'samples' Float32Array, 'error' { message }, 'status', 'delay'
c.start(); c.stop();
c.setDelay({ on: true, seconds: 1.5 });   // seconds clamped to 0.5..3; takes effect at once, also across helper restarts
c.on('delay', ({ on, seconds, ready, input, output, problem }) => {});
```

Runs `helper.py` (PyAudioWPatch, WASAPI). Sends real-time zeros while the PC is silent and follows a change of default speakers. The engine rate can change at any `format`. `samples` are never delayed.

**Modes, chosen by the helper.**
- No cable: loopback of the default speakers, exactly as before; `problem` is "VB-CABLE isn't installed".
- VB-CABLE installed: the cable's sound ("CABLE Output") is always played on to the real speakers (the default output, or if that is a cable the first non-cable output; set `LIGHTSHOW_OUTPUT` to part of a name to choose), so nothing is ever lost. Both the cable and the speakers' loopback stay open, and the samples come from:
  - delay off: the speakers' loopback, exactly as without the cable (it hears the cable's sound too). A user playing straight to the speakers is never deaf.
  - delay on: the cable, which is ahead of the speakers. If the cable has been silent for max(3 s, delay + 0.5 s) while the speakers have sound, the loopback is used and `problem` is "Nothing is playing into CABLE Input, so lights aren't ahead of the music". As soon as the cable has sound it is used again. Switching opens nothing, keeps the sample clock running, and sends no `format` unless the rate differs.
- A change of default speakers is noticed within 2 s, even while music plays (read from the Windows device API, which changes nothing); both streams are then reopened.

**`delay` event.** Emitted on every change (and only then). `on`/`seconds` are what was asked for; `ready` is true only when the cable is found and playback to the speakers is running (delay on or off); `input`/`output` are the device names; `problem` is a short sentence or ''. Problems you can see: "VB-CABLE isn't installed"; "Couldn't play the cable's sound to the speakers (...); using the speakers' own sound" (playback failed, helper fell back to loopback);the "lights aren't ahead" sentence above; "The audio helper stopped; restarting it" / "The audio helper is not running" (from the Node side).

**How the delay is timed.** The helper keeps the cable's frames in a first-in-first-out line; the delay is the frames waiting divided by the rate. With the delay off the target is 40 ms. The cable and the speakers run on separate clocks, so every 10 ms playback callback compares a smoothed fill (about 1 s time constant) with the target and, if it is more than 3 ms off, drops or repeats one frame. That corrects up to 2000 ppm, ten times real drift. A change of seconds skips ahead (shorter) or goes quiet while the line refills (longer). Held sound is only in memory; nothing is stored or printed. Commands go to the helper as JSON lines on stdin: `{"type":"delay","on":true,"seconds":1.5}`.

**Measured.** A simulated hour with the two clocks 400 ppm apart in each direction and 2 ms callback jitter keeps the delay within about 5 ms (limit 20 ms); `tests/helper.test.js` runs five simulated minutes of this.

**Limits.** The speakers must run at the cable's sample rate (both 48000 Hz by default); otherwise the helper falls back to loopback and says so. With delay on, the loopback also hears the delayed playback, so the fallback waits for the cable to be silent longer than the delay.

## songs

```js
const n = new NowPlaying();     // EventEmitter 'change'; n.current = { key, title, artist, duration, position, playing } | null
n.positionAt(Date.now())        // seconds, or null if unknown
n.control('toggle' | 'next' | 'back' | 'seek', seconds)  // line sent to the player, or null
```

`current` also has `seekable`, `canNext`, `canPrev` (from the session's playback controls). `control` writes one line to the watcher's stdin (`toggle`, `next`, `prev`, `seek <100 ns ticks>`), which calls `TryTogglePlayPauseAsync`, `TrySkipNextAsync`, `TrySkipPreviousAsync` or `TryChangePlaybackPositionAsync` on the current session and answers with a fresh snapshot at once (no new PowerShell per press). `back` sends `seek 0` when the song is more than 3 s in (and seekable), otherwise `prev`. A seek sets the position at once and ignores stale reports for 1.5 s. `seek` events (`{ position, key, manual }`) fire for our own seeks and for any jump over 2 s in the player's position. The show loop answers a seek by letting a remembered drop play again, and the refiner drops its partial recording (`seeked()`); the event log gets `Seeked to m:ss`.

```js
const m = new SongMemory(file);
m.recordDrop(key, position, { manual }); m.removeDropNear(key, position); m.recordTempo(key, bpm);
m.get(key)                      // { bpm, plays, drops: [{ at, seen, manual }] } | null
m.nextDrop(key, position)       // { in: seconds } | null, including drops up to 0.4 s ago
```

Song data stays on this PC in `data/`.

`m.saveMap(key, map)` stores a song map from `refine`. `m.get(key).map` returns it. When a map exists, `nextDrop` uses the map's drops plus manual drops, minus rejected ones, instead of live-detected drops. A map only replaces an older one if its `coverage` is at least 90% of the old map's.

## refine

```js
const r = new SongRecorder();
r.add(frame, position);       // a listen frame plus the song position in seconds; ignored if position is null
r.coverage(duration)          // 0..1 share of the song heard
r.clear();
const map = refineSong(r, duration);   // null if under 60% was heard
// map: { version: 1, duration, coverage, bpm, beats: { first, period } | null, drops: [{ at, strength }],
//        sections: [{ from, to, kind: 'quiet'|'calm'|'groove'|'build'|'drop' }], energy: [0..1, one per second] }
```

Keeps measurements in memory only. It never stores audio.

### System configs and sliders

Each light system is one file, `modules/show/systems/<id>/config.js`, with this default export (`systems/index.js` imports them; `<id>/index.js` just re-exports it). Auto is the chooser, not a system, so it is `modules/pick/config.js` (`pick.AUTO_CONFIG`), the same shape, and is not in `SYSTEMS`.

```
{ id, name, description,
  kind: 'dependent' | 'independent',   // dependent: on BaseSystem and the shared effects, strobe, limiter, themes. independent: its own engine (Legacy, Auto)
  patterns,                             // plays the shared strobe patterns
  sliders: [{ id, label, min, max, step, default, hint }],
  create(options),                      // options: { count, settings, limiter, sliders }
  look: { effects: [ids from effects.js], strobe: { hits } } }   // dependent only, instead of create
```

A dependent config with `look` and no `create` is played by `ConfigSystem` (`systems/config-system.js`): the listed effects, one per song part in turn, pads, drops, automatic strobe and limiter from `BaseSystem`; `strobe.hits` flashes part of the strip on kicks, snares and hits. `systems/_template/config.js` is a commented copy-me example and is not listed.

Slider values reach a system as `options.sliders` (`{ id: number }`) and later through `setSliders(values)`; in code, `this.slider(id, fallback)` (BaseSystem and LegacyShow), where `fallback` is the number the code always used. At every default the output is identical to before (Concert and Legacy fingerprint tests). `Show` takes `{ sliders: { [systemId]: values } }` and has `show.setSliders(systemId, values)`; `show.systems` entries carry `kind` and `sliders`. `systems/sliders.js` has `sliderDefaults(config)` and `cleanSliders(config, values)` (unknown ids dropped, values clamped to min and max). Sliders now: Concert `bigHit`, `accentEvery`; Drums `lookBars`, `sparks`; Club `strobeShare` (never above the flash limit), `beam`; Flow `drift`, `swell`; Legacy `burstLength`, `accentGap`; Auto `switchGap`, `margin`, `calmFor`, `genreTrust` (they set weights on one `Picker` through `picker.setSliders`, never the shared `WEIGHTS`).

## server

`node main.js` serves `http://127.0.0.1:4100`. Port and device live in `data/settings.json`.

WebSocket `/live`, messages from server:
- JSON `{ type: 'hello', settings, themes, presets, systems, auto, systemSliders, teachSongs, defaults, version, effects, strobePatterns, strobeShapes, phone, isPhone, log }`. `systems` is `[{ id, name, description, patterns, kind, sliders }]`, `auto` is `{ name, kind, sliders }`, `systemSliders` is `{ [systemId | 'auto']: { [sliderId]: number } }` (only values that were set; the rest are the slider's `default`). `defaults` is what each setting resets to: `{ show: { ...SHOW_DEFAULTS }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds }, powerLimit: 0 }`. `version` is `package.json` version plus the short git commit read once at start, e.g. `2.0.0+63bbdbc` (`+dirty` when files changed, `unknown` without git); the `---- Started` line of `data/event-log.txt` begins with it.
- JSON `{ type: 'sliders', systemSliders }` when a slider changes
- JSON `{ type: 'state', bpm, confidence, locked, beat, moment, build, levels, effect, strobing, song, wled, sim, audio, rate, phone }` 10 times a second
- JSON `{ type: 'event', event }` for drops and hits; `{ type: 'settings', settings }` on change
- Binary: byte 0 is the view (1 planned, 2 simulated, 3 real ESP32, 4 LedFx), then RGB bytes

Messages from page, all JSON:
- `{ type: 'set', settings }`, `{ type: 'pad', pad, on }`, `{ type: 'tap' }`, `{ type: 'notDrop' }`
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

## LedFx comparison (testing only)

- `modules/server/guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it with our simulator, using the same LED count, type and power limits as our strip. It never reaches the ESP32.
- `state.ledfx` is `{ active, fps, milliamps }`. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives outside the project in `C:\Users\user\.tools\ledfx`, with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Do not add the real ESP32 to it without deciding on one.

### Light timing and sync check
- Setting `timing: { live, delayed }` in ms, -300 to 300, saved in `settings.json`; positive fires the lights later. Live is clamped to 0 or more ("Live mode can't run ahead of the sound"). `{ type: 'timing', mode: 'live'|'delayed', ms }` (whole ms). `defaults.timing` is `{ live: 0, delayed: 0 }`; `state.timing` is `{ live, delayed, mode }` (mode in force). The event log gets "Light timing delayed +40 ms".
- It is applied as an extra lag target (delay + offset) in the show loop's `LagEase`/`History`, so it shifts which audio time a frame is drawn for; it works in both modes and the page preview shows the same frames.
- `{ type: 'syncCheck', on }` (PC page only): `modules/server/sync-check.js` flashes the whole strip white 60 ms on a 120 BPM grid for 20 s, through the flash limiter, ignoring the music. `state.syncCheck` is `{ on, id, start, periodMs, flashMs, durationMs }`; `start` is on the server clock. It stops at 20 s, on the button, or when a song starts.
- `{ type: 'ping', t }` is answered with `{ type: 'pong', t, server }` (server `Date.now()`); the page keeps the fastest sample as its clock offset and plays Web Audio clicks on the grid (`web/js/timing.js`).

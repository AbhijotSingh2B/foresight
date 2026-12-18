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
```

`section` marks the start of a new song part (verse, chorus, build, drop, breakdown): the last 4 s differ clearly in band levels from the 4 s before. `time` is when the part began; it is reported 4 to 5 s later, at most once every 8 s, and never on a steady groove. `strength` is how clear the change was. Unknown event types are ignored by both shows.

A bass return after a gap only counts as a drop once mid and high sounds follow within 0.3 s (about 0.2 s delay), so a lone deep hit before the drop is skipped. A part that gets far louder with no bass gap is a drop after 0.4 s. Slow songs near 88 BPM are no longer taken at 176 unless the bass pulses on every fast beat.

`a.onFrame = (frame) => {}` is an optional hook called once per analysis step (about 94 a second) with raw, un-levelled measurements:
`{ time, loud, bass, low, mid, high, air, onset, kick }`. `loud` and the bands are linear RMS, `onset` is the combined onset value fed to the tempo tracker, `kick` is the bass flux. The object may be reused, so receivers copy what they keep.

Also exports `makeTrack({ bpm, rate, sections })`, the generated test music: returns `{ samples, rate, dropTimes, duration }`.
`sections` is an array of `['groove'|'breakdown'|'build'|'drop'|'silence', bars]`.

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
const c = new AudioCapture();   // EventEmitter: 'format' { rate, device }, 'samples' Float32Array, 'error' { message }, 'status'
c.start(); c.stop();
```

Runs `helper.py` (PyAudioWPatch, WASAPI loopback). Sends real-time zeros while the PC is silent and follows a change of default speakers. The engine rate can change at any `format`.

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

`state.wled` is `WledDevice.status` plus `output: bool`. `state.sim` is `{ typeId, following, milliamps, limited, fps, count }`. `state.audio` is `{ ok, device, message }`. `state.song` is `NowPlaying.current` plus `{ drops, known }`.

## LedFx comparison (testing only)

- `modules/server/guest-strip.js` listens for DDP on 127.0.0.1:4048 and draws it with our simulator, using the same LED count, type and power limits as our strip. It never reaches the ESP32.
- `state.ledfx` is `{ active, fps, milliamps }`. The page shows it under LedFx, and as a fourth strip in Compare while LedFx is sending.
- LedFx 2.2.1 lives outside the project in `C:\Users\user\.tools\ledfx`, with its own config. Start it with `start-ledfx.bat` or the `ledfx` entry in `.claude/launch.json`; its page is http://127.0.0.1:8888.
- LedFx has no flash limit. Do not add the real ESP32 to it without deciding on one.

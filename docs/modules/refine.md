# refine

```js
const r = new SongRecorder();
r.add(frame, position);       // a listen frame plus the song position in seconds; ignored if position is null
r.coverage(duration)          // 0..1 share of the song heard
r.clear();
const map = refineSong(r, duration);   // null if under 60% was heard
// map: { version: 1, duration, coverage, bpm, beats: { first, period } | null, drops: [{ at, strength }],
//        sections: [{ from, to, kind: 'quiet'|'calm'|'groove'|'build'|'drop' }], energy: [0..1, one per second] }
```

`refineSongInSteps(r, duration)` is the same work as a generator of short steps (a few ms each on a 5-minute song), for the server to run between frames. Don't add frames to `r` until it is done.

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

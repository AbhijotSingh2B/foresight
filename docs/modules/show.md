# show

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

Partial flashes on hits (`BaseSystem.pulse(t, strength, { accent, zones, gap })`): strength below 0.4 flashes one quarter, 0.4 to 0.75 flashes half the strip (sides alternate), above 0.75 the whole strip (at most once a beat, otherwise half). A small flash never lands on the same quarter twice in a row. Concert flashes on `hit`, `kick`, `snare` and `clap` (a `hit` above 0.75 keeps its flame or bloom), Club on `hit`, `snare` and `clap` (at most half the strip), Drums only on top of a lone prominent kick or snare (strength 0.6 or more, no drum hit for two beats): kicks at the end quarters, snares at the centre quarters. Its everyday kicks, snares and hat sparks are unchanged. Flow never does it. Every flash passes the limiter; a partial flash counts for the quarters it covers, and Concert limits quarters while it flashes part of the strip. Legacy limits quarters all the time, whatever the shape, and so does a blend to or from it. The server must pass `strobeShape` through its settings and add `strobeShapes: show.strobeShapes` to `hello` (the same way as `strobePatterns`).

Drums looks (`DRUM_LOOKS`): classic, swapped (kicks centre, snares ends), halves (right half swapped), walk (snares walk across four segments, hat sparks gather), drift (colour slowly moves through the theme), pump (dim base breathes on the bass, sparks gather). Each keeps the everyday kicks, snares and sparks. A look changes only on a bar line, when a `section` event or mood change is waiting or after 16 bars, at least 4 bars after the last change, never the one before and not any of the last three. It fades in over one bar.

`strobeMode`: `off` (white swells, at most 3 flashes a second), `soft` (4), `full` (10). The flash limiter is the final step of `render` and nothing may bypass it.

Build looks (`show/builds/`, Concert; 19 Dec 2026): during a build (mood `build` or a run-up to a known drop) Concert plays one of `BUILD_LOOKS` (classic, rise, chase, pulse, heat, converge, stack; each `{ id, name, render(out, c, state) }`, one file each, listed in `builds/index.js`) instead of the old centre fill (`frame.effect` is `build-<id>`). `BuildRun` gives each look `c.p`, the build's progress 0..1: with a known drop it is the share of time gone; otherwise 40% elapsed bars (63% after 10 bars) and 60% the measured rise, never going back and creeping up 0.004/s so a long build never plateaus. Motion advances by beats (`c.dBeat`), and steps (packet count, lap length, pulse rate, lit block) change on bar lines. `pickBuildLook(songKey, number, previous)` picks from the song key and the build's number, never the same look twice in a row. The dark breath before a drop is the base's existing one. Bodies stay in the theme's saturated colour (white only in small edge accents; tests check saturation). Slider `buildVariety` 0 gives the old fill (the old Concert fingerprint). The other systems (Club, Drums, Flow) keep their own builds.

Hold cap (Concert, effect Auto): in groove or a drop, after `holdCap` seconds (default 6) of plain hold in a row, the director's best-fitting other effect (pulse, chase, wave, sparkle) takes over for 14 s, then hold may return. Calm and silence may rest on hold. Slider `holdCap`; a very high value gives the old always-hold groove. Scripted 10-minute run: hold was 76% of music frames, now 41%.

Borrowing (`show/energy-guest.js`, Flow only): on a normal-size drop, a drop due within 6 s or mood `drop`, Concert draws; on a `section` event while loud, Club does. It hands back after at least 8 s once the music is no longer loud, after 32 s at most, at once on silence or when another system is chosen; then a new part may not borrow for 12 s. `show.system` stays `flow`, `show.playing` is who draws; blends take 0.1 s in and 1.5 s back.

Small drops (`drop` event with `size: 'small'`; no size or `'big'` is a normal drop, and Legacy ignores size): `BaseSystem.smallDrop(t, strength)` keeps the system's picture running, dims it by 65% and mixes an ambient look (`smallAmbient`, 0.5 s in, 0.7 s out) under it. On top, one partial flash per beat on the beat grid: halves left and right in turn, or quarters in turn from strength 0.5, for 1 bar (2 bars from strength 0.7). Flashes pass the limiter per quarter and whole strip at the owner's strobe mode; with strobe Off they are soft swells. It does not change the song part (colour), the theme or the mood, never lights the whole strip, and is ignored during a strobe run, a held pad, blackout or silence. Other hit flashes (`pulse`) pause while it plays. A big drop ends it. Flow has no partial flashes, so it only gets the ambient dim.

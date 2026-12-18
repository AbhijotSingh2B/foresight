# Light Systems Implementation Plan

> Run with parallel subagents, one per task. Each agent reads this whole file, the spec and `docs/modules.md`, and edits only the files its task lists.

**Goal:** Pluggable light systems (Concert, Legacy, Drums, Club, Flow), an Auto that chooses between them from genre and sound, and a new control page.

**Architecture:** A shared `BaseSystem` owns beat, pads, drops, strobes and output; each system only draws. `Show` blends and flash-limits. `pick` (pure) chooses, `genre` (PC) looks up, `server` joins them.

**Tech stack:** Plain JS ES modules, Node 24, `node --test`, no build step, only dependency `ws`.

**Spec:** `docs/light-systems-design.md`

## Global constraints

- Work only in the copy `show-systems`, never in the live project folder. Not a git repo: no commits.
- `modules/show` and `modules/pick` run in iPhone Safari: no Node built-ins, no `Buffer`.
- Legacy fingerprint stays `e4b10d24502239e9a968ac6b47367dc622ca100418e222802a829b05e3cc6a55`. Concert's is recorded before any change and must not move.
- Flash limits: off 3, soft 4, full 10 a second, whole strip and each quarter. Nothing bypasses the limiter.
- No new dependencies, no downloads, no messages to ports 4100, 8888 or the ESP32. Don't start `main.js`. No sound played.
- No song titles in web requests while building or testing. Network code is tested with a fake `fetch`.
- Every new listening signal may be missing: treat `undefined` as unknown.
- Style: short functions, few comments, plain words. UI sizes in rem, no emojis, plain JS.
- Test first: write the test, see it fail, then build.
- One task's agent never edits another task's files. Report a needed change instead.

## Review focus

- Switching systems many times a second, by hand or Auto: no extra flashes (Task 1).
- Songs with no title, or a title change mid-drop: Auto and Remember behave (Tasks 5, 8).
- MusicBrainz down, slow, or answering 503: lights never wait (Task 6).
- 1 LED and 500 LEDs in every system (Tasks 2 to 4).
- Page on a 375 px iPhone with the server reconnecting (Task 7).

## Task 1: Base, registry, limiter, blending

**Files:** create `modules/show/systems/{index,base}.js`, `modules/show/tests/{systems,concert-lock}.test.js`; move `show/legacy` to `show/systems/legacy`, `show/concert` to `show/systems/concert`; move shared `effects.js`, `director.js`, `strobe.js`, `patterns.js` up to `modules/show/`; modify `stage.js`, `themes.js`, `limiter.js`, `index.js` and existing show tests. Also create working stubs `systems/{drums,club,flow}/index.js`.

**Produces:**

```js
// systems/index.js
export const SYSTEMS = [{ id, name, description, patterns: bool, create({ count, settings, limiter }) }];
export const SYSTEM_IDS;   // ['concert','legacy','drums','club','flow']
// systems/<id>/index.js has: export default { id, name, description, patterns, create }

// systems/base.js
export class BaseSystem {
  // same public API as today's ConcertShow: update, resize, event, pad, dropDueIn, render
  // fields for systems: settings, ctx { t, dt, n, pos, dist, energy, beat, beatPhase, period, levels, build, pal },
  //   music (latest, or {}), moment, locked, part, main, accent (linear RGB), kick 0..1 decaying,
  //   strobe, lead { run, biggest } | null, base (Float32Array n*3, linear), lastLanding
  // hooks, all optional; t is seconds, left is seconds to a known drop or null:
  setup() {}                        // once, before settings are applied
  onResize(n) {}
  onEvent(e, t) {}                  // every event except drop, unknown types included
  onDrop(t, { ledIn }) {}           // a drop without automatic strobe
  onStrobe(t) {}                    // the automatic strobe began on a drop
  onSmallDrop(t) {}                 // a drop within 6 s of the last
  onBurst(t) {}
  onHold(t) {}                      // each frame the Strobe pad is held
  onRunUp(lead, t) {}
  step(t, dt, left) {}
  flashes(t, left) { return null; } // own white flashes 0..1; a number darkens the base, null means none
  draw(t, dt, left, gain) { return 0; } // fill this.base, times gain; returns extra white 0..1
  effectName(t, left, flash) { return 'hold'; }
  get mayStrobe() {}                // Flow returns false
  get zones() { return true; }      // quarter limits; Concert returns false
}
```

- `limiter.limit(rgb, length, time, maxPerSecond, { zones = false })`: with zones, four quarter limiters run first, then the whole strip. Strips under 8 LEDs use the whole strip only. Quarter state is kept up to date even when zones is false.
- Setting `style` is now `system`. `LOOKS` is now `PRESETS`: `warm` (sunset, 0.6, 0.8, full, 1, auto strobe on), then party, chill, festival, movie as today without `style`. `Show` has `.systems`, `.presets`.
- `Show.update({ system })` blends old and new over 0.5 s. Both draw to an unlimited gate, the mix is limited once. Events go to the new system only. Held pads go to all.

**Tests:** both fingerprints; every system in the limiter and robustness tests; random switching keeps the whole strip and every quarter within the limit for zoned systems; opposite halves flashing in turn at 20 a second are held to the limit; a blend has no jump over 0.25 in mean light between two steady systems.

## Task 2: Drums

**Files:** `modules/show/systems/drums/*`, `modules/show/tests/drums.test.js`.

Dim main colour between hits. Kick: ends light and move inward about a third of the strip, gone in 0.25 s. Snare: centre third in the accent. Hat: at most a few sparks, off below energy 0.3. `music.sub` (if present) swells the whole strip. Drop: both zones hit together, then 8 beats at higher brightness. Clap, if reported, counts as a snare. Fills, if reported, run from centre to ends.

**Tests:** after a kick the ends are brighter than the centre, and the reverse after a snare; sparks stay under 10% of LEDs; a drop lights at least 80% of the strip; calm music never flashes.

## Task 3: Club

**Files:** `modules/show/systems/club/*`, `modules/show/tests/club.test.js`.

A soft beam crosses once per bar on the beat and turns round each bar. In the `drop` mood, halves alternate on the beat, 2 bars on and 2 off. Hits rotate without repeats: colour strobe (beat-locked, last flash white), blackout hit (one beat dark, then full), split burst. Known drop: dark for the last beat. Only with `mayStrobe`, else slow swells. Never faster than `FLASH_LIMITS[mode]` per half.

**Tests:** beam position matches bar position at 90 and 128 BPM; halves alternate; no hit kind twice in a row; dark for the last beat before a known drop; strobe Off gives no flashes.

## Task 4: Flow

**Files:** `modules/show/systems/flow/*`, `modules/show/tests/flow.test.js`.

Two neighbouring theme colours drift into each other over 8 bars. Light follows smoothed loudness (about 0.4 s up, 1.2 s down). `music.vocals` warms the centre. Drop: bloom rising over 0.6 s and settling over 2 s, no white flash. `mayStrobe` is false. Pads still work.

**Tests:** no flash counted in 2 minutes of music with drops; mean light never changes by more than 0.06 a frame without a pad; colours move fully across in 8 bars; the Strobe pad still flashes.

## Task 5: Auto's chooser

**Files:** `modules/pick/{index,genres,picker}.js`, `modules/pick/tests/*`.

```js
export function scoreGenres({ song, artist }) -> { scores: { concert, legacy, drums, club, flow }, best: 'bhangra' | null }
  // song and artist are [{ name, count }]
export class Picker {
  newSong();                       // forget everything, back to concert
  setGenres({ song, artist });     // may come late, or never
  hear(event);                     // listen events
  update({ time, beat, period, moment, build, bpm, locked, levels, vocals, energy, dropIn, strobing })
    -> { system, reason, changed } // reason: 'bhangra with strong drums'
}
```

Scoring and switching rules are the spec's Auto section: 8 s before the first choice, applied on a bar; then only at part changes, 20 s apart, not while strobing, building or within 8 s of a known drop; calm for 8 s or more may go to Flow and returns at once on groove, build or drop; close scores stay put; language and country tags count for nothing. Event `{ type: 'section' }`, if it exists, is also a part change.

**Tests:** one per rule, plus the nine genre results in the spec's test as fixtures (tags listed in the agent's brief), 10 minutes of random moods never swap faster than the rules allow, and a slow acoustic song by a house artist goes to Flow.

## Task 6: Genre lookup and remembered system

**Files:** `modules/genre/{index,musicbrainz,clean-title}.js`, `modules/genre/tests/*`, `modules/songs/memory.js` and its tests.

```js
export function cleanTitle({ title, artist }) -> { title, artist } | null
export class GenreLookup extends EventEmitter {  // emits 'found' { key, genres }, 'problem' message
  constructor({ file, fetch = globalThis.fetch, now = Date.now, enabled = true });
  set enabled(on);
  get(song) -> { song: [{ name, count }], artist: [{ name, count }] } | null   // never waits; starts a lookup if needed
  close();
}
memory.setSystem(key, id | null);  memory.get(key).system
```

One request per 1.1 s, 10 s timeout, waits growing to 1 hour after failures, "nothing found" kept 30 days, cache at most 2000 entries, atomic writes, user agent `wled-light-show/0.1`. Only tags from a recording whose artist matches. Skip `clip` songs and songs without an artist. Answers are untrusted: only names matching a short safe pattern are kept.

**Tests:** fake fetch for found, empty, 503, timeout, broken JSON and wrong artist; the request holds only artist and title; a switched-off lookup sends nothing; remembered system survives a reload and old song files still load.

## Task 7: New control page

**Files:** `modules/web/**` only, including the fake server.

Uses the messages in Task 8. Design:

- **Always in view:** strip preview, song and BPM, and the four pads. A held pad shows it is overriding the show.
- **Desktop (64 rem and up):** preview, song and pads stay on the left; controls in two columns on the right, with no long scroll at 1280 x 800.
- **Phone:** preview on top, pads at the bottom in thumb reach above the safe area, and three tabs between: **Show** (System, Presets, Theme, Levels), **Strobe** (mode, power, pattern, tempo), **Setup** (strip, power limit, phone, genre lookup, event log, comparison views).
- **System** is the first and biggest control: name plus one line of what it suits. The line under it says what Auto chose and why, with Remember or Forget.
- **Strobe patterns** show their 16 steps as small dots. A marker moves along the steps with the beat. "About N flashes a second" sits beside it, and says when flashes are being left out.
- Keep every function the page has now, the theme-coloured accent, dark background, keyboard shortcuts, and accessibility (labels, focus, reduced motion, 2.75 rem targets).

**Tests:** existing page tests updated, plus System, Remember/Forget, tabs, genre switch, and the flash-rate text. Check in a browser on the fake server at 1280, 698 and 375 px.

## Task 8: Join (small, done in the main session)

**Files:** `modules/server/*`, `docs/modules.md`, `main.js`.

- `hello` gains `systems: [{ id, name, description, patterns }]` and `presets` (was `looks`).
- `state.system = { choice: 'auto' | id, active: id, by: 'auto' | 'you' | 'remembered', reason: string, canRemember: bool, remembered: id | null }`
- `state.genre = { on: bool, name: string | null }`
- From the page: `{ type: 'system', id }` (`'auto'` or an id), `{ type: 'remember', on }`, `{ type: 'genreLookup', on }` (PC page only).
- `system` isn't a `set` setting. Auto is always the starting choice, so a saved `style` is dropped.
- Merge the live recognition copy, pass its signals to `Show` and `Picker`.
- Event log: one line per system change, with the reason.

## Task 9: Check and release

Whole suite; flash fuzz over every system; CPU time per frame; each system side by side on one real song; page at three widths; back up the live modules; copy over; confirm the live show runs.

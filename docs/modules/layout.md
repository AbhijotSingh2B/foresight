# layout

Segments and placements: how the show's line of LEDs sits on the real LEDs. Browser-safe, no Node built-ins. Used by `server` (`segments.js`); the page has its own small copy of the checks so it can explain a mistake in plain words.

```js
import { buildLayout, applyLayout, cleanSegments, validSegments, MAX_SEGMENTS, PLACES } from './modules/layout/index.js';

// segment: { name, place, start, length, reverse }   name and place are short labels (24 characters); start is the first real LED
validSegments(list, ledCount)           // true: at most 16, whole numbers, inside the strip, no LED in two segments
cleanSegments(list, ledCount)           // the list with trimmed labels, or [] when it is not valid
const layout = buildLayout(list, ledCount);
// { identity, ledCount, showCount, map: Int32Array | null, parts: [{ from, to }] }
//   identity: no segments, the plain strip, nothing is reordered
//   showCount: the length of the show line (the sum of the segment lengths)
//   map[i]: the real LED for show position i
//   parts: each segment's span of the show line, for the flash limiter
applyLayout(frame, layout)              // a frame with rgb for the whole strip; LEDs in no segment are dark
```

## How it works

The show draws one straight line of `showCount` LEDs. Segments, top to bottom, are joined in that order, so the order of the list is the order of the room (left wall, behind the TV, right wall), not the order of the wiring. A segment that `reverse`s runs its LEDs backwards. LEDs no segment covers stay dark. With no segments the layout is the plain strip and the output is byte for byte what it was before.

The frame is placed on the real LEDs after the show and the flash limiter, and before the power fit and DDP encoding. DDP addresses LEDs by position in one flat buffer, so nothing is written to the ESP32's settings. The ESP32 must already know all the LEDs (WLED's own LED count covers a second strip).

## Flash limit

The flash limiter (`show/limiter.js`) holds the limit for the whole strip and, with segments, for each segment too, and for each quarter when a zoned system is playing. `limiter.setParts([{ from, to }] | null)` turns the segment regions on; `Show.setParts` passes it on. Regions overlap, so they are settled together: a region's shown mean uses the scales of every region an LED is in, and the passes only ever turn light down. Without segments the existing whole-strip and quarter paths run unchanged.

## Server and page

- Saved in `settings.json` as `segments` (a list, `[]` for none). The server class is `Segments` (`server/segments.js`): `update(ledCount)`, `set(list, ledCount)`, `info(ledCount)`, `place(frame)`.
- Message `{ type: 'segmentsRead' }` (PC only): reads the ESP32's own segments or LED outputs with GET only (`device.readSegments()`, see `docs/modules/wled.md`), saves them as the list and leaves the outcome in `state.segments.read` (`{ busy, at, source, skipped, error }`). Order and placement are still the owner's to set.
- Message `{ type: 'segments', list }` (PC only): checked by `validSegments` against the real LED count; a list that does not fit changes nothing. `hello` and `state` carry `segments: { list, ledCount, showCount, fits }`.
- If the strip later has fewer LEDs than the saved segments need, the plain strip is used until the list is fixed (`fits: false`); the saved list is kept.
- Page: Setup, Lights, "Segments and placement" (`web/setup/lights/segments.js`). A wrong list shows why and sends nothing.
- The preview, the simulator and the power meter all see the real LEDs, so what the page draws is what the strip shows.

## Not yet

Segments across several ESP32s (each segment would also name a device), a different effect or strobe rule per segment, and 2D positions. The list is saved as plain data so a device field can be added later.

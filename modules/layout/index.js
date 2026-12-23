// Segments and placements: which LEDs of the strip are used, in what order and which way.
//
// The show draws one straight line (the "show line"). A layout says how that line sits on the real LEDs:
// each segment is a run of real LEDs (start, length, direction), and the segments are joined in room order
// (left wall, then behind the TV, then right wall) to make the show line. Real LEDs no segment covers stay dark.
// Nothing here talks to the ESP32: the frame is only reordered before it is encoded and sent by DDP.

export const MAX_SEGMENTS = 16;
export const NAME_LENGTH = 24;
/** Suggestions for the placement label. Any short text is accepted. */
export const PLACES = ['Behind TV', 'Left wall', 'Right wall', 'Back wall', 'Ceiling', 'Floor', 'Corner', 'Desk', 'Shelf'];

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const text = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_LENGTH) : '');

/** True when `list` is a usable set of segments for a strip of `ledCount` LEDs: in range and not overlapping. */
export function validSegments(list, ledCount) {
  if (!Array.isArray(list) || list.length > MAX_SEGMENTS) return false;
  const used = new Uint8Array(Math.max(0, ledCount));
  for (const s of list) {
    if (!s || typeof s !== 'object' || typeof s.reverse !== 'boolean') return false;
    if (!isInt(s.start, 0, ledCount - 1) || !isInt(s.length, 1, ledCount - s.start)) return false;
    for (let i = s.start; i < s.start + s.length; i++) {
      if (used[i]) return false;
      used[i] = 1;
    }
  }
  return true;
}

/** Cleans a saved or received list; anything unusable gives [] (the plain strip). Text is trimmed and shortened. */
export function cleanSegments(list, ledCount) {
  if (!validSegments(list, ledCount)) return [];
  return list.map((s) => ({ name: text(s.name), place: text(s.place), start: s.start, length: s.length, reverse: s.reverse }));
}

/**
 * The layout for a list of segments. With none, it is the plain strip: `identity` is true and nothing is reordered.
 * Otherwise `showCount` is the length of the show line, `map[i]` is the real LED of show position i, and `parts`
 * lists each segment's span in show positions, `{ from, to }`, for the flash limiter.
 */
export function buildLayout(segments, ledCount) {
  const list = cleanSegments(segments, ledCount);
  if (!list.length) return { identity: true, ledCount, showCount: ledCount, map: null, parts: [] };
  const showCount = list.reduce((sum, s) => sum + s.length, 0);
  const map = new Int32Array(showCount);
  const parts = [];
  let at = 0;
  for (const s of list) {
    for (let i = 0; i < s.length; i++) map[at + i] = s.reverse ? s.start + s.length - 1 - i : s.start + i;
    parts.push({ from: at, to: at + s.length });
    at += s.length;
  }
  return { identity: false, ledCount, showCount, map, parts };
}

/** The show's frame placed on the real LEDs (a frame the length of the whole strip). Uncovered LEDs are dark. */
export function applyLayout(frame, layout) {
  if (layout.identity) return frame;
  const rgb = new Float32Array(layout.ledCount * 3);
  const { map } = layout;
  for (let i = 0; i < map.length; i++) {
    const at = map[i] * 3;
    rgb[at] = frame.rgb[i * 3];
    rgb[at + 1] = frame.rgb[i * 3 + 1];
    rgb[at + 2] = frame.rgb[i * 3 + 2];
  }
  return { ...frame, rgb };
}

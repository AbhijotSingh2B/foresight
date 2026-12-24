export const VIEW = { planned: 1, simulated: 2, esp32: 3, ledfx: 4 };
export const COMPARE = 0;

export function decodeFrame(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 4 || (bytes.length - 1) % 3 !== 0) return null;
  const view = bytes[0];
  if (view < VIEW.planned || view > VIEW.ledfx) return null;
  return { view, count: (bytes.length - 1) / 3, rgb: bytes.subarray(1) };
}

// Frames carry the LED's linear light; a screen needs it gamma-encoded or dim colours look black.
const DISPLAY = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** (1 / 2.2)));
export const toDisplay = (rgb) => rgb.map((value) => DISPLAY[value]);

const MIN_PITCH = 3;
const MAX_PITCH = 28;
const BOARD_LEDS = 60; // LEDs a metre at which the LED and board sizes are set
const BAND_TOP = 0.12;
const BAND_HEIGHT = 0.62;

// Long strips are folded into rows (serpentine) so that 500 LEDs stay distinct on a phone.
// With the length known (`metres`) every row is one metre across the full width: density only changes the spacing.
export function layoutLeds(count, width, height, metres = null) {
  const marginX = Math.max(10, width * 0.05);
  const usableWidth = Math.max(1, width - marginX * 2);
  const bandHeight = height * BAND_HEIGHT;
  const rows = metres ?? Math.max(1, Math.ceil((count * MIN_PITCH) / usableWidth));
  const perRow = Math.ceil(count / rows);
  const pitch = metres ? usableWidth / perRow : Math.min(MAX_PITCH, usableWidth / perRow);
  const rowGap = Math.min(bandHeight / rows, metres ? MAX_PITCH : pitch * 2.5);
  // With the length known the board is as thick at any density, as real strips are; only the LEDs sit closer.
  const size = metres ? Math.min(usableWidth / BOARD_LEDS, rowGap, MAX_PITCH) * 0.4 : null;
  const radius = Math.max(1, size === null ? Math.min(pitch, rowGap, MAX_PITCH) * 0.4 : Math.min(size, pitch * 0.5));
  const rowWidth = pitch * perRow;
  const left = (width - rowWidth) / 2;
  const top = height * BAND_TOP + (bandHeight - rowGap * rows) / 2 + rowGap / 2;
  const xs = new Float32Array(count);
  const ys = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / perRow);
    const column = row % 2 === 0 ? i % perRow : perRow - 1 - (i % perRow);
    xs[i] = left + (column + 0.5) * pitch;
    ys[i] = top + row * rowGap;
  }
  return { xs, ys, radius, rows, perRow, board: size === null ? null : Math.max(1, size) };
}

// Stacks several strips in equal bands, as one long list of LEDs in strip order.
export function layoutStacked(counts, width, height, metres = null) {
  const band = height / counts.length;
  const layouts = counts.map((count) => layoutLeds(count, width, band, metres));
  return {
    xs: Float32Array.from(layouts.flatMap((layout) => [...layout.xs])),
    ys: Float32Array.from(layouts.flatMap((layout, i) => Array.from(layout.ys, (y) => y + i * band))),
    radius: Math.min(...layouts.map((layout) => layout.radius)),
    board: metres ? Math.min(...layouts.map((layout) => layout.board)) : null,
  };
}

// Joins the latest frame of each view; a view with no frame yet is a dark strip of the same length.
export function joinFrames(frames) {
  const longest = Math.max(1, ...frames.map((frame) => frame?.count ?? 0));
  const counts = frames.map((frame) => frame?.count ?? longest);
  const rgb = new Uint8Array(counts.reduce((a, b) => a + b, 0) * 3);
  let at = 0;
  frames.forEach((frame, i) => {
    if (frame) rgb.set(frame.rgb, at);
    at += counts[i] * 3;
  });
  return { counts, rgb };
}

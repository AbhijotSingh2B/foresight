// The Diffused look's maths: what a strip looks like through a cover in a slim channel. No DOM, so it can be tested.

export const DIFFUSERS = ['leds', 'cob'];
const BLUR_MM = 6.7; // how far the cover spreads each LED; 30 a metre (33 mm apart) shows soft spots, 96 and up none
const SPOTS = 0.36; // how much of the light comes from the spots, the rest is already even
const ROWS = 9;

/** Splits each strip into one row a metre when its length is known, else one row a strip: [[counts], ...]. */
export function diffusedRows(counts, metres = null) {
  return counts.map((count) => {
    if (!metres || metres < 2) return [count];
    const per = Math.ceil(count / metres);
    return Array.from({ length: metres }, (_, i) => Math.min(per, count - i * per)).filter((n) => n > 0);
  });
}

const bell = (mm) => Math.exp(-(mm * mm) / (2 * BLUR_MM * BLUR_MM));

/** Brightness 0..1 for each pixel of a row of `leds` LEDs, `width` by `ROWS`. The brightest point is 1. */
export function spotMap(leds, perMetre, width) {
  const gap = 1000 / perMetre;
  const along = new Float32Array(width);
  let top = 0;
  for (let x = 0; x < width; x++) {
    const at = ((x + 0.5) / width) * leds - 0.5; // in LEDs
    let sum = 0;
    for (let i = Math.floor(at) - 5; i <= Math.floor(at) + 6; i++) sum += bell((at - i) * gap);
    along[x] = sum;
    top = Math.max(top, sum);
  }
  // Spots are round: where the LEDs are far apart they also fade toward the cover's edges.
  const low = along.reduce((a, b) => Math.min(a, b), Infinity) / top;
  const map = new Float32Array(width * ROWS);
  for (let y = 0; y < ROWS; y++) {
    const off = Math.abs(y - (ROWS - 1) / 2) / ((ROWS - 1) / 2);
    const across = 1 - (1 - low) * off * off;
    for (let x = 0; x < width; x++) map[y * width + x] = 1 - SPOTS + SPOTS * (along[x] / top) * across;
  }
  return { map, width, height: ROWS };
}

/** Fills `data` (RGBA, spots.width by spots.height) with the LEDs' colours blended along the row, times the spots. */
export function paintDiffused(data, spots, rgb, from, leds) {
  const { map, width, height } = spots;
  for (let x = 0; x < width; x++) {
    const at = Math.min(leds - 1, Math.max(0, ((x + 0.5) / width) * leds - 0.5));
    const i = Math.floor(at);
    const part = at - i;
    const a = (from + i) * 3;
    const b = (from + Math.min(leds - 1, i + 1)) * 3;
    for (let c = 0; c < 3; c++) {
      const value = rgb ? rgb[a + c] * (1 - part) + rgb[b + c] * part : 0;
      for (let y = 0; y < height; y++) data[(y * width + x) * 4 + c] = value * map[y * width + x];
    }
    for (let y = 0; y < height; y++) data[(y * width + x) * 4 + 3] = 255;
  }
}

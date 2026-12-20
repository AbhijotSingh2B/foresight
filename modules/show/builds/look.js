import { clamp01, lerp, toLinear } from '../util.js';

// Shared by the build looks. Levels are perceived brightness 0..1; colours come from the part's main colour
// and its accent, mixed by `m` (0 main, 1 accent), then `white` toward white. Bodies stay in the theme's
// saturated colours (no white); white is only for small accents such as leading edges.
export function colourAt(c, m, white = 0) {
  const { main, accent } = c;
  const k = clamp01(m);
  const w = clamp01(white);
  return [0, 1, 2].map((ch) => lerp(lerp(main[ch], accent[ch], k), 1, w));
}

export function put(out, i, level, col) {
  const L = toLinear(level);
  const k = i * 3;
  out[k] = Math.min(1, col[0] * L);
  out[k + 1] = Math.min(1, col[1] * L);
  out[k + 2] = Math.min(1, col[2] * L);
}

// Distance on a ring of length 1, so a packet can wrap.
export const ring = (a, b) => {
  const d = Math.abs(a - b) % 1;
  return d > 0.5 ? 1 - d : d;
};

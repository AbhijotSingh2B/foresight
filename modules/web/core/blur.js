import { luminance } from './color.js';

/** Softens square RGBA pixels in place: three box blurs, which together look like a real blur. */
export function soften(data, size, radius) {
  const line = new Float32Array(size);
  const pass = (start, step, c) => {
    for (let i = 0; i < size; i++) line[i] = data[start + i * step + c];
    for (let i = 0; i < size; i++) {
      let sum = 0;
      for (let j = i - radius; j <= i + radius; j++) sum += line[Math.min(size - 1, Math.max(0, j))];
      data[start + i * step + c] = sum / (radius * 2 + 1);
    }
  };
  for (let round = 0; round < 3; round++) for (let c = 0; c < 3; c++) for (let i = 0; i < size; i++) {
    pass(i * size * 4, 4, c);
    pass(i * 4, size * 4, c);
  }
}

// How bright a dark background may be, and how dark a light one, so that the page's text can be read on it
// (tests/backdrop.test.js).
export const LIMIT = { dark: 0.09, light: 0.7 };
const STEP = 0.02;
const mixed = (rgb, k, dark) => rgb.map((v) => (dark ? v * k : 255 - (255 - v) * k));
const readable = (rgb, dark) => (dark ? luminance(rgb) <= LIMIT.dark : luminance(rgb) >= LIMIT.light);

/** One colour made darker (dark page) or paler (light page), just far enough for text on it. */
export function behindText(rgb, dark) {
  let k = 1;
  while (k > STEP && !readable(mixed(rgb, k, dark), dark)) k -= STEP;
  return mixed(rgb, k, dark);
}

const COLOURFUL = 1.35;

/** The same for a softened cover: richer first, then every pixel moved equally far, so its shapes stay. */
export function fitBehindText(data, dark) {
  for (let i = 0; i < data.length; i += 4) {
    const grey = (data[i] + data[i + 1] + data[i + 2]) / 3;
    for (let c = 0; c < 3; c++) data[i + c] = grey + (data[i + c] - grey) * COLOURFUL;
  }
  const all = [];
  for (let i = 0; i < data.length; i += 4) all.push([data[i], data[i + 1], data[i + 2]]);
  let k = 1;
  while (k > STEP && !all.every((rgb) => readable(mixed(rgb, k, dark), dark))) k -= STEP;
  all.forEach((rgb, i) => data.set(mixed(rgb, k, dark).map(Math.round), i * 4));
}
